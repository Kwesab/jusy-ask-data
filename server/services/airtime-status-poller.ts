/**
 * Keeps open airtime orders moving.
 *
 * Two kinds of work:
 *  - an order with a provider id is polled until terminal;
 *  - an order with no provider id (timeout, dropped connection, 409
 *    request_in_progress) is re-sent with the SAME Idempotency-Key, which
 *    DataSika replays instead of charging twice. Techlink has no idempotency
 *    key, so an ambiguous Techlink order is flagged for review instead.
 *
 * After a handful of failed confirmations the order stops retrying and is
 * flagged for a human. It is never auto-refunded from an unknown outcome —
 * that would risk delivering free airtime.
 */
import { isDatabaseAvailable, pool, query } from "../database";
import {
  ensureAirtimeOrdersTable,
  markAirtimeForReview,
  type AirtimeOrderRow,
} from "./airtime-orders";
import { refreshProviderOrder, sendAirtimeOrder } from "./airtime-processor";
import { DataSikaError } from "./datasika-api";
import { TechlinkError } from "./techlink-api";

const LOCK_KEY = 918_273_645;
const MAX_ATTEMPTS = 8;
const GIVE_UP_AFTER_MS = 30 * 60_000;

export async function pollAirtimeOrders(): Promise<{ polled: number; retried: number; review: number }> {
  const summary = { polled: 0, retried: 0, review: 0 };
  const lockClient = await pool.connect();
  try {
    const lock = await lockClient.query(`SELECT pg_try_advisory_lock($1) AS locked`, [LOCK_KEY]);
    if (!lock.rows[0]?.locked) return summary;

    try {
      await ensureAirtimeOrdersTable();
      const tracking = await query(
        `SELECT * FROM airtime_orders
          WHERE status = 'processing'
            AND provider_order_id IS NOT NULL
            AND is_refunded = false
          ORDER BY updated_at ASC
          LIMIT 20`,
      );

      for (const row of tracking.rows as AirtimeOrderRow[]) {
        try {
          // Techlink has no idempotency key, so an order that never reaches a
          // terminal state must be checked by a person rather than polled
          // forever. DataSika keeps its existing behaviour.
          if (
            String(row.provider || "datasika").toLowerCase() === "techlink" &&
            Date.now() - new Date(row.created_at).getTime() > GIVE_UP_AFTER_MS
          ) {
            await markAirtimeForReview(
              row.id,
              "Techlink has not confirmed this top-up after 30 minutes. Check the Techlink dashboard before refunding.",
            );
            summary.review += 1;
            continue;
          }
          await refreshProviderOrder(row);
          summary.polled += 1;
        } catch (error: any) {
          if (error instanceof DataSikaError && error.code === "rate_limited") break;
          if (error instanceof TechlinkError && error.httpStatus === 429) break;
          if (error instanceof DataSikaError && error.code === "order_not_found") {
            console.warn(`⚠️ Airtime order ${row.id}: provider no longer knows ${row.provider_order_id}.`);
            continue;
          }
          if (error instanceof TechlinkError && error.httpStatus === 404) {
            console.warn(`⚠️ Airtime order ${row.id}: Techlink no longer knows ${row.provider_order_id}.`);
            continue;
          }
          console.warn(
            `⚠️ Airtime status check failed for ${row.id}:`,
            error?.message || error,
          );
        }
      }

      const retryable = await query(
        `SELECT * FROM airtime_orders
          WHERE status IN ('pending', 'processing')
            AND provider_order_id IS NULL
            AND is_refunded = false
            AND COALESCE(needs_review, false) = false
            AND (COALESCE(payment_method, 'wallet') <> 'paystack' OR paid_at IS NOT NULL)
            AND (last_attempt_at IS NULL OR last_attempt_at < NOW() - INTERVAL '45 seconds')
          ORDER BY created_at ASC
          LIMIT 8`,
      );

      for (const row of retryable.rows as AirtimeOrderRow[]) {
        try {
          const attempts = Number(row.attempts || 0);
          const age = Date.now() - new Date(row.created_at).getTime();
          if (attempts >= MAX_ATTEMPTS || age > GIVE_UP_AFTER_MS) {
            await markAirtimeForReview(
              row.id,
              "Could not confirm this top-up with the provider. Check the provider dashboard before refunding.",
            );
            summary.review += 1;
            continue;
          }
          await sendAirtimeOrder(row);
          summary.retried += 1;
        } catch (error: any) {
          if (error instanceof DataSikaError && error.code === "rate_limited") break;
          console.warn(`⚠️ Airtime retry failed for ${row.id}:`, error?.message || error);
        }
      }
    } finally {
      await lockClient.query(`SELECT pg_advisory_unlock($1)`, [LOCK_KEY]).catch(() => { });
    }
  } finally {
    lockClient.release();
  }
  return summary;
}

let started = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;

    function pollIntervalMs(): number {
      return Math.max(30_000, Number(process.env.AIRTIME_STATUS_POLL_MS) || 60_000);
    }

async function hasOpenAirtimeWork(): Promise<boolean> {
      if (!isDatabaseAvailable()) return false;
      const r = await query(
        `SELECT EXISTS(
       SELECT 1 FROM airtime_orders
        WHERE is_refunded = false
          AND COALESCE(needs_review, false) = false
          AND (
            (status = 'processing' AND provider_order_id IS NOT NULL)
            OR (
              status IN ('pending', 'processing')
              AND provider_order_id IS NULL
              AND (COALESCE(payment_method, 'wallet') <> 'paystack' OR paid_at IS NOT NULL)
            )
          )
     ) AS active`,
      );
      return Boolean(r.rows[0]?.active);
    }

      function scheduleNext(delayMs: number): void {
        if (!started || process.env.AIRTIME_STATUS_POLL === "off") return;
        if (timer) return;
        timer = setTimeout(() => {
          timer = null;
          void tick();
        }, delayMs);
        timer.unref?.();
      }

      async function tick(): Promise<void> {
        if (running || !isDatabaseAvailable()) return;
        running = true;
        let keepPolling = false;
        try {
          const summary = await pollAirtimeOrders();
          if (summary.polled || summary.retried || summary.review) {
            console.log(
              `🕒 Airtime poll: ${summary.polled} checked, ${summary.retried} retried, ${summary.review} for review.`,
            );
          }
        keepPolling = await hasOpenAirtimeWork();
      } catch (error: any) {
        console.warn("⚠️ Airtime poller pass failed:", error?.message || error);
      } finally {
        running = false;
      }
      if (keepPolling) {
        scheduleNext(pollIntervalMs());
      }
    }

    /**
     * Wake the airtime poller after an order is created or left processing.
     * Safe no-op when the background poller has not been started (e.g. unit tests)
     * or when there is already a check scheduled.
     */
    export function wakeAirtimeStatusPoller(delayMs = pollIntervalMs()): void {
      if (!started || process.env.AIRTIME_STATUS_POLL === "off") return;
      scheduleNext(Math.max(1_000, delayMs));
    }

    /** Start the periodic check (idempotent, idle-aware). Runs once on boot, then only while orders are open. */
    export function startAirtimeStatusPoller(): void {
      if (started || process.env.AIRTIME_STATUS_POLL === "off") return;
      started = true;
      const interval = pollIntervalMs();
      scheduleNext(5_000);
      console.log(`🕒 Airtime status poller ready (idle-aware, checks every ${Math.round(interval / 1000)}s when active).`);
    }
