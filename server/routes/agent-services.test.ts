import { describe, expect, it, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "test-secret";

let role = "agent";
let adminOk = true;
const writes: { text: string; params?: any[] }[] = [];

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  query: vi.fn(async (text: string, params?: any[]) => {
    if (text.includes("SELECT role, is_active FROM users")) return { rows: [{ role, is_active: true }] };
    if (text.includes("FROM agent_service_groups") && text.includes("WHERE id")) {
      return { rows: params?.[0] === "g1" ? [{ id: "g1", name: "Business services" }] : [] };
    }
    if (text.includes("FROM agent_service_groups")) return { rows: [{ id: "g1", name: "Business services", sort_order: 0 }] };
    if (text.includes("FROM agent_services")) {
      return { rows: [{ id: "s1", group_id: "g1", name: "Company registration", price: null, note: null, is_active: true }] };
    }
    if (text.includes("INSERT INTO agent_services")) {
      writes.push({ text, params });
      return { rows: [{ id: "s2", group_id: params?.[0], name: params?.[1], price: params?.[2], note: params?.[3], is_active: true }] };
    }
    if (text.includes("INSERT INTO notifications")) writes.push({ text, params });
    return { rows: [] };
  }),
}));

vi.mock("../utils/admin-auth", () => ({
  checkAdminAuth: async () => (adminOk ? { ok: true, adminId: "a1" } : { ok: false, status: 403, error: "Admin access required" }),
}));

import { getAgentServices, adminCreateService, parseServiceInput } from "./agent-services";

function mockRes() {
  const res: any = {};
  res.status = vi.fn(() => res);
  res.json = vi.fn(() => res);
  return res;
}
const token = () => `Bearer ${jwt.sign({ userId: "u1" }, "test-secret")}`;

beforeEach(() => {
  role = "agent";
  adminOk = true;
  writes.length = 0;
});

describe("agent services", () => {
  it("shows the service groups to everyone, signed in or not", async () => {
    for (const r of ["agent", "sub-agent", "user"]) {
      role = r;
      const res = mockRes();
      await getAgentServices({ headers: { authorization: token() } } as any, res);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, data: [expect.objectContaining({ name: "Business services" })] }),
      );
    }
    const anon = mockRes();
    await getAgentServices({ headers: {} } as any, anon);
    expect(anon.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });

  it("adding a service notifies everyone with a link to the Other services page", async () => {
    const res = mockRes();
    await adminCreateService({ headers: {}, body: { groupId: "g1", name: "NGO registration", price: "150" } } as any, res);
    expect(res.status).toHaveBeenCalledWith(201);
    const notice = writes.find((w) => w.text.includes("INSERT INTO notifications"));
    expect(notice?.text).toContain("'all'");
    expect(notice?.text).toContain("'/store/services'");
    expect(notice?.params?.[0]).toBe("New service: NGO registration");
  });

  it("only the admin can add services", async () => {
    adminOk = false;
    const res = mockRes();
    await adminCreateService({ headers: {}, body: { groupId: "g1", name: "X" } } as any, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(writes).toHaveLength(0);
  });

  it("price is optional: blank means no price, a bad value is refused", () => {
    expect(parseServiceInput({ name: "A", price: "" })).toEqual({ values: { name: "A", price: null } });
    expect(parseServiceInput({ name: "A", price: "12.5" })).toEqual({ values: { name: "A", price: 12.5 } });
    expect(parseServiceInput({ name: "A", price: "-1" })).toHaveProperty("error");
    expect(parseServiceInput({ name: " " })).toHaveProperty("error");
  });
});
