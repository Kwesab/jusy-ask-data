import { beforeAll, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { ReactElement } from "react";
import Login from "@/pages/Login";
import Signup from "@/pages/Signup";

/**
 * Render smoke test for the sign-in and sign-up pages.
 *
 * Runs in Node (no jsdom), so only the first paint is checked — effects and
 * API calls never run. A broken import or a bad prop still shows up here.
 */

beforeAll(() => {
  (globalThis as any).localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };
});

const renderText = (node: ReactElement, path = "/") =>
  renderToString(<MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>).replace(
    /<!--\s*-->/g,
    "",
  );

describe("sign in", () => {
  it("renders the form with recovery and sign-up paths", () => {
    const html = renderText(<Login />, "/login");
    expect(html).toContain("Welcome back");
    expect(html).toContain("Phone number");
    expect(html).toContain("current-password"); // password managers can fill it
    expect(html).toContain("Forgot password?");
    expect(html).toContain("Sign up for an account");
    expect(html).toContain("All services");
  });

  it("prefills the phone number from the link", () => {
    const html = renderText(<Login />, "/login?phone=0241234567");
    expect(html).toContain('value="024 123 4567"');
  });
});

describe("sign up", () => {
  it("renders the form, the approval note and the WhatsApp option", () => {
    const html = renderText(<Signup />, "/signup");
    expect(html).toContain("Create your account");
    expect(html).toContain("approved by the administrator");
    expect(html).toContain("WhatsApp number");
    expect(html).toContain("Same as my phone number");
    expect(html).toContain("Selling to others?");
    expect(html).toContain("Privacy Policy");
  });

  it("shows the referral note when invited by an agent", () => {
    const html = renderText(<Signup />, "/signup?ref=AGENT42");
    expect(html).toContain("AGENT42");
  });
});
