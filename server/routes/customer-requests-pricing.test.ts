import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  query: vi.fn(async (text: string) => {
    if (text.includes("FROM users WHERE id") && text.includes("role IN")) {
      return {
        rows: [{ id: "agent1", role: "agent", referrer_id: null, first_name: "K", last_name: "A", username: "kwame" }],
      };
    }
    if (text.includes("FROM data_packages WHERE id")) {
      return { rows: [{ id: "pkg1", base_price: "20" }] };
    }
    if (text.includes("FROM agent_package_prices")) {
      return { rows: [{ guest_price: "25" }] };
    }
    return { rows: [] };
  }),
  pool: {
    connect: async () => ({
      query: vi.fn(async (text: string) => {
        if (text === "BEGIN" || text === "COMMIT" || text === "ROLLBACK") return { rows: [] };
        if (text.includes("pg_advisory_xact_lock")) return { rows: [] };
        if (text.includes("COUNT(*)")) return { rows: [{ count: "0", oldest: null }] };
        return { rows: [] };
      }),
      release: () => {},
    }),
  },
}));

vi.mock("../services/paystack", () => ({
  initializeTransaction: vi.fn(async () => ({
    status: true,
    data: { authorization_url: "https://pay.test/checkout", reference: "CUST_REQ_x" },
  })),
  verifyTransaction: vi.fn(),
  pesewasToGHS: (p: number) => p / 100,
}));

function mockRes() {
  const res: any = { statusCode: 200 };
  res.status = (code: number) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body: any) => {
    res.body = body;
    return res;
  };
  return res;
}

function initBody(amount: number) {
  return {
    headers: {},
    get: () => "http://localhost",
    protocol: "http",
    ip: "127.0.0.1",
    body: {
      agentId: "agent1",
      packageId: "pkg1",
      phoneNumber: "0241234567",
      network: "mtn",
      packageName: "MTN 5GB",
      packageSize: "5GB",
      amount,
    },
  } as any;
}

describe("initializePaystackCustomerRequest price enforcement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("accepts the configured guest price", async () => {
    const mod = await import("./customer-requests");
    const res = mockRes();
    await mod.initializePaystackCustomerRequest(initBody(25), res);

    expect(res.body.success).toBe(true);
    expect(res.body.data.authorization_url).toBe("https://pay.test/checkout");
  });

  it("rejects a tampered amount that does not match the configured guest price", async () => {
    const mod = await import("./customer-requests");
    const res = mockRes();
    await mod.initializePaystackCustomerRequest(initBody(30), res);

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/Price mismatch.*25\.00/);
  });
});
