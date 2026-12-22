/**
 * POST /api/webhooks/afaportal — AFA Portal's signed order updates.
 *
 * AFA Portal POSTs here (the callback_url sent with each purchase) when an
 * order is delivered (data.order.delivered) or fails (data.order.failed).
 * It retries after 1, 5, 15, 60 and 180 minutes until we answer 2xx, and the
 * same update can arrive twice.
 *
 * We never trust the body: after checking the signature we ask AFA Portal
 * for the order ourselves (the same path as "Sync status" and the background
 * checker), so a replayed or edited message cannot change an order.
 */
import type { Request, Response } from "express";
import { query, isDatabaseAvailable } from "../database";
import { verifyAfaPortalSignature } from "../services/afa-portal-data";
import { getSecret } from "../services/provider-keys";

export async function handleAfaPortalWebhook(req: Request, res: Response) {
  const raw: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body ?? ""));
  const secret = getSecret("AFA_PORTAL_WEBHOOK_SECRET");
  if (!verifyAfaPortalSignature(req.get("X-AfaPortal-Signature"), raw, secret)) {
    console.warn("⚠️ AFA Portal callback with a bad or old signature was refused");
    return res.status(401).json({ received: false, error: "Bad signature" });
  }

  let payload: any;
  try {
    payload = JSON.parse(raw.toString("utf8"));
  } catch {
    return res.status(400).json({ received: false, error: "Invalid JSON" });
  }
  const event = String(payload?.event || req.get("X-AfaPortal-Event") || "");
  const reference = String(payload?.data?.reference || "");
  const clientReference = String(payload?.data?.client_reference || "");
  if (!reference) return res.json({ received: true, ignored: "no reference" });

  if (!isDatabaseAvailable()) {
    // 503 makes AFA Portal retry later.
    return res.status(503).json({ received: false, error: "Database not available" });
  }

  try {
    const found = await query(
      `SELECT id, external_provider, external_reference, failed_provider, failed_reference
       FROM orders
       WHERE (external_provider = 'afaportal' AND external_reference = $1)
          OR (failed_provider = 'afaportal' AND failed_reference = $1)
          OR id::text = $2
       ORDER BY (external_reference = $1) DESC
       LIMIT 1`,
      [reference, clientReference],
    );
    const order = found.rows[0];
    if (!order) {
      console.warn(`⚠️ AFA Portal callback ${event} for unknown order ${reference} (${clientReference})`);
      return res.json({ received: true, ignored: "unknown order" });
    }

    const { applyProviderStatus, recheckFailedOrder } = await import("./data-orders");
    if (order.external_provider === "afaportal" && order.external_reference === reference) {
      const result = await applyProviderStatus(order.id);
      console.log(`📨 AFA Portal ${event} for order ${order.id}: ${result.previousStatus} → ${result.status}`);
    } else if (order.failed_provider === "afaportal" && order.failed_reference === reference) {
      const outcome = await recheckFailedOrder(order.id);
      console.log(`📨 AFA Portal ${event} for failed order ${order.id}: ${outcome}`);
    } else {
      // A retry placed a newer order; this update is about an older one.
      console.log(`📨 AFA Portal ${event} for an older attempt of order ${order.id} (${reference}); left to the status checker`);
    }
    return res.json({ received: true });
  } catch (error: any) {
    console.error("❌ AFA Portal callback failed:", error?.message || error);
    // Non-2xx: AFA Portal retries, and the handling above is safe to repeat.
    return res.status(500).json({ received: false });
  }
}
