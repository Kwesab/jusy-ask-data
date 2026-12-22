import { describe, expect, it, vi, beforeEach } from "vitest";

const ledger: any[] = [];

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  query: vi.fn(async (text: string, params?: any[]) => {
    if (text.includes("FROM orders o") && text.includes("NOT EXISTS")) {
      // Mirror the NOT EXISTS candidate filter using the fake ledger.
      return { rows: [{ id: "o1" }, { id: "o2" }].filter((r) => !ledger.some((l) => l.order_id === r.id)) };
    }
    if (text.includes("SELECT status, is_refunded FROM orders")) {
      return { rows: [{ status: "completed", is_refunded: false }] };
    }
    if (text.includes("reconcile_verify")) {
      const id = params?.[0];
      return { rows: ledger.filter((r) => r.order_id === id).map(() => ({})) };
    }
    if (text.includes("LEFT JOIN data_packages")) {
      const id = params?.[0];
      if (id === "o1") {
        return {
          rows: [
            {
              user_id: "buyer1",
              package_id: "p1",
              amount: "10",
              package_name: "MTN 1GB",
              phone_number: "0241000000",
              payment_method: null,
              base_price: "8",
            },
          ],
        };
      }
      return {
        rows: [
          {
            user_id: "buyer2",
            package_id: "p1",
            amount: "10",
            package_name: "MTN 1GB",
            phone_number: "0242000000",
            payment_method: null,
            base_price: "10",
          },
        ],
      };
    }
    if (text.includes("SELECT role, referrer_id FROM users")) {
      if (params?.[0] === "buyer1") {
        return { rows: [{ role: "sub-agent", referrer_id: "ref1" }] };
      }
      return { rows: [{ role: "customer", referrer_id: null }] };
    }
    if (text.includes("FROM agent_package_prices")) {
      return { rows: [{ sub_agent_price: "9" }] };
    }
    if (text.includes("SELECT commission_balance FROM users")) {
      return { rows: [{ commission_balance: "0" }] };
    }
    if (text.includes("FROM wallet_transactions") && text.includes("order_id")) {
      const id = params?.[0];
      return { rows: ledger.filter((r) => r.order_id === id) };
    }
    return { rows: [] };
  }),
  pool: {
    connect: async () => ({
      query: vi.fn(async (text: string, params?: any[]) => {
        if (text === "BEGIN" || text === "COMMIT" || text === "ROLLBACK") return { rows: [] };
        if (text.includes("pg_advisory_xact_lock")) return { rows: [] };
        if (text.includes("FROM wallet_transactions") && text.includes("order_id")) {
          const id = params?.[0];
          return { rows: ledger.filter((r) => r.order_id === id) };
        }
        if (text.includes("SELECT commission_balance FROM users")) {
          return { rows: [{ commission_balance: "0" }] };
        }
        // Commission is added in the database: UPDATE ... + $1 RETURNING id.
        if (text.includes("UPDATE users SET commission_balance")) {
          return { rows: [{ id: params?.[1] }] };
        }
        if (text.includes("INSERT INTO wallet_transactions")) {
          ledger.push({ order_id: params?.[3], description: params?.[2] });
          return { rows: [] };
        }
        if (text.includes("LEFT JOIN data_packages")) {
          const id = params?.[0];
          if (id === "o1") {
            return {
              rows: [
                {
                  user_id: "buyer1",
                  package_id: "p1",
                  amount: "10",
                  package_name: "MTN 1GB",
                  phone_number: "0241000000",
                  payment_method: null,
                  base_price: "8",
                },
              ],
            };
          }
          return { rows: [] };
        }
        if (text.includes("SELECT role, referrer_id FROM users")) {
          if (params?.[0] === "buyer1") {
            return { rows: [{ role: "sub-agent", referrer_id: "ref1" }] };
          }
          return { rows: [{ role: "customer", referrer_id: null }] };
        }
        if (text.includes("FROM agent_package_prices")) {
          return { rows: [{ sub_agent_price: "9" }] };
        }
        return { rows: [] };
      }),
      release: () => {},
    }),
  },
}));

vi.mock("../utils/admin-auth", () => ({
  checkAdminAuth: vi.fn(async () => ({ ok: true, adminId: "admin1" })),
}));

import { reconcileCommissions } from "./data-orders";
import { checkAdminAuth } from "../utils/admin-auth";

function mockRes() {
  const res: any = { statusCode: 200, body: null };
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

describe("reconcileCommissions", () => {
  beforeEach(() => {
    ledger.length = 0;
    vi.mocked(checkAdminAuth).mockResolvedValue({ ok: true, adminId: "admin1" });
  });

  it("rejects non-admins", async () => {
    vi.mocked(checkAdminAuth).mockResolvedValueOnce({
      ok: false,
      status: 403,
      error: "Admin access required",
    });
    const res = mockRes();
    await reconcileCommissions({ params: {}, body: {}, headers: {} } as any, res);
    expect(res.statusCode).toBe(403);
    expect(res.body.success).toBe(false);
  });

  it("pays missing commissions once and reports honestly", async () => {
    const res = mockRes();
    await reconcileCommissions(
      { params: {}, body: { days: 7, limit: 200 }, headers: {} } as any,
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.checked).toBe(2);
    // o1: sub-agent direct purchase, referrer owed 10 - 8 = 2
    expect(res.body.data.credited).toBe(1);
    expect(res.body.data.creditedOrderIds).toEqual(["o1"]);
    expect(res.body.data.stillMissingIds).toEqual(["o2"]);

    // Second run finds nothing to do (idempotent)
    const res2 = mockRes();
    await reconcileCommissions(
      { params: {}, body: { days: 7, limit: 200 }, headers: {} } as any,
      res2,
    );
    expect(res2.body.data.checked).toBe(1);
    expect(res2.body.data.credited).toBe(0);
  });
});
