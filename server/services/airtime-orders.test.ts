import { beforeEach, describe, expect, it, vi } from "vitest";

let userBalance = 100;
let credits = 0;
const ledger: any[] = [];
let orderRow: any = {
  id: "a1",
  user_id: "u1",
  idempotency_key: "key-12345678",
  network: "MTN",
  phone_number: "0241234567",
  recipient_e164: null,
  face_value: "20.00",
  fee: "0.00",
  amount_charged: "20.00",
  status: "processing",
  provider_order_id: null,
  provider_status: "unconfirmed",
  supplier_reference: null,
  correlation_id: null,
  is_refunded: false,
  refunded_at: null,
  failure_reason: null,
  attempts: 1,
  last_attempt_at: null,
  needs_review: false,
  created_at: "2026-12-02T00:00:00.000Z",
  updated_at: "2026-12-02T00:00:00.000Z",
  completed_at: null,
};

const client = {
  query: vi.fn(async (text: string, params?: any[]) => {
    if (text === "BEGIN" || text === "COMMIT" || text === "ROLLBACK") return { rows: [] };
    if (text.includes("FROM airtime_orders") && text.includes("FOR UPDATE")) {
      return { rows: orderRow ? [{ ...orderRow }] : [] };
    }
    if (text.includes("UPDATE users SET wallet_balance = wallet_balance +")) {
      userBalance += Number(params?.[0] || 0);
      credits += 1;
      return { rows: [] };
    }
    if (text.includes("INSERT INTO wallet_transactions")) {
      ledger.push({ amount: params?.[1], type: "credit" });
      return { rows: [] };
    }
    if (text.includes("UPDATE airtime_orders") && text.includes("status = 'refunded'")) {
      orderRow = {
        ...orderRow,
        status: "refunded",
        is_refunded: true,
        refunded_at: "2026-12-02T00:05:00.000Z",
        failure_reason: params?.[1] ?? orderRow.failure_reason,
        needs_review: params?.[2] ? true : orderRow.needs_review,
      };
      return { rows: [{ ...orderRow }] };
    }
    return { rows: [] };
  }),
  release: vi.fn(),
};

vi.mock("../database", () => ({
  query: vi.fn(async () => ({ rows: [] })),
  pool: { connect: async () => client },
}));

describe("airtime fees", () => {
  it("defaults to zero — face value only", async () => {
    const { airtimeFeeFor } = await import("./airtime-orders");
    expect(airtimeFeeFor(20, {} as any)).toBe(0);
  });

  it("adds percent and flat, rounded to pesewas", async () => {
    const { airtimeFeeFor } = await import("./airtime-orders");
    expect(airtimeFeeFor(20, { AIRTIME_FEE_PERCENT: "1.5" } as any)).toBe(0.3);
    expect(
      airtimeFeeFor(20, { AIRTIME_FEE_PERCENT: "1.5", AIRTIME_FEE_FLAT: "0.5" } as any),
    ).toBe(0.8);
    expect(airtimeFeeFor(10, { AIRTIME_FEE_FLAT: "0.333" } as any)).toBe(0.33);
  });
});

describe("airtime provider fees and profit", () => {
  it("charges no provider fee on DataSika", async () => {
    const { providerFeeFor, airtimeProfitFor } = await import("./airtime-orders");
    expect(providerFeeFor(20, "datasika", {} as any)).toBe(0);
    expect(airtimeProfitFor({ faceValue: 20, fee: 0.5, provider: "datasika" }, {} as any)).toBe(0.5);
  });

  it("adds Techlink's configured service fee", async () => {
    const { providerFeeFor, airtimeProfitFor } = await import("./airtime-orders");
    const env = { TECHLINK_FEE_PERCENT: "1", TECHLINK_FEE_FLAT: "0.1" } as any;
    expect(providerFeeFor(20, "techlink", env)).toBe(0.3);
    expect(airtimeProfitFor({ faceValue: 20, fee: 0.5, provider: "techlink" }, env)).toBe(0.2);
  });

  it("reports a loss when the customer fee does not cover the provider fee", async () => {
    const { airtimeProfitFor } = await import("./airtime-orders");
    expect(
      airtimeProfitFor(
        { faceValue: 20, fee: 0.1, provider: "techlink" },
        { TECHLINK_FEE_PERCENT: "1", TECHLINK_FEE_FLAT: "0.1" } as any,
      ),
    ).toBe(-0.2);
  });
});

describe("airtimeOrderView", () => {
  it("returns numbers, never SQL decimal strings", async () => {
    const { airtimeOrderView } = await import("./airtime-orders");
    const view = airtimeOrderView(orderRow);
    expect(view.faceValue).toBe(20);
    expect(view.fee).toBe(0);
    expect(view.amountCharged).toBe(20);
    expect(view.isRefunded).toBe(false);
    expect(typeof view.faceValue).toBe("number");
  });
});

describe("refundAirtimeOrder", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    userBalance = 100;
    credits = 0;
    ledger.length = 0;
    orderRow = {
      ...orderRow,
      status: "processing",
      is_refunded: false,
      refunded_at: null,
      failure_reason: null,
      payment_method: "wallet",
      payment_reference: null,
      paid_at: null,
    };
  });

  it("credits the wallet and marks the order refunded once", async () => {
    const { refundAirtimeOrder } = await import("./airtime-orders");
    const refunded = await refundAirtimeOrder("a1", "Provider reported failed.");
    expect(refunded?.status).toBe("refunded");
    expect(refunded?.is_refunded).toBe(true);
    expect(userBalance).toBe(120);
    expect(credits).toBe(1);
    expect(ledger).toHaveLength(1);
  });

  it("is a no-op on a second call (no double credit)", async () => {
    const { refundAirtimeOrder } = await import("./airtime-orders");
    await refundAirtimeOrder("a1", "Provider reported failed.");
    await refundAirtimeOrder("a1", "Provider reported failed.");
    expect(userBalance).toBe(120);
    expect(credits).toBe(1);
    expect(ledger).toHaveLength(1);
  });

  it("never credits wallet money for a card-paid top-up", async () => {
    orderRow = {
      ...orderRow,
      status: "processing",
      payment_method: "paystack",
      payment_reference: "AIRTIME_1",
      paid_at: "2026-12-02T00:00:10.000Z",
      is_refunded: false,
    };
    const { refundAirtimeOrder } = await import("./airtime-orders");
    const refunded = await refundAirtimeOrder("a1", "Provider reported failed.");
    expect(userBalance).toBe(100);
    expect(credits).toBe(0);
    expect(ledger).toHaveLength(0);
    expect(refunded?.needs_review).toBe(true);
    expect(refunded?.failure_reason).toContain("Paystack");
  });
});
