import { describe, expect, it, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "test-secret";

const { mockList } = vi.hoisted(() => ({ mockList: vi.fn() }));

vi.mock("../services/afa-portal", async (importOriginal) => ({
  ...(await importOriginal<any>()),
  listProviderRegistrations: mockList,
}));

const writes: { text: string; params?: any[] }[] = [];
let localRow: any;

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  query: vi.fn(async (text: string, params?: any[]) => {
    // Admin check (shared checkAdminAuth: SELECT id, role, is_active FROM users …)
    if (/SELECT .*role.* FROM users/.test(text)) {
      return { rows: [{ id: "admin1", role: "admin", is_active: true }] };
    }
    if (text.includes("afa_provider") && text.includes("reference")) {
      return { rows: localRow ? [localRow] : [] };
    }
    writes.push({ text, params });
    return { rows: [] };
  }),
  pool: {
    connect: async () => ({
      query: vi.fn(async (text: string, params?: any[]) => {
        if (text === "BEGIN" || text === "COMMIT" || text === "ROLLBACK") return { rows: [] };
        if (text.includes("FOR UPDATE")) {
          return { rows: localRow ? [{ id: localRow.id, description: localRow.description }] : [] };
        }
        writes.push({ text, params });
        return { rows: [] };
      }),
      release: () => {},
    }),
  },
}));

function mockReq() {
  return { headers: { authorization: `Bearer ${jwt.sign({ userId: "admin1" }, "test-secret")}` } } as any;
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

async function runReconcile() {
  const mod = await import("./afa");
  const req = mockReq();
  const res = mockRes();
  await mod.reconcileAfaProviderStatuses(req, res);
  return res;
}

const baseRow = {
  id: "tx1",
  user_id: "u1",
  amount: "20",
  description: "MTN AFA registration (pending admin approval) - Kwame / 0241234567 / Ghana Card",
};

describe("reconcileAfaProviderStatuses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    writes.length = 0;
    localRow = { ...baseRow };
  });

  it("marks a locally-pending item approved when the provider approved it", async () => {
    mockList.mockResolvedValueOnce({
      ok: true,
      items: [{ reference: "AFA-42-123", status: "approved", statusLabel: "Approved" }],
    });

    const res = await runReconcile();

    expect(res.body.success).toBe(true);
    expect(res.body.counts.approved).toBe(1);
    const haystack = writes.map((w) => `${w.text} ${JSON.stringify(w.params)}`).join("\n");
    expect(haystack).toContain("(approved)");
  });

  it("rejects and refunds when the provider declined after local approval", async () => {
    localRow = { ...baseRow, description: `${baseRow.description} (approved)` };
    mockList.mockResolvedValueOnce({
      ok: true,
      items: [{ reference: "AFA-42-123", status: "rejected", statusLabel: "Rejected" }],
    });

    const res = await runReconcile();

    expect(res.body.success).toBe(true);
    expect(res.body.counts.rejected).toBe(1);
    expect(res.body.counts.refunded).toBe(1);
    const haystack = writes.map((w) => `${w.text} ${JSON.stringify(w.params)}`).join("\n");
    expect(haystack).toContain("wallet_balance = wallet_balance +");
    expect(haystack).toContain("(rejected: upstream provider declined");
  });

  it("skips items whose statuses already agree and unknown provider states", async () => {
    mockList.mockResolvedValueOnce({
      ok: true,
      items: [
        { reference: "AFA-42-123", status: "pending", statusLabel: "Pending" },
        { reference: "AFA-9-9", status: "mystery-state" },
      ],
    });

    const res = await runReconcile();

    expect(res.body.success).toBe(true);
    expect(res.body.counts.approved).toBe(0);
    expect(res.body.counts.rejected).toBe(0);
    expect(writes.length).toBe(0);
  });

  it("returns 502 when the provider history cannot be fetched", async () => {
    mockList.mockResolvedValueOnce({ ok: false, items: [], error: "Provider down" });

    const res = await runReconcile();

    expect(res.statusCode).toBe(502);
    expect(res.body.success).toBe(false);
  });
});

describe("mapProviderStatus", () => {
  it("maps provider wording to local states", async () => {
    const svc = await import("../services/afa-portal");
    expect(svc.mapProviderStatus("approved", "Approved")).toBe("approved");
    expect(svc.mapProviderStatus("active")).toBe("approved");
    expect(svc.mapProviderStatus("rejected")).toBe("rejected");
    expect(svc.mapProviderStatus("failed")).toBe("rejected");
    expect(svc.mapProviderStatus("pending")).toBeNull();
    expect(svc.mapProviderStatus("weird")).toBeNull();
  });
});
