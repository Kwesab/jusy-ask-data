import { beforeAll, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { ReactElement } from "react";
import { ThemeProvider } from "@/contexts/ThemeContext";
import Orders from "@/pages/Orders";

/**
 * Render smoke test for the orders screen (first paint only).
 *
 * Node only (no jsdom): effects — and therefore the API calls — do not run, but
 * a broken import, a bad prop or a crashed map would still show up.
 */

beforeAll(() => {
  const storage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };
  (globalThis as any).localStorage = storage;
  (globalThis as any).matchMedia = () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  });
});

const renderText = (node: ReactElement) =>
  renderToString(
    <MemoryRouter>
      <ThemeProvider>{node}</ThemeProvider>
    </MemoryRouter>,
  ).replace(/<!--\s*-->/g, "");

describe("orders", () => {
  it("renders the order history heading", () => {
    const html = renderText(<Orders />);
    expect(html).toContain("Order");
    expect(html).toContain("Orders");
  });

  it("shows money in the standard GHS form, never a bare float", () => {
    const html = renderText(<Orders />);
    expect(html).toContain("GHS 0.00");
    expect(html).not.toContain("0.00 GHS");
  });
});
