import { describe, expect, it, vi } from "vitest";

// No database: validation runs before any DB work. The rate limiter falls back
// to its in-memory bucket when pool.connect fails, and the handler then stops
// at the isDatabaseAvailable() check (503) — which proves validation passed.
vi.mock("../database", () => ({
  isDatabaseAvailable: () => false,
  query: vi.fn(async () => ({ rows: [] })),
  pool: {
    connect: async () => {
      throw new Error("no database in tests");
    },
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

let ip = 0;
async function signup(extra: Record<string, unknown>) {
  const { handleSignup } = await import("./auth");
  const res = mockRes();
  await handleSignup(
    {
      // Fresh IP per call so the signup rate limit never interferes.
      ip: `10.0.0.${++ip}`,
      body: {
        phone: "0241234567",
        password: "longenough",
        firstName: "Ama",
        lastName: "Mensah",
        ...extra,
      },
    } as any,
    res,
  );
  return res;
}

describe("handleSignup WhatsApp number", () => {
  it("rejects a WhatsApp number that is not 10 Ghana digits", async () => {
    const res = await signup({ whatsappNumber: "12345" });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/WhatsApp number/);
  });

  it("accepts an empty WhatsApp number (it is optional)", async () => {
    const res = await signup({ whatsappNumber: "" });
    expect(res.statusCode).toBe(503); // got past validation
  });

  it("accepts local and +233 formats", async () => {
    expect((await signup({ whatsappNumber: "024 123 4567" })).statusCode).toBe(503);
    expect((await signup({ whatsappNumber: "+233241234567" })).statusCode).toBe(503);
  });
});
