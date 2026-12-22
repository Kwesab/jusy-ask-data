import { describe, expect, it, vi } from "vitest";

vi.mock("../database", () => ({ query: vi.fn(), isDatabaseAvailable: () => false }));

import { feeEnv, resolveFeeSettings, validateFeeInput } from "./airtime-fees";
import { airtimeFeeFor, airtimeProfitFor } from "./airtime-orders";

describe("resolveFeeSettings", () => {
  it("a value saved on the admin page wins over Render", () => {
    const s = resolveFeeSettings({ airtime_fee_percent: "2", techlink_fee_flat: "0.10" }, {
      AIRTIME_FEE_PERCENT: "5",
      TECHLINK_FEE_PERCENT: "1",
    });
    expect(s.airtimeFeePercent).toBe(2);
    expect(s.source.airtimeFeePercent).toBe("admin");
    expect(s.techlinkFeePercent).toBe(1);
    expect(s.source.techlinkFeePercent).toBe("environment");
    expect(s.techlinkFeeFlat).toBe(0.1);
    expect(s.airtimeFeeFlat).toBe(0);
    expect(s.source.airtimeFeeFlat).toBe("none");
  });

  it("an empty saved value falls back to Render", () => {
    const s = resolveFeeSettings({ airtime_fee_percent: null }, { AIRTIME_FEE_PERCENT: "1.5" });
    expect(s.airtimeFeePercent).toBe(1.5);
    expect(s.source.airtimeFeePercent).toBe("environment");
  });

  it("feeds the same numbers into what customers are charged and the profit", () => {
    const env = feeEnv(resolveFeeSettings({ airtime_fee_percent: "2", airtime_fee_flat: "0.1", techlink_fee_percent: "1", techlink_fee_flat: "0.1" }, {}));
    expect(airtimeFeeFor(20, env)).toBe(0.5);
    expect(airtimeProfitFor({ faceValue: 20, fee: 0.5, provider: "techlink" }, env)).toBe(0.2);
  });
});

describe("validateFeeInput", () => {
  it("accepts numbers and empties (back to Render), and ignores missing keys", () => {
    expect(validateFeeInput({ airtimeFeePercent: "2", techlinkFeeFlat: "" })).toEqual({
      ok: true,
      values: { airtimeFeePercent: 2, techlinkFeeFlat: null },
    });
  });

  it("refuses negatives, nonsense, too-high values and an empty form", () => {
    expect(validateFeeInput({ airtimeFeePercent: -1 }).ok).toBe(false);
    expect(validateFeeInput({ airtimeFeeFlat: "abc" }).ok).toBe(false);
    expect(validateFeeInput({ techlinkFeePercent: 80 }).ok).toBe(false);
    expect(validateFeeInput({}).ok).toBe(false);
  });
});
