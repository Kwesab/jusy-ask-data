import { describe, expect, it } from "vitest";
import { isFullGhanaPhone, normalizeGhanaPhone, phoneNumberProblem } from "./phone";

describe("shared phone rule (forms and server)", () => {
  it("accepts full numbers however they're typed", () => {
    for (const n of ["0591234567", "059 123 4567", "059-123-4567", "+233591234567", "233 59 123 4567"]) {
      expect(isFullGhanaPhone(n)).toBe(true);
    }
  });

  it("blocks the number that reached DataBossHub, and other typos", () => {
    expect(phoneNumberProblem("0591212-17")).toMatch(/9 digits/);
    expect(phoneNumberProblem("05912345678")).toMatch(/11 digits/);
    expect(phoneNumberProblem("059123456O")).toMatch(/digits only/);
    expect(phoneNumberProblem("  ")).toMatch(/Enter the phone number/);
    expect(phoneNumberProblem("123")).toMatch(/3 digits/);
    expect(phoneNumberProblem("5912345678")).toMatch(/starts with 0/);
  });

  it("normalises to what providers expect", () => {
    expect(normalizeGhanaPhone("+233 59-123 4567")).toBe("0591234567");
  });
});
