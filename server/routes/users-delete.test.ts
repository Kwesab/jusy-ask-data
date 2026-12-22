import { beforeEach, describe, expect, it, vi } from "vitest";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";

process.env.JWT_SECRET = "test-secret";

const state = vi.hoisted(() => ({
  fks: [] as { table: string; column: string; rule: string; nullable: boolean }[],
  rowsIn: {} as Record<string, number>,
  clientSql: [] as string[],
  adminHash: "",
}));

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  query: vi.fn(async (sql: string, params: any[]) => {
    if (sql.includes("SELECT password_hash, role FROM users")) return { rows: [{ password_hash: state.adminHash, role: "admin" }] };
    if (sql.includes("SELECT role FROM users")) return { rows: [{ role: params[0] === "admin-2" ? "admin" : "customer" }] };
    return { rows: [] };
  }),
  pool: {
    connect: async () => ({
      query: vi.fn(async (sql: string) => {
        state.clientSql.push(sql);
        if (sql.includes("FROM pg_constraint")) return { rows: state.fks };
        const m = sql.match(/^(?:UPDATE|DELETE FROM|SELECT 1 FROM) "(\w+)"/) || sql.match(/FROM "(\w+)"/);
        const n = m ? state.rowsIn[m[1]] ?? 0 : 0;
        if (sql.startsWith("SELECT 1 FROM")) return { rows: n ? [{}] : [] };
        return { rows: [], rowCount: n };
      }),
      release: () => {},
    }),
  },
}));

import { deleteUser } from "./users";

function call(userId: string) {
  const req: any = {
    params: { userId },
    body: { password: "pw" },
    headers: { authorization: `Bearer ${jwt.sign({ userId: "admin-1" }, "test-secret")}` },
  };
  const res: any = { statusCode: 200, body: null };
  res.status = (c: number) => ((res.statusCode = c), res);
  res.json = (b: any) => ((res.body = b), res);
  return deleteUser(req, res).then(() => res);
}

beforeEach(async () => {
  state.adminHash = await bcrypt.hash("pw", 4);
  state.clientSql = [];
  state.rowsIn = {};
  state.fks = [
    { table: "orders", column: "user_id", rule: "c", nullable: true },
    { table: "orders", column: "copied_by_admin_id", rule: "a", nullable: true },
    { table: "wallet_transactions", column: "user_id", rule: "c", nullable: true },
    { table: "verification_logs", column: "user_id", rule: "a", nullable: false },
    { table: "refresh_tokens", column: "user_id", rule: "c", nullable: false },
  ];
});

describe("deleteUser", () => {
  it("keeps orders and payments without the user, clears blockers, then deletes", async () => {
    state.rowsIn = { orders: 3, wallet_transactions: 5 };
    const res = await call("u1");

    expect(res.body.success).toBe(true);
    expect(res.body.message).toMatch(/kept for your records/);
    const sql = state.clientSql.join("\n");
    expect(sql).toContain('UPDATE "orders" SET "user_id" = NULL');
    expect(sql).toContain('UPDATE "wallet_transactions" SET "user_id" = NULL');
    expect(sql).toContain('UPDATE "orders" SET "copied_by_admin_id" = NULL');
    expect(sql).toContain('DELETE FROM "verification_logs"');
    // Sessions just cascade with the user.
    expect(sql).not.toContain('"refresh_tokens"');
    expect(state.clientSql.at(-2)).toContain("DELETE FROM users");
    expect(state.clientSql.at(-1)).toBe("COMMIT");
  });

  it("says plainly when a user with no records is deleted", async () => {
    const res = await call("u2");
    expect(res.body).toMatchObject({ success: true, message: "User deleted successfully" });
  });

  it("refuses to delete an admin", async () => {
    const res = await call("admin-2");
    expect(res.statusCode).toBe(400);
    expect(state.clientSql).toHaveLength(0);
  });
});
