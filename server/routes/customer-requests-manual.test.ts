import { beforeEach, describe, expect, it, vi } from "vitest";

const { state, mockQuery, mockClientQuery, mockPurchase, mockAuto, mockSms } = vi.hoisted(() => ({
  state: { orderRow: null as any },
  mockQuery: vi.fn(),
  mockClientQuery: vi.fn(),
  mockPurchase: vi.fn(),
  mockAuto: vi.fn(),
  mockSms: vi.fn(async () => ({ success: true })),
}));

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  query: mockQuery,
  pool: { connect: async () => ({ query: mockClientQuery, release: () => {} }) },
}));
vi.mock("../services/paystack", () => ({
  initializeTransaction: vi.fn(),
  pesewasToGHS: (p: number) => p / 100,
  verifyTransaction: vi.fn(async () => ({
    status: true,
    data: {
      status: "success",
      amount: 4590, // GHS 45.90 = 45 + 2% fee
      metadata: {
        agentId: "agent-1", packageId: "pkg-1", phoneNumber: "0201234567", network: "telecel",
        packageName: "TELECEL 10GB", packageSize: "10GB", guestPrice: 45, paymentAmount: 45.9,
        commissionAmount: 3, linkOwnerRole: "agent",
      },
    },
  })),
}));
vi.mock("../services/data-purchase", () => ({ default: { purchaseData: mockPurchase } }));
vi.mock("../services/fulfilment-mode", () => ({ isAutoSendEnabled: mockAuto, forcedManualByEnv: () => false }));
vi.mock("../services/sms", () => ({ default: { send: mockSms, sendToUser: vi.fn() } }));

import { processCustomerRequestPayment } from "./customer-requests";

beforeEach(() => {
  vi.clearAllMocks();
  state.orderRow = null;
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM orders WHERE external_reference")) return { rows: state.orderRow ? [state.orderRow] : [] };
    if (sql.includes("role IN ('agent', 'sub-agent')")) return { rows: [{ id: "agent-1" }] };
    return { rows: [] };
  });
  mockClientQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("INSERT INTO orders")) return { rows: [{ id: "order-1" }] };
    if (sql.includes("FOR UPDATE")) return { rows: [{ external_provider: null, held_manual: false, amount: "45.00" }] };
    return { rows: [] };
  });
});

const sql = () => mockClientQuery.mock.calls.map((c) => String(c[0])).join("\n");

describe("QR purchase when order sending is Manual", () => {
  it("does not send the order: it waits for the admin, with the commission held", async () => {
    mockAuto.mockResolvedValue(false);
    const res = await processCustomerRequestPayment("CUST_REQ_1");

    expect(res).toMatchObject({ success: true, data: { orderId: "order-1", status: "pending", waitingForAdmin: true } });
    expect(mockPurchase).not.toHaveBeenCalled();
    expect(sql()).toContain("SET held_manual = true");
    expect(sql()).toContain("INSERT INTO pending_commissions");
    expect(mockSms).toHaveBeenCalledWith("0201234567", "qr_purchase", expect.any(String));
  });

  it("is not treated as an interrupted purchase when it is checked again", async () => {
    mockAuto.mockResolvedValue(false);
    state.orderRow = { id: "order-1", status: "pending", external_provider: null, held_manual: true, stale: true };
    const res = await processCustomerRequestPayment("CUST_REQ_1");

    expect(res).toMatchObject({ success: true, data: { waitingForAdmin: true } });
    expect(mockQuery.mock.calls.some((c) => String(c[0]).includes("needs_manual_review = true"))).toBe(false);
  });
});

describe("QR purchase when order sending is Automatic", () => {
  it("still sends straight to the provider", async () => {
    mockAuto.mockResolvedValue(true);
    mockPurchase.mockResolvedValue({ success: true, provider: "afaportal", externalId: "DT-1", data: { status: "processing" } });
    await processCustomerRequestPayment("CUST_REQ_1");
    expect(mockPurchase).toHaveBeenCalledTimes(1);
  });
});
