/**
 * Applies a provider answer to our order. Shared by the purchase request, the
 * status endpoint and the background poller so every path makes the same
 * decision about delivering, waiting or refunding. DataSika and Techlink differ
 * only in how an answer is parsed and which errors are ambiguous.
 */
import {
  claimAirtimeOrderForSend,
  getAirtimeOrderById,
  markAirtimeDelivered,
  markAirtimeForReview,
  refundAirtimeOrder,
  updateAirtimeProviderState,
  type AirtimeOrderRow,
  type ProviderNetwork,
} from "./airtime-orders";
import {
  DataSikaError,
  buyAirtime,
  getAirtimeStatus,
  type DataSikaOrder,
} from "./datasika-api";
import {
  TechlinkError,
  buyAirtime as techlinkBuyAirtime,
  getOrderStatus as techlinkGetOrderStatus,
  type TechlinkOrder,
} from "./techlink-api";
import { wakeAirtimeStatusPoller } from "./airtime-status-poller";
import { recordTechlinkBalance } from "./airtime-balances";
import { refreshProviderKeysIfStale } from "./provider-keys";

export function upstreamOrderId(data: DataSikaOrder): string | null {
  const id = data?.order_id;
  return typeof id === "string" && id.trim() ? id.trim() : null;
}

export function upstreamStatus(data: DataSikaOrder): string {
  return String(data?.status || "").trim().toLowerCase();
}

export function providerFailureMessage(error: DataSikaError): string {
  const code = error.code;
  if (code === "insufficient_balance" || code === "spend_cap_exceeded") {
    return "Airtime is temporarily unavailable. Your money stayed in your wallet.";
  }
  if (
    code === "service_not_enabled_for_key" ||
    code === "service_unavailable" ||
    code === "team_service_off" ||
    code === "api_temporarily_disabled" ||
    code === "api_access_disabled" ||
    code === "system_offline" ||
    code === "missing_api_key" ||
    code === "ip_not_allowed"
  ) {
    return "Airtime is switched off right now. Your money stayed in your wallet.";
  }
  if (code === "network_mismatch") {
    return "That number does not belong to the selected network. Your money stayed in your wallet.";
  }
  if (code === "invalid_amount") {
    return error.detail || "That amount is not allowed for this network. Your money stayed in your wallet.";
  }
  if (code === "invalid_phone") {
    return "That phone number was not accepted. Your money stayed in your wallet.";
  }
  if (code === "rate_limited") {
    return "Too many top-ups right now. Try again in a moment. Your money stayed in your wallet.";
  }
  if (code === "airtime_failed") {
    return "The network rejected this top-up. Your money is back in your wallet.";
  }
  return "The top-up could not be completed. Your money is back in your wallet.";
}

export function providerFailureStatus(error: DataSikaError): number {
  if (error.code === "network_mismatch" || error.code.startsWith("invalid_")) return 400;
  if (error.code === "insufficient_balance" || error.code === "spend_cap_exceeded") return 402;
  if (
    error.httpStatus === 403 ||
    error.code === "service_not_enabled_for_key" ||
    error.code === "service_unavailable"
  ) {
    return 403;
  }
  if (error.httpStatus === 503) return 503;
  return 502;
}

export function techlinkFailureMessage(error: TechlinkError): string {
  const code = error.code.toLowerCase();
  if (code === "insufficient_balance" || error.httpStatus === 402) {
    return "Airtime is temporarily unavailable. Your money stayed in your wallet.";
  }
  if (
    error.httpStatus === 401 ||
    error.httpStatus === 403 ||
    code === "missing_api_key" ||
    code === "unauthorized" ||
    code === "forbidden"
  ) {
    return "Airtime is switched off right now. Your money stayed in your wallet.";
  }
  if (code === "invalid_phone" || code === "invalid_network") {
    return "That number was not accepted. Your money stayed in your wallet.";
  }
  if (code === "invalid_amount") {
    return error.detail || "That amount is not allowed for this network. Your money stayed in your wallet.";
  }
  if (code === "rate_limited" || code === "too_many_requests" || error.httpStatus === 429) {
    return "Too many top-ups right now. Try again in a moment. Your money stayed in your wallet.";
  }
  return "The top-up could not be completed. Your money is back in your wallet.";
}

export function techlinkFailureStatus(error: TechlinkError): number {
  if (error.code.startsWith("invalid_") || error.httpStatus === 400) return 400;
  if (error.httpStatus === 402 || error.code === "insufficient_balance") return 402;
  if (error.httpStatus === 401 || error.httpStatus === 403) return 403;
  if (error.httpStatus === 429) return 429;
  if (error.httpStatus === 503) return 503;
  return 502;
}

export type SendOutcome =
  | { state: "delivered" | "processing"; order: AirtimeOrderRow }
  | {
    state: "refunded";
    order: AirtimeOrderRow;
    errorCode: string;
    httpStatus: number;
    message: string;
  };

/**
 * Delivery is final. A terminal failure/refund returns the customer's money
 * exactly once (the refund service locks the row).
 */
export async function applyProviderOrder(
  order: AirtimeOrderRow,
  data: DataSikaOrder,
  correlationId?: string,
): Promise<SendOutcome> {
  const status = upstreamStatus(data);
  const patch = {
    providerStatus: status || null,
    providerOrderId: upstreamOrderId(data),
    recipient: typeof data?.recipient === "string" ? data.recipient : null,
    supplierReference:
      typeof data?.supplier_reference === "string" ? data.supplier_reference : null,
    correlationId: correlationId ?? null,
  };

  if (status === "delivered") {
    const updated = await markAirtimeDelivered(order.id, patch);
    if (updated) return { state: "delivered", order: updated };
    // The row was not in a deliverable state (already refunded, or a
    // concurrent pass settled it). Report what is actually stored.
    const current = (await getAirtimeOrderById(order.id)) || order;
    if (current.status === "delivered") return { state: "delivered", order: current };
    return { state: "processing", order: current };
  }

  if (status === "failed" || status === "refunded") {
    const refunded = await refundAirtimeOrder(
      order.id,
      `Provider reported ${status}${data?.refunded ? " (refunded)" : ""}.`,
    );
    return {
      state: "refunded",
      order: refunded || order,
      errorCode: "airtime_failed",
      httpStatus: 502,
      message:
        String(order.payment_method || "wallet") === "paystack"
          ? "That top-up could not be completed. Your card payment will be refunded."
          : "That top-up could not be completed. The money is back in your wallet.",
    };
  }

  const updated = await updateAirtimeProviderState(order.id, patch);
  return { state: "processing", order: updated || order };
}

/**
 * Apply a Techlink answer. A `201 Created` is an accepted order, not proof the
 * handset has been topped up, so only an explicit delivered/failed status is
 * terminal.
 */
export async function applyTechlinkOrder(
  order: AirtimeOrderRow,
  data: TechlinkOrder,
  correlationId?: string,
): Promise<SendOutcome> {
  if (data.newBalance !== null && data.newBalance !== undefined) {
    await recordTechlinkBalance(data.newBalance);
  }
  const patch = {
    providerStatus: data.status || "processing",
    providerOrderId: data.orderId,
    recipient: data.recipient,
    supplierReference: data.reference,
    correlationId: correlationId ?? null,
  };

  if (data.terminal === "delivered") {
    const updated = await markAirtimeDelivered(order.id, patch);
    if (updated) return { state: "delivered", order: updated };
    const current = (await getAirtimeOrderById(order.id)) || order;
    if (current.status === "delivered") return { state: "delivered", order: current };
    return { state: "processing", order: current };
  }

  if (data.terminal === "failed") {
    const refunded = await refundAirtimeOrder(
      order.id,
      `Techlink reported ${data.status || "failed"}.`,
    );
    return {
      state: "refunded",
      order: refunded || order,
      errorCode: "airtime_failed",
      httpStatus: 502,
      message:
        String(order.payment_method || "wallet") === "paystack"
          ? "That top-up could not be completed. Your card payment will be refunded."
          : "That top-up could not be completed. The money is back in your wallet.",
    };
  }

  const updated = await updateAirtimeProviderState(order.id, patch);
  return { state: "processing", order: updated || order };
}

/**
 * Techlink has no documented idempotency key. A timeout or 5xx must never be
 * retried automatically: the first request may already have sent the airtime.
 * Hold it for a person to check the Techlink dashboard instead.
 */
async function sendTechlinkOrder(order: AirtimeOrderRow): Promise<SendOutcome> {
  const claimed = await claimAirtimeOrderForSend(order.id);
  if (!claimed) {
    const current = (await getAirtimeOrderById(order.id)) || order;
    return { state: "processing", order: current };
  }

  try {
    await refreshProviderKeysIfStale().catch(() => { });
    const result = await techlinkBuyAirtime({
      network: claimed.network,
      phone: claimed.phone_number,
      amount: Number(claimed.face_value),
    });
    const outcome = await applyTechlinkOrder(claimed, result.data, result.correlationId);
    if (outcome.state === "processing") wakeAirtimeStatusPoller();
    return outcome;
  } catch (error: any) {
    if (error instanceof TechlinkError) {
      if (error.ambiguous) {
        const updated = await markAirtimeForReview(
          claimed.id,
          "Techlink did not confirm this top-up. Check the Techlink dashboard before refunding.",
        );
        return { state: "processing", order: updated || claimed };
      }

      // A busy provider did not accept the order. Leave it pending so the
      // poller can try again; no money has left our provider wallet yet.
      if (error.code === "rate_limited" || error.code === "too_many_requests" || error.httpStatus === 429) {
        const updated = await updateAirtimeProviderState(claimed.id, {
          providerStatus: "retrying",
          failureReason: "Techlink is busy. We will retry this top-up.",
        });
        wakeAirtimeStatusPoller();
        return { state: "processing", order: updated || claimed };
      }

      const paidByCard = String(claimed.payment_method || "wallet") === "paystack";
      const message = paidByCard
        ? "That top-up could not be completed. Your card payment will be refunded."
        : techlinkFailureMessage(error);
      const refunded = await refundAirtimeOrder(
        claimed.id,
        `${error.code}: ${error.detail}`.trim(),
      );
      return {
        state: "refunded",
        order: refunded || claimed,
        errorCode: error.code,
        httpStatus: techlinkFailureStatus(error),
        message,
      };
    }

    // Unexpected error before a clear answer: same as a timeout.
    const updated = await markAirtimeForReview(
      claimed.id,
      "Techlink did not confirm this top-up. Check the Techlink dashboard before refunding.",
    );
    console.warn(
      `⚠️ Techlink airtime order ${claimed.id} outcome unknown:`,
      error?.message || error,
    );
    return { state: "processing", order: updated || claimed };
  }
}

/** Ask the provider that owns this order for its current state. */
export async function refreshProviderOrder(order: AirtimeOrderRow): Promise<SendOutcome> {
  if (String(order.provider || "datasika").toLowerCase() === "techlink") {
    if (!order.provider_order_id) return { state: "processing", order };
    const result = await techlinkGetOrderStatus(order.provider_order_id);
    return applyTechlinkOrder(order, result.data, result.correlationId);
  }
  if (!order.provider_order_id) return { state: "processing", order };
  const result = await getAirtimeStatus(order.provider_order_id);
  return applyProviderOrder(order, result.data, result.correlationId);
}

/**
 * Send (or re-send) an order with its stable Idempotency-Key. Re-sending is
 * the documented recovery for a timeout: DataSika replays the original order
 * instead of charging twice.
 */
export async function sendAirtimeOrder(order: AirtimeOrderRow): Promise<SendOutcome> {
  if (String(order.provider || "datasika").toLowerCase() === "techlink") {
    return sendTechlinkOrder(order);
  }

  const claimed = await claimAirtimeOrderForSend(order.id);
  if (!claimed) {
    const current = (await getAirtimeOrderById(order.id)) || order;
    return { state: "processing", order: current };
  }

  try {
    await refreshProviderKeysIfStale().catch(() => { });
    const result = await buyAirtime({
      network: claimed.network as ProviderNetwork,
      phone: claimed.phone_number,
      amount: Number(claimed.face_value),
      idempotencyKey: claimed.idempotency_key,
    });
    const outcome = await applyProviderOrder(claimed, result.data, result.correlationId);
    if (outcome.state === "processing") wakeAirtimeStatusPoller();
    return outcome;
  } catch (error: any) {
    if (error instanceof DataSikaError && error.ambiguous) {
      // The order may exist at DataSika. Never refund here — retry the same
      // key from the poller until the outcome is known.
      const updated = await updateAirtimeProviderState(claimed.id, {
        providerStatus: "unconfirmed",
        failureReason:
          error.code === "request_in_progress"
            ? "The provider is still processing this order."
            : "Waiting for the provider to confirm this order.",
      });
      wakeAirtimeStatusPoller();
      return { state: "processing", order: updated || claimed };
    }

    if (error instanceof DataSikaError) {
      const paidByCard = String(claimed.payment_method || "wallet") === "paystack";
      const message = paidByCard
        ? "That top-up could not be completed. Your card payment will be refunded."
        : providerFailureMessage(error);
      const refunded = await refundAirtimeOrder(
        claimed.id,
        `${error.code}: ${error.detail}`.trim(),
      );
      return {
        state: "refunded",
        order: refunded || claimed,
        errorCode: error.code,
        httpStatus: providerFailureStatus(error),
        message,
      };
    }

    // Unexpected error before a clear provider answer: same as a timeout.
    const updated = await updateAirtimeProviderState(claimed.id, {
      providerStatus: "unconfirmed",
      failureReason: "Waiting for the provider to confirm this order.",
    });
    console.warn(
      `⚠️ Airtime order ${claimed.id} outcome unknown:`,
      error?.message || error,
    );
    wakeAirtimeStatusPoller();
    return { state: "processing", order: updated || claimed };
  }
}
