import { describe, it, expect, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "test-secret";

const { mockQuery, mockClientQuery, mockClientRelease, mockPoolConnect } = vi.hoisted(() => {
  const mq = vi.fn();
  const mcq = vi.fn();
  const mcr = vi.fn();
  const mpc = vi.fn(async () => ({ query: mcq, release: mcr }));
  return { mockQuery: mq, mockClientQuery: mcq, mockClientRelease: mcr, mockPoolConnect: mpc };
});

vi.mock("../database", async () => {
  const actual = await vi.importActual<typeof import("../database")>("../database");
  return {
    ...actual,
    query: mockQuery,
    pool: { connect: mockPoolConnect },
    isDatabaseAvailable: vi.fn(() => true),
  };
});

vi.mock("../services/data-purchase", () => ({
  default: { purchaseData: vi.fn(async () => ({ success: true, provider: "mock", externalId: "MOCK-1" })) },
}));

vi.mock("../services/sms", () => ({
  default: { sendOrderConfirmation: vi.fn(async () => {}) },
}));

vi.mock("../utils/phone-validation", () => ({
  validatePhoneNetworkMatch: () => ({ isValid: true }),
}));

import { createDataOrder } from "./data-orders";
import * as db from "../database";

function mockReq(body: any, userId = "user-1") {
  return {
    body,
    headers: { authorization: `Bearer ${jwt.sign({ userId }, "test-secret")}` },
  } as any;
}
function mockRes() {
  const res: any = {};
  res.statusCode = 200;
  res.body = null;
  res.status = (code: number) => { res.statusCode = code; return res; };
  res.json = (data: any) => { res.body = data; return res; };
  return res;
}

describe("createDataOrder cooldown 5 minutes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (db.isDatabaseAvailable as any).mockReturnValue(true);
  });

  it("blocks duplicate order within 5 minutes (pre-tx check) with 5-minute message", async () => {
    // User lookup
    mockQuery.mockImplementation(async (text: string, _params: any[]) => {
      if (text.includes("FROM users WHERE id")) {
        return { rows: [{ phone: "0550000000", first_name: "Test", last_name: "User", tier: "regular", role: "agent", pricing_tier: "Tier 1", referrer_id: null }] };
      }
      if (text.includes("FROM data_packages WHERE id")) {
        return { rows: [{ id: "pkg-1", network: "mtn", size: "6GB", name: "MTN 6GB", base_price: "25.70", guest_price: "30.00" }] };
      }
      if (text.includes("SELECT id FROM orders") && text.includes("INTERVAL")) {
        // cooldown pre-tx finds existing order
        // Verify the interval is 5 minutes
        expect(text).toContain("INTERVAL '5 minutes'");
        return { rows: [{ id: "recent-order" }] };
      }
      return { rows: [] };
    });

    const req = mockReq({ userId: "user-1", packageId: "pkg-1", recipientPhone: "0240000001" });
    const res = mockRes();

    await createDataOrder(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/5 minutes/);
    // Ensure we never entered transaction (pool not used) because blocked early
    expect(mockPoolConnect).not.toHaveBeenCalled();
  });

  it("uses 5 minutes interval in locked cooldown check", async () => {
    // Arrange: pre-tx cooldown passes, but locked check blocks
    mockQuery.mockImplementation(async (text: string) => {
      if (text.includes("FROM users WHERE id")) {
        return { rows: [{ phone: "0550000000", first_name: "Test", last_name: "User", tier: "regular", role: "agent", pricing_tier: "Tier 1", referrer_id: null }] };
      }
      if (text.includes("FROM data_packages WHERE id")) {
        return { rows: [{ id: "pkg-1", network: "mtn", size: "6GB", name: "MTN 6GB", base_price: "25.70", guest_price: "30.00" }] };
      }
      if (text.includes("SELECT id FROM orders") && text.includes("INTERVAL")) {
        expect(text).toContain("INTERVAL '5 minutes'");
        return { rows: [] }; // pre-tx passes
      }
      return { rows: [] };
    });

    mockClientQuery.mockImplementation(async (text: string) => {
      if (text.includes("pg_advisory_xact_lock")) return { rows: [] };
      if (text.includes("SELECT wallet_balance")) return { rows: [{ wallet_balance: "100.00" }] };
      if (text.includes("SELECT id FROM orders") && text.includes("INTERVAL")) {
        expect(text).toContain("INTERVAL '5 minutes'");
        return { rows: [{ id: "recent-locked" }] }; // locked cooldown blocks
      }
      if (text === "BEGIN" || text === "ROLLBACK" || text === "COMMIT") return { rows: [] };
      return { rows: [] };
    });

    const req = mockReq({ userId: "user-1", packageId: "pkg-1", recipientPhone: "0240000001" });
    const res = mockRes();

    await createDataOrder(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/5 minutes/);
    expect(mockClientQuery).toHaveBeenCalledWith(expect.stringContaining("INTERVAL '5 minutes'"), expect.anything());
  });

  it("allows order after 5 minutes window (no cooldown hit)", async () => {
    // Both cooldown checks return empty → should proceed to transaction and eventually succeed
    mockQuery.mockImplementation(async (text: string) => {
      if (text.includes("FROM users WHERE id")) {
        return { rows: [{ phone: "0550000000", first_name: "Test", last_name: "User", tier: "regular", role: "agent", pricing_tier: "Tier 1", referrer_id: null }] };
      }
      if (text.includes("FROM data_packages WHERE id")) {
        return { rows: [{ id: "pkg-1", network: "mtn", size: "6GB", name: "MTN 6GB", base_price: "25.70", guest_price: "30.00" }] };
      }
      if (text.includes("SELECT id FROM orders") && text.includes("INTERVAL")) {
        expect(text).toContain("INTERVAL '5 minutes'");
        return { rows: [] };
      }
      return { rows: [] };
    });

    let orderInserted = false;
    mockClientQuery.mockImplementation(async (text: string, params?: any[]) => {
      if (text.includes("pg_advisory_xact_lock")) return { rows: [] };
      if (text.includes("SELECT wallet_balance")) return { rows: [{ wallet_balance: "100.00" }] };
      if (text.includes("SELECT id FROM orders") && text.includes("INTERVAL")) return { rows: [] };
      if (text.includes("UPDATE users SET wallet_balance")) return { rows: [] };
      if (text.includes("INSERT INTO orders")) {
        orderInserted = true;
        return { rows: [{ id: "new-order-id", created_at: new Date().toISOString() }] };
      }
      if (text.includes("INSERT INTO wallet_transactions")) return { rows: [] };
      if (text.includes("UPDATE data_packages SET total_orders")) return { rows: [] };
      if (text === "BEGIN" || text === "COMMIT" || text === "ROLLBACK") return { rows: [] };
      return { rows: [] };
    });

    const req = mockReq({ userId: "user-1", packageId: "pkg-1", recipientPhone: "0240000001" });
    const res = mockRes();

    await createDataOrder(req, res);

    // Should not be blocked by cooldown; should reach success path (may still succeed)
    expect(res.body.error || "").not.toMatch(/Please wait 5 minutes/);
    expect(orderInserted).toBe(true);
  });
});
