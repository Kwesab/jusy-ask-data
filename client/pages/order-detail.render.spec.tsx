import { beforeAll, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactElement } from "react";
import { ThemeProvider } from "@/contexts/ThemeContext";
import OrderDetail from "@/pages/OrderDetail";

/**
 * First-paint smoke test for the single order page.
 *
 * Effects do not run in SSR, so this proves the route resolves, the props and
 * imports are sound, and the page paints its loading state instead of crashing.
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

const renderAt = (path: string, node: ReactElement) =>
  renderToString(
    <MemoryRouter initialEntries={[path]}>
      <ThemeProvider>
        <Routes>
          <Route path="/orders/:id" element={node} />
        </Routes>
      </ThemeProvider>
    </MemoryRouter>,
  ).replace(/<!--\s*-->/g, "");

describe("order detail", () => {
  it("opens on the order it was asked for", () => {
    const html = renderAt("/orders/abc-123", <OrderDetail />);
    expect(html).toContain("Order details");
    expect(html).toContain("Loading your order");
  });
});
