import { describe, expect, it } from "vitest";
import {
  MAX_MESSAGE_LENGTH,
  MAX_TITLE_LENGTH,
  mapNotificationRow,
  normalizeNotificationType,
  validateNotificationPayload,
} from "./notifications";

describe("mapNotificationRow", () => {
  const row = {
    id: "11111111-1111-1111-1111-111111111111",
    type: "warning",
    title: "Data prices",
    message: "MTN prices change at noon.",
    is_active: true,
    dismissible: false,
    created_at: "2026-09-30T10:00:00.000Z",
    updated_at: "2026-09-30T11:00:00.000Z",
  };

  it("returns the field names the client already expects", () => {
    expect(mapNotificationRow(row)).toEqual({
      id: row.id,
      type: "warning",
      title: "Data prices",
      message: "MTN prices change at noon.",
      isActive: true,
      dismissible: false,
      audience: "all",
      audienceList: ["customers", "agents", "subagents"],
      audienceLabel: "Everyone",
      link: null,
      createdAt: "2026-09-30T10:00:00.000Z",
      updatedAt: "2026-09-30T11:00:00.000Z",
    });
  });

  it("falls back sensibly for missing optional columns", () => {
    const mapped = mapNotificationRow({
      id: "x",
      title: "t",
      message: "m",
      created_at: "2026-09-30T10:00:00.000Z",
    });
    expect(mapped.type).toBe("info");
    expect(mapped.isActive).toBe(true);
    expect(mapped.dismissible).toBe(true);
    expect(mapped.updatedAt).toBe("2026-09-30T10:00:00.000Z");
  });
});

describe("normalizeNotificationType", () => {
  it("accepts the four banner types case-insensitively", () => {
    expect(normalizeNotificationType("info")).toBe("info");
    expect(normalizeNotificationType(" WARNING ")).toBe("warning");
    expect(normalizeNotificationType("Success")).toBe("success");
    expect(normalizeNotificationType("error")).toBe("error");
  });

  it("rejects anything else", () => {
    expect(normalizeNotificationType("promo")).toBeNull();
    expect(normalizeNotificationType(undefined)).toBeNull();
  });
});

describe("validateNotificationPayload", () => {
  it("requires a title and message when creating", () => {
    const { errors } = validateNotificationPayload({});
    expect(errors.title).toBe("Title is required");
    expect(errors.message).toBe("Message is required");
  });

  it("trims and defaults the type to info", () => {
    const { errors, values } = validateNotificationPayload({
      title: "  Maintenance tonight  ",
      message: "  We are offline 10pm–11pm.  ",
    });
    expect(errors).toEqual({});
    expect(values).toEqual({
      title: "Maintenance tonight",
      message: "We are offline 10pm–11pm.",
      type: "info",
      audience: "all",
    });
  });

  it("enforces the length limits that match the DB columns", () => {
    expect(MAX_TITLE_LENGTH).toBe(100);
    expect(MAX_MESSAGE_LENGTH).toBe(1000);

    const tooLong = validateNotificationPayload({
      title: "x".repeat(MAX_TITLE_LENGTH + 1),
      message: "ok",
    });
    expect(tooLong.errors.title).toMatch(/100 characters/);

    const message = validateNotificationPayload({
      title: "ok",
      message: "y".repeat(MAX_MESSAGE_LENGTH + 1),
    });
    expect(message.errors.message).toMatch(/1000 characters/);
  });

  it("rejects an unknown type", () => {
    const { errors } = validateNotificationPayload({
      title: "t",
      message: "m",
      type: "urgent",
    });
    expect(errors.type).toMatch(/info, warning, success, error/);
  });

  it("keeps isActive/dismissible for the toggle switch", () => {
    const { values } = validateNotificationPayload(
      { isActive: false },
      { partial: true },
    );
    expect(values).toEqual({ is_active: false });
  });

  it("allows a partial update that touches only one field", () => {
    const { errors, values } = validateNotificationPayload(
      { title: "New title" },
      { partial: true },
    );
    expect(errors).toEqual({});
    expect(values).toEqual({ title: "New title" });
  });

  it("still validates the fields a partial update does include", () => {
    const { errors } = validateNotificationPayload(
      { title: "   " },
      { partial: true },
    );
    expect(errors.title).toBe("Title is required");
  });

  it("accepts a known audience and rejects an unknown one", () => {
    const { errors, values } = validateNotificationPayload({
      title: "t",
      message: "m",
      audience: "agents",
    });
    expect(errors).toEqual({});
    expect(values.audience).toBe("agents");

    const bad = validateNotificationPayload({
      title: "t",
      message: "m",
      audience: "everyone",
    });
    expect(bad.errors.audience).toMatch(/regular customers/);
  });

  it("combines ticked groups and reads the old combined value", () => {
    const { values } = validateNotificationPayload({
      title: "t",
      message: "m",
      audience: ["agents", "subagents"],
    });
    expect(values.audience).toBe("agents,subagents");

    const empty = validateNotificationPayload({
      title: "t",
      message: "m",
      audience: [],
    });
    expect(empty.errors.audience).toMatch(/at least one group/);
  });
});
