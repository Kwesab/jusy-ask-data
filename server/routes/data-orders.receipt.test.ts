import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A receipt is one order plus the wallet reference that paid for it. It must
 * never hand a customer somebody else's order, and it must still render when
 * the optional wallet lookup finds nothing.
 */

const { mockQuery, mockSelfOrAdmin, mockDbAvailable } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockSelfOrAdmin: vi.fn(),
  mockDbAvailable: vi.fn(() => true),
}));

vi.mock("../database", async () => {
  const actual = await vi.importActual<typeof import("../database")>("../database");
  return {
    ...actual,
    query: mockQuery,
    isDatabaseAvailable: mockDbAvailable,
  };
});

vi.mock("../utils/admin-auth", async () => {
  const actual = await vi.importActual<typeof import("../utils/admin-auth")>(
    "../utils/admin-auth",
  );
  return { ...actual, checkSelfOrAdmin: mockSelfOrAdmin };
});

import { getOrderForReceipt } from "./data-orders";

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

const ORDER = {
  id: "order-1",
  user_id: "u1",
  network: "MTN",
  package_name: "MTN 1GB",
  package_size: "1 GB",
  phone_number: "0550356817",
  amount: "4.26",
  status: "completed",
  created_at: "2026-12-02T00:44:00.000Z",
  completed_at: "2026-12-02T01:03:00.000Z",
  payment_method: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockDbAvailable.mockReturnValue(true);
  mockSelfOrAdmin.mockResolvedValue({ ok: true, userId: "u1", isAdmin: false });
  mockQuery.mockImplementation(async (text: string) => {
    if (text.includes("FROM orders o")) return { rows: [{ ...ORDER }] };
    if (text.includes("FROM wallet_transactions"))
      return { rows: [{ transaction_id: "txn-9" }] };
    return { rows: [] };
  });
});

describe("getOrderForReceipt", () => {
  it("returns the owner's order with the wallet reference", async () => {
    const r = res();
    await getOrderForReceipt({ params: { orderId: "order-1" }, headers: {} } as any, r);
    expect(r.code).toBe(200);
    expect(r.body.success).toBe(true);
    expect(r.body.data.order.id).toBe("order-1");
    expect(r.body.data.order.transaction_id).toBe("txn-9");
  });

  it("still returns the order when no wallet reference was recorded", async () => {
    mockQuery.mockImplementation(async (text: string) => {
      if (text.includes("FROM orders o")) return { rows: [{ ...ORDER }] };
      return { rows: [] };
    });
    const r = res();
    await getOrderForReceipt({ params: { orderId: "order-1" }, headers: {} } as any, r);
    expect(r.code).toBe(200);
    expect(r.body.data.order.transaction_id).toBeNull();
  });

  it("refuses another customer's order", async () => {
    mockSelfOrAdmin.mockResolvedValue({
      ok: false,
      status: 403,
      error: "Not allowed",
    });
    const r = res();
    await getOrderForReceipt({ params: { orderId: "order-1" }, headers: {} } as any, r);
    expect(r.code).toBe(403);
    expect(r.body.success).toBe(false);
  });

  it("returns 404 for a missing order", async () => {
    mockQuery.mockImplementation(async () => ({ rows: [] }));
    const r = res();
    await getOrderForReceipt({ params: { orderId: "nope" }, headers: {} } as any, r);
    expect(r.code).toBe(404);
  });

  it("returns 503 while the database is down", async () => {
    mockDbAvailable.mockReturnValue(false);
    const r = res();
    await getOrderForReceipt({ params: { orderId: "order-1" }, headers: {} } as any, r);
    expect(r.code).toBe(503);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
