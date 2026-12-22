import { describe, expect, it, vi, beforeEach } from "vitest";

process.env.FRONTEND_URL = "https://jehucal.com,http://localhost:8080";

async function load() {
  vi.resetModules();
  return import("./callback-url");
}

describe("isAllowedCallbackUrl", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.FRONTEND_URL = "https://jehucal.com,http://localhost:8080";
  });

  it("accepts configured origins and root-relative paths", async () => {
    const { isAllowedCallbackUrl } = await load();
    expect(isAllowedCallbackUrl("https://jehucal.com/wallet?payment=success")).toBe(true);
    expect(isAllowedCallbackUrl("http://localhost:8080/certificates?payment=success")).toBe(true);
    expect(isAllowedCallbackUrl("/wallet?payment=success")).toBe(true);
    expect(isAllowedCallbackUrl("/")).toBe(true);
  });

  it("rejects attacker origins, scheme tricks, and garbage", async () => {
    const { isAllowedCallbackUrl } = await load();
    expect(isAllowedCallbackUrl("https://evil.co/phish")).toBe(false);
    expect(isAllowedCallbackUrl("https://jehucal.com.evil.co/x")).toBe(false);
    expect(isAllowedCallbackUrl("https://evil.co/?next=https://jehucal.com")).toBe(false);
    expect(isAllowedCallbackUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedCallbackUrl("data:text/html,hi")).toBe(false);
    expect(isAllowedCallbackUrl("//evil.co")).toBe(false);
    expect(isAllowedCallbackUrl("not-a-url")).toBe(false);
    expect(isAllowedCallbackUrl("")).toBe(false);
    expect(isAllowedCallbackUrl(undefined)).toBe(false);
    expect(isAllowedCallbackUrl(42)).toBe(false);
  });

  it("fails closed when FRONTEND_URL is unset (no absolute URLs allowed)", async () => {
    delete process.env.FRONTEND_URL;
    const { isAllowedCallbackUrl } = await load();
    expect(isAllowedCallbackUrl("/wallet?payment=success")).toBe(true);
    expect(isAllowedCallbackUrl("https://jehucal.com/wallet")).toBe(false);
    expect(isAllowedCallbackUrl("https://evil.co")).toBe(false);
  });
});

describe("siteUrl", () => {
  it("uses only the first FRONTEND_URL address, without a trailing slash", async () => {
    const { siteUrl } = await load();
    process.env.FRONTEND_URL = "https://jehucal.com/ , https://www.jehucal.com";
    expect(siteUrl()).toBe("https://jehucal.com");
  });

  it("falls back when FRONTEND_URL is unset", async () => {
    const { siteUrl } = await load();
    delete process.env.FRONTEND_URL;
    expect(siteUrl("https://api.example.com/")).toBe("https://api.example.com");
    expect(siteUrl()).toBe("");
  });
});
