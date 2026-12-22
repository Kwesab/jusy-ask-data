import { describe, expect, it, vi } from "vitest";

vi.mock("../database", () => ({ query: vi.fn(), isDatabaseAvailable: () => true }));

import { bundleNumber, exportDayRange } from "./admin";

describe("exportDayRange", () => {
  it("covers one whole day", () => {
    const r = exportDayRange("2026-11-14", "2026-11-14");
    expect(r).toEqual({ ok: true, start: "2026-11-14T00:00:00.000Z", end: "2026-11-15T00:00:00.000Z", days: 1 });
  });

  it("uses the start day when no end is given", () => {
    const r = exportDayRange("2026-11-01", undefined);
    expect(r.ok && r.days).toBe(1);
  });

  it("includes both ends of a range", () => {
    const r = exportDayRange("2026-11-01", "2026-11-14");
    expect(r.ok && r.days).toBe(14);
    expect(r.ok && r.end).toBe("2026-11-15T00:00:00.000Z");
  });

  it("refuses bad dates, a reversed range and more than a year", () => {
    expect(exportDayRange("14/11/2026", "2026-11-14").ok).toBe(false);
    expect(exportDayRange("2026-11-14", "2026-11-01").ok).toBe(false);
    expect(exportDayRange("2025-01-01", "2026-11-14").ok).toBe(false);
  });
});

describe("bundleNumber", () => {
  it("keeps just the size number, like Copy orders", () => {
    expect(bundleNumber("3GB")).toBe("3");
    expect(bundleNumber("1.5 GB")).toBe("1.5");
    expect(bundleNumber("500MB")).toBe("500");
    expect(bundleNumber("")).toBe("1");
  });
});
