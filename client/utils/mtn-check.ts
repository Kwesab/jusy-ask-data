import { getApiUrl } from "@/utils/api-config";

export interface MtnCheckOutcome {
  ok: boolean;
  /** found = MTN confirms delivery; maybe = a bundle this size may belong to another order; none = not on MTN yet. */
  result?: "found" | "maybe" | "none" | null;
  message: string;
  /** Our order status after the check (completed when MTN confirmed it). */
  status?: string;
}

/** "Check on MTN" is offered for MTN orders that went to AFA Portal. */
export function canCheckOnMtn(order: {
  network?: string;
  packageName?: string | null;
  externalProvider?: string | null;
  failedProvider?: string | null;
}): boolean {
  const network = String(order.network || "").toLowerCase();
  if (network !== "mtn" && network !== "mtn-express") return false;
  // Never on a Telecel / AirtelTigo bundle, even if its network field says MTN.
  if (/telecel|vodafone|airtel|tigo|ishare|bigtime/i.test(String(order.packageName || ""))) return false;
  return order.externalProvider === "afaportal" || order.failedProvider === "afaportal";
}

/** Ask AFA Portal what MTN delivered for this order. Never throws. */
export async function checkOrderOnMtn(orderId: string): Promise<MtnCheckOutcome> {
  try {
    const res = await fetch(getApiUrl(`/data-orders/${orderId}/mtn-check`), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token")}` },
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.success) {
      return { ok: false, message: body?.error || "Could not check this order on MTN. Try again shortly." };
    }
    return { ok: true, result: body.data.result, message: body.data.message, status: body.data.status };
  } catch {
    return { ok: false, message: "Network problem. Check your connection and try again." };
  }
}
