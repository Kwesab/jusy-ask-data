import { beforeEach, describe, expect, it, vi } from "vitest";

let rows: any[] = [];
let available = true;

vi.mock("../database", () => ({
  isDatabaseAvailable: () => available,
  query: vi.fn(async () => ({ rows })),
}));

describe("airtime provider selection", () => {
  beforeEach(() => {
    rows = [];
    available = true;
    delete process.env.AIRTIME_PROVIDER;
  });

  it("normalizes the two supported providers", async () => {
    const { normalizeAirtimeProvider, airtimeProviderLabel } = await import("./airtime-providers");
    expect(normalizeAirtimeProvider("DataSika")).toBe("datasika");
    expect(normalizeAirtimeProvider("techlink-gh")).toBe("techlink");
    expect(normalizeAirtimeProvider("something-else")).toBeNull();
    expect(airtimeProviderLabel("techlink")).toBe("Techlink GH");
  });

  it("uses the saved provider", async () => {
    rows = [{ airtime_provider: "techlink" }];
    const { getAirtimeProvider } = await import("./airtime-providers");
    await expect(getAirtimeProvider()).resolves.toBe("techlink");
  });

  it("falls back to DataSika when nothing is saved", async () => {
    const { getAirtimeProvider } = await import("./airtime-providers");
    await expect(getAirtimeProvider()).resolves.toBe("datasika");
  });

  it("uses the environment fallback when the database is unavailable", async () => {
    available = false;
    process.env.AIRTIME_PROVIDER = "techlink";
    const { getAirtimeProvider } = await import("./airtime-providers");
    await expect(getAirtimeProvider()).resolves.toBe("techlink");
  });
});
