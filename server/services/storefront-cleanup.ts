/**
 * Storefront Cleanup Service
 *
 * Deletes unpaid/abandoned Paystack storefront orders so they never show
 * up anywhere. Rule: a customer_request row that is still 'pending' after
 * 30 minutes without a matched payment_reference is dead — delete it.
 *
 * Also deletes guest_checker_orders that are PENDING and older than 30 min.
 */

import { query, isDatabaseAvailable } from "../database";

export async function cleanStaleStorefrontRequests(): Promise<number> {
  if (!isDatabaseAvailable()) return 0;
  try {
    // Delete pending customer_requests with no payment reference older than 30 min
    const r1 = await query(
      `DELETE FROM customer_requests
       WHERE status = 'pending'
         AND (payment_reference IS NULL OR payment_reference = '')
         AND created_at < NOW() - INTERVAL '30 minutes'
       RETURNING id`,
      []
    );

    // Delete pending/failed guest checker orders older than 30 min
    const r2 = await query(
      `DELETE FROM guest_checker_orders
       WHERE status IN ('pending','failed')
         AND created_at < NOW() - INTERVAL '30 minutes'
       RETURNING id`,
      []
    ).catch(() => ({ rows: [] as any[] }));

    const deleted = (r1.rowCount ?? 0) + (r2.rowCount ?? 0);
    if (deleted > 0) {
      console.log(`🧹 Storefront cleanup: removed ${deleted} stale unpaid record(s)`);
    }
    return deleted;
  } catch (err: any) {
    console.error("Storefront cleanup error:", err.message);
    return 0;
  }
}

/** Start the cleanup poller — runs every 10 minutes */
export function startStorefrontCleanup() {
  // Run immediately on startup
  cleanStaleStorefrontRequests();
  // Then every 10 minutes
  setInterval(cleanStaleStorefrontRequests, 10 * 60 * 1000);
  console.log("🧹 Storefront cleanup poller started (every 10 min)");
}
