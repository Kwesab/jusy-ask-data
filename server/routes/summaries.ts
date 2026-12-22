import { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { query, isDatabaseAvailable } from "../database";
import { checkAdminAuth } from "../utils/admin-auth";

/**
 * Aggregate summaries computed with SQL SUM/COUNT over the FULL tables.
 *
 * Several screens used to total money by reducing over capped list feeds
 * (newest 100/20 rows), so every figure silently shrank once the business
 * outgrew the window. These endpoints are the single source of truth for
 * totals; the capped feeds remain for list display only.
 */

// Short-lived cache: 9 full-table aggregates per dashboard load is wasteful
// when several admins refresh at once. Per-process, resets on deploy.
const SUMMARY_CACHE_TTL_MS = 45 * 1000;
const summaryCache = new Map<string, { data: any; expiresAt: number }>();

function getAuthUserId(req: Request): string | null {
  try {
    const auth = req.headers.authorization;
    const token = auth?.startsWith("Bearer ") ? auth.slice(7) : undefined;
    if (!token || !process.env.JWT_SECRET) return null;
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;
    return (decoded.userId ?? decoded.id ?? null) as string | null;
  } catch {
    return null;
  }
}

async function requireAdmin(
  req: Request,
): Promise<{ ok: true; adminId: string } | { ok: false; status: number; error: string }> {
  return checkAdminAuth(req);
}

/** Funding credits only — top-ups that actually landed (completed). */
const FUNDING_FILTER = `(
  description ILIKE 'Paystack top-up'
  OR description ILIKE 'Manual top-up%'
  OR description ILIKE 'Admin top-up%'
  OR description ILIKE 'Top-up request (pending admin approval)%'
)`;

const num = (value: unknown): number => Number(value || 0);

// ── Admin: whole-business totals ────────────────────────────────────────────
// GET /api/admin/dashboard-summary
export async function getAdminDashboardSummary(req: Request, res: Response) {
  const admin = await requireAdmin(req);
  if (!admin.ok) return res.status((admin as any).status).json({ success: false, error: (admin as any).error });
  if (!isDatabaseAvailable()) {
    return res.status(503).json({ success: false, error: "Database is not available" });
  }

  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const startISO = today.toISOString();
    const endISO = tomorrow.toISOString();

    const { isAutoSendEnabled } = await import("../services/fulfilment-mode");
    const autoSend = await isAutoSendEnabled();
    const cacheKey = `admin:${startISO}:${autoSend ? "auto" : "manual"}`;
    const cached = summaryCache.get(cacheKey);
    // ?fresh=1 is the admin's Refresh button: always read the latest numbers.
    const wantsFresh = req.query?.fresh === "1";
    if (!wantsFresh && cached && cached.expiresAt > Date.now()) {
      return res.json({ success: true, data: cached.data, cached: true });
    }

    const [
      orderRevenue,
      todayOrderRevenue,
      afaRegRevenue,
      afaMinutesRevenue,
      atFuseRevenue,
      deposited,
      commissions,
      failed,
      todayDeposited,
      todayCommissions,
    ] = await Promise.all([
      query(
        `SELECT COALESCE(SUM(amount),0) AS revenue, COUNT(*) AS count
         FROM orders WHERE status = 'completed'`,
      ),
      query(
        `SELECT COALESCE(SUM(amount),0) AS revenue
         FROM orders WHERE status = 'completed' AND completed_at >= $1 AND completed_at < $2`,
        [startISO, endISO],
      ),
      query(
        `SELECT COALESCE(SUM(amount),0) AS revenue, COUNT(*) AS count
         FROM wallet_transactions
         WHERE type = 'debit' AND status = 'completed'
           AND (description LIKE '%AFA registration%' OR description LIKE '%MTN AFA registration%')
           AND description NOT ILIKE '%rejected%'`,
      ),
      query(
        `SELECT COALESCE(SUM(amount),0) AS revenue, COUNT(*) AS count
         FROM wallet_transactions
         WHERE type = 'debit' AND status = 'completed'
           AND description LIKE '%AFA Minutes%'
           AND description NOT ILIKE '%rejected%'`,
      ),
      query(
        `SELECT COALESCE(SUM(amount),0) AS revenue, COUNT(*) AS count
         FROM wallet_transactions
         WHERE type = 'debit' AND status = 'completed'
           AND description LIKE '%AT Fuse%'
           AND description NOT ILIKE '%rejected%'`,
      ),
      query(
        `SELECT COALESCE(SUM(amount),0) AS total, COUNT(*) AS count
         FROM wallet_transactions
         WHERE type = 'credit' AND status = 'completed' AND ${FUNDING_FILTER}`,
      ),
      query(`SELECT COALESCE(SUM(commission_balance),0) AS total FROM users`),
      query(
        `SELECT network, COUNT(*) AS count FROM orders
         WHERE status = 'failed'
            OR (needs_manual_review = true AND status IN ('pending', 'processing'))
            OR ($1::BOOLEAN = false AND status = 'pending' AND external_provider IS NULL)
         GROUP BY network`,
        [autoSend],
      ),
      query(
        `SELECT COALESCE(SUM(amount),0) AS total
         FROM wallet_transactions
         WHERE type = 'credit' AND status = 'completed' AND ${FUNDING_FILTER}
           AND created_at >= $1 AND created_at < $2`,
        [startISO, endISO],
      ),
      // Commission earned today (every commission credit starts "Commission (").
      query(
        `SELECT COALESCE(SUM(amount),0) AS total, COUNT(*) AS count
         FROM wallet_transactions
         WHERE type = 'credit' AND description ILIKE 'Commission%'
           AND created_at >= $1 AND created_at < $2`,
        [startISO, endISO],
      ),
    ]);

    const orderRev = num(orderRevenue.rows[0]?.revenue);
    const afaRegRev = num(afaRegRevenue.rows[0]?.revenue);
    const afaMinRev = num(afaMinutesRevenue.rows[0]?.revenue);
    const fuseRev = num(atFuseRevenue.rows[0]?.revenue);
    const totalSales = orderRev + afaRegRev + afaMinRev + fuseRev;

    // Orders send themselves now; only failed ones need an admin.
    const failedOrders = { mtn: 0, telecel: 0, at: 0, afa: 0 };
    for (const row of failed.rows) {
      const network = String(row.network || "").toLowerCase();
      const count = Number(row.count || 0);
      if (network === "mtn") failedOrders.mtn += count;
      else if (network === "telecel") failedOrders.telecel += count;
      else if (network === "afa") failedOrders.afa += count;
      else if (
        network === "at" ||
        network === "airteltigo" ||
        network === "airtel-tigo" ||
        network === "airtel_tigo" ||
        network === "at-ishare" ||
        network.includes("airtel")
      ) {
        failedOrders.at += count;
      }
    }

    const payload = {
      totalSales,
      orderRevenue: orderRev,
      completedOrderCount: Number(orderRevenue.rows[0]?.count || 0),
      afaRegistrationRevenue: afaRegRev,
      afaMinutesRevenue: afaMinRev,
      atFuseRevenue: fuseRev,
      todayRevenue: num(todayOrderRevenue.rows[0]?.revenue),
      todayDeposited: num(todayDeposited.rows[0]?.total),
      todayCommissions: num(todayCommissions.rows[0]?.total),
      todayCommissionCount: Number(todayCommissions.rows[0]?.count || 0),
      totalDeposited: num(deposited.rows[0]?.total),
      depositCount: Number(deposited.rows[0]?.count || 0),
      totalCommissions: num(commissions.rows[0]?.total),
      failedOrders,
      autoSend,
    };
    summaryCache.set(cacheKey, { data: payload, expiresAt: Date.now() + SUMMARY_CACHE_TTL_MS });
    return res.json({ success: true, data: payload });
  } catch (error: any) {
    console.error("Error building admin dashboard summary:", error);
    return res.status(500).json({ success: false, error: "Failed to build dashboard summary" });
  }
}

// ── Customer: my lifetime totals ────────────────────────────────────────────
// GET /api/dashboard/summary (userId comes from the token, never the URL)
export async function getMyDashboardSummary(req: Request, res: Response) {
  try {
    const userId = getAuthUserId(req);
    if (!userId) return res.status(401).json({ success: false, error: "Authentication required" });
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database is not available" });
    }

    const [spent, deposits, counts, roleRow] = await Promise.all([
      query(
        `SELECT COALESCE(SUM(amount),0) AS total
         FROM orders WHERE user_id = $1 AND status = 'completed'`,
        [userId],
      ),
      query(
        `SELECT COALESCE(SUM(amount),0) AS total, COUNT(*) AS count
         FROM wallet_transactions
         WHERE user_id = $1 AND type = 'credit' AND status = 'completed' AND ${FUNDING_FILTER}`,
        [userId],
      ),
      query(
        `SELECT COUNT(*) FILTER (WHERE status = 'completed') AS completed,
                COUNT(*) FILTER (WHERE status = 'pending') AS pending,
                COUNT(*) AS all
         FROM orders WHERE user_id = $1`,
        [userId],
      ),
      query(`SELECT role FROM users WHERE id = $1`, [userId]),
    ]);

    const totalSpent = num(spent.rows[0]?.total);
    const totalDeposited = num(deposits.rows[0]?.total);
    const role = String(roleRow.rows[0]?.role || "customer");
    const isSeller = role === "agent" || role === "sub-agent";

    // Agents and sub-agents run a small business through the Nest, so they get
    // today's numbers too. Everything is summed in SQL over the full tables —
    // never reduced from a capped list feed.
    let agent: null | {
      todaySales: number;
      todaySalesCount: number;
      todayTopups: number;
      refundsToday: number;
      averageDailySales: number;
    } = null;
    if (isSeller) {
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      const tomorrow = new Date(today);
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      const startISO = today.toISOString();
      const endISO = tomorrow.toISOString();

      const [todaySales, todayTopups, refundsToday, firstSale] = await Promise.all([
        query(
          `SELECT COALESCE(SUM(amount),0) AS total, COUNT(*) AS count
           FROM orders
           WHERE user_id = $1 AND status = 'completed'
             AND created_at >= $2 AND created_at < $3`,
          [userId, startISO, endISO],
        ),
        query(
          `SELECT COALESCE(SUM(amount),0) AS total
           FROM wallet_transactions
           WHERE user_id = $1 AND type = 'credit' AND status = 'completed'
             AND ${FUNDING_FILTER}
             AND created_at >= $2 AND created_at < $3`,
          [userId, startISO, endISO],
        ),
        query(
          `SELECT COALESCE(SUM(amount),0) AS total
           FROM wallet_transactions
           WHERE user_id = $1 AND type = 'credit' AND status = 'completed'
             AND description ILIKE '%refund%'
             AND created_at >= $2 AND created_at < $3`,
          [userId, startISO, endISO],
        ),
        query(
          `SELECT MIN(created_at) AS first_at
           FROM orders WHERE user_id = $1 AND status = 'completed'`,
          [userId],
        ),
      ]);

      agent = {
        todaySales: num(todaySales.rows[0]?.total),
        todaySalesCount: Number(todaySales.rows[0]?.count || 0),
        todayTopups: num(todayTopups.rows[0]?.total),
        refundsToday: num(refundsToday.rows[0]?.total),
        averageDailySales: averageDailySales(totalSpent, firstSale.rows[0]?.first_at),
      };
    }

    return res.json({
      success: true,
      data: {
        totalSpent,
        totalDeposited,
        depositCount: Number(deposits.rows[0]?.count || 0),
        completedOrders: Number(counts.rows[0]?.completed || 0),
        pendingOrders: Number(counts.rows[0]?.pending || 0),
        totalOrders: Number(counts.rows[0]?.all || 0),
        role,
        agent,
      },
    });
  } catch (error: any) {
    console.error("Error building dashboard summary:", error);
    return res.status(500).json({ success: false, error: "Failed to build dashboard summary" });
  }
}

/**
 * Lifetime sales ÷ days since the first completed sale (today counts as day
 * one). Zero when there is nothing to average, so the card never shows NaN.
 */
export function averageDailySales(lifetimeSales: number, firstSaleAt: unknown, now = new Date()): number {
  const lifetime = Number(lifetimeSales);
  if (!Number.isFinite(lifetime) || lifetime <= 0 || !firstSaleAt) return 0;
  const first = new Date(firstSaleAt as any);
  if (Number.isNaN(first.getTime())) return 0;
  const start = Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), first.getUTCDate());
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const days = Math.max(1, Math.floor((today - start) / 864e5) + 1);
  return Math.round((lifetime / days) * 100) / 100;
}

// ── Customer: commission earnings ledger ────────────────────────────────────
// GET /api/commissions/history?limit= (userId comes from the token)
export async function getCommissionHistory(req: Request, res: Response) {
  try {
    const userId = getAuthUserId(req);
    if (!userId) return res.status(401).json({ success: false, error: "Authentication required" });
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database is not available" });
    }

    let limit = parseInt(String(req.query.limit ?? "50"), 10);
    if (!Number.isFinite(limit) || limit <= 0) limit = 50;
    limit = Math.min(200, limit);

    const [total, balance, rows] = await Promise.all([
      query(
        `SELECT COALESCE(SUM(amount),0) AS total, COUNT(*) AS count
         FROM wallet_transactions
         WHERE user_id = $1 AND type = 'credit' AND status = 'completed'
           AND description ILIKE '%commission%'`,
        [userId],
      ),
      query(`SELECT commission_balance FROM users WHERE id = $1`, [userId]),
      query(
        `SELECT id, amount, description, order_id, metadata, created_at
         FROM wallet_transactions
         WHERE user_id = $1 AND type = 'credit' AND status = 'completed'
           AND description ILIKE '%commission%'
         ORDER BY created_at DESC
         LIMIT $2`,
        [userId, limit],
      ),
    ]);

    return res.json({
      success: true,
      data: {
        totalEarned: num(total.rows[0]?.total),
        count: Number(total.rows[0]?.count || 0),
        commissionBalance: num(balance.rows[0]?.commission_balance),
        transactions: rows.rows.map((row: any) => ({
          id: row.id,
          amount: num(row.amount),
          description: row.description,
          orderId: row.order_id ?? null,
          metadata: row.metadata ?? null,
          createdAt: row.created_at,
        })),
      },
    });
  } catch (error: any) {
    console.error("Error fetching commission history:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch commission history" });
  }
}

// ── Admin: wallet totals across the whole ledger ────────────────────────────
// GET /api/wallet/admin/summary
export async function getWalletAdminSummary(req: Request, res: Response) {
  const admin = await requireAdmin(req);
  if (!admin.ok) return res.status((admin as any).status).json({ success: false, error: (admin as any).error });
  if (!isDatabaseAvailable()) {
    return res.status(503).json({ success: false, error: "Database is not available" });
  }

  try {
    const [credits, debits, byStatus, users] = await Promise.all([
      query(
        `SELECT COALESCE(SUM(amount),0) AS total, COUNT(*) AS count
         FROM wallet_transactions
         WHERE type = 'credit' AND status = 'completed' AND ${FUNDING_FILTER}`,
      ),
      query(
        `SELECT COALESCE(SUM(amount),0) AS total, COUNT(*) AS count
         FROM wallet_transactions
         WHERE type = 'debit' AND status = 'completed'`,
      ),
      query(
        `SELECT status, type, COUNT(*) AS count, COALESCE(SUM(amount),0) AS total
         FROM wallet_transactions
         GROUP BY status, type`,
      ),
      query(`SELECT COUNT(DISTINCT user_id) AS count FROM wallet_transactions`),
    ]);

    return res.json({
      success: true,
      data: {
        totalCredits: num(credits.rows[0]?.total),
        creditCount: Number(credits.rows[0]?.count || 0),
        totalDebits: num(debits.rows[0]?.total),
        debitCount: Number(debits.rows[0]?.count || 0),
        uniqueUsers: Number(users.rows[0]?.count || 0),
        byStatus: byStatus.rows.map((row: any) => ({
          status: row.status,
          type: row.type,
          count: Number(row.count || 0),
          total: num(row.total),
        })),
      },
    });
  } catch (error: any) {
    console.error("Error building wallet admin summary:", error);
    return res.status(500).json({ success: false, error: "Failed to build wallet summary" });
  }
}
