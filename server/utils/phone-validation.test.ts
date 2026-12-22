import { describe, expect, it } from "vitest";
import { normalizePhoneNumber, validatePhoneNetworkMatch } from "./phone-validation";

describe("validatePhoneNetworkMatch", () => {
  it("accepts full numbers in the usual formats", () => {
    for (const n of ["0591234567", "059 123 4567", "059-123-4567", "+233591234567", "233591234567"]) {
      expect(validatePhoneNetworkMatch(n, "mtn").isValid).toBe(true);
    }
  });

  it("rejects numbers with missing or extra digits (provider: INVALID_BENEFICIARY)", () => {
    // The real order that failed at DataBossHub: 9 digits with a stray dash.
    for (const n of ["0591212-17", "059123456", "05912345678", "0591234567x"]) {
      const result = validatePhoneNetworkMatch(n, "mtn");
      expect(result.isValid).toBe(false);
      expect(result.error).toMatch(/has 10|digits only/);
    }
  });

  it("still rejects a number from another network", () => {
    expect(validatePhoneNetworkMatch("0201234567", "mtn").isValid).toBe(false);
  });
});

describe("normalizePhoneNumber", () => {
  it("gives providers the 0XXXXXXXXX form", () => {
    expect(normalizePhoneNumber("+233 59 123 4567")).toBe("0591234567");
    expect(normalizePhoneNumber("059-123-4567")).toBe("0591234567");
  });
});
