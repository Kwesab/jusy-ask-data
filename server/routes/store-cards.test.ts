import { describe, expect, it, vi } from "vitest";

vi.mock("../database", () => ({ query: vi.fn(), isDatabaseAvailable: () => true }));

import { parseStoreCardInput } from "./store-cards";

const base = {
  title: "SIM registration",
  description: "Register your SIM with us.",
  ctaLabel: "Click to apply",
  ctaHref: "/store/services",
};

describe("parseStoreCardInput", () => {
  it("accepts a site page or a web link", () => {
    expect(parseStoreCardInput(base).problem).toBeNull();
    expect(parseStoreCardInput({ ...base, ctaHref: "https://wa.me/233241234567" }).problem).toBeNull();
  });

  it("refuses links that could run script or leave by //", () => {
    for (const ctaHref of ["javascript:alert(1)", "//evil.com", "store/afa", "data:text/html,hi"]) {
      expect(parseStoreCardInput({ ...base, ctaHref }).problem).toMatch(/website address/);
    }
  });

  it("asks for each missing field in plain words", () => {
    expect(parseStoreCardInput({ ...base, title: " " }).problem).toBe("Add a title.");
    expect(parseStoreCardInput({ ...base, description: "" }).problem).toBe("Add a description.");
    expect(parseStoreCardInput({ ...base, ctaLabel: "" }).problem).toBe("Add the button text.");
  });

  it("keeps, sets or removes the image", () => {
    expect(parseStoreCardInput(base).card?.image).toBeUndefined();
    expect(parseStoreCardInput({ ...base, image: null }).card?.image).toBeNull();
    expect(parseStoreCardInput({ ...base, image: "data:image/png;base64,AAAA" }).card?.image).toBe("data:image/png;base64,AAAA");
    expect(parseStoreCardInput({ ...base, image: "data:image/svg+xml;base64,AAAA" }).problem).toMatch(/PNG, JPG or WEBP/);
  });

  it("defaults to shown with the no-account badge", () => {
    expect(parseStoreCardInput(base).card).toMatchObject({ noAccount: true, isVisible: true });
    expect(parseStoreCardInput({ ...base, isVisible: false }).card?.isVisible).toBe(false);
  });
});
