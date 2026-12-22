/**
 * Reading a data order's real status out of a provider response.
 *
 * Providers wrap their answer in an envelope whose own `status` describes the
 * API call ("success" = the lookup worked), while the order's status lives
 * deeper (Bisdel: data.status; DataBossHub: data.status / order_status; legacy
 * XrayGH: data[0].transactionStatus). Treating the envelope's "success" as the
 * order status marked every looked-up order as delivered — so the order-level
 * fields always win, and envelope-only words are ignored.
 */

export type OrderStatus = "pending" | "processing" | "completed" | "failed";

/** Words a provider uses for "the API call worked/failed" — never an order state on their own. */
const ENVELOPE_WORDS = new Set(["success", "ok", "true", "false", "error", "200", "1", "0"]);

const ORDER_FIELDS = ["order_status", "orderStatus", "transactionStatus", "transaction_status", "delivery_status", "state", "status"];

function pick(obj: any): string | null {
  if (!obj || typeof obj !== "object") return null;
  for (const field of ORDER_FIELDS) {
    const v = obj[field];
    if (v !== undefined && v !== null && String(v).trim() !== "" && typeof v !== "object") return String(v);
  }
  return null;
}

/** The order-level status string from a provider payload, or null if none is present. */
export function extractProviderOrderStatus(payload: any): string | null {
  if (!payload || typeof payload !== "object") return null;

  // 1. Nested order object (the normal case for every current provider).
  const data = payload.data;
  if (Array.isArray(data) && data.length > 0) {
    const nested = pick(data[0]);
    if (nested) return nested;
  } else if (data && typeof data === "object") {
    const nested = pick(data);
    if (nested) return nested;
  }

  // 2. Order-specific fields at the top level (flattened responses).
  for (const field of ORDER_FIELDS.filter((f) => f !== "status" && f !== "state")) {
    const v = payload[field];
    if (v !== undefined && v !== null && String(v).trim() !== "") return String(v);
  }

  // 3. A bare top-level status — only if it isn't an envelope word.
  const top = payload.status ?? payload.state;
  if (top !== undefined && top !== null && typeof top !== "object") {
    const word = String(top).trim().toLowerCase();
    if (word && !ENVELOPE_WORDS.has(word)) return String(top);
  }
  return null;
}

const FAILED = ["failed", "failure", "fail", "error", "cancelled", "canceled", "cancel", "rejected", "reversed", "refunded", "declined", "unsuccessful", "expired", "invalid", "not delivered"];
const COMPLETED = ["completed", "complete", "successful", "success", "delivered", "done", "fulfilled"];
const PROCESSING = ["processing", "in progress", "inprogress", "sending", "sent", "submitted", "initiated", "accepted", "ongoing", "dispatched"];
const PENDING = ["pending", "queued", "queue", "received", "awaiting", "waiting", "new", "created", "placed"];

function hasWord(text: string, word: string): boolean {
  return new RegExp(`(^|\\s)${word.replace(/\s+/g, "\\s+")}($|\\s)`).test(text);
}

/**
 * Provider wording → our order status, or null when unrecognised (callers keep
 * the current status). Failure words are checked first so "unsuccessful" or
 * "not delivered" can never read as success.
 */
export function mapProviderStatus(raw: string | null | undefined): OrderStatus | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!text) return null;
  if (FAILED.some((w) => hasWord(text, w))) return "failed";
  if (COMPLETED.some((w) => hasWord(text, w))) return "completed";
  if (PROCESSING.some((w) => hasWord(text, w))) return "processing";
  if (PENDING.some((w) => hasWord(text, w))) return "pending";
  return null;
}

export type TransitionDecision =
  | { action: "none" }
  | { action: "update"; to: "pending" | "processing" }
  | { action: "complete" }
  | { action: "fail" }
  | { action: "review"; reason: string };

const TERMINAL = new Set(["completed", "failed", "rejected"]);

/**
 * What to do with an order given our status and the provider's.
 * Finished orders never move backwards (providers lag); a finished order the
 * provider contradicts is flagged for a person instead of silently flipped —
 * e.g. refunded here but delivered there would be free data plus a refund.
 */
export function decideTransition(current: string, provider: OrderStatus | null, rawProvider?: string | null): TransitionDecision {
  if (!provider) return { action: "none" };
  const cur = String(current || "").toLowerCase();

  if (TERMINAL.has(cur)) {
    if (provider === "pending" || provider === "processing") return { action: "none" };
    if (cur === "completed" && provider === "completed") return { action: "none" };
    if ((cur === "failed" || cur === "rejected") && provider === "failed") return { action: "none" };
    return {
      action: "review",
      reason: `Provider now reports '${rawProvider ?? provider}' but this order is ${cur} here. Check before changing anything.`,
    };
  }

  if (provider === "completed") return { action: "complete" };
  if (provider === "failed") return { action: "fail" };
  if (provider !== cur) return { action: "update", to: provider };
  return { action: "none" };
}

/**
 * Our status right after a provider ACCEPTED an order. Accepting is not
 * delivering ("Order created successfully. Awaiting delivery updates."), so
 * the order is "completed" only if the provider already reports delivery;
 * otherwise it stays "processing" and the status checker finishes it.
 */
export function statusAfterPlacement(providerReply: unknown): "completed" | "processing" {
  return mapProviderStatus(extractProviderOrderStatus(providerReply)) === "completed" ? "completed" : "processing";
}
