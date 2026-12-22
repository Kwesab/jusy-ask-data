import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  refundMessage,
  refundRejectedApplication,
  type RefundOutcome,
} from "./document-refunds";

/** SQL answer book: matches by what the query does, not by exact string. */
const stored: Record<string, any> = {};

vi.mock("../database", () => ({
  pool: {
    connect: vi.fn(async () => ({
      query: mockClientQuery,
      release: vi.fn(),
    })),
  },
}));

const mockClientQuery = vi.fn(async (text: string) => {
  if (/BEGIN|COMMIT|ROLLBACK/.test(text)) return { rows: [] };
  if (/amount_charged = \$2/.test(text)) {
    if (stored.amountCharged === 0) return { rows: [] }; // already refunded
    stored.amountCharged = 0;
    return { rows: [{ amount_charged: 50 }] };
  }
  if (/UPDATE users SET wallet_balance/.test(text)) {
    stored.walletCredited = true;
    return { rowCount: 1, rows: [] };
  }
  if (/INSERT INTO wallet_transactions/.test(text)) {
    stored.walletTransaction = true;
    return { rowCount: 1, rows: [] };
  }
  if (/SELECT reference, amount FROM document_payments/.test(text)) {
    return { rows: [{ reference: "DOC-G-TEST", amount: "50.00" }] };
  }
  return { rows: [] };
});

beforeEach(() => {
  for (const key of Object.keys(stored)) delete stored[key];
  mockClientQuery.mockClear();
});

const expectOk = (outcome: RefundOutcome): Extract<RefundOutcome, { ok: true }> => {
  if (outcome.ok === false) throw new Error(`refunded failed: ${outcome.error}`);
  return outcome;
};

describe("refundRejectedApplication", () => {
  it("credits the wallet for an account holder", async () => {
    const result = await refundRejectedApplication({
      applicationId: "11111111-1111-1111-1111-111111111111",
      table: "passport_applications",
      userId: "22222222-2222-2222-2222-222222222222",
      amountCharged: 50,
      reference: "PPT-1",
      kind: "passport",
    });
    expect(result).toMatchObject({ ok: true, amount: 50, via: "wallet" });
    expect(stored.walletCredited).toBe(true);
    expect(stored.walletTransaction).toBe(true);
  });

  it("moves no money for a guest and surfaces the card payment", async () => {
    const result = expectOk(
      await refundRejectedApplication({
        applicationId: "11111111-1111-1111-1111-111111111111",
        table: "passport_applications",
        userId: null,
        amountCharged: 50,
        reference: "PPT-1",
        kind: "passport",
      }),
    );
    expect(result.via).toBe("none");
    expect(result.cardPayment?.reference).toBe("DOC-G-TEST");
    expect(stored.walletCredited).toBeUndefined();
  });

  it("is idempotent — a repeated reject refunds nothing", async () => {
    const first = await refundRejectedApplication({
      applicationId: "11111111-1111-1111-1111-111111111111",
      table: "certificate_applications",
      userId: "22222222-2222-2222-2222-222222222222",
      amountCharged: 50,
      reference: "CERT-1",
      kind: "certificate",
    });
    expect(first).toMatchObject({ ok: true, amount: 50, via: "wallet" });

    // Second call: the claim is already taken, so nothing is paid again —
    // but the reject itself stays valid.
    const second = await refundRejectedApplication({
      applicationId: "11111111-1111-1111-1111-111111111111",
      table: "certificate_applications",
      userId: "22222222-2222-2222-2222-222222222222",
      amountCharged: 50,
      reference: "CERT-1",
      kind: "certificate",
    });
    expect(second).toMatchObject({ ok: true, amount: 0, via: "none" });
    expect(stored.amountCharged).toBe(0);
  });

  it("does nothing when no fee was charged", async () => {
    const result = await refundRejectedApplication({
      applicationId: "11111111-1111-1111-1111-111111111111",
      table: "certificate_applications",
      userId: null,
      amountCharged: 0,
      reference: "CERT-1",
      kind: "certificate",
    });
    expect(result).toMatchObject({ ok: true, amount: 0, via: "none" });
  });
});

describe("refundMessage", () => {
  it("tells the admin about a guest's card payment", () => {
    const message = refundMessage(
      { ok: true, amount: 0, via: "none", cardPayment: { reference: "DOC-G-1", amount: 50 } },
      "PPT-1",
      "passport",
    );
    expect(message).toContain("Paystack reference DOC-G-1");
    expect(message).toContain("No automatic refund");
  });

  it("reports wallet refunds plainly", () => {
    const message = refundMessage(
      { ok: true, amount: 50, via: "wallet" },
      "CERT-1",
      "certificate",
    );
    expect(message).toContain("refunded to the applicant's wallet");
  });
});
