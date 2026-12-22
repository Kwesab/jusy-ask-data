import { describe, expect, it, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "test-secret";

function authedReq(extraBody: any = {}) {
  return {
    headers: { authorization: `Bearer ${jwt.sign({ userId: "u1" }, "test-secret")}` },
    body: { ...body, ...extraBody },
  } as any;
}

const writes: { text: string; params?: any[] }[] = [];
let walletBalance = "50";
let existingDupes: any[] = [];

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  query: vi.fn(async (text: string, params?: any[]) => {
    if (text.includes("FROM users") && text.includes("is_active")) {
      return { rows: [{ id: "u1", role: "customer" }] };
    }
    return { rows: [] };
  }),
  pool: {
    connect: async () => ({
      query: vi.fn(async (text: string, params?: any[]) => {
        if (text === "BEGIN" || text === "COMMIT" || text === "ROLLBACK") return { rows: [] };
        if (text.includes("FOR UPDATE") && text.includes("wallet_balance")) {
          return { rows: [{ wallet_balance: walletBalance }] };
        }
        if (text.includes("AFA registration") && text.includes("LIMIT 1")) {
          return { rows: existingDupes };
        }
        if (text.includes("UPDATE users SET wallet_balance")) {
          writes.push({ text, params });
          return { rows: [] };
        }
        if (text.includes("INSERT INTO wallet_transactions")) {
          writes.push({ text, params });
          return {
            rows: [
              {
                id: "tx-new",
                amount: params?.[1],
                description: params?.[2],
                metadata: params?.[3],
                created_at: new Date().toISOString(),
              },
            ],
          };
        }
        return { rows: [] };
      }),
      release: () => {},
    }),
  },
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

const body = {
  userId: "u1",
  fullName: "Ama Serwaa",
  phoneNumber: "024 111 2222",
  town: "Kumasi",
  occupation: "Trader",
  idNumber: "GHA-111111111-1",
  idType: "Ghana Card",
};

describe("createAFARegistration wallet debit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    writes.length = 0;
    walletBalance = "50";
    existingDupes = [];
  });

  it("deducts the GHS 20 fee from the submitter wallet and records the debit", async () => {
    const mod = await import("./afa");
    const res = mockRes();
    await mod.createAFARegistration(authedReq(), res);

    expect(res.body.success).toBe(true);
    const debit = writes.find((w) => w.text.includes("UPDATE users SET wallet_balance"));
    expect(debit).toBeTruthy();
    expect(Number(debit!.params?.[0])).toBe(30); // 50 - 20
    expect(debit!.params?.[1]).toBe("u1");
    const insert = writes.find((w) => w.text.includes("INSERT INTO wallet_transactions"));
    expect(insert).toBeTruthy();
    expect(Number(insert!.params?.[1])).toBe(20);
  });

  it("refuses when the wallet cannot cover the fee (no partial debit)", async () => {
    walletBalance = "10";
    const mod = await import("./afa");
    const res = mockRes();
    await mod.createAFARegistration(authedReq(), res);

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/Insufficient balance/);
    expect(writes.some((w) => w.text.includes("UPDATE users"))).toBe(false);
  });

  it("blocks a second active registration for the same phone (409, no double charge)", async () => {
    existingDupes = [{ id: "tx-old" }];
    const mod = await import("./afa");
    const res = mockRes();
    await mod.createAFARegistration(authedReq(), res);

    expect(res.statusCode).toBe(409);
    expect(writes.some((w) => w.text.includes("UPDATE users"))).toBe(false);
  });

  it("ignores a body-supplied userId and debits the token owner", async () => {
    const mod = await import("./afa");
    const res = mockRes();
    await mod.createAFARegistration(authedReq({ userId: "victim-9" }), res);

    expect(res.body.success).toBe(true);
    const debit = writes.find((w) => w.text.includes("UPDATE users SET wallet_balance"));
    expect(debit).toBeTruthy();
    expect(debit!.params?.[1]).toBe("u1");
  });

  it("rejects unauthenticated submissions without touching the wallet", async () => {
    const mod = await import("./afa");
    const res = mockRes();
    await mod.createAFARegistration({ headers: {}, body } as any, res);

    expect(res.statusCode).toBe(401);
    expect(writes.length).toBe(0);
  });
});
