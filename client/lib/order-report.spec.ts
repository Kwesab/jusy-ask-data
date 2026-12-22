import { describe, expect, it } from "vitest";
import { buildMissingOrderReport, MISSING_ORDER_REPORT_HEADER } from "./order-report";

// Local wall-clock date so the report's am/pm does not depend on the test
// machine's timezone.
const ORDERED_AT = new Date(2026, 11, 2, 22, 1);

describe("buildMissingOrderReport", () => {
  it("copies the office wording with the four fields filled in", () => {
    const report = buildMissingOrderReport({
      phoneNumber: "0550356817",
      packageSize: "6GB",
      status: "processing",
      createdAt: ORDERED_AT,
    });

    expect(report).toBe(
      [
        MISSING_ORDER_REPORT_HEADER,
        "",
        "NUMBER: 0550356817",
        "DATA AND GB: 6GB",
        "DATA STATUS: processing",
        "ORDER DATE: 2 Dec 2026,",
        "ORDER TIME: 10:01 pm",
      ].join("\n"),
    );
  });

  it("uses the package name when there is no separate size", () => {
    const report = buildMissingOrderReport({
      phoneNumber: "0241234567",
      packageName: "MTN 5GB",
      status: "completed",
      createdAt: ORDERED_AT,
    });
    expect(report).toContain("DATA AND GB: MTN 5GB");
  });

  it("reports the API's rejected state as failed", () => {
    const report = buildMissingOrderReport({
      phoneNumber: "0201234567",
      packageSize: "3GB",
      status: "rejected",
      createdAt: ORDERED_AT,
    });
    expect(report).toContain("DATA STATUS: failed");
  });

  it("never leaves a field blank", () => {
    const report = buildMissingOrderReport({});
    expect(report).toContain("NUMBER: -");
    expect(report).toContain("DATA AND GB: -");
    expect(report).toContain("DATA STATUS: -");
    expect(report).toContain("ORDER DATE: -");
    expect(report).toContain("ORDER TIME: -");
  });
});
