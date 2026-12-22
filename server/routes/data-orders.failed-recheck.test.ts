import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockQuery, mockClientQuery, mockStatus, state } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockClientQuery: vi.fn(),
  mockStatus: vi.fn(),
  state: { locked: {} as any },
}));

vi.mock("../database", async () => {
  const actual = await vi.importActual<typeof import("../database")>("../database");
  return {
    ...actual,
    query: mockQuery,
    pool: { connect: async () => ({ query: mockClientQuery, release: () => {} }) },
    isDatabaseAvailable: () => true,
  };
});

vi.mock("../services/data-purchase", () => ({
  default: { getTransactionStatus: mockStatus },
}));

import { recheckFailedOrder, takeCustomerMtnCheck } from "./data-orders";

const ORDER = { id: "o1", network: "mtn", failed_provider: "afaportal", failed_reference: "DT-1" };

function afa(status: string, refunded: boolean) {
  return { data: { reference: "DT-1", status, refunded, failure_reason: status === "failed" ? "Could not deliver" : null } };
}

const updates = () => mockClientQuery.mock.calls.map((c) => String(c[0])).filter((s) => s.includes("UPDATE orders"));

beforeEach(() => {
  vi.clearAllMocks();
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("SELECT id, network, failed_provider")) return { rows: [ORDER] };
    // Commission and SMS lookups after delivery find nothing to do.
    return { rows: [], rowCount: 0 };
  });
  mockClientQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("FOR UPDATE")) return { rows: [state.locked] };
    return { rows: [] };
  });
});

describe("recheckFailedOrder", () => {
  it("completes a failed order the provider delivered after all", async () => {
    state.locked = { status: "failed", is_refunded: false, external_reference: null, failed_reference: "DT-1" };
    mockStatus.mockResolvedValueOnce(afa("completed", false));

    expect(await recheckFailedOrder("o1")).toBe("delivered");
    expect(mockStatus).toHaveBeenCalledWith("mtn", "DT-1", "afaportal");
    expect(updates().some((s) => s.includes("status = 'completed'") && s.includes("external_reference = failed_reference"))).toBe(true);
  });

  it("flags instead of completing when the order was already sent again", async () => {
    state.locked = { status: "pending", is_refunded: false, external_reference: "DT-2", failed_reference: "DT-1" };
    mockStatus.mockResolvedValueOnce(afa("completed", false));

    expect(await recheckFailedOrder("o1")).toBe("flagged");
    expect(updates().some((s) => s.includes("status = 'completed'"))).toBe(false);
    expect(mockClientQuery.mock.calls.some((c) => String(c[1]?.[1] ?? "").includes("received it twice"))).toBe(true);
  });

  it("flags instead of completing when the order was refunded here", async () => {
    state.locked = { status: "rejected", is_refunded: true, external_reference: null, failed_reference: "DT-1" };
    mockStatus.mockResolvedValueOnce(afa("completed", false));

    expect(await recheckFailedOrder("o1")).toBe("flagged");
    expect(updates().some((s) => s.includes("status = 'completed'"))).toBe(false);
  });

  it("stops checking once the provider has failed and refunded it", async () => {
    mockStatus.mockResolvedValueOnce(afa("failed", true));

    expect(await recheckFailedOrder("o1")).toBe("final");
    expect(mockQuery.mock.calls.some((c) => String(c[0]).includes("SET failed_reference = NULL"))).toBe(true);
  });

  it("says safe to retry once the provider refunds it", async () => {
    mockStatus.mockResolvedValueOnce(afa("failed", true));

    await recheckFailedOrder("o1");
    const call = mockQuery.mock.calls.find((c) => String(c[0]).includes("SET failed_reference = NULL"));
    expect(String(call?.[1]?.[2])).toMatch(/has now refunded it .*safe to retry/);
  });

  it("moves an order back to processing when the provider is working on it again", async () => {
    mockStatus.mockResolvedValueOnce(afa("processing", false));
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT id, network, failed_provider")) return { rows: [ORDER] };
      if (sql.includes("SET status = 'processing'")) return { rows: [{ id: "o1" }] };
      return { rows: [] };
    });

    expect(await recheckFailedOrder("o1")).toBe("reopened");
    const sql = String(mockQuery.mock.calls.find((c) => String(c[0]).includes("SET status = 'processing'"))?.[0]);
    expect(sql).toContain("external_reference = failed_reference");
    expect(sql).toContain("external_reference IS NULL");
    expect(sql).toContain("is_refunded");
  });

  it("leaves a retried order alone when the old one is processing again", async () => {
    mockStatus.mockResolvedValueOnce(afa("processing", false));
    // The guarded UPDATE matches nothing (already retried or refunded).
    expect(await recheckFailedOrder("o1")).toBe("unchanged");
  });

  it("keeps checking a failure the provider has not refunded", async () => {
    mockStatus.mockResolvedValueOnce(afa("failed", false));

    expect(await recheckFailedOrder("o1")).toBe("unchanged");
    expect(mockQuery.mock.calls.some((c) => String(c[0]).includes("SET failed_reference = NULL"))).toBe(false);
  });
});

describe("takeCustomerMtnCheck", () => {
  it("allows one check per order every 2 minutes", () => {
    const t = 1_000_000;
    expect(takeCustomerMtnCheck("order-a", t).ok).toBe(true);
    expect(takeCustomerMtnCheck("order-a", t + 60_000).ok).toBe(false);
    expect(takeCustomerMtnCheck("order-a", t + 121_000).ok).toBe(true);
  });

  it("caps customer checks at 20 an hour so admins keep some", () => {
    const t = 50_000_000;
    let allowed = 0;
    for (let i = 0; i < 25; i++) if (takeCustomerMtnCheck(`cap-${i}`, t + i).ok) allowed++;
    expect(allowed).toBe(20);
    expect(takeCustomerMtnCheck("cap-late", t + 61 * 60_000).ok).toBe(true);
  });
});
