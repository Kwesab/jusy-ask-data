/**
 * Every customer text the platform sends, in one place.
 *
 * Moolre allows 160 characters per message, so each template stays inside it
 * (sms-messages.test.ts checks the longest realistic values). Keep them short,
 * plain and actionable: what happened, the amount, what happens next.
 */

export const SMS_MAX_LENGTH = 160;

const BRAND = "JEHUCAL";
const SITE = "jehucal.com";
const ghs = (n: number) => `GHS ${Number(n || 0).toFixed(2)}`;

/** Where a data order stands right after it was sent to the provider. */
export type OrderSendStatus = "completed" | "processing" | "failed" | "review" | "pending";

export type SmsEvent =
  | "test"
  | "order_placed"
  | "order_delivered"
  | "order_refunded"
  | "qr_purchase"
  | "wallet_topup"
  | "account_approved"
  | "withdrawal_sent"
  | "withdrawal_paid"
  | "withdrawal_rejected"
  | "withdrawal_failed"
  | "checker_voucher"
  | "afa_approved"
  | "afa_rejected"
  | "application_update"
  | "password_reset"
  | "password_changed"
  | "security_alert";

export const SMS_EVENT_LABELS: Record<SmsEvent, string> = {
  test: "Test message",
  order_placed: "Data order received (wallet)",
  order_delivered: "Data delivered",
  order_refunded: "Order refunded",
  qr_purchase: "QR / cash purchase confirmed",
  wallet_topup: "Wallet top-up",
  account_approved: "Account approved",
  withdrawal_sent: "Withdrawal approved",
  withdrawal_paid: "Withdrawal paid",
  withdrawal_rejected: "Withdrawal rejected",
  withdrawal_failed: "Withdrawal failed, refunded",
  checker_voucher: "Result checker serial & PIN",
  afa_approved: "AFA registration approved",
  afa_rejected: "AFA registration rejected",
  application_update: "Certificate / passport update",
  password_reset: "Password reset code",
  password_changed: "Password changed",
  security_alert: "Security alert (admin)",
};

/** Hard stop at the provider limit, so an unusually long value can't break a send. */
export function fitSms(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= SMS_MAX_LENGTH ? clean : clean.slice(0, SMS_MAX_LENGTH - 1) + "…";
}

export const smsText = {
  test: () => `${BRAND}: test message. If you can read this, SMS is working.`,

  /** Matches what the provider said when the order was sent. */
  orderPlaced: (o: { pkg: string; recipient: string; amount: number; status?: OrderSendStatus }) =>
    o.status === "processing"
      ? `${BRAND}: ${o.pkg} for ${o.recipient} is being processed. We will text you when it is delivered.`
      : o.status === "failed" || o.status === "review"
        ? `${BRAND}: ${o.pkg} for ${o.recipient} did not go through yet. We are checking it and will update you.`
        : `${BRAND}: ${o.pkg} for ${o.recipient} received. We will text you when it is delivered.`,

  /** Sent once, when the provider (or an admin) confirms delivery. */
  orderDelivered: (o: { pkg: string; recipient: string }) =>
    `${BRAND}: ${o.pkg} for ${o.recipient} has been delivered.`,

  orderRefunded: (o: { pkg: string; recipient: string; amount: number }) =>
    `${BRAND}: ${o.pkg} for ${o.recipient} could not be delivered. ${ghs(o.amount)} has been refunded to your wallet.`,

  qrPurchase: (o: { pkg: string; recipient: string; amount: number }) =>
    `${BRAND}: payment received. We will text you when ${o.pkg} is delivered.`,

  walletTopUp: (o: { amount: number; balance: number }) =>
    `${BRAND}: ${ghs(o.amount)} added to your wallet. New balance: ${ghs(o.balance)}.`,

  accountApproved: (o: { firstName?: string | null }) =>
    `${BRAND}: Hi ${(o.firstName || "there").slice(0, 20)}, your account is approved. Log in at ${SITE} to start buying.`,

  withdrawalSent: (o: { amount: number }) =>
    `${BRAND}: your withdrawal of ${ghs(o.amount)} is approved and on its way to your account.`,

  withdrawalPaid: (o: { amount: number }) =>
    `${BRAND}: your withdrawal of ${ghs(o.amount)} has been paid.`,

  withdrawalRejected: (o: { amount: number; reason?: string | null }) =>
    `${BRAND}: your withdrawal of ${ghs(o.amount)} was not approved and is back in your balance.` +
    (o.reason ? ` ${String(o.reason).slice(0, 50)}` : ""),

  withdrawalFailed: (o: { amount: number }) =>
    `${BRAND}: your withdrawal of ${ghs(o.amount)} could not be sent, so it is back in your balance. Please check your payout details.`,

  checkerVoucher: (o: { type: string; serial: string; pin: string; index?: number; total?: number }) =>
    `${BRAND} ${o.type} checker${o.total && o.total > 1 ? ` ${o.index}/${o.total}` : ""}: Serial ${o.serial} PIN ${o.pin}. Keep it safe.`,

  afaApproved: (o: { name?: string | null }) =>
    `${BRAND}: MTN AFA registration${o.name ? ` for ${String(o.name).slice(0, 30)}` : ""} is approved.`,

  afaRejected: (o: { name?: string | null; refunded: number; guest?: boolean }) =>
    `${BRAND}: MTN AFA registration${o.name ? ` for ${String(o.name).slice(0, 30)}` : ""} was not approved.` +
    (o.guest
      ? " Contact support on WhatsApp for your refund."
      : o.refunded > 0 ? ` ${ghs(o.refunded)} refunded to your wallet.` : ""),

  passwordResetCode: (o: { code: string; minutes: number }) =>
    `${BRAND}: your password reset code is ${o.code}. It expires in ${o.minutes} minutes. Never share it. We will never ask for it.`,

  passwordChanged: () =>
    `${BRAND}: your password was just changed. If this wasn't you, contact us right away.`,

  applicationUpdate: (o: { kind: string; reference: string; status: string }) => {
    const what: Record<string, string> = {
      processing: "is being processed",
      ready: "is ready",
      completed: "is complete",
      rejected: "was not approved. Contact us for details",
    };
    return `${BRAND}: your ${o.kind} application ${o.reference} ${what[o.status] ?? `is now ${o.status}`}.`;
  },
};
