import { describe, expect, it, vi, beforeEach } from "vitest";

const writes: { text: string; params?: any[] }[] = [];
let storedPayment: any = null;
let existingDupes: any[] = [];

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  query: vi.fn(async (text: string, params?: any[]) => {
    if (text.includes("AFA registration") && text.includes("LIMIT 1")) return { rows: existingDupes };
    if (text.includes("INSERT INTO afa_guest_payments")) writes.push({ text, params });
    return { rows: [] };
  }),
  pool: {
    connect: async () => ({
      query: vi.fn(async (text: string, params?: any[]) => {
        if (text.includes("FROM afa_guest_payments")) return { rows: storedPayment ? [storedPayment] : [] };
        if (text.includes("INSERT INTO wallet_transactions")) {
          writes.push({ text, params });
          return { rows: [{ id: "reg-1" }] };
        }
        if (text.includes("UPDATE afa_guest_payments")) {
          storedPayment = { ...storedPayment, status: "completed", registration_id: params?.[0] };
        }
        return { rows: [] };
      }),
      release: () => {},
    }),
  },
}));

vi.mock("../utils/rate-limiter", () => ({ checkRateLimitDb: async () => ({ allowed: true }) }));

const initializeTransaction = vi.fn(async () => ({
  status: true,
  data: { authorization_url: "https://checkout.paystack.com/x" },
}));
vi.mock("../services/paystack", () => ({
  initializeTransaction: (...args: any[]) => (initializeTransaction as any)(...args),
  verifyTransaction: vi.fn(),
  pesewasToGHS: (p: number) => p / 100,
}));

import { initializeGuestAfaRegistration, completeGuestAfaPaymentByReference } from "./afa-guest";

/** No settings row in the mock: the default customer price applies. */
const AFA_GUEST_PRICE = 20;

function mockRes() {
  const res: any = {};
  res.status = vi.fn(() => res);
  res.json = vi.fn(() => res);
  return res;
}

const body = {
  fullName: "Ama Mensah",
  phoneNumber: "0241234567",
  town: "Kumasi",
  occupation: "Trader",
  idType: "Ghana Card",
  idNumber: "GHA-123456789-0",
  email: "ama@example.com",
};

beforeEach(() => {
  writes.length = 0;
  existingDupes = [];
  storedPayment = null;
  initializeTransaction.mockClear();
});

describe("guest AFA registration", () => {
  it("holds the form and starts a Paystack payment at the guest price, no account needed", async () => {
    const res = mockRes();
    await initializeGuestAfaRegistration({ headers: {}, body, ip: "1.1.1.1" } as any, res);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true, data: expect.objectContaining({ amount: AFA_GUEST_PRICE }) }),
    );
    expect(writes[0].params?.[0]).toMatch(/^AFA_G_/);
    expect(initializeTransaction).toHaveBeenCalledWith("ama@example.com", AFA_GUEST_PRICE, expect.stringMatching(/^AFA_G_/), expect.any(String), expect.any(Object));
  });

  it("refuses a registrant who is already pending or approved, before taking payment", async () => {
    existingDupes = [{ id: "old" }];
    const res = mockRes();
    await initializeGuestAfaRegistration({ headers: {}, body, ip: "1.1.1.1" } as any, res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(initializeTransaction).not.toHaveBeenCalled();
  });

  it("uses a random receipt email when none is given", async () => {
    const res = mockRes();
    await initializeGuestAfaRegistration({ headers: {}, body: { ...body, email: "" }, ip: "1.1.1.1" } as any, res);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(initializeTransaction).toHaveBeenCalledWith(
      expect.stringMatching(/^guest-[0-9a-f]{12}@billiontechnest\.com$/),
      expect.any(Number),
      expect.any(String),
      expect.any(String),
      expect.any(Object),
    );
  });

  it("rejects a bad Ghana Card number", async () => {
    const res = mockRes();
    await initializeGuestAfaRegistration({ headers: {}, body: { ...body, idNumber: "123" }, ip: "1.1.1.1" } as any, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("creates the registration once, with no user, however many times it is confirmed", async () => {
    storedPayment = {
      reference: "AFA_G_abc",
      full_name: "Ama Mensah",
      phone_number: "0241234567",
      town: "Kumasi",
      occupation: "Trader",
      id_type: "Ghana Card",
      id_number: "GHA-123456789-0",
      email: "ama@example.com",
      amount: "20",
      status: "pending",
    };
    await completeGuestAfaPaymentByReference("AFA_G_abc", 20);
    await completeGuestAfaPaymentByReference("AFA_G_abc", 20);
    const inserts = writes.filter((w) => w.text.includes("INSERT INTO wallet_transactions"));
    expect(inserts).toHaveLength(1);
    expect(inserts[0].text).toContain("VALUES (NULL, 'debit'");
    expect(inserts[0].params?.[1]).toContain("AFA registration (pending admin approval)");
  });

  it("does not create a registration when less than the fee was paid", async () => {
    storedPayment = { reference: "AFA_G_low", amount: "20", status: "pending" };
    await expect(completeGuestAfaPaymentByReference("AFA_G_low", 5)).rejects.toThrow(/less than/);
    expect(writes).toHaveLength(0);
  });
});
