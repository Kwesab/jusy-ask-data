import { describe, expect, it } from "vitest";
import { purchaseStatusCopy, qrReceipt } from "./receipt-model";

/**
 * The QR ticket is built from the public purchase view, which is the only
 * shape a guest ever gets. These lock the parts that must not drift: the
 * status tone, the money, and the fact that masking actually hides the number.
 */

const completed = {
  reference: "CUST_REQ_ABC123",
  orderId: "ea50e089-faba-415e-b7ef-cde8ee8bd778",
  status: "completed",
  statusMessage: "Delivered. The network confirmed the data bundle.",
  packageName: "MTN 3GB",
  packageSize: "3GB",
  network: "mtn",
  recipientPhone: "0244099133",
  amount: 18,
  createdAt: "2026-12-05T10:00:00.000Z",
  completedAt: "2026-12-05T10:02:00.000Z",
  paidVia: "paystack",
};

const prefs = { showAmount: true, maskRecipient: false };

describe("qrReceipt", () => {
  it("marks a delivered sale as a success", () => {
    const model = qrReceipt(completed, prefs);
    expect(model.tone).toBe("success");
    expect(model.statusLabel).toBe("Delivered");
  });

  it("keeps a pending sale pending, not failed", () => {
    const model = qrReceipt({ ...completed, status: "processing" }, prefs);
    expect(model.tone).toBe("pending");
    expect(model.statusLabel).toBe("Processing");
  });

  it("shows the amount the guest actually paid", () => {
    const model = qrReceipt(completed, prefs);
    expect(model.amountPaid).toBe(18);
    expect(model.total).toBe(18);
    expect(model.amountLabel).toBe("Amount paid");
  });

  it("records that Paystack took the money", () => {
    const model = qrReceipt(completed, prefs);
    const paidFrom = model.details.find((d) => d.label === "Paid from");
    expect(paidFrom?.value).toBe("Paystack");
  });

  it("hides the number when masking is on", () => {
    const maskPrefs = { showAmount: true, maskRecipient: true };
    const model = qrReceipt(completed, maskPrefs);
    const deliveredTo = model.details.find((d) => d.label === "Delivered to");
    expect(String(deliveredTo?.value)).not.toContain("0244099133");
  });

  it("drops the amount when the guest hides it", () => {
    const model = qrReceipt(completed, { showAmount: false, maskRecipient: false });
    expect(model.amountPaid).toBeNull();
    expect(model.amountLabel).toBe("Data bundle");
    expect(model.amountText).toBe("3GB");
  });

  it("does not print an empty delivered row on a pending slip", () => {
    const model = qrReceipt({ ...completed, status: "processing", completedAt: null }, prefs);
    expect(model.details.some((d) => d.label === "Delivered")).toBe(false);
  });
});

describe("purchaseStatusCopy", () => {
  it("calls a delivered order delivered", () => {
    expect(purchaseStatusCopy("completed").chip).toBe("Delivered");
    expect(purchaseStatusCopy("delivered").tone).toBe("success");
  });

  it("calls a sent order processing, not failed", () => {
    const copy = purchaseStatusCopy("processing");
    expect(copy.tone).toBe("pending");
    expect(copy.title).toBe("Processing");
    expect(copy.chip).toBe("Processing");
  });

  it("tells a guest with a held order that the money is safe", () => {
    const copy = purchaseStatusCopy("review");
    expect(copy.tone).toBe("failed");
    expect(copy.detail.toLowerCase()).toContain("payment is safe");
  });

  it("falls back to a received order when the status is not known yet", () => {
    expect(purchaseStatusCopy(null).title).toBe("Pending");
    expect(purchaseStatusCopy(undefined).tone).toBe("pending");
  });
});
