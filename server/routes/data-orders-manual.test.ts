import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Manual sending must mean manual.
 *
 * The admin's switch is the promise that no order goes to a provider without a
 * person pressing Send. These tests pin the two places that used to break it:
 * autoSendOrder (every automatic path funnels through it) and
 * copyOrderForProcessing (which used to drag a finished order back to
 * "processing" just because an admin copied its details).
 */

const { mockQuery, mockIsAuto } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockIsAuto: vi.fn(),
}));

vi.mock("../database", async () => {
  const actual = await vi.importActual<typeof import("../database")>("../database");
  return {
    ...actual,
    query: mockQuery,
    isDatabaseAvailable: () => true,
  };
});

vi.mock("../services/fulfilment-mode", () => ({
  isAutoSendEnabled: mockIsAuto,
  forcedManualByEnv: () => false,
  setAutoSendEnabled: vi.fn(),
}));

import { autoSendOrder, copyOrderForProcessing } from "./data-orders";

function res() {
  const r: any = {
    code: 200,
    body: null,
    status: vi.fn((code: number) => {
      r.code = code;
      return r;
    }),
    json: vi.fn((body: any) => {
      r.body = body;
      return r;
    }),
  };
  return r;
}

const sqlCalls = () => mockQuery.mock.calls.map((c) => String(c[0]));
const updates = () => sqlCalls().filter((s) => s.includes("UPDATE orders"));

beforeEach(() => {
  vi.clearAllMocks();
  mockIsAuto.mockResolvedValue(true);
  mockQuery.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
});

describe("autoSendOrder — manual sending", () => {
  it("never sends in manual mode, and parks the order as the admin's", async () => {
    mockIsAuto.mockResolvedValue(false);

    expect(await autoSendOrder("o1")).toBe("skipped");

    const park = updates().find((s) => s.includes("held_manual = true"));
    expect(park).toBeTruthy();
    // Nothing touched "processing": the order is still waiting for a person.
    expect(updates().some((s) => s.includes("SET status = 'processing'"))).toBe(false);
  });

  it("skips an order that was held for manual sending even after auto is back on", async () => {
    mockIsAuto.mockResolvedValue(true);

    expect(await autoSendOrder("o1")).toBe("skipped");

    const lock = updates().find((s) => s.includes("SET status = 'processing'"));
    expect(lock).toContain("held_manual");
    expect(lock).toContain("copied_at IS NULL");
  });
});

describe("copyOrderForProcessing — only open orders", () => {
  it("refuses a delivered order instead of reopening it", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT status FROM orders")) return { rows: [{ status: "completed" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });

    const r = res();
    await copyOrderForProcessing({ params: { orderId: "o1" }, body: {} } as any, r as any);

    expect(r.code).toBe(409);
    expect(r.body.error).toMatch(/already delivered/i);
    expect(updates()).toHaveLength(0);
  });

  it("refuses a rejected order", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT status FROM orders")) return { rows: [{ status: "rejected" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });

    const r = res();
    await copyOrderForProcessing({ params: { orderId: "o1" }, body: {} } as any, r as any);

    expect(r.code).toBe(409);
    expect(updates()).toHaveLength(0);
  });

  it("sends a failed order to Retry/Confirm Fulfilled instead of 'processing'", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT status FROM orders")) return { rows: [{ status: "failed" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });

    const r = res();
    await copyOrderForProcessing({ params: { orderId: "o1" }, body: {} } as any, r as any);

    expect(r.code).toBe(409);
    expect(r.body.error).toMatch(/Retry Delivery/);
    expect(updates()).toHaveLength(0);
  });

  it("404s for an order that does not exist", async () => {
    const r = res();
    await copyOrderForProcessing({ params: { orderId: "nope" }, body: {} } as any, r as any);

    expect(r.code).toBe(404);
    expect(updates()).toHaveLength(0);
  });

  it("parks a pending order and keeps its delivery promise when no time is given", async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT status FROM orders")) return { rows: [{ status: "pending" }], rowCount: 1 };
      if (sql.includes("UPDATE orders")) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });

    const r = res();
    await copyOrderForProcessing({ params: { orderId: "o1" }, body: { copyFormat: "manual" } } as any, r as any);

    expect(r.code).toBe(200);
    expect(r.body.success).toBe(true);
    const update = updates().find((s) => s.includes("copied_at = CURRENT_TIMESTAMP"));
    expect(update).toContain("delivery_time_seconds = COALESCE($1, delivery_time_seconds)");
    expect(update).toContain("status IN ('pending', 'processing')");
    expect(mockQuery.mock.calls.find((c) => String(c[0]).includes("copied_at"))?.[1]).toEqual([null, "o1"]);
  });
});
