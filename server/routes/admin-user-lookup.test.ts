import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";

// ── Hoisted mocks ──────────────────────────────────────────────────────────
const { mockQuery, mockPoolConnect, mockIsAvailable, mockJwtVerify } = vi.hoisted(() => {
  const mq = vi.fn();
  const mpc = vi.fn(async () => ({
    query: vi.fn(async () => ({ rows: [] })),
    release: vi.fn(),
  }));
  const mjw = vi.fn(() => ({ userId: "admin-1" }));
  return { mockQuery: mq, mockPoolConnect: mpc, mockIsAvailable: vi.fn(() => true), mockJwtVerify: mjw };
});

vi.mock("../database", async () => {
  const actual = await vi.importActual<typeof import("../database")>("../database");
  return {
    ...actual,
    query: mockQuery,
    pool: { connect: mockPoolConnect },
    isDatabaseAvailable: mockIsAvailable,
  };
});

vi.mock("../utils/rate-limiter", () => ({
  checkRateLimit: vi.fn(() => ({ allowed: true, retryAfterMs: 0 })),
  checkRateLimitDb: vi.fn(async () => ({ allowed: true, retryAfterMs: 0 })),
}));

vi.mock("jsonwebtoken", async () => {
  const actual: any = await vi.importActual<typeof import("jsonwebtoken")>("jsonwebtoken");
  return { ...actual, default: { ...(actual.default || {}), verify: mockJwtVerify }, verify: mockJwtVerify };
});

import { suggestUsers, supportView, walletAdjust, freezeUser, getAuditLogs } from "./admin-user-lookup";

function mockReq(overrides: Partial<Request> = {}): Request {
  return {
    headers: { authorization: "Bearer admin.token.here" },
    query: {},
    body: {},
    params: {},
    socket: { remoteAddress: "127.0.0.1" } as any,
    ip: "127.0.0.1",
    ...overrides,
  } as unknown as Request;
}
function mockRes() {
  const res: any = {};
  res.statusCode = 200;
  res.body = null;
  res.status = (code: number) => { res.statusCode = code; return res; };
  res.json = (data: any) => { res.body = data; return res; };
  return res as Response & { statusCode: number; body: any };
}

describe("Admin user lookup — security", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsAvailable.mockReturnValue(true);
    mockJwtVerify.mockReturnValue({ userId: "admin-1" } as any);
    // Default: admin user lookup succeeds
    mockQuery.mockImplementation(async (text: string) => {
      if (text.includes("FROM users WHERE id")) {
        return { rows: [{ id: "admin-1", role: "admin", is_active: true }] } as any;
      }
      return { rows: [] } as any;
    });
  });

  it("supportView: rejects unauthenticated", async () => {
    const req = mockReq({ headers: {} as any });
    const res = mockRes();
    await supportView(req, res);
    expect(res.statusCode).toBe(401);
  });

  it("supportView: rejects non-admin", async () => {
    mockQuery.mockImplementation(async (text: string) => {
      if (text.includes("FROM users WHERE id")) return { rows: [{ id: "other", role: "customer", is_active: true }] } as any;
      return { rows: [] } as any;
    });
    const req = mockReq();
    const res = mockRes();
    await supportView(req, res);
    expect(res.statusCode).toBe(403);
  });

  it("supportView: requires query length >=3", async () => {
    const req = mockReq({ query: { query: "ab" } as any });
    const res = mockRes();
    await supportView(req, res);
    expect(res.statusCode).toBe(400);
  });

  it("supportView: never leaks password_hash (read-only mirror)", async () => {
    mockQuery.mockImplementation(async (text: string, params?: any[]) => {
      if (text.includes("SELECT id, role, is_active FROM users WHERE id")) return { rows: [{ id: "admin-1", role: "admin", is_active: true }] } as any;
      if (text.includes("FROM users WHERE phone ILIKE")) return { rows: [{ id: "user-1", phone: "0550000001", first_name: "Kwame", last_name: "Test", wallet_balance: "10.00", commission_balance: "5.00", is_active: true, role: "customer", created_at: new Date().toISOString() }] } as any;
      if (text.includes("FROM users WHERE phone")) return { rows: [{ id: "user-1", phone: "0550000001", first_name: "Kwame", last_name: "Test", wallet_balance: "10.00", commission_balance: "5.00", is_active: true, role: "customer", created_at: new Date().toISOString() }] } as any;
      if (text.includes("FROM orders")) return { rows: [] } as any;
      if (text.includes("FROM wallet_transactions")) return { rows: [] } as any;
      if (text.includes("FROM verification_logs")) return { rows: [] } as any;
      if (text.includes("FROM sessions")) return { rows: [] } as any;
      if (text.includes("information_schema")) return { rows: [] } as any;
      if (text.includes("INSERT INTO admin_audit_logs")) return { rows: [] } as any;
      return { rows: [] } as any;
    });
    const req = mockReq({ query: { query: "0550000001" } as any });
    const res = mockRes();
    await supportView(req, res);
    expect(res.statusCode).toBe(200);
    const user = (res.body as any).data.user;
    expect(user).not.toHaveProperty("password_hash");
    expect(user).not.toHaveProperty("password");
  });

  it("supportView: passes userId to verification_logs and skips incompatible sessions table", async () => {
    const calls: { text: string; params?: any[] }[] = [];
    mockQuery.mockImplementation(async (text: string, params?: any[]) => {
      calls.push({ text, params });
      if (text.includes("SELECT id, role, is_active FROM users WHERE id")) return { rows: [{ id: "admin-1", role: "admin", is_active: true }] } as any;
      if (text.includes("FROM users WHERE phone ILIKE")) return { rows: [{ id: "user-1", phone: "0550000001", first_name: "Kwame", last_name: "Test", username: null, role: "customer", tier: null, pricing_tier: null, wallet_balance: "10.00", commission_balance: "5.00", is_active: true, frozen_reason: null, frozen_at: null, created_at: new Date().toISOString() }] } as any;
      // External session store schema (sid/sess/expire) — no user_id column
      if (text.includes("information_schema")) return { rows: [{ column_name: "sid" }, { column_name: "sess" }, { column_name: "expire" }] } as any;
      return { rows: [] } as any;
    });
    const req = mockReq({ query: { query: "0550000001" } as any });
    const res = mockRes();
    await supportView(req, res);
    expect(res.statusCode).toBe(200);
    // verification_logs query must receive the userId param (was missing → "there is no parameter $1")
    const vl = calls.find((c) => c.text.includes("FROM verification_logs"));
    expect(vl?.params).toEqual(["user-1"]);
    // sessions query must be skipped entirely when table lacks user_id (was → "column user_id does not exist")
    expect(calls.find((c) => c.text.includes("FROM sessions"))).toBeUndefined();
    expect((res.body as any).data.recentSessions).toEqual([]);
  });

  it("supportView: queries sessions with userId when the table is compatible", async () => {
    const calls: { text: string; params?: any[] }[] = [];
    mockQuery.mockImplementation(async (text: string, params?: any[]) => {
      calls.push({ text, params });
      if (text.includes("SELECT id, role, is_active FROM users WHERE id")) return { rows: [{ id: "admin-1", role: "admin", is_active: true }] } as any;
      if (text.includes("FROM users WHERE phone ILIKE")) return { rows: [{ id: "user-1", phone: "0550000001", first_name: "Kwame", last_name: "Test", username: null, role: "customer", tier: null, pricing_tier: null, wallet_balance: "10.00", commission_balance: "5.00", is_active: true, frozen_reason: null, frozen_at: null, created_at: new Date().toISOString() }] } as any;
      if (text.includes("information_schema")) return { rows: [{ column_name: "user_id" }, { column_name: "id" }, { column_name: "created_at" }, { column_name: "expires_at" }] } as any;
      if (text.includes("FROM sessions")) return { rows: [{ id: "s1", created_at: new Date().toISOString(), expires_at: new Date().toISOString() }] } as any;
      return { rows: [] } as any;
    });
    const req = mockReq({ query: { query: "0550000001" } as any });
    const res = mockRes();
    await supportView(req, res);
    expect(res.statusCode).toBe(200);
    const s = calls.find((c) => c.text.includes("FROM sessions"));
    expect(s?.params).toEqual(["user-1"]);
    expect((res.body as any).data.recentSessions).toHaveLength(1);
  });


  it("walletAdjust: validates amount and reasonCode (Zod)", async () => {
    const req = mockReq({ body: { userId: "user-1", amount: 0, reasonCode: "Fraud Recovery", note: "short" } });
    const res = mockRes();
    await walletAdjust(req, res);
    expect(res.statusCode).toBe(400);
  });

  it("walletAdjust: rejects debit beyond balance without allowOverdraft", async () => {
    // Mock pool client for the adjustment transaction
    const mockClientQuery = vi.fn(async (text: string) => {
      if (text.includes("SELECT id, wallet_balance")) return { rows: [{ id: "user-1", wallet_balance: "5.00", is_active: true }] } as any;
      return { rows: [] } as any;
    });
    const mockClient = { query: mockClientQuery, release: vi.fn() };
    mockPoolConnect.mockResolvedValue(mockClient as any);

    const req = mockReq({ body: { userId: "user-1", amount: -100, reasonCode: "Refund", note: "refund for order #123 — customer complained", allowOverdraft: false } });
    const res = mockRes();
    await walletAdjust(req, res);
    expect(res.statusCode).toBe(402);
    expect((res.body as any).code).toBe("INSUFFICIENT_BALANCE");
  });

  it("walletAdjust: Promotional Bonus cannot debit", async () => {
    const req = mockReq({ body: { userId: "user-1", amount: -10, reasonCode: "Promotional Bonus", note: "bonus but debit is wrong" } });
    const res = mockRes();
    await walletAdjust(req, res);
    expect(res.statusCode).toBe(400);
  });

  it("freezeUser: rejects freezing admin", async () => {
    mockQuery.mockImplementation(async (text: string) => {
      if (text.includes("FROM users WHERE id") && text.includes("admin-1")) return { rows: [{ id: "admin-1", role: "admin", is_active: true }] } as any;
      if (text.includes("FROM users WHERE id") && text.includes("target")) return { rows: [{ id: "target", role: "admin", is_active: true }] } as any;
      if (text.includes("SELECT id, is_active, role FROM users WHERE id")) return { rows: [{ id: "target-admin", role: "admin", is_active: true }] } as any;
      return { rows: [] } as any;
    });
    // Make target lookup return admin role
    mockQuery.mockResolvedValueOnce({ rows: [{ id: "admin-1", role: "admin", is_active: true }] } as any);
    // Next call for target user
    const originalMock = mockQuery.getMockImplementation();
    mockQuery.mockImplementation(async (text: string, params?: any[]) => {
      if (text.includes("SELECT id, role, is_active FROM users WHERE id") && params?.[0] === "admin-1") {
        return { rows: [{ id: "admin-1", role: "admin", is_active: true }] } as any;
      }
      if (text.includes("SELECT id, is_active, role FROM users WHERE id")) {
        return { rows: [{ id: "user-1", role: "admin", is_active: true }] } as any;
      }
      return { rows: [] } as any;
    });
    const req = mockReq({ params: { userId: "user-1" } as any, body: { reason: "fraud suspected, need to block account activity immediately" } });
    const res = mockRes();
    await freezeUser(req, res);
    expect(res.statusCode).toBe(400);
    expect((res.body as any).error).toMatch(/Cannot freeze an admin/);
  });

  it("getAuditLogs: requires admin", async () => {
    mockJwtVerify.mockImplementation(() => ({ userId: "non-admin" } as any));
    mockQuery.mockImplementation(async (text: string) => {
      if (text.includes("FROM users WHERE id")) return { rows: [{ id: "non-admin", role: "customer", is_active: true }] } as any;
      return { rows: [] } as any;
    });
    const req = mockReq();
    const res = mockRes();
    await getAuditLogs(req, res);
    expect(res.statusCode).toBe(403);
  });

  it("audit log is append-only via DB REVOKE (no UPDATE/DELETE issued by app)", async () => {
    // Ensure no code path issues UPDATE/DELETE on admin_audit_logs
    const fs = await import("fs");
    const content = fs.readFileSync("server/routes/admin-user-lookup.ts", "utf8");
    expect(content).not.toMatch(/UPDATE\s+admin_audit_logs/i);
    expect(content).not.toMatch(/DELETE\s+FROM\s+admin_audit_logs/i);
    // Schema revokes those privileges
    const schema = fs.readFileSync("server/schema.ts", "utf8");
    expect(schema).toMatch(/REVOKE UPDATE, DELETE ON admin_audit_logs/);
  });

  it("suggestUsers: rejects unauthenticated", async () => {
    const req = mockReq({ headers: {} as any });
    const res = mockRes();
    await suggestUsers(req, res);
    expect(res.statusCode).toBe(401);
  });

  it("suggestUsers: returns nothing for short queries", async () => {
    const req = mockReq({ query: { q: "a" } as any });
    const res = mockRes();
    await suggestUsers(req, res);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual([]);
  });

  it("suggestUsers: returns lightweight matches (no sensitive fields)", async () => {
    mockQuery.mockImplementation(async (text: string) => {
      if (text.includes("FROM users WHERE id")) return { rows: [{ id: "admin-1", role: "admin", is_active: true }] } as any;
      if (text.includes("information_schema.columns")) return { rows: [{ column_name: "email" }] } as any;
      if (text.includes("FROM users") && text.includes("LIMIT 8")) {
        return {
          rows: [
            { id: "u1", phone: "0244000111", first_name: "Kojo", last_name: "Mensah", username: "kojo", role: "customer", is_active: true },
            { id: "u2", phone: "0244999222", first_name: "Ama", last_name: "Owusu", username: null, role: "agent", is_active: false },
          ],
        } as any;
      }
      return { rows: [] } as any;
    });
    const req = mockReq({ query: { q: "ko" } as any });
    const res = mockRes();
    await suggestUsers(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.data[0]).toMatchObject({ id: "u1", phone: "0244000111", name: "Kojo Mensah", username: "kojo", role: "customer", frozen: false });
    expect(res.body.data[1]).toMatchObject({ id: "u2", name: "Ama Owusu", role: "agent", frozen: true });
    // Lightweight payload — no emails, balances, or history
    expect(res.body.data[0]).not.toHaveProperty("email");
    expect(res.body.data[0]).not.toHaveProperty("wallet_balance");
  });

  it("suggestUsers: escapes LIKE wildcards in the term", async () => {
    let seenParams: any[] | null = null;
    mockQuery.mockImplementation(async (text: string, params?: any[]) => {
      if (text.includes("FROM users WHERE id")) return { rows: [{ id: "admin-1", role: "admin", is_active: true }] } as any;
      if (text.includes("information_schema.columns")) return { rows: [] } as any;
      if (text.includes("FROM users") && text.includes("LIMIT 8")) {
        seenParams = params as any[];
        return { rows: [] } as any;
      }
      return { rows: [] } as any;
    });
    const req = mockReq({ query: { q: "100%_ab" } as any });
    const res = mockRes();
    await suggestUsers(req, res);
    expect(res.body.success).toBe(true);
    expect(seenParams![0]).toBe("%100\\%\\_ab%");
  });
});
