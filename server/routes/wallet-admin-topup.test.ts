import { describe, expect, it, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "test-secret";

vi.mock("bcryptjs", () => ({
  default: { compare: async () => true },
  compare: async () => true,
}));

// In-memory wallet_transactions keyed by transaction_id.
const ledger = new Map<string, any>();
let userBalance = 10;
const writes: string[] = [];

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  query: vi.fn(async (text: string) => {
    if (text.includes("FROM users WHERE id")) {
      return { rows: [{ id: "admin1", role: "admin", password_hash: "x" }] };
    }
    return { rows: [] };
  }),
  pool: {
    connect: async () => ({
      query: vi.fn(async (text: string, params?: any[]) => {
        if (text === "BEGIN" || text === "COMMIT" || text === "ROLLBACK") return { rows: [] };
        if (text.includes("pg_advisory_xact_lock")) return { rows: [] };
        if (text.includes("SELECT id, role, password_hash") || text.includes("SELECT password_hash")) {
          return { rows: [{ id: "admin1", role: "admin", password_hash: "x" }] };
        }
        if (text.includes("FROM wallet_transactions") && text.includes("transaction_id")) {
          const row = ledger.get(params?.[0]);
          return { rows: row ? [{ ...row, wallet_balance: String(userBalance) }] : [] };
        }
        if (text.includes("FROM users WHERE id") && text.includes("FOR UPDATE")) {
          return { rows: [{ id: "u1", phone: "0241", first_name: "A", wallet_balance: String(userBalance) }] };
        }
        if (text.includes("UPDATE users SET wallet_balance")) {
          userBalance = Number(params?.[0]);
          writes.push("credit");
          return { rows: [] };
        }
        if (text.includes("INSERT INTO wallet_transactions")) {
          const txId = params?.[3];
          if (ledger.has(txId)) {
            const err: any = new Error('duplicate key value violates unique constraint "wallet_transactions_transaction_id_key"');
            err.code = "23505";
            throw err;
          }
          ledger.set(txId, { amount: params?.[1], user_id: params?.[0] });
          return { rows: [] };
        }
        return { rows: [] };
      }),
      release: () => {},
    }),
  },
}));

function reqWith(body: any) {
  return {
    headers: { authorization: `Bearer ${jwt.sign({ userId: "admin1" }, "test-secret")}` },
    params: { userId: "u1" },
    body,
  } as any;
}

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

describe("adminTopUpUser idempotency", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ledger.clear();
    writes.length = 0;
    userBalance = 10;
  });

  it("credits once and replays the original result for a retried key (no double credit)", async () => {
    const mod = await import("./wallet");
    const body = { amount: 5, adminPassword: "pw", clientRequestId: "req-123" };

    const first = mockRes();
    await mod.adminTopUpUser(reqWith(body), first);
    expect(first.body.success).toBe(true);
    expect(first.body.data.newBalance).toBe(15);

    const retry = mockRes();
    await mod.adminTopUpUser(reqWith(body), retry);
    expect(retry.body.success).toBe(true);
    expect(retry.body.data.duplicate).toBe(true);
    expect(retry.body.data.newBalance).toBe(15);

    // Exactly one credit + one ledger row despite two calls.
    expect(writes.filter((w) => w === "credit").length).toBe(1);
    expect(ledger.size).toBe(1);
    expect(userBalance).toBe(15);
  });

  it("treats different keys as separate top-ups", async () => {
    const mod = await import("./wallet");

    await mod.adminTopUpUser(reqWith({ amount: 5, adminPassword: "pw", clientRequestId: "req-a" }), mockRes());
    await mod.adminTopUpUser(reqWith({ amount: 5, adminPassword: "pw", clientRequestId: "req-b" }), mockRes());

    expect(ledger.size).toBe(2);
    expect(userBalance).toBe(20);
  });
});
