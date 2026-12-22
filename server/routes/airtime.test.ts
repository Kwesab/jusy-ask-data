import { beforeEach, describe, expect, it, vi } from "vitest";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "test-secret";

let userBalance = 100;
let callerRole = "customer";
let existingOrder: any = null;
let debitResult: any = null;
let queriedOrder: any = null;
let sendOutcome: any = null;
let debitCalls = 0;
let feeValue = 0;
let initResult: any = null;
let verifyResult: any = null;
let cardOrder: any = null;

function row(overrides: Record<string, any> = {}) {
  return {
    id: "a1",
    user_id: "u1",
    idempotency_key: "airtime-test-0001",
    network: "MTN",
    phone_number: "0241234567",
    recipient_e164: "+233241234567",
    face_value: "20.00",
    fee: "0.00",
    amount_charged: "20.00",
    status: "delivered",
    provider_order_id: "SLA-1",
    provider_status: "delivered",
    supplier_reference: null,
    correlation_id: "corr-1",
    is_refunded: false,
    refunded_at: null,
    failure_reason: null,
    attempts: 1,
    last_attempt_at: null,
    needs_review: false,
    created_at: "2026-12-02T00:00:00.000Z",
    updated_at: "2026-12-02T00:00:00.000Z",
    completed_at: "2026-12-02T00:00:05.000Z",
    user_phone: "0241234567",
    first_name: "Ama",
    last_name: "Mensah",
    ...overrides,
  };
}

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  query: vi.fn(async (text: string) => {
    if (text.includes("SELECT id, role, is_active FROM users")) {
      return { rows: [{ id: "u1", role: callerRole, is_active: true }] };
    }
    if (text.includes("SELECT wallet_balance FROM users")) {
      return { rows: [{ wallet_balance: String(userBalance) }] };
    }
    if (text.includes("SELECT email FROM users")) {
      return { rows: [{ email: "buyer@example.com" }] };
    }
    return { rows: [] };
  }),
}));

const CATALOG = {
  available: true,
  reason: null,
  pricing: "face_value",
  networks: [
    { network: "MTN", min: 1, max: 1000, fixedAmounts: null, currency: "GHS" },
    { network: "Telecel", min: 1, max: 500, fixedAmounts: null, currency: "GHS" },
    { network: "AirtelTigo", min: 1, max: 500, fixedAmounts: null, currency: "GHS" },
  ],
};

vi.mock("../services/datasika-api", () => {
  class DataSikaError extends Error {
    code: string;
    httpStatus: number;
    detail: string;
    refunded: boolean;
    retryAfterSec: number;
    ambiguous: boolean;
    constructor(input: any) {
      super(input.detail || input.code);
      this.name = "DataSikaError";
      this.code = input.code;
      this.httpStatus = input.httpStatus;
      this.detail = input.detail || "";
      this.refunded = Boolean(input.refunded);
      this.retryAfterSec = Number(input.retryAfterSec) || 0;
      this.ambiguous = Boolean(input.ambiguous);
    }
  }
  return {
    DataSikaError,
    getCatalog: async () => ({ data: {}, correlationId: "corr-catalog" }),
    parseAirtimeCatalog: () => CATALOG,
    getAirtimeStatus: async () => ({ data: { status: "delivered" }, correlationId: "corr-status" }),
  };
});

vi.mock("../services/airtime-orders", () => ({
  ensureAirtimeOrdersTable: async () => {},
  findAirtimeOrderByKey: async () => existingOrder,
  findAirtimeOrderByPaymentReference: async () => cardOrder,
  createAirtimeOrderWithDebit: async () => {
    debitCalls += 1;
    return debitResult;
  },
  getAirtimeOrderById: async () => queriedOrder,
  listAirtimeOrdersForUser: async () => [],
  markAirtimeForReview: async (id: string, reason: string) => ({
    ...queriedOrder,
    needs_review: true,
    failure_reason: reason,
  }),
  refundAirtimeOrder: async (id: string, reason: string) => ({
    ...queriedOrder,
    status: "refunded",
    is_refunded: true,
    failure_reason: reason,
  }),
  airtimeFeeFor: () => feeValue,
  providerFeeFor: () => 0,
  roundMoney: (value: number) => Math.round((value + Number.EPSILON) * 100) / 100,
  airtimeOrderView: (item: any) => ({
    id: item.id,
    network: item.network,
    phoneNumber: item.phone_number,
    recipient: item.recipient_e164 ?? null,
    faceValue: Number(item.face_value || 0),
    fee: Number(item.fee || 0),
    amountCharged: Number(item.amount_charged || 0),
    status: item.status,
    providerStatus: item.provider_status ?? null,
    providerOrderId: item.provider_order_id ?? null,
    isRefunded: Boolean(item.is_refunded),
    failureReason: item.failure_reason ?? null,
    needsReview: Boolean(item.needs_review),
    createdAt: item.created_at,
    completedAt: item.completed_at ?? null,
    refundedAt: item.refunded_at ?? null,
  }),
}));

vi.mock("../services/airtime-processor", () => ({
  sendAirtimeOrder: async () => sendOutcome,
  applyProviderOrder: async () => sendOutcome,
  refreshProviderOrder: async () => sendOutcome,
}));

vi.mock("../services/airtime-paystack", () => ({
  initializeAirtimeCardPayment: async () => initResult,
  completeAirtimeCardPayment: async () => verifyResult,
}));

vi.mock("../utils/rate-limiter", () => ({
  checkRateLimitDb: async () => ({ allowed: true, retryAfterMs: 0 }),
}));

function reqWith(
  body: any = {},
  options: { orderId?: string; userId?: string } = {},
) {
  return {
    headers: {
      authorization: `Bearer ${jwt.sign({ userId: options.userId || "u1" }, "test-secret")}`,
    },
    params: options.orderId ? { orderId: options.orderId } : {},
    body,
    protocol: "http",
    get: () => "localhost",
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
  res.setHeader = vi.fn();
  return res;
}

const GOOD_BODY = {
  network: "MTN",
  phone: "0241234567",
  amount: 20,
  idempotencyKey: "airtime-test-0001",
};

describe("airtime routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    userBalance = 100;
    callerRole = "customer";
    existingOrder = null;
    queriedOrder = null;
    debitCalls = 0;
    feeValue = 0;
    initResult = null;
    verifyResult = null;
    cardOrder = null;
    debitResult = { ok: true, order: row({ status: "pending", provider_order_id: null }) };
    sendOutcome = { state: "delivered", order: row() };
  });

  it("returns the catalog with wallet balance", async () => {
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.getAirtimeCatalog(reqWith(), res);
    expect(res.body.success).toBe(true);
    expect(res.body.data.networks).toHaveLength(3);
    expect(res.body.data.walletBalance).toBe(100);
    expect(res.body.data.fee).toEqual({ percent: 0, flat: 0 });
  });

  it("rejects a number that belongs to another network before debiting", async () => {
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.purchaseAirtime(
      reqWith({ ...GOOD_BODY, phone: "0201234567", idempotencyKey: "airtime-test-0002" }),
      res,
    );
    expect(res.statusCode).toBe(400);
    expect(res.body.success).toBe(false);
    expect(debitCalls).toBe(0);
  });

  it("rejects an amount outside the provider rule before debiting", async () => {
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.purchaseAirtime(
      reqWith({ ...GOOD_BODY, amount: 2000, idempotencyKey: "airtime-test-0003" }),
      res,
    );
    expect(res.statusCode).toBe(400);
    expect(debitCalls).toBe(0);
  });

  it("delivers a successful top-up", async () => {
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.purchaseAirtime(reqWith(GOOD_BODY), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.order.status).toBe("delivered");
    expect(debitCalls).toBe(1);
  });

  it("replays an existing order for the same idempotency key (no second debit)", async () => {
    existingOrder = row({ status: "processing", provider_order_id: null });
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.purchaseAirtime(reqWith(GOOD_BODY), res);
    expect(res.statusCode).toBe(202);
    expect(res.body.success).toBe(true);
    expect(res.body.data.replayed).toBe(true);
    expect(debitCalls).toBe(0);
  });

  it("returns the money when the provider rejects the top-up", async () => {
    sendOutcome = {
      state: "refunded",
      order: row({ status: "refunded", is_refunded: true }),
      errorCode: "airtime_failed",
      httpStatus: 502,
      message: "The network rejected this top-up. Your money is back in your wallet.",
    };
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.purchaseAirtime(reqWith(GOOD_BODY), res);
    expect(res.statusCode).toBe(502);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe("airtime_failed");
    expect(res.body.data.order.status).toBe("refunded");
  });

  it("keeps an unconfirmed order open instead of refunding", async () => {
    sendOutcome = { state: "processing", order: row({ status: "processing" }) };
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.purchaseAirtime(reqWith(GOOD_BODY), res);
    expect(res.statusCode).toBe(202);
    expect(res.body.success).toBe(true);
    expect(res.body.data.retryable).toBe(true);
    expect(res.body.data.order.status).toBe("processing");
  });

  it("refuses a purchase the wallet cannot cover", async () => {
    debitResult = { ok: false, reason: "insufficient_balance", balance: 5 };
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.purchaseAirtime(reqWith(GOOD_BODY), res);
    expect(res.statusCode).toBe(402);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe("INSUFFICIENT_WALLET_BALANCE");
  });

  it("does not show another user's order", async () => {
    queriedOrder = row({ user_id: "u2", status: "delivered" });
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.getAirtimeOrderStatus(reqWith({}, { orderId: "a1" }), res);
    expect(res.statusCode).toBe(403);
  });

  it("shows the owner their own order", async () => {
    queriedOrder = row({ user_id: "u1", status: "delivered" });
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.getAirtimeOrderStatus(reqWith({}, { orderId: "a1" }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.data.order.status).toBe("delivered");
  });

  it("lets an admin refund an open review order", async () => {
    callerRole = "admin";
    queriedOrder = row({ status: "processing", needs_review: true });
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.refundAirtimeOrderByAdmin(reqWith({}, { orderId: "a1" }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.order.status).toBe("refunded");
  });

  it("refuses to refund a delivered order", async () => {
    callerRole = "admin";
    queriedOrder = row({ status: "delivered", needs_review: false });
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.refundAirtimeOrderByAdmin(reqWith({}, { orderId: "a1" }), res);
    expect(res.statusCode).toBe(409);
  });

  it("does not let a customer refund their own order", async () => {
    callerRole = "customer";
    queriedOrder = row({ status: "processing", needs_review: true });
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.refundAirtimeOrderByAdmin(reqWith({}, { orderId: "a1" }), res);
    expect(res.statusCode).toBe(403);
  });

  it("rejects non-wallet paymentMethod on purchaseAirtime before debiting", async () => {
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.purchaseAirtime(
      reqWith({ ...GOOD_BODY, paymentMethod: "card" }),
      res,
    );
    expect(res.statusCode).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe("WALLET_ONLY");
    expect(debitCalls).toBe(0);
  });

  it("rejects starting a new card payment because airtime is wallet-only", async () => {
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.initializeAirtimeCard(
      reqWith({ ...GOOD_BODY, idempotencyKey: "airtime-card-0001" }),
      res,
    );
    expect(res.statusCode).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe("WALLET_ONLY");
    expect(debitCalls).toBe(0);
  });

  it("refuses a reference that is not an airtime payment", async () => {
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.verifyAirtimeCard(reqWith({ reference: "TOPUP_123" }), res);
    expect(res.statusCode).toBe(400);
  });

  it("verifies the owner's card payment and reports delivery", async () => {
    cardOrder = row({
      user_id: "u1",
      status: "pending",
      payment_method: "paystack",
      payment_reference: "AIRTIME_1",
    });
    verifyResult = {
      ok: true,
      order: row({ status: "delivered", payment_method: "paystack" }),
      state: "delivered",
      message: "Airtime delivered.",
    };
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.verifyAirtimeCard(reqWith({ reference: "AIRTIME_1" }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.data.state).toBe("delivered");
    expect(res.body.data.order.status).toBe("delivered");
  });

  it("does not verify somebody else's card payment", async () => {
    cardOrder = row({
      user_id: "u2",
      status: "pending",
      payment_method: "paystack",
      payment_reference: "AIRTIME_1",
    });
    const mod = await import("./airtime");
    const res = mockRes();
    await mod.verifyAirtimeCard(reqWith({ reference: "AIRTIME_1" }), res);
    expect(res.statusCode).toBe(403);
  });
});
