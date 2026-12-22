/**
 * Airtime paid by card through Paystack.
 *
 * Unlike a wallet purchase, no wallet money is debited up front. The order is
 * stored as pending, the buyer is sent to Paystack, and the top-up is only
 * sent after the charge is verified. The webhook and the return page both
 * call `completeAirtimeCardPayment`; `markAirtimePaid` makes only one of them
 * win, so the bundle cannot be sent twice.
 */
import { randomUUID } from "node:crypto";
import {
  createPendingAirtimeOrder,
  findAirtimeOrderByPaymentReference,
  getAirtimeOrderById,
  markAirtimePaid,
  markAirtimePaymentFailed,
  markAirtimePaymentMismatch,
  roundMoney,
  type AirtimeOrderRow,
  type ProviderNetwork,
} from "./airtime-orders";
import { initializeTransaction, pesewasToGHS, verifyTransaction } from "./paystack";
import { calculatePaymentAmount, roundCurrency } from "../utils/wallet";
import { sendAirtimeOrder } from "./airtime-processor";

export interface CardPaymentStart {
  order: AirtimeOrderRow;
  reference: string;
  paymentAmount: number;
  authorizationUrl: string;
}

/** Create the pending order, then ask Paystack for a checkout URL. */
export async function initializeAirtimeCardPayment(input: {
  userId: string;
  network: ProviderNetwork;
  phoneNumber: string;
  faceValue: number;
  fee: number;
  idempotencyKey: string;
  email: string;
  callbackUrl: string;
  provider?: string;
}): Promise<CardPaymentStart | { duplicate: AirtimeOrderRow }> {
  const reference = `AIRTIME_${Date.now()}_${randomUUID().slice(0, 8).toUpperCase()}`;
  const created = await createPendingAirtimeOrder({
    userId: input.userId,
    network: input.network,
    phoneNumber: input.phoneNumber,
    faceValue: input.faceValue,
    fee: input.fee,
    idempotencyKey: input.idempotencyKey,
    paymentReference: reference,
    provider: input.provider,
  });
  if (created.ok === false) return { duplicate: created.order };

  const total = roundMoney(input.faceValue + input.fee);
  const paymentAmount = roundCurrency(calculatePaymentAmount(total));
  const separator = input.callbackUrl.includes("?") ? "&" : "?";
  const callbackUrl = `${input.callbackUrl}${separator}payment=success&reference=${encodeURIComponent(reference)}`;
  const result = await initializeTransaction(
    input.email,
    paymentAmount,
    reference,
    callbackUrl,
    {
      type: "airtime_purchase",
      airtimeOrderId: created.order.id,
      userId: input.userId,
      network: input.network,
      phone: input.phoneNumber,
      faceValue: input.faceValue,
      fee: input.fee,
      total,
      paymentAmount,
    },
  );

  if (!result.status || !result.data?.authorization_url) {
    await markAirtimePaymentFailed(
      created.order.id,
      result.message || "Paystack could not start the card payment.",
    );
    throw new Error(result.message || "Paystack could not start the card payment.");
  }

  return {
    order: created.order,
    reference,
    paymentAmount,
    authorizationUrl: result.data.authorization_url,
  };
}

export type CardPaymentResult = {
  ok: boolean;
  order: AirtimeOrderRow | null;
  state: "delivered" | "processing" | "failed" | "refunded" | "unknown";
  message: string;
  alreadyProcessed?: boolean;
};

/** Verify a Paystack charge and (once) send the airtime. Safe to call repeatedly. */
export async function completeAirtimeCardPayment(reference: string): Promise<CardPaymentResult> {
  const order = await findAirtimeOrderByPaymentReference(reference);
  if (!order) {
    return { ok: false, order: null, state: "unknown", message: "This payment is not linked to an airtime order." };
  }
  if (order.status === "delivered") {
    return { ok: true, order, state: "delivered", message: "Airtime delivered.", alreadyProcessed: true };
  }
  if (order.status === "refunded") {
    return { ok: false, order, state: "refunded", message: "This card payment was refunded.", alreadyProcessed: true };
  }

  let verification;
  try {
    verification = await verifyTransaction(reference);
  } catch (error: any) {
    return {
      ok: false,
      order,
      state: "processing",
      message: "We could not confirm the card payment yet. Check the status in a moment.",
    };
  }

  if (!verification.status || !verification.data) {
    return { ok: false, order, state: "processing", message: verification.message || "Could not verify the card payment." };
  }

  const data = verification.data as any;
  const paidAmount = pesewasToGHS(Number(data.amount || 0));
  const expected = Number(data.metadata?.paymentAmount) > 0
    ? roundCurrency(Number(data.metadata.paymentAmount))
    : roundCurrency(calculatePaymentAmount(Number(order.face_value) + Number(order.fee)));

  if (data.status !== "success") {
    const stillOpen = ["pending", "ongoing", "processing", "open"].includes(String(data.status).toLowerCase());
    if (!stillOpen) {
      await markAirtimePaymentFailed(order.id, `Paystack ${data.status}: ${data.gateway_response || "payment not successful"}.`);
    }
    return {
      ok: false,
      order: (await getAirtimeOrderById(order.id)) || order,
      state: stillOpen ? "processing" : "failed",
      message: stillOpen
        ? "Paystack is still confirming this card payment."
        : `Card payment ${data.status || "failed"}: ${data.gateway_response || "not successful"}.`,
    };
  }

  if (Math.abs(paidAmount - expected) > 0.1) {
    const note = `Card payment mismatch: expected GHS ${expected.toFixed(2)}, received GHS ${paidAmount.toFixed(2)}.`;
    await markAirtimePaymentMismatch(order.id, note);
    return { ok: false, order: (await getAirtimeOrderById(order.id)) || order, state: "unknown", message: note };
  }

  const paid = await markAirtimePaid(order.id, reference, paidAmount);
  if (!paid) {
    // Another caller (usually the webhook) already recorded the payment.
    const current = (await getAirtimeOrderById(order.id)) || order;
    return {
      ok: true,
      order: current,
      state: current.status === "delivered" ? "delivered" : "processing",
      message: current.status === "delivered" ? "Airtime delivered." : "We are confirming this top-up with the network.",
      alreadyProcessed: true,
    };
  }

  const outcome = await sendAirtimeOrder(paid);
  return { ok: outcome.state !== "refunded", order: outcome.order, state: outcome.state, message: "message" in outcome ? outcome.message : "" };
}
