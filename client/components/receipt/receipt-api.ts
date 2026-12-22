import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";
import type { ReceiptKind } from "./receipt-model";

function receiptPath(kind: ReceiptKind, id: string): string {
  return kind === "data"
    ? `/data-orders/${encodeURIComponent(id)}/receipt`
    : `/airtime/orders/${encodeURIComponent(id)}`;
}

/**
 * Read one order for a receipt. The server checks that it belongs to the
 * signed-in person (admins may open any), so the downloaded copy always
 * matches the money the server recorded.
 */
export async function loadReceiptOrder(
  kind: ReceiptKind,
  id: string,
): Promise<any> {
  // QR sales are paid by a guest, so there is no session to check. The payment
  // reference is the credential, exactly like the public tracking page.
  if (kind === "qr") return loadQrReceipt(id);

  const response = await fetchWithSilentTokenRefresh(getApiUrl(receiptPath(kind, id)));
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body?.success) {
    throw new Error(body?.error || "Could not load that receipt.");
  }
  const order = body.data?.order;
  if (!order) throw new Error("Could not load that receipt.");
  return order;
}

/** The public view of a QR sale, keyed by its Paystack reference. */
export async function loadQrReceipt(reference: string): Promise<any> {
  const response = await fetch(
    getApiUrl(`/customer-requests/paystack/status/${encodeURIComponent(reference)}`),
  );
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body?.success) {
    throw new Error(body?.error || "Could not find that purchase.");
  }
  return body.data;
}
