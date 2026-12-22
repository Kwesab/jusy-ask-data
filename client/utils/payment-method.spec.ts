import { describe, expect, it } from "vitest";
import { defaultPayByCard } from "./payment-method";

/**
 * Pins the bug that made a logged-in buyer pay as a guest: the wizards set the
 * default in an effect, so the first paint (user still null, because the parent
 * loads it from localStorage in its own effect) latched "card" on and the
 * wallet option was never offered again.
 */
describe("defaultPayByCard", () => {
  it("defaults to wallet for a signed-in account", () => {
    expect(defaultPayByCard({ id: "u1" })).toBe(false);
  });

  it("defaults to card for a guest with no account", () => {
    expect(defaultPayByCard(null)).toBe(true);
    expect(defaultPayByCard(undefined)).toBe(true);
    expect(defaultPayByCard({})).toBe(true);
  });
});
