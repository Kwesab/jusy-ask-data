import { beforeAll, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { ReactElement } from "react";
import { ThemeProvider } from "@/contexts/ThemeContext";
import WalletPage from "@/pages/Wallet";

/**
 * Render smoke test for the wallet screen.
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

describe("wallet", () => {
  it("renders the balance and the transaction area", () => {
    const html = renderText(<WalletPage />);
    expect(html).toContain("Wallet");
    expect(html).toContain("Wallet balance");
    expect(html).toContain("Transactions");
  });

  it("shows money in the standard GHS form, never a bare float", () => {
    const html = renderText(<WalletPage />);
    expect(html).toContain("GHS 0.00");
    expect(html).not.toContain("0.00 GHS");
  });
});
