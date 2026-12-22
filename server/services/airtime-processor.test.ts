import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AirtimeOrderRow } from "./airtime-orders";

vi.mock("./airtime-orders", () => ({
  claimAirtimeOrderForSend: vi.fn(),
  getAirtimeOrderById: vi.fn(),
  markAirtimeDelivered: vi.fn(),
  markAirtimeForReview: vi.fn(),
  refundAirtimeOrder: vi.fn(),
  updateAirtimeProviderState: vi.fn(),
}));

vi.mock("./datasika-api", () => {
  class DataSikaError extends Error {
    code: string;
    httpStatus: number;
    detail: string;
    ambiguous: boolean;
    constructor(input: any) {
      super(input.detail || input.code);
      this.name = "DataSikaError";
      this.code = input.code;
      this.httpStatus = input.httpStatus;
      this.detail = input.detail || "";
      this.ambiguous = Boolean(input.ambiguous);
    }
  }
  return {
    DataSikaError,
    buyAirtime: vi.fn(),
    getAirtimeStatus: vi.fn(),
  };
});

vi.mock("./techlink-api", () => {
  class TechlinkError extends Error {
    code: string;
    httpStatus: number;
    detail: string;
    ambiguous: boolean;
    constructor(input: any) {
      super(input.detail || input.code);
      this.name = "TechlinkError";
      this.code = input.code;
      this.httpStatus = input.httpStatus;
      this.detail = input.detail || "";
      this.ambiguous = Boolean(input.ambiguous);
    }
  }
  return {
    TechlinkError,
    buyAirtime: vi.fn(),
    getOrderStatus: vi.fn(),
  };
});

vi.mock("./airtime-status-poller", () => ({
  wakeAirtimeStatusPoller: vi.fn(),
}));

vi.mock("./provider-keys", () => ({
  refreshProviderKeysIfStale: vi.fn(async () => {}),
}));

function order(overrides: Partial<AirtimeOrderRow> = {}): AirtimeOrderRow {
  return {
    id: "a1",
    user_id: "u1",
    idempotency_key: "key-12345678",
    network: "MTN",
    phone_number: "0241234567",
    recipient_e164: null,
    face_value: "10.00",
    fee: "0.20",
    amount_charged: "10.20",
    status: "processing",
    provider: "techlink",
    payment_method: "wallet",
    payment_reference: null,
    paid_amount: null,
    paid_at: null,
    provider_order_id: null,
    provider_status: null,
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
    ...overrides,
  };
}

describe("airtime processor — Techlink", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("stores the Techlink order id and waits for delivery", async () => {
    const orders = await import("./airtime-orders");
    const techlink = await import("./techlink-api");
    vi.mocked(orders.claimAirtimeOrderForSend).mockResolvedValue(order());
    vi.mocked(techlink.buyAirtime).mockResolvedValue({
      data: {
        orderId: "ORD-7K2M9X4P",
        status: "processing",
        terminal: null,
        recipient: null,
        reference: null,
        message: null,
        newBalance: 244.9,
        raw: {},
      },
      correlationId: "corr-1",
    });
    vi.mocked(orders.updateAirtimeProviderState).mockResolvedValue(
      order({ provider_order_id: "ORD-7K2M9X4P", provider_status: "processing" }),
    );

    const { sendAirtimeOrder } = await import("./airtime-processor");
    const outcome = await sendAirtimeOrder(order());

    expect(outcome.state).toBe("processing");
    expect(orders.updateAirtimeProviderState).toHaveBeenCalledWith(
      "a1",
      expect.objectContaining({ providerOrderId: "ORD-7K2M9X4P" }),
    );
    expect(orders.refundAirtimeOrder).not.toHaveBeenCalled();
  });

  it("flags an ambiguous Techlink answer for review instead of retrying", async () => {
    const orders = await import("./airtime-orders");
    const techlink = await import("./techlink-api");
    vi.mocked(orders.claimAirtimeOrderForSend).mockResolvedValue(order());
    vi.mocked(techlink.buyAirtime).mockRejectedValue(
      new techlink.TechlinkError({
        code: "timeout",
        httpStatus: 0,
        detail: "Techlink GH did not answer in time.",
        ambiguous: true,
      }),
    );
    vi.mocked(orders.markAirtimeForReview).mockResolvedValue(
      order({ needs_review: true }),
    );

    const { sendAirtimeOrder } = await import("./airtime-processor");
    const outcome = await sendAirtimeOrder(order());

    expect(outcome.state).toBe("processing");
    expect(orders.markAirtimeForReview).toHaveBeenCalledTimes(1);
    expect(orders.refundAirtimeOrder).not.toHaveBeenCalled();
  });

  it("refunds a clear Techlink rejection exactly once", async () => {
    const orders = await import("./airtime-orders");
    const techlink = await import("./techlink-api");
    vi.mocked(orders.claimAirtimeOrderForSend).mockResolvedValue(order());
    vi.mocked(techlink.buyAirtime).mockRejectedValue(
      new techlink.TechlinkError({
        code: "insufficient_balance",
        httpStatus: 402,
        detail: "Insufficient wallet balance",
      }),
    );
    vi.mocked(orders.refundAirtimeOrder).mockResolvedValue(
      order({ status: "refunded", is_refunded: true }),
    );

    const { sendAirtimeOrder } = await import("./airtime-processor");
    const outcome = await sendAirtimeOrder(order());

    expect(outcome.state).toBe("refunded");
    expect(orders.refundAirtimeOrder).toHaveBeenCalledTimes(1);
    expect(orders.markAirtimeForReview).not.toHaveBeenCalled();
  });

  it("polls the provider recorded on the order", async () => {
    const orders = await import("./airtime-orders");
    const techlink = await import("./techlink-api");
    vi.mocked(techlink.getOrderStatus).mockResolvedValue({
      data: {
        orderId: "ORD-7K2M9X4P",
        status: "completed",
        terminal: "delivered",
        recipient: "0241234567",
        reference: null,
        message: null,
        newBalance: null,
        raw: {},
      },
      correlationId: "corr-2",
    });
    vi.mocked(orders.markAirtimeDelivered).mockResolvedValue(
      order({ status: "delivered", provider_order_id: "ORD-7K2M9X4P" }),
    );

    const { refreshProviderOrder } = await import("./airtime-processor");
    const outcome = await refreshProviderOrder(
      order({ provider_order_id: "ORD-7K2M9X4P" }),
    );

    expect(techlink.getOrderStatus).toHaveBeenCalledWith("ORD-7K2M9X4P");
    expect(outcome.state).toBe("delivered");
  });
});
