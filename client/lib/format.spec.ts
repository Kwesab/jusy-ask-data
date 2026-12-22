import { describe, expect, it } from "vitest";
import {
  ageInDays,
  ageLabel,
  formatDate,
  formatDateTime,
  formatDateTimeAmPm,
  formatMoney,
  formatNumber,
  formatPercent,
  formatPhoneDisplay,
  formatRelative,
  formatTime,
  maskAccountNumber,
  truncateMiddle,
} from "./format";

// Fixed clock so nothing can flake.
const NOW = new Date("2026-09-30T14:05:00Z").getTime();
const minutesAgo = (n: number) => new Date(NOW - n * 60_000).toISOString();
const hoursAgo = (n: number) => new Date(NOW - n * 3_600_000).toISOString();
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

describe("money", () => {
  it("always shows two decimals with the currency", () => {
    expect(formatMoney(118)).toBe("GHS 118.00");
    expect(formatMoney(1234.5)).toBe("GHS 1,234.50");
    expect(formatMoney("30.00")).toBe("GHS 30.00");
    expect(formatMoney(0)).toBe("GHS 0.00");
  });

  it("can drop the currency for table cells", () => {
    expect(formatMoney(118, { showSymbol: false })).toBe("118.00");
  });

  it("returns a dash for missing or invalid amounts instead of pretending it is zero", () => {
    expect(formatMoney(null)).toBe("-");
    expect(formatMoney(undefined)).toBe("-");
    expect(formatMoney("")).toBe("-");
    expect(formatMoney("not a number")).toBe("-");
  });
});

describe("dates", () => {
  it("formats dates, date-times and times the same way everywhere", () => {
    expect(formatDate("2026-09-30T14:05:00Z")).toMatch(/2026/);
    expect(formatDateTime("2026-09-30T14:05:00Z")).toContain("2026");
    expect(formatTime("2026-09-30T14:05:00Z")).toMatch(/^\d{2}:\d{2}$/);
  });

  it("returns a dash for missing or invalid dates", () => {
    expect(formatDate(null)).toBe("-");
    expect(formatDate("nonsense")).toBe("-");
    expect(formatDateTime(undefined)).toBe("-");
    expect(formatTime("")).toBe("-");
  });

  it("spells out am/pm for messages people read outside the app", () => {
    // Local wall-clock dates, so the assertion does not depend on the test
    // machine's timezone.
    expect(formatDateTimeAmPm(new Date(2026, 11, 2, 22, 1))).toBe(
      "2 Dec 2026, 10:01 pm",
    );
    expect(formatDateTimeAmPm(new Date(2026, 11, 2, 9, 5))).toBe(
      "2 Dec 2026, 9:05 am",
    );
    expect(formatDateTimeAmPm(null)).toBe("-");
  });
});

describe("formatRelative", () => {
  it("describes recent activity in plain words", () => {
    expect(formatRelative(minutesAgo(0), NOW)).toBe("just now");
    expect(formatRelative(minutesAgo(12), NOW)).toBe("12 min ago");
    expect(formatRelative(hoursAgo(3), NOW)).toBe("3 h ago");
    expect(formatRelative(daysAgo(1), NOW)).toBe("1 day ago");
    expect(formatRelative(daysAgo(3), NOW)).toBe("3 days ago");
  });

  it("falls back to the full date after a week", () => {
    expect(formatRelative(daysAgo(30), NOW)).toMatch(/2026/);
  });

  it("handles missing values and clock skew", () => {
    expect(formatRelative(null, NOW)).toBe("-");
    expect(formatRelative(new Date(NOW + 60_000).toISOString(), NOW)).toContain("2026");
  });
});

describe("age", () => {
  it("counts whole days", () => {
    expect(ageInDays(daysAgo(0), NOW)).toBe(0);
    expect(ageInDays(daysAgo(3), NOW)).toBe(3);
    expect(ageInDays(null, NOW)).toBe(0);
  });

  it("labels them for SLA badges", () => {
    expect(ageLabel(daysAgo(0), NOW)).toBe("Today");
    expect(ageLabel(daysAgo(1), NOW)).toBe("1 day ago");
    expect(ageLabel(daysAgo(4), NOW)).toBe("4 days ago");
  });
});

describe("numbers and percents", () => {
  it("groups thousands and respects requested decimals", () => {
    expect(formatNumber(1234567)).toBe("1,234,567");
    expect(formatNumber(1234.5678, 2)).toBe("1,234.57");
    expect(formatNumber(null)).toBe("-");
  });

  it("formats percentages", () => {
    expect(formatPercent(12.345)).toBe("12%");
    expect(formatPercent(12.345, 1)).toBe("12.3%");
    expect(formatPercent(undefined)).toBe("-");
  });
});

describe("Ghana phone display", () => {
  it("groups local numbers 3-3-4", () => {
    expect(formatPhoneDisplay("0550356817")).toBe("055 035 6817");
    expect(formatPhoneDisplay("+233 55 035 6817")).toBe("055 035 6817");
  });

  it("leaves anything it cannot normalise untouched", () => {
    expect(formatPhoneDisplay("0501234")).toBe("0501234");
    expect(formatPhoneDisplay("")).toBe("-");
  });
});

describe("maskAccountNumber", () => {
  it("keeps only the last four digits", () => {
    expect(maskAccountNumber("1234567890")).toBe("******7890");
    expect(maskAccountNumber("0001234")).toBe("***1234");
  });

  it("returns a dash when empty", () => {
    expect(maskAccountNumber("")).toBe("-");
  });
});

describe("truncateMiddle", () => {
  it("keeps both ends of long references within the limit", () => {
    const result = truncateMiddle("BIZ-20260929-0000", 10);
    expect(result).toBe("BIZ-2…0000");
    expect(result).toHaveLength(10);
    expect(result.startsWith("BIZ-2")).toBe(true);
    expect(result.endsWith("0000")).toBe(true);
  });

  it("leaves short values untouched", () => {
    expect(truncateMiddle("SHORT", 10)).toBe("SHORT");
    expect(truncateMiddle("", 10)).toBe("");
  });
});