import { describe, expect, it } from "vitest";
import { decideTransition, extractProviderOrderStatus, mapProviderStatus, statusAfterPlacement } from "./order-status";

describe("extractProviderOrderStatus", () => {
  it("reads Bisdel's nested order status, not the envelope", () => {
    expect(extractProviderOrderStatus({ success: true, code: 200, data: { status: "processing" } })).toBe("processing");
  });

  it("ignores a DataBossHub envelope 'success' when the order is still processing", () => {
    // flattenEnvelope keeps the envelope status at the top and leaves `data` in place.
    const flattened = { status: "success", reference: "R1", data: { reference: "R1", status: "processing" } };
    expect(extractProviderOrderStatus(flattened)).toBe("processing");
  });

  it("prefers an explicit order_status field", () => {
    expect(extractProviderOrderStatus({ status: "success", order_status: "delivered" })).toBe("delivered");
  });

  it("reads legacy list responses", () => {
    expect(extractProviderOrderStatus({ data: [{ transactionStatus: "SUCCESSFUL" }] })).toBe("SUCCESSFUL");
  });

  it("returns null when only an envelope word is present", () => {
    expect(extractProviderOrderStatus({ status: "success", message: "ok" })).toBeNull();
    expect(extractProviderOrderStatus({ status: true })).toBeNull();
  });

  it("accepts a bare top-level order status", () => {
    expect(extractProviderOrderStatus({ status: "delivered" })).toBe("delivered");
  });
});

describe("mapProviderStatus", () => {
  it.each([
    ["completed", "completed"],
    ["Delivered", "completed"],
    ["SUCCESSFUL", "completed"],
    ["processing", "processing"],
    ["in_progress", "processing"],
    ["pending", "pending"],
    ["queued", "pending"],
    ["failed", "failed"],
    ["cancelled", "failed"],
    ["reversed", "failed"],
  ])("%s → %s", (raw, expected) => {
    expect(mapProviderStatus(raw)).toBe(expected);
  });

  it("never reads failure wording as success", () => {
    expect(mapProviderStatus("unsuccessful")).toBe("failed");
    expect(mapProviderStatus("not delivered")).toBe("failed");
    expect(mapProviderStatus("delivery_failed")).toBe("failed");
  });

  it("returns null for unknown wording", () => {
    expect(mapProviderStatus("on_hold_by_operator")).toBeNull();
    expect(mapProviderStatus("")).toBeNull();
    expect(mapProviderStatus(null)).toBeNull();
  });
});

describe("decideTransition", () => {
  it("moves open orders forward", () => {
    expect(decideTransition("pending", "processing")).toEqual({ action: "update", to: "processing" });
    expect(decideTransition("processing", "completed")).toEqual({ action: "complete" });
    expect(decideTransition("pending", "failed")).toEqual({ action: "fail" });
  });

  it("does nothing when nothing changed or the provider is unclear", () => {
    expect(decideTransition("processing", "processing")).toEqual({ action: "none" });
    expect(decideTransition("processing", null)).toEqual({ action: "none" });
  });

  it("never moves a finished order backwards", () => {
    expect(decideTransition("completed", "processing")).toEqual({ action: "none" });
    expect(decideTransition("failed", "pending")).toEqual({ action: "none" });
  });

  it("flags contradictions on finished orders for review", () => {
    expect(decideTransition("failed", "completed", "delivered").action).toBe("review");
    expect(decideTransition("rejected", "completed").action).toBe("review");
    expect(decideTransition("completed", "failed").action).toBe("review");
  });
});

describe("statusAfterPlacement", () => {
  it("keeps an accepted-but-not-delivered order processing (real DataBossHub reply)", () => {
    const reply = {
      status: "success",
      data: { reference: "E708E0F15F8860F6", status: "processing", message: "Order created successfully. Awaiting delivery updates." },
      reference: "E708E0F15F8860F6",
      message: "Order created successfully. Awaiting delivery updates.",
    };
    expect(statusAfterPlacement(reply)).toBe("processing");
  });

  it("completes only when the provider already reports delivery", () => {
    expect(statusAfterPlacement({ success: true, data: { status: "completed" } })).toBe("completed");
  });

  it("defaults to processing when the reply has no order status", () => {
    expect(statusAfterPlacement({ success: true, data: { order_reference: "XX1-1" } })).toBe("processing");
    expect(statusAfterPlacement(undefined)).toBe("processing");
  });
});
