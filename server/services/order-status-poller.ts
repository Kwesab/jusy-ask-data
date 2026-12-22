/**
 * Background status checker for data orders.
 *
 * Providers deliver asynchronously, so an order placed as "pending"/"processing"
 * only becomes "completed" or "failed" when someone asks the provider. Without
 * this, statuses (and commissions) waited for a customer or admin to press
 * "Check status". Every few minutes the oldest open orders are checked with
 * applyProviderStatus — the same safe path as the button.
 *
 * It also sends paid wallet/cash orders that never reached a provider (the
 * server restarted before the background send), and recovers paid QR purchases that were reserved but never finished
 * (e.g. the save after provider placement failed). Those must not depend on
 * Paystack retrying its webhook — a retry answered "already processed" stops
 * retries for good — or on someone noticing.
 *
 *   ORDER_STATUS_POLL=off           disable entirely
 *   ORDER_STATUS_POLL_MS=180000     interval (default 3 minutes)
 */
import { pool, query, isDatabaseAvailable } from "../database";

const BATCH_SIZE = 25;
const GAP_BETWEEN_CALLS_MS = 300;
/** Arbitrary constant key for pg_try_advisory_lock — one checker cluster-wide. */
const LOCK_KEY = 74231907;

export interface PollSummary {
  checked: number;
  changed: number;
  failed: number;
  /** Interrupted QR purchases finished (or flagged) this pass. */
  recovered?: number;
  /** Paid orders sent to a provider this pass. */
  sent?: number;
  /** Provider-failed orders found delivered after all this pass. */
  delivered?: number;
  skipped?: "locked" | "no-database";
}

type Apply = (
  orderId: string,
) => Promise<{ changed: boolean; status: string; previousStatus: string; providerStatus?: string | null }>;
type Recover = (paystackReference: string) => Promise<{ success: boolean; error?: string; data?: any }>;
type Send = (orderId: string) => Promise<string>;
type Recheck = (orderId: string) => Promise<string>;

/** Reserved QR orders that never got a provider (see processCustomerRequestPayment). */
const STUCK_QR = `payment_method = 'paystack' AND status = 'pending' AND external_provider IS NULL
  AND external_reference LIKE 'CUST_REQ_%' AND COALESCE(held_manual, false) = false`;

/**
 * Paid wallet/cash/API orders still waiting to be sent (see autoSendOrder).
 * Orders the admin holds or copied for sending by hand are excluded: their
 * `held_manual` / `copied_at` markers mean a person is handling them.
 */
const UNSENT = `status = 'pending' AND external_provider IS NULL
  AND COALESCE(payment_method, 'wallet') IN ('wallet', 'cash', 'api')
  AND COALESCE(needs_manual_review, false) = false
  AND COALESCE(held_manual, false) = false
  AND copied_at IS NULL`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One pass over open orders. Exported for tests and manual runs. */
export async function pollOpenOrders(
  apply?: Apply,
  gapMs = GAP_BETWEEN_CALLS_MS,
  recover?: Recover,
  send?: Send,
  recheck?: Recheck,
): Promise<PollSummary> {
  if (!isDatabaseAvailable()) return { checked: 0, changed: 0, failed: 0, skipped: "no-database" };

  const lockClient = await pool.connect();
  try {
    const lock = await lockClient.query("SELECT pg_try_advisory_lock($1) AS ok", [LOCK_KEY]);
    if (!lock.rows[0]?.ok) return { checked: 0, changed: 0, failed: 0, skipped: "locked" };

    try {
      const applyStatus: Apply = apply ?? (await import("../routes/data-orders")).applyProviderStatus;
      // 1. Finish paid QR purchases that were interrupted after reservation.
      const recoverQr: Recover = recover ?? (await import("../routes/customer-requests")).processCustomerRequestPayment;
      const stuck = await query(
        `SELECT external_reference FROM orders
         WHERE ${STUCK_QR}
           AND COALESCE(needs_manual_review, false) = false
           AND created_at < NOW() - INTERVAL '3 minutes'
           AND created_at > NOW() - INTERVAL '7 days'
         ORDER BY created_at ASC
         LIMIT 10`,
      );
      let recovered = 0;
      for (const row of stuck.rows) {
        try {
          const result = await recoverQr(row.external_reference);
          if (result.success) {
            recovered++;
            console.log(`🩹 Recovered interrupted QR purchase ${row.external_reference}: ${JSON.stringify(result.data ?? {})}`);
          } else {
            console.warn(`⚠️ QR purchase ${row.external_reference} not recovered yet: ${result.error}`);
          }
        } catch (error: any) {
          console.warn(`⚠️ QR recovery failed for ${row.external_reference}: ${error?.message || error}`);
        }
        if (gapMs) await sleep(gapMs);
      }

      // 2. Automatic mode only (in manual mode pending orders are the admin's
      // to send). Send paid orders whose background send never ran. Only recent ones:
      // an older unsent order may already have been sent by hand from the
      // copied details, so sending it now could deliver it twice.
      const sendOrder: Send = send ?? (await import("../routes/data-orders")).autoSendOrder;
      const { isAutoSendEnabled } = await import("./fulfilment-mode");
      const auto = await isAutoSendEnabled();
      const unsent = !auto ? { rows: [] } : await query(
        `SELECT id FROM orders
         WHERE ${UNSENT}
           AND created_at < NOW() - INTERVAL '2 minutes'
           AND created_at > NOW() - INTERVAL '30 minutes'
         ORDER BY created_at ASC
         LIMIT 10`,
      );
      let sent = 0;
      for (const row of unsent.rows) {
        try {
          const outcome = await sendOrder(row.id);
          if (outcome !== "skipped") {
            sent++;
            console.log(`🚀 Order ${row.id} was never sent — sent now (${outcome})`);
          }
        } catch (error: any) {
          console.warn(`⚠️ Sending order ${row.id} failed: ${error?.message || error}`);
        }
        if (gapMs) await sleep(gapMs);
      }

      // Anything older goes to the admin's failed list instead of waiting unseen.
      const handedOver = !auto ? { rows: [] } : await query(
        `UPDATE orders SET status = 'failed',
                admin_notes = CASE WHEN admin_notes IS NULL OR admin_notes = '' THEN $1::TEXT ELSE admin_notes || E'\\n' || $1::TEXT END
         WHERE ${UNSENT} AND created_at <= NOW() - INTERVAL '30 minutes'
         RETURNING id`,
        ["Not sent automatically. If you already sent it by hand, Confirm Fulfilled; otherwise Retry Delivery."],
      );
      if (handedOver.rows.length) {
        console.warn(`⚠️ ${handedOver.rows.length} unsent order(s) moved to the admin's failed list`);
      }

      // Provider-refunded orders stuck under the old review rule: unlock.
      await import("../routes/data-orders")
        .then(async ({ unlockProviderRefundedOrders, clearSlowDeliveryFlags }) => {
          await unlockProviderRefundedOrders();
          await clearSlowDeliveryFlags();
        })
        .catch(() => 0);

      // 3. Check open orders with their provider.
      const due = await query(
        `SELECT id FROM orders
         WHERE status IN ('pending', 'processing')
           AND external_reference IS NOT NULL
           AND NOT (${STUCK_QR})
           AND created_at < NOW() - INTERVAL '1 minute'
           AND created_at > NOW() - INTERVAL '3 days'
         -- Least recently checked first, so every open order gets its turn.
         ORDER BY status_checked_at ASC NULLS FIRST, created_at ASC
         LIMIT $1`,
        [BATCH_SIZE],
      );

      // Costs never recorded (older orders, or a placement that did not say).
      await import("./order-costs")
        .then(({ fillMissingOrderCosts }) => fillMissingOrderCosts())
        .catch(() => ({ filled: 0 }));

      // 4. Orders the provider reported failed: some providers (AFA Portal)
      // deliver anyway later. Re-check the old reference for a while.
      const failedDue = await query(
        `SELECT id FROM orders
         WHERE failed_reference IS NOT NULL
           AND failed_at > NOW() - INTERVAL '2 days'
         ORDER BY status_checked_at ASC NULLS FIRST
         LIMIT 10`,
      );
      let delivered = 0;
      const recheckFailed: Recheck | null = !failedDue.rows.length
        ? null
        : recheck ?? (await import("../routes/data-orders")).recheckFailedOrder;
      for (const row of recheckFailed ? failedDue.rows : []) {
        try {
          const outcome = await recheckFailed!(row.id);
          if (outcome === "delivered") {
            delivered++;
            console.log(`✅ Order ${row.id}: provider delivered it after reporting failed. Marked completed.`);
          } else if (outcome === "reopened") {
            console.log(`🔁 Order ${row.id}: provider is working on it again after reporting failed. Back to processing.`);
          } else if (outcome === "flagged") {
            console.warn(`⚠️ Order ${row.id}: provider delivered it after reporting failed, but it was retried or refunded here. Flagged for review.`);
          }
        } catch (error: any) {
          console.warn(`⚠️ Re-check of failed order ${row.id} failed: ${error?.message || error}`);
        }
        if (gapMs) await sleep(gapMs);
      }

      const summary: PollSummary = { checked: 0, changed: 0, failed: 0, recovered, sent, delivered };
      const said: Record<string, number> = {};
      for (const row of due.rows) {
        try {
          const result = await applyStatus(row.id);
          summary.checked++;
          const word = result.providerStatus ?? "no status";
          said[word] = (said[word] || 0) + 1;
          if (result.changed) {
            summary.changed++;
            console.log(`🔄 Order ${row.id}: ${result.previousStatus} → ${result.status} (provider)`);
          }
        } catch (error: any) {
          summary.failed++;
          console.warn(`⚠️ Status check failed for order ${row.id}: ${error?.message || error}`);
        }
        if (gapMs) await sleep(gapMs);
      }
      if (summary.checked || summary.failed || recovered || sent || delivered) {
        console.log(
          `📡 Order status check: ${summary.checked} checked, ${summary.changed} updated, ${summary.failed} failed, ${recovered} QR recovered, ${sent} sent, ${delivered} delivered after failing`,
        );
        const tally = Object.entries(said).map(([w, n]) => `'${w}' ×${n}`).join(", ");
        if (tally) console.log(`   providers said: ${tally}`);
      }

      return summary;
    } finally {
      await lockClient.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => { });
    }
  } finally {
    lockClient.release();
  }
}

let started = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let timerDueAt = 0;
let running = false;
/** Pass counter: the commission replay is heavier, so it runs less often. */
let passes = 0;

    function pollIntervalMs(): number {
      return Math.max(60_000, Number(process.env.ORDER_STATUS_POLL_MS) || 180_000);
    }

      async function nextPollDelayMs(interval: number): Promise<number | null> {
        if (!isDatabaseAvailable()) return null;
        const { isAutoSendEnabled } = await import("./fulfilment-mode");
        const auto = await isAutoSendEnabled();
        const r = await query(
          `SELECT
       EXISTS(
         SELECT 1 FROM orders
         WHERE (
           (${STUCK_QR} AND COALESCE(needs_manual_review, false) = false AND created_at > NOW() - INTERVAL '7 days')
           OR ($1::BOOLEAN AND ${UNSENT} AND created_at > NOW() - INTERVAL '30 minutes')
           OR (status IN ('pending', 'processing') AND external_reference IS NOT NULL AND NOT (${STUCK_QR}) AND created_at > NOW() - INTERVAL '3 days')
         )
       ) AS active,
       EXISTS(
         SELECT 1 FROM orders
         WHERE failed_reference IS NOT NULL
           AND failed_at > NOW() - INTERVAL '2 days'
       ) AS failed_watch`,
          [auto],
        );
        const row = r.rows[0] || {};
        if (row.active) return interval;
        // Failed-order rechecks run for 48h on a slower cadence (> 5m) so serverless
        // databases like Neon can still auto-suspend between checks.
        if (row.failed_watch) return Math.max(interval, 15 * 60_000);
        return null;
      }

      function scheduleNext(delayMs: number, forceCommissions = false): void {
        if (!started || process.env.ORDER_STATUS_POLL === "off") return;
        const dueAt = Date.now() + delayMs;
        if (timer && timerDueAt <= dueAt) return;
        if (timer) clearTimeout(timer);
        timerDueAt = dueAt;
        timer = setTimeout(() => {
          timer = null;
          timerDueAt = 0;
          void runPass(forceCommissions);
        }, delayMs);
        timer.unref?.();
      }

      async function runPass(forceCommissions = false): Promise<void> {
        if (running || !isDatabaseAvailable()) return;
        running = true;
        const interval = pollIntervalMs();
        let nextDelay: number | null = null;
        try {
          const summary = await pollOpenOrders();
          // Only a real state change is activity. `checked` is true whenever
          // any order is open, which is almost always — using it here made the
          // (heavy) commission replay run on every 3-minute pass forever.
          const hadActivity = Boolean(
            summary.changed || summary.recovered || summary.sent || summary.delivered,
          );
          passes += 1;
          if (forceCommissions || hadActivity || passes % 5 === 0) {
            try {
              const { reconcileMissingCommissions } = await import("../routes/data-orders");
              const result = await reconcileMissingCommissions(7, 50);
              if (result.credited.length > 0) {
                console.log(
                  `💰 Commission replay: credited ${result.credited.length} order(s) (${result.checked} checked).`,
                );
              }
            } catch (error: any) {
              console.warn("⚠️ Commission replay failed:", error?.message || error);
            }
          }
  nextDelay = await nextPollDelayMs(interval);
} catch (error: any) {
  console.warn("⚠️ Order status checker pass failed:", error?.message || error);
} finally {
  running = false;
}
if (nextDelay !== null) {
  scheduleNext(nextDelay);
}
}

/**
 * Wake the order status checker when a new order, QR purchase, or retry enters
 * an active state. Safe no-op when not started (e.g. unit tests).
 */
export function wakeOrderStatusPoller(delayMs = pollIntervalMs()): void {
  if (!started || process.env.ORDER_STATUS_POLL === "off") return;
  scheduleNext(Math.max(1_000, delayMs));
}

/** Start the periodic checker (idempotent, idle-aware). */
export function startOrderStatusPoller(): void {
  if (started || process.env.ORDER_STATUS_POLL === "off") return;
  started = true;
  const interval = pollIntervalMs();
  scheduleNext(8_000, true);
  console.log(`📡 Order status checker ready (idle-aware, checks every ${Math.round(interval / 1000)}s when active)`);
}
