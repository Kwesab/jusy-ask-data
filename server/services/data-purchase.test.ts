import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockDbhCreate } = vi.hoisted(() => ({
  mockDbhCreate: vi.fn(),
}));

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  // These tests cover DataBossHub as the main provider.
  query: vi.fn(async () => ({ rows: [{ main_data_provider: "databosshub" }] })),
  pool: { connect: async () => { throw new Error("no pool in routing tests"); } },
}));

vi.mock("./databosshub-api", () => ({
  default: { createOrder: mockDbhCreate },
}));

vi.mock("./xraygh-api", () => ({
  default: {
    mapNetworkToXrayGH: (n: string) => {
      const u = n.toUpperCase();
      if (u === "TELECEL") return "TELECEL";
      if (u.includes("ISHARE") || u === "AT" || u === "AT-ISHARE") return "ISHARE";
      if (u.includes("BIGTIME") || u === "AT-BIGTIME") return "BIGTIME";
      return null;
    },
    convertPackageSizeToMB: (s: string) => s,
    // XrayGH is retired for fulfilment: any purchase-path call is a bug.
    initiateTransaction: (...args: unknown[]) => {
      throw new Error(`XrayGH must never fulfil orders (called with ${JSON.stringify(args).slice(0, 80)})`);
    },
    getTransactionHistory: vi.fn(),
  },
}));

vi.mock("./bisdel-gh-api", () => ({
  default: { createOrder: vi.fn(), getOrderStatus: vi.fn() },
}));

function req(network: string, size: string) {
  return {
    network,
    phoneNumber: "0201234567",
    packageSize: size,
    reference: `ORD-${network}-${size}`,
  };
}

describe("data-purchase non-MTN routing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("routes Telecel with a matching plan to DataBossHub", async () => {
    mockDbhCreate.mockResolvedValueOnce({
      status: "success",
      reference: "ORD-telecel-10GB",
      order_id: "1",
    });
    const svc = (await import("./data-purchase")).default;

    const res = await svc.purchaseData(req("telecel", "10GB"));

    expect(res.success).toBe(true);
    expect(res.provider).toBe("databosshub");
    expect(mockDbhCreate).toHaveBeenCalledWith("0201234567", "10GB", "ORD-telecel-10GB", "telecel");
  });

  it("routes AirtelTigo iShare to DataBossHub", async () => {
    mockDbhCreate.mockResolvedValueOnce({ status: "success", reference: "X", order_id: "2" });
    const svc = (await import("./data-purchase")).default;

    const res = await svc.purchaseData(req("at-ishare", "5GB"));

    expect(res.success).toBe(true);
    expect(res.provider).toBe("databosshub");
    expect(mockDbhCreate).toHaveBeenCalledWith("0201234567", "5GB", "ORD-at-ishare-5GB", "airteltigo");
  });

  it("fails loudly when DataBossHub has no matching plan (small Telecel — no fallback)", async () => {
    mockDbhCreate.mockRejectedValueOnce(
      new Error('DataBossHub has no Telecel plan for "1GB" (available Telecel plans: [10 GB])')
    );
    const svc = (await import("./data-purchase")).default;

    const res = await svc.purchaseData(req("telecel", "1GB"));

    expect(res.success).toBe(false);
    expect(res.provider).toBe("databosshub");
    expect(res.message).toMatch(/no Telecel plan/);
  });

  it("never falls back on placement errors (no double-send risk)", async () => {
    mockDbhCreate.mockRejectedValueOnce(new Error("DataBossHub order failed: timeout"));
    const svc = (await import("./data-purchase")).default;

    const res = await svc.purchaseData(req("telecel", "10GB"));

    expect(res.success).toBe(false);
    expect(res.provider).toBe("databosshub");
  });

  it("fulfils BIGTIME as Airteltigo via DataBossHub (no dedicated product)", async () => {
    mockDbhCreate.mockResolvedValueOnce({ status: "success", reference: "X", order_id: "3" });
    const svc = (await import("./data-purchase")).default;

    const res = await svc.purchaseData(req("at-bigtime", "5GB"));

    expect(res.success).toBe(true);
    expect(res.provider).toBe("databosshub");
    expect(mockDbhCreate).toHaveBeenCalledWith("0201234567", "5GB", "ORD-at-bigtime-5GB", "airteltigo");
  });
});
