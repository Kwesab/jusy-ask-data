import { describe, expect, it } from "vitest";
import { MTN_CHECK_MAX, parseMtnCheckInput } from "./mtn-check";

describe("parseMtnCheckInput", () => {
  it("splits lines and commas, normalises and drops repeats", () => {
    expect(parseMtnCheckInput("0241234567\n+233 55 123 4567, 0241234567")).toEqual({
      phones: ["0241234567", "0551234567"],
      problem: null,
    });
  });

  it("accepts an array", () => {
    expect(parseMtnCheckInput(["0591234567"]).phones).toEqual(["0591234567"]);
  });

  it("rejects empty input", () => {
    expect(parseMtnCheckInput("  \n ").problem).toMatch(/at least one/);
  });

  it("rejects numbers on other networks", () => {
    expect(parseMtnCheckInput("0201234567").problem).toMatch(/not an MTN number/);
  });

  it("rejects short numbers with the reason", () => {
    expect(parseMtnCheckInput("024123").problem).toMatch(/^024123: That's 6 digits/);
  });

  it("caps how many can be checked at once", () => {
    const many = Array.from({ length: MTN_CHECK_MAX + 1 }, (_, i) => `02412345${String(i).padStart(2, "0")}`);
    expect(parseMtnCheckInput(many.join("\n")).problem).toMatch(/up to/);
  });
});
