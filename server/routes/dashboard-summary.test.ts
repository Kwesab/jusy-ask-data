import { describe, expect, it, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "test-secret";

let role = "agent";
const seen: { text: string; params?: any[] }[] = [];

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  query: vi.fn(async (text: string, params?: any[]) => {
    seen.push({ text, params });
    if (text.includes("MIN(created_at)")) return { rows: [{ first_at: new Date().toISOString() }] };
    if (text.includes("created_at >= $2") && text.includes("FROM orders")) {
      return { rows: [{ total: "30.00", count: 2 }] };
    }
    if (text.includes("description ILIKE '%refund%'")) return { rows: [{ total: "5.00" }] };
    if (text.includes("created_at >= $2")) return { rows: [{ total: "20.00" }] };
    if (text.includes("SELECT role FROM users")) return { rows: [{ role }] };
    if (text.includes("FILTER (WHERE status = 'completed')")) {
      return { rows: [{ completed: 3, pending: 1, all: 4 }] };
    }
    if (text.includes("FROM orders WHERE user_id = $1 AND status = 'completed'")) {
      return { rows: [{ total: "120.00" }] };
    }
    return { rows: [{ total: "50.00", count: 2 }] };
  }),
}));

import { getMyDashboardSummary, averageDailySales } from "./summaries";

function mockRes() {
  const res: any = {};
  res.status = vi.fn(() => res);
  res.json = vi.fn(() => res);
  return res;
}

const req = () =>
  ({
    headers: { authorization: `Bearer ${jwt.sign({ userId: "u1" }, "test-secret")}` },
  }) as any;

const body = (res: any) => res.json.mock.calls[0][0];

beforeEach(() => {
  role = "agent";
  seen.length = 0;
});

describe("my dashboard summary", () => {
  it("gives agents today's sales, top-ups, refunds and an average", async () => {
    const res = mockRes();
    await getMyDashboardSummary(req(), res);

    const data = body(res).data;
    expect(data.totalSpent).toBe(120);
    expect(data.totalDeposited).toBe(50);
    expect(data.role).toBe("agent");
    expect(data.agent).toEqual({
      todaySales: 30,
      todaySalesCount: 2,
      todayTopups: 20,
      refundsToday: 5,
      // First sale today: 120 ÷ 1 day.
      averageDailySales: 120,
    });
  });

  it("counts only completed funding as a top-up", async () => {
    await getMyDashboardSummary(req(), mockRes());
    const topup = seen.find((q) => q.text.includes("created_at >= $2") && q.text.includes("wallet_transactions") && !q.text.includes("refund"));
    expect(topup?.text).toContain("status = 'completed'");
    expect(topup?.text).toContain("Paystack top-up");
  });

  it("does not compute seller figures for a customer", async () => {
    role = "customer";
    const res = mockRes();
    await getMyDashboardSummary(req(), res);

    expect(body(res).data.agent).toBeNull();
    expect(seen.some((q) => q.text.includes("MIN(created_at)"))).toBe(false);
    expect(seen.some((q) => q.text.includes("description ILIKE '%refund%'"))).toBe(false);
  });

  it("averages over days since the first sale, never below one day", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    expect(averageDailySales(100, "2026-12-01T08:00:00Z", now)).toBe(10); // 10 days
    expect(averageDailySales(100, "2026-12-10T08:00:00Z", now)).toBe(100); // today = day 1
    expect(averageDailySales(100, null, now)).toBe(0);
    expect(averageDailySales(0, "2026-12-01T08:00:00Z", now)).toBe(0);
    expect(averageDailySales(100, "not a date", now)).toBe(0);
  });
});
