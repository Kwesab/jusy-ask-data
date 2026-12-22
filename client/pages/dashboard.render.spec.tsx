import { beforeAll, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { ReactElement } from "react";
import { ThemeProvider } from "@/contexts/ThemeContext";
import Dashboard from "@/pages/Dashboard";

/**
 * Render smoke test for the customer dashboard.
 *
 * Runs in Node (no jsdom), so this only checks the first paint — effects (and
 * therefore the API calls) never run. A broken import, a bad prop or a failed
 * `map` would still show up here, which is the point.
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

describe("customer dashboard", () => {
  it("renders the sections a customer lands on", () => {
    const html = renderText(<Dashboard />);
    expect(html).toContain("Quick actions");
    expect(html).toContain("Recent orders");
  });

  it("offers the quick actions in plain wording", () => {
    const html = renderText(<Dashboard />);
    expect(html).toContain("Buy Data");
    expect(html).toContain("Top Up Wallet");
    expect(html).toContain("Certificates");
    expect(html).toContain("Passport");
  });

  it("shows money in the standard GHS form, never a bare float", () => {
    const html = renderText(<Dashboard />);
    expect(html).toContain("GHS 0.00");
    expect(html).not.toContain("0.00 GHS");
  });
});
