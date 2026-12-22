import { describe, expect, it, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "test-secret";

const ledgerRows: any[] = [];
let usersRow: any = {};
let withdrawals: any[] = [];

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  query: vi.fn(async (text: string, params?: any[]) => {
    const t = text.replace(/\s+/g, " ").trim();
    if (t.includes("COUNT(*)") && t.includes("FROM users WHERE referrer_id")) {
      return { rows: [{ count: "3" }] };
    }
    if (t.includes("SELECT commission_balance, referral_code, role, pricing_tier")) {
      return { rows: usersRow ? [usersRow] : [] };
    }
    if (t.includes("FROM wallet_transactions") && t.includes("SUM(amount)")) {
      const total = ledgerRows.reduce((s, r) => s + Number(r.amount), 0);
      return { rows: [{ total: String(total), count: String(ledgerRows.length) }] };
    }
    if (t.includes("FROM withdrawal_requests")) {
      const total = withdrawals
        .filter((w) => ["pending", "processing", "approved", "completed"].includes(w.status))
        .reduce((s, w) => s + Number(w.amount), 0);
      return { rows: [{ total: String(total) }] };
    }
    return { rows: [] };
  }),
}));

vi.mock("../utils/admin-auth", () => ({
  checkSelfOrAdmin: async () => ({ ok: true, userId: "u1", isAdmin: false }),
}));

function mockReq(userId = "u1") {
  return {
    headers: { authorization: `Bearer ${jwt.sign({ userId }, "test-secret")}` },
    params: { userId },
  } as any;
}
function mockRes() {
  const res: any = { statusCode: 200 };
  res.status = (c: number) => { res.statusCode = c; return res; };
  res.json = (b: any) => { res.body = b; return res; };
  return res;
}

describe("getReferralStats lifetime earnings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ledgerRows.length = 0;
    withdrawals = [];
    usersRow = { commission_balance: "300", referral_code: "BTN123", role: "agent", pricing_tier: "Tier 1" };
  });

  it("reports the ledger sum, not balance + withdrawals", async () => {
    // Agent earned 1,227.20 of commissions (the ledger), and has already had
    // 927.20 escrowed/paid out — so only 300 is withdrawable.
    ledgerRows.push({ amount: 620.00 }, { amount: 607.20 });
    withdrawals.push({ amount: 500, status: "completed" }, { amount: 427.20, status: "processing" });

    const { getReferralStats } = await import("./referral");
    const res = mockRes();
    await getReferralStats(mockReq(), res);

    expect(res.body.success).toBe(true);
    expect(res.body.data.totalCommission).toBe(1227.2);
    expect(res.body.data.currentCommissionBalance).toBe(300);
    expect(res.body.data.directReferrals).toBe(3);
    // The old formula would have returned 300 + 927.20 = 1227.20 only by
    // coincidence; with a refunded failed transfer it over-reports. Ledger is truth.
  });

  it("ignores withdrawal history entirely when computing lifetime", async () => {
    ledgerRows.push({ amount: 100 });
    withdrawals.push({ amount: 900, status: "completed" });

    const { getReferralStats } = await import("./referral");
    const res = mockRes();
    await getReferralStats(mockReq(), res);

    expect(res.body.data.totalCommission).toBe(100);
  });
});
