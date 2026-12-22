import { describe, expect, it } from "vitest";
import { SMS_MAX_LENGTH, fitSms, smsText } from "./sms-messages";

// Longest realistic values for every placeholder.
const pkg = "AT BigTime 100GB";
const recipient = "0241234567";
const amount = 12345.67;

const samples: Record<string, string> = {
  test: smsText.test(),
  orderPlaced: smsText.orderPlaced({ pkg, recipient, amount }),
  orderPlacedProcessing: smsText.orderPlaced({ pkg, recipient, amount, status: "processing" }),
  orderPlacedFailed: smsText.orderPlaced({ pkg, recipient, amount, status: "failed" }),
  orderDelivered: smsText.orderDelivered({ pkg, recipient }),
  orderRefunded: smsText.orderRefunded({ pkg, recipient, amount }),
  qrPurchase: smsText.qrPurchase({ pkg, recipient, amount }),
  walletTopUp: smsText.walletTopUp({ amount, balance: 99999.99 }),
  accountApproved: smsText.accountApproved({ firstName: "Oluwaseun-Akintunde-Bartholomew" }),
  withdrawalSent: smsText.withdrawalSent({ amount }),
  withdrawalPaid: smsText.withdrawalPaid({ amount }),
  withdrawalRejected: smsText.withdrawalRejected({ amount, reason: "Your payout account name does not match your registered name, please update it" }),
  withdrawalFailed: smsText.withdrawalFailed({ amount }),
  checkerVoucher: smsText.checkerVoucher({ type: "WASSCE", serial: "WRC1234567890123", pin: "123456789012", index: 10, total: 10 }),
  afaApproved: smsText.afaApproved({ name: "Abena Serwaa Oforiwaa Asantewaa-Boateng" }),
  afaRejected: smsText.afaRejected({ name: "Abena Serwaa Oforiwaa Asantewaa-Boateng", refunded: 20 }),
  passwordResetCode: smsText.passwordResetCode({ code: "123456", minutes: 10 }),
  passwordChanged: smsText.passwordChanged(),
  applicationUpdate: smsText.applicationUpdate({ kind: "business certificate", reference: "CERT-20261026-ABC123", status: "rejected" }),
};

describe("SMS templates", () => {
  it("the order text says what the provider said", () => {
    expect(smsText.orderPlaced({ pkg, recipient, amount, status: "processing" })).toMatch(/being processed/);
    expect(smsText.orderPlaced({ pkg, recipient, amount, status: "failed" })).toMatch(/did not go through yet/);
    expect(smsText.orderPlaced({ pkg, recipient, amount, status: "pending" })).toMatch(/received/);
    for (const status of ["processing", "failed", "review", "pending"] as const) {
      expect(smsText.orderPlaced({ pkg, recipient, amount, status })).not.toMatch(/has been delivered/);
    }
    expect(smsText.orderDelivered({ pkg, recipient })).toMatch(/has been delivered/);
  });


  for (const [name, text] of Object.entries(samples)) {
    it(`${name} fits in one ${SMS_MAX_LENGTH}-character SMS (${text.length})`, () => {
      expect(text.length).toBeLessThanOrEqual(SMS_MAX_LENGTH);
    });
  }

  it("fitSms never lets a message exceed the limit", () => {
    expect(fitSms("x".repeat(400)).length).toBe(SMS_MAX_LENGTH);
    expect(fitSms("  short   message ")).toBe("short message");
  });
});
