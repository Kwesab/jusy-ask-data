import { describe, expect, it, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "test-secret";

// user1: plain customer. admin1: active admin. frozen1: frozen customer.
const roles: Record<string, { role: string; is_active: boolean }> = {
  user1: { role: "customer", is_active: true },
  other1: { role: "customer", is_active: true },
  admin1: { role: "admin", is_active: true },
  frozen1: { role: "customer", is_active: false },
};

vi.mock("../database", () => ({
  query: vi.fn(async (text: string, params?: any[]) => {
    if (text.includes("FROM users WHERE id")) {
      const u = roles[params?.[0]];
      return { rows: u ? [{ role: u.role, is_active: u.is_active }] : [] };
    }
    return { rows: [] };
  }),
}));

function reqAs(userId: string | null) {
  return {
    headers: userId
      ? { authorization: `Bearer ${jwt.sign({ userId }, "test-secret")}` }
      : {},
  } as any;
}

describe("checkSelfOrAdmin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.JWT_SECRET = "test-secret";
  });

  it("lets the token owner act on their own id after an active-user check", async () => {
    const { checkSelfOrAdmin } = await import("./admin-auth");
    const { query } = await import("../database");
    const res = await checkSelfOrAdmin(reqAs("user1"), "user1");
    expect(res).toEqual({ ok: true, userId: "user1", isAdmin: false });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("rejects an owner acting on someone else's id", async () => {
    const { checkSelfOrAdmin } = await import("./admin-auth");
    const res = await checkSelfOrAdmin(reqAs("user1"), "other1");
    expect(res.ok).toBe(false);
    if (res.ok === false) {
      expect(res.status).toBe(403);
    }
  });

  it("lets an admin act on anyone", async () => {
    const { checkSelfOrAdmin } = await import("./admin-auth");
    const res = await checkSelfOrAdmin(reqAs("admin1"), "other1");
    expect(res).toEqual({ ok: true, userId: "admin1", isAdmin: true });
  });

  it("locks a frozen account out of its own writes (token revocation gap)", async () => {
    const { checkSelfOrAdmin } = await import("./admin-auth");
    // Frozen owner on own id: refused — otherwise an already-issued token
    // keeps working for 7 days after a fraud freeze.
    const selfRes = await checkSelfOrAdmin(reqAs("frozen1"), "frozen1");
    expect(selfRes).toMatchObject({ ok: false, status: 403 });
    const otherRes = await checkSelfOrAdmin(reqAs("frozen1"), "other1");
    expect(otherRes).toMatchObject({ ok: false, status: 403 });
  });

  it("rejects missing, garbage, and wrong-secret tokens", async () => {
    const { checkSelfOrAdmin } = await import("./admin-auth");
    expect((await checkSelfOrAdmin(reqAs(null), "user1"))).toMatchObject({ ok: false, status: 401 });
    expect(
      await checkSelfOrAdmin({ headers: { authorization: "Bearer garbage" } } as any, "user1")
    ).toMatchObject({ ok: false, status: 401 });
    const wrongSecret = jwt.sign({ userId: "admin1" }, "wrong-secret");
    expect(
      await checkSelfOrAdmin({ headers: { authorization: `Bearer ${wrongSecret}` } } as any, "user1")
    ).toMatchObject({ ok: false, status: 401 });
  });

  it("fails closed when JWT_SECRET is unset", async () => {
    delete process.env.JWT_SECRET;
    const { checkSelfOrAdmin } = await import("./admin-auth");
    const res = await checkSelfOrAdmin(reqAs("admin1"), "other1");
    expect(res).toMatchObject({ ok: false, status: 500 });
  });

  it("rejects unknown caller ids", async () => {
    const { checkSelfOrAdmin } = await import("./admin-auth");
    const ghost = jwt.sign({ userId: "ghost" }, "test-secret");
    const res = await checkSelfOrAdmin(
      { headers: { authorization: `Bearer ${ghost}` } } as any,
      "other1"
    );
    expect(res).toMatchObject({ ok: false, status: 401 });
  });
});
