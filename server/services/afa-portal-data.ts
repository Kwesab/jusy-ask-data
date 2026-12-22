/**
 * AFA Portal data bundles: the "MTN Express" network on this site is
 * fulfilled with AFA Portal's "mtn" product.
 *
 *   GET  /api/v1/data/packages?network=mtn → buyable bundles + our cost
 *   POST /api/v1/data/purchase                      → place an order
 *   GET  /api/v1/data/orders/{reference}            → one order (theirs or our client_reference)
 *
 * Purchases send our order reference as client_reference, so sending the same
 * reference twice never charges twice (409 returns the original order).
 * Auth and timeouts come from afa-portal.ts (AFA_PORTAL_API_KEY).
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { portalFetch, extractError } from "./afa-portal";
import { getSecret } from "./provider-keys";

// ── Test keys, balance, signed callbacks (API docs, Nov 2026) ───────────────

/** A sandbox key (ak_test_...): nothing is charged and no data is sent. */
export function isAfaPortalTestKey(key = getSecret("AFA_PORTAL_API_KEY")): boolean {
  return key.startsWith("ak_test_");
}

/** GET /api/v1/account/balance → the wallet that pays for orders. */
export async function getAfaPortalBalance(): Promise<{ balance: number; currency: string; checkedAt: string | null }> {
  const { status, json } = await portalFetch("/api/v1/account/balance", { method: "GET" });
  if (status < 200 || status >= 300) throw new Error(extractError(status, json));
  const d = json?.data ?? json ?? {};
  return { balance: Number(d.balance) || 0, currency: String(d.currency || "GHS"), checkedAt: d.checked_at ?? null };
}

/**
 * Where AFA Portal should POST order updates. Only set when the callback
 * secret is saved (otherwise we could not check the signature), from
 * AFA_PORTAL_CALLBACK_URL or the site address (FRONTEND_URL, which Vercel
 * proxies to the API).
 */
export function afaPortalCallbackUrl(env: NodeJS.ProcessEnv = process.env, secret = getSecret("AFA_PORTAL_WEBHOOK_SECRET")): string | null {
  if (!secret) return null;
  if (env.AFA_PORTAL_CALLBACK_URL) return env.AFA_PORTAL_CALLBACK_URL;
  const site = String(env.FRONTEND_URL || "").split(",")[0].trim().replace(/\/+$/, "");
  return site.startsWith("https://") ? `${site}/api/webhooks/afaportal` : null;
}

/**
 * X-AfaPortal-Signature: "t=1764000000,v1=<hex>", where v1 is HMAC-SHA256 of
 * t + "." + raw body with the whsec_ secret. Older than 5 minutes is refused.
 * Pure, unit tested.
 */
export function verifyAfaPortalSignature(header: unknown, rawBody: Buffer | string, secret: string, nowSeconds = Date.now() / 1000): boolean {
  if (!secret || typeof header !== "string") return false;
  const parts = Object.fromEntries(
    header.split(",").map((kv) => {
      const i = kv.indexOf("=");
      return [kv.slice(0, i).trim(), kv.slice(i + 1).trim()];
    }),
  );
  const t = Number(parts.t);
  if (!parts.v1 || !Number.isFinite(t) || Math.abs(nowSeconds - t) > 300) return false;
  const body = typeof rawBody === "string" ? rawBody : rawBody.toString("utf8");
  const expected = createHmac("sha256", secret).update(`${parts.t}.${body}`).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(String(parts.v1));
  return a.length === b.length && timingSafeEqual(a, b);
}

export const AFA_PORTAL_EXPRESS_NETWORK = "mtn";

/**
 * AFA Portal's own network codes (https://afaportal.com/api-docs):
 *   mtn          MTN everyday bundles (verified numbers)
 *   mtn_express  MTN Unverified: no number verification needed
 *   mtn_exp      MTN Express
 *   mtn_instant  MTN Instant
 *   telecel      Telecel
 *   airteltigo   AirtelTigo (iShare)
 * There is no BigTime product.
 */
export const AFA_PORTAL_UNVERIFIED_NETWORK = "mtn_express";

const AFA_PRODUCT_LABEL: Record<string, string> = {
  mtn: "MTN",
  mtn_express: "MTN Unverified",
  mtn_exp: "MTN Express",
  mtn_instant: "MTN Instant",
  telecel: "Telecel",
  airteltigo: "AirtelTigo",
};

/**
 * Our network (and the MTN number check) → AFA Portal's product, or null when
 * AFA Portal does not sell that network. Pure, unit tested.
 */
export function afaPortalNetworkFor(network: string, numberCheck?: string): string | null {
  const n = String(network || "").toLowerCase();
  if (n === "mtn-express") return AFA_PORTAL_EXPRESS_NETWORK;
  if (n === "mtn") return numberCheck === "not_verified" ? AFA_PORTAL_UNVERIFIED_NETWORK : "mtn";
  if (n === "telecel") return "telecel";
  if (n.includes("bigtime")) return null;
  if (n === "at" || n === "airteltigo" || n === "at-ishare" || n.includes("ishare")) return "airteltigo";
  return null;
}

export interface AfaPortalPackage {
  id: number;
  network: string;
  name: string;
  capacityMb: number;
  price: number;
}

export interface AfaPortalPurchaseResult {
  ok: boolean;
  /** The provider's order (reference, status, failure_reason…) when it sent one back. */
  order?: any;
  /** The provider's order reference, or our client_reference when theirs is missing. */
  reference?: string;
  error?: string;
  /** The request may have reached the provider but we don't know the outcome. */
  statusUnknown?: boolean;
  /** AFA Portal does not sell this bundle. Nothing was placed or charged. */
  notSold?: boolean;
}

function parsePackages(json: any): AfaPortalPackage[] {
  const rows = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
  return rows
    .map((r: any) => ({
      id: Number(r.id),
      network: String(r.network ?? ""),
      name: String(r.name ?? ""),
      capacityMb: Number(r.capacity_mb) || 0,
      price: Number(r.price) || 0,
    }))
    .filter((p: AfaPortalPackage) => Number.isFinite(p.id));
}

/** Bundles AFA Portal sells right now for one of its networks. */
export async function listAfaPortalPackages(network = AFA_PORTAL_EXPRESS_NETWORK): Promise<AfaPortalPackage[]> {
  const { status, json } = await portalFetch(`/api/v1/data/packages?network=${encodeURIComponent(network)}`, { method: "GET" });
  if (status < 200 || status >= 300) throw new Error(extractError(status, json));
  return parsePackages(json).filter((p) => !network || p.network === network);
}

/** "1GB", "1.5 GB", "500MB", "1000" → megabytes the way AFA Portal counts them (1GB = 1000MB). */
export function sizeToMb(size: string): number | null {
  const m = String(size ?? "").trim().toUpperCase().match(/^(\d+(?:\.\d+)?)\s*(GB|MB)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === "MB" || (!m[2] && n >= 100) ? n : Math.round(n * 1000);
}

const compact = (s: string) => String(s ?? "").replace(/\s+/g, "").toUpperCase();

/** The AFA Portal bundle that matches our package size, by name first and then by size. */
export function matchAfaPortalPackage(packages: AfaPortalPackage[], size: string): AfaPortalPackage | null {
  const byName = packages.find((p) => compact(p.name) === compact(size));
  if (byName) return byName;
  const mb = sizeToMb(size);
  if (mb === null) return null;
  return packages.find((p) => p.capacityMb === mb || p.capacityMb === Math.round((mb / 1000) * 1024)) ?? null;
}

/**
 * Buy one MTN Express bundle. Only a clean refusal comes back as a plain
 * failure; a timeout or server error is statusUnknown, because the order may
 * already be with the provider.
 */
export async function purchaseAfaPortalBundle(input: { phone: string; size: string; reference: string; network?: string }): Promise<AfaPortalPurchaseResult> {
  // A test key on the live site would take customers' money and send no data
  // while AFA Portal reports "delivered". Refuse unless sandbox is allowed.
  if (isAfaPortalTestKey() && process.env.ALLOW_AFA_SANDBOX !== "true") {
    return { ok: false, error: "AFA Portal is set up with a TEST key (ak_test_). Put the live key in System Config > API keys before sending orders." };
  }
  let packages: AfaPortalPackage[];
  try {
    packages = await listAfaPortalPackages(input.network);
  } catch (e: any) {
    return { ok: false, error: `Could not load AFA Portal bundles: ${e?.message || e}` };
  }
  const pkg = matchAfaPortalPackage(packages, input.size);
  if (!pkg) {
    const sizes = packages.map((p) => p.name).join(", ") || "none";
    const network = input.network ?? AFA_PORTAL_EXPRESS_NETWORK;
    const product = AFA_PRODUCT_LABEL[network] ?? network.toUpperCase();
    return { ok: false, notSold: true, error: `AFA Portal has no ${product} ${input.size} bundle right now (available: ${sizes}).` };
  }

  let status: number;
  let json: any;
  try {
    ({ status, json } = await portalFetch("/api/v1/data/purchase", {
      method: "POST",
      body: {
        package_id: pkg.id,
        phone: input.phone,
        client_reference: input.reference.slice(0, 64),
        // Signed update the moment it is delivered or fails (only when we can check it).
        ...(afaPortalCallbackUrl() ? { callback_url: afaPortalCallbackUrl() } : {}),
      },
    }));
  } catch (e: any) {
    if (e?.message === "AFA_PORTAL_API_KEY is not configured") return { ok: false, error: e.message };
    const aborted = e?.name === "AbortError" || e?.name === "TimeoutError";
    return {
      ok: false,
      statusUnknown: true,
      error: aborted ? "AFA Portal did not answer in time." : `Could not reach AFA Portal: ${e?.message || e}`,
    };
  }

  const order = json?.data && typeof json.data === "object" ? json.data : undefined;
  const reference = String(order?.reference || input.reference);
  const failed = String(order?.status || "").toLowerCase() === "failed";

  // 409: we already placed this reference. The original order comes back and nothing was charged again.
  if ((status === 200 || status === 201 || status === 409) && !failed) return { ok: true, order, reference };
  if (failed || status === 422) {
    return { ok: false, order, reference, error: order?.failure_reason || extractError(status, json) };
  }
  if (status >= 500) return { ok: false, statusUnknown: true, error: extractError(status, json) };
  return { ok: false, error: extractError(status, json) };
}

/** One order by AFA Portal's reference or our client_reference. */
export async function getAfaPortalOrder(reference: string): Promise<any> {
  const { status, json } = await portalFetch(`/api/v1/data/orders/${encodeURIComponent(reference)}`, { method: "GET" });
  if (status < 200 || status >= 300) throw new Error(extractError(status, json));
  return json;
}

export interface AfaMtnCheckResult {
  ok: boolean;
  /** found = MTN confirms delivery; maybe = a matching bundle may belong to another order; none = not on MTN yet. */
  result?: "found" | "maybe" | "none";
  message: string;
  mtnDelivered?: boolean;
  /** AFA Portal moved the order from processing to completed. */
  statusUpdated?: boolean;
  status?: string;
  records?: { date: string; gb: number; status: string; failed_reason: string | null }[];
  code?: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11-22T22:22:00+00:00" → "22 Nov 2026, 10:22 PM" (Ghana time is UTC). Pure. */
export function ghanaDateTime(iso: unknown): string | null {
  const t = Date.parse(String(iso ?? ""));
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  const h = d.getUTCHours();
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hour12}:${mm} ${h < 12 ? "AM" : "PM"}`;
}

/**
 * The words shown under "Check on MTN", same as AFA Portal's own page:
 *   found: "MTN confirms a 2GB bundle was delivered to 0246713546 on 22 Nov 2026, 10:22 PM."
 *   none:  "MTN does not show a 1GB bundle for 0550356817 since the order was placed. It may still be on its way. Check again later."
 *   maybe: "MTN shows a 1GB bundle for 0550356817 on ..., but it may belong to another order for the same number."
 * Falls back to AFA Portal's message when a detail is missing. Pure.
 */
export function mtnCheckMessage(input: {
  result?: string;
  gb?: unknown;
  phone?: unknown;
  deliveredAt?: unknown;
  fallback?: string;
}): string {
  const gb = Number(input.gb);
  const phone = String(input.phone ?? "").trim();
  const when = ghanaDateTime(input.deliveredAt);
  const fallback = String(input.fallback || "").replace(/\s*The order is now marked [^.]*\.\s*$/i, "").trim();
  if (!Number.isFinite(gb) || gb <= 0 || !phone) return fallback || "MTN did not give a clear answer. Check again later.";
  if (input.result === "found") {
    return when ? `MTN confirms a ${gb}GB bundle was delivered to ${phone} on ${when}.` : `MTN confirms a ${gb}GB bundle was delivered to ${phone}.`;
  }
  if (input.result === "maybe") {
    return `MTN shows a ${gb}GB bundle for ${phone}${when ? ` on ${when}` : ""}, but it may belong to another order for the same number.`;
  }
  if (input.result === "none") {
    return `MTN does not show a ${gb}GB bundle for ${phone} since the order was placed. It may still be on its way. Check again later.`;
  }
  return fallback || "MTN did not give a clear answer. Check again later.";
}

/**
 * Ask AFA Portal what MTN itself delivered to an order's number
 * (GET /api/v1/data/orders/{reference}/mtn-check). MTN and MTN Instant orders
 * only; one check per order per minute, 30 per hour per account. It can only
 * mark a processing order completed: it never fails or refunds one.
 */
export async function mtnCheckAfaPortalOrder(reference: string): Promise<AfaMtnCheckResult> {
  let status: number;
  let json: any;
  try {
    ({ status, json } = await portalFetch(`/api/v1/data/orders/${encodeURIComponent(reference)}/mtn-check`, { method: "GET" }));
  } catch (e: any) {
    return { ok: false, message: `Could not reach AFA Portal: ${e?.message || e}` };
  }
  if (status >= 200 && status < 300) {
    const d = json?.data ?? json ?? {};
    const result = ["found", "maybe", "none"].includes(d.result) ? d.result : undefined;
    const firstRecord = Array.isArray(d.mtn_records) ? d.mtn_records[0] : null;
    return {
      ok: true,
      result,
      message: mtnCheckMessage({
        result,
        gb: d.bundle_gb,
        phone: d.phone,
        deliveredAt: d.mtn_delivered_at ?? firstRecord?.date,
        fallback: d.message,
      }),
      mtnDelivered: d.mtn_delivered === true,
      statusUpdated: d.status_updated === true,
      status: d.status,
      records: Array.isArray(d.mtn_records) ? d.mtn_records : [],
    };
  }
  const code = String(json?.code || json?.error_code || "");
  if (status === 422) return { ok: false, code: code || "NOT_MTN", message: "Check on MTN only works for MTN orders." };
  if (status === 429) return { ok: false, code: code || "MTN_CHECK_RATE_LIMITED", message: "Too many MTN checks right now. Try again in a minute." };
  if (status === 503) return { ok: false, code: code || "MTN_CHECKER_UNAVAILABLE", message: "MTN's checker is not answering. Try again shortly." };
  return { ok: false, code, message: extractError(status, json) };
}
