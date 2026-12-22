import express from "express";
import { query, isDatabaseAvailable } from "../database";
import { getSecret } from "../services/provider-keys";

const router = express.Router();

// Simple in-memory cache for expensive admin analytics endpoints.
// This is per-process and resets on deploy/restart, which is fine for reducing
// transient database load (e.g., when an admin refreshes the page repeatedly).
const REVENUE_CACHE_TTL_MS = 60 * 1000; // 60 seconds
type RevenueCacheEntry = { data: any; expiresAt: number };
const revenueAnalyticsCache = new Map<string, RevenueCacheEntry>();

// Dashboard stats endpoint
router.get("/dashboard/stats", async (req, res) => {
  try {
    if (!isDatabaseAvailable()) {
      // Return default stats when database is not available
      return res.json({
        success: true,
        data: {
          overview: {
            total_revenue: 0,
            total_orders: 0,
            pending_orders: 0,
          },
        },
      });
    }

    // Get order statistics – revenue only from completed orders (pending/processing not yet revenue)
    const orderStatsQuery = `
      SELECT
        COALESCE(SUM(CASE WHEN status = 'completed' THEN amount ELSE 0 END), 0) as total_revenue,
        COUNT(*) as total_orders,
        COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending_orders
      FROM orders
      WHERE status IN ('completed', 'pending', 'processing')
    `;

    const orderStats = await query(orderStatsQuery);
    const stats = orderStats.rows[0] || {
      total_revenue: 0,
      total_orders: 0,
      pending_orders: 0,
    };

    res.json({
      success: true,
      data: {
        overview: {
          total_revenue: Number(stats.total_revenue) || 0,
          total_orders: Number(stats.total_orders) || 0,
          pending_orders: Number(stats.pending_orders) || 0,
        },
      },
    });
  } catch (error) {
    console.error("Error fetching dashboard stats:", error);
    // Return default stats on error
    res.json({
      success: true,
      data: {
        overview: {
          total_revenue: 0,
          total_orders: 0,
          pending_orders: 0,
        },
      },
    });
  }
});

// Reset site statistics endpoint
router.post("/reset-statistics", async (req, res) => {
  try {
    // This would normally connect to your database and reset statistics
    // For demo purposes, we'll simulate the operation

    console.log("Resetting site statistics...");

    // Simulate database operations that would:
    // 1. Reset order counts and totals
    // 2. Clear transaction history (but keep accounts)
    // 3. Reset financial statistics
    // 4. Clear reviews and ratings
    // 5. Preserve user accounts, admin accounts, and data packages

    // Example operations (replace with actual database calls):
    /*
    await db.query(`
      UPDATE statistics
      SET
        total_sales = 0,
        total_orders = 0,
        total_revenue = 0,
        total_overdraft = 0,
        total_deposited = 0
    `);

    await db.query(`DELETE FROM transaction_history`);
    await db.query(`DELETE FROM order_history`);
    await db.query(`DELETE FROM reviews`);

    // Keep these tables intact:
    // - users
    // - admins
    // - data_packages
    // - system_settings
    */

    // Simulate processing time
    await new Promise((resolve) => setTimeout(resolve, 2000));

    res.json({
      success: true,
      message: "Site statistics have been reset successfully",
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Error resetting site statistics:", error);
    res.status(500).json({
      error: "Failed to reset site statistics",
      details: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

// Get admin dashboard stats
router.get("/dashboard-stats", async (req, res) => {
  try {
    // This would normally fetch from your database
    const stats = {
      totalSales: 1695001.9,
      totalDeposited: 1706258.35,
      pendingOrders: {
        mtn: 2,
        telecel: 0,
        at: 6,
        afa: 0,
      },
      pendingWalletApprovals: 0,
    };

    res.json(stats);
  } catch (error) {
    console.error("Error fetching dashboard stats:", error);
    res.status(500).json({
      error: "Failed to fetch dashboard statistics",
    });
  }
});

// Auto-complete timer configuration
router.post("/auto-complete-timer", async (req, res) => {
  try {
    const { timerMinutes } = req.body;

    if (!timerMinutes || timerMinutes < 1 || timerMinutes > 1440) {
      return res.status(400).json({
        success: false,
        error: "Timer must be between 1 and 1440 minutes",
      });
    }

    // In a real app, you would save this to a settings table
    // For now, we'll just acknowledge the setting
    console.log(`Auto-complete timer set to ${timerMinutes} minutes`);

    res.json({
      success: true,
      message: `Auto-complete timer updated to ${timerMinutes} minutes`,
      data: {
        timerMinutes,
        timerSeconds: timerMinutes * 60,
      },
    });
  } catch (error) {
    console.error("Error updating auto-complete timer:", error);
    res.status(500).json({
      success: false,
      error: "Failed to update auto-complete timer",
    });
  }
});

// Get revenue analytics with date range filtering
/**
 * GET /api/admin/commission-analytics?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
 *
 * Commission passing through the business, per day. Every commission is a
 * wallet credit whose description starts with "Commission (" (see
 * processCommissionForCompletedOrder and finalizeQrPurchase), so this works
 * for past days too. "Paid out" is withdrawals approved in the range; "owed"
 * is what agents hold right now. Ghana is UTC all year, so DATE() is the
 * local calendar day.
 */
const COMMISSION_CREDIT = `type = 'credit' AND (description ILIKE 'Commission%' OR COALESCE(metadata->>'kind', '') ILIKE '%commission%')`;
const COMMISSION_KIND = `CASE
    WHEN description ILIKE 'Commission (QR sale)%' THEN 'qr_sale'
    WHEN description ILIKE 'Commission (Sub-agent QR sale)%' OR description ILIKE 'Commission (Referrer agent)%' THEN 'referrer'
    WHEN description ILIKE 'Commission (Customer referral)%' THEN 'customer_referral'
    ELSE 'other' END`;

router.get("/commission-analytics", async (req, res) => {
  const empty = { earned: 0, earnedCount: 0, paidOut: 0, paidOutCount: 0, owedNow: 0, byKind: [], daily: [], topEarners: [] };
  if (!isDatabaseAvailable()) return res.json({ success: true, data: empty });
  try {
    const day = /^\d{4}-\d{2}-\d{2}$/;
    const today = new Date().toISOString().slice(0, 10);
    const startDate = day.test(String(req.query.startDate)) ? String(req.query.startDate) : today;
    const endDate = day.test(String(req.query.endDate)) ? String(req.query.endDate) : today;
    // [start, end + 1 day)
    const range = [startDate, endDate];
    const inRange = `created_at >= $1::date AND created_at < ($2::date + INTERVAL '1 day')`;

    const [totals, byKind, daily, payouts, dailyPayouts, owed, top] = await Promise.all([
      query(`SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*)::int AS n FROM wallet_transactions WHERE ${COMMISSION_CREDIT} AND ${inRange}`, range),
      query(
        `SELECT ${COMMISSION_KIND} AS kind, COALESCE(SUM(amount), 0) AS total, COUNT(*)::int AS n
         FROM wallet_transactions WHERE ${COMMISSION_CREDIT} AND ${inRange} GROUP BY 1 ORDER BY 2 DESC`,
        range,
      ),
      query(
        `SELECT DATE(created_at) AS day, COALESCE(SUM(amount), 0) AS total, COUNT(*)::int AS n
         FROM wallet_transactions WHERE ${COMMISSION_CREDIT} AND ${inRange} GROUP BY 1 ORDER BY 1`,
        range,
      ),
      query(
        `SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*)::int AS n FROM withdrawal_requests
         WHERE status IN ('completed', 'approved')
           AND processed_at >= $1::date AND processed_at < ($2::date + INTERVAL '1 day')`,
        range,
      ),
      query(
        `SELECT DATE(processed_at) AS day, COALESCE(SUM(amount), 0) AS total FROM withdrawal_requests
         WHERE status IN ('completed', 'approved')
           AND processed_at >= $1::date AND processed_at < ($2::date + INTERVAL '1 day')
         GROUP BY 1`,
        range,
      ),
      query(`SELECT COALESCE(SUM(commission_balance), 0) AS total FROM users`),
      query(
        `SELECT u.id, u.first_name, u.last_name, u.username, u.role,
                COALESCE(SUM(wt.amount), 0) AS total, COUNT(*)::int AS n
         FROM wallet_transactions wt JOIN users u ON u.id = wt.user_id
         WHERE wt.type = 'credit'
           AND (wt.description ILIKE 'Commission%' OR COALESCE(wt.metadata->>'kind', '') ILIKE '%commission%')
           AND wt.created_at >= $1::date AND wt.created_at < ($2::date + INTERVAL '1 day')
         GROUP BY u.id ORDER BY total DESC LIMIT 10`,
        range,
      ),
    ]);

    const n = (v: unknown) => Number(v || 0);
    const iso = (d: any) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
    const paidByDay = new Map<string, number>(dailyPayouts.rows.map((r: any) => [iso(r.day), n(r.total)] as [string, number]));
    const days = new Map<string, { date: string; earned: number; count: number; paidOut: number }>();
    for (const r of daily.rows) days.set(iso(r.day), { date: iso(r.day), earned: n(r.total), count: r.n, paidOut: 0 });
    for (const [d, paid] of paidByDay) {
      const row = days.get(d) ?? { date: d, earned: 0, count: 0, paidOut: 0 };
      row.paidOut = paid;
      days.set(d, row);
    }

    res.json({
      success: true,
      data: {
        startDate,
        endDate,
        earned: n(totals.rows[0]?.total),
        earnedCount: totals.rows[0]?.n ?? 0,
        paidOut: n(payouts.rows[0]?.total),
        paidOutCount: payouts.rows[0]?.n ?? 0,
        owedNow: n(owed.rows[0]?.total),
        byKind: byKind.rows.map((r: any) => ({ kind: r.kind, total: n(r.total), count: r.n })),
        daily: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
        topEarners: top.rows.map((r: any) => ({
          id: r.id,
          name: `${r.first_name || ""} ${r.last_name || ""}`.trim() || "Unknown",
          username: r.username,
          role: r.role,
          total: n(r.total),
          count: r.n,
        })),
      },
    });
  } catch (error: any) {
    console.error("Error fetching commission analytics:", error);
    res.status(500).json({ success: false, error: "Failed to load commission analytics" });
  }
});

router.get("/revenue-analytics", async (req, res) => {
  try {
    if (!isDatabaseAvailable()) {
      return res.json({
        success: true,
        data: {
          totalRevenue: 0,
          orderRevenue: 0,
          afaRegistrationRevenue: 0,
          afaMinutesRevenue: 0,
          atFuseRevenue: 0,
          dailyBreakdown: [],
          byNetwork: [],
        },
      });
    }

    const { startDate, endDate } = req.query;
    
    // Default to today if no dates provided
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const start = startDate ? new Date(startDate as string) : today;
    const end = endDate ? new Date(endDate as string) : tomorrow;
    
    // Set time to end of day for end date
    end.setHours(23, 59, 59, 999);
    
    const startISO = start.toISOString();
    const endISO = end.toISOString();

    // Cache key is based on normalized ISO date range so that repeated requests
    // for the same [start,end] within a short window don't keep waking the DB.
    const cacheKey = `${startISO}__${endISO}`;
    const cached = revenueAnalyticsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      console.log(`📊 Returning cached revenue analytics from ${startISO} to ${endISO}`);
      return res.json({
        success: true,
        data: cached.data,
      });
    }

    console.log(`📊 Fetching revenue analytics from ${startISO} to ${endISO}`);

    // 1. Order Revenue (data packages) - only completed orders
    const orderRevenueQuery = `
      SELECT 
        COALESCE(SUM(amount), 0) as revenue,
        COUNT(*) as order_count
      FROM orders
      WHERE status = 'completed'
        AND completed_at >= $1
        AND completed_at <= $2
    `;

    // 2. AFA Registration Revenue - use wallet_transactions (AFA registrations are stored there)
    const afaRegistrationQuery = `
      SELECT 
        COALESCE(SUM(amount), 0) as revenue,
        COUNT(*) as registration_count
      FROM wallet_transactions
      WHERE type = 'debit'
        AND (description LIKE '%AFA registration%' OR description LIKE '%MTN AFA registration%' OR description LIKE '%registration fee%')
        AND created_at >= $1
        AND created_at <= $2
    `;

    // 3. AFA Minutes Revenue (from wallet transactions)
    const afaMinutesQuery = `
      SELECT 
        COALESCE(SUM(amount), 0) as revenue,
        COUNT(*) as transaction_count
      FROM wallet_transactions
      WHERE type = 'debit'
        AND description LIKE '%AFA Minutes%'
        AND created_at >= $1
        AND created_at <= $2
    `;

    // 4. AT Fuse Revenue (from wallet transactions)
    const atFuseQuery = `
      SELECT 
        COALESCE(SUM(amount), 0) as revenue,
        COUNT(*) as transaction_count
      FROM wallet_transactions
      WHERE type = 'debit'
        AND description LIKE '%AT Fuse%'
        AND created_at >= $1
        AND created_at <= $2
    `;

    // 5. Daily breakdown
    const dailyBreakdownQuery = `
      SELECT 
        DATE(completed_at) as date,
        COALESCE(SUM(amount), 0) as revenue,
        COUNT(*) as order_count
      FROM orders
      WHERE status = 'completed'
        AND completed_at >= $1
        AND completed_at <= $2
      GROUP BY DATE(completed_at)
      ORDER BY date ASC
    `;

    // 6. Revenue by network
    const networkRevenueQuery = `
      SELECT 
        network,
        COALESCE(SUM(amount), 0) as revenue,
        COUNT(*) as order_count
      FROM orders
      WHERE status = 'completed'
        AND completed_at >= $1
        AND completed_at <= $2
      GROUP BY network
      ORDER BY revenue DESC
    `;

    const [
      orderResult,
      afaRegResult,
      afaMinutesResult,
      atFuseResult,
      dailyResult,
      networkResult,
    ] = await Promise.all([
      query(orderRevenueQuery, [startISO, endISO]),
      query(afaRegistrationQuery, [startISO, endISO]),
      query(afaMinutesQuery, [startISO, endISO]),
      query(atFuseQuery, [startISO, endISO]),
      query(dailyBreakdownQuery, [startISO, endISO]),
      query(networkRevenueQuery, [startISO, endISO]),
    ]);

    const orderRevenue = Number(orderResult.rows[0]?.revenue || 0);
    const afaRegistrationRevenue = Number(afaRegResult.rows[0]?.revenue || 0);
    const afaMinutesRevenue = Number(afaMinutesResult.rows[0]?.revenue || 0);
    const atFuseRevenue = Number(atFuseResult.rows[0]?.revenue || 0);
    const totalRevenue = orderRevenue + afaRegistrationRevenue + afaMinutesRevenue + atFuseRevenue;

    const dailyBreakdown = dailyResult.rows.map((row: any) => ({
      date: row.date,
      revenue: Number(row.revenue || 0),
      orderCount: Number(row.order_count || 0),
    }));

    const byNetwork = networkResult.rows.map((row: any) => ({
      network: row.network,
      revenue: Number(row.revenue || 0),
      orderCount: Number(row.order_count || 0),
    }));

    const payload = {
      totalRevenue,
      orderRevenue,
      afaRegistrationRevenue,
      afaMinutesRevenue,
      atFuseRevenue,
      dailyBreakdown,
      byNetwork,
      dateRange: {
        start: startISO,
        end: endISO,
      },
    };

    // Store in short-lived in-memory cache to avoid hammering the DB if the
    // admin keeps applying the same filter or refreshing the page.
    revenueAnalyticsCache.set(cacheKey, {
      data: payload,
      expiresAt: Date.now() + REVENUE_CACHE_TTL_MS,
    });

    res.json({
      success: true,
      data: payload,
    });
  } catch (error) {
    console.error("Error fetching revenue analytics:", error);
    res.status(500).json({
      success: false,
      error: "Failed to fetch revenue analytics",
    });
  }
});

// Get AT Fuse transactions (admin only)
// Note: Frontend calls /api/at-fuse/admin/transactions, but we register it under /api/admin
// We'll create a separate route handler for the correct path
router.get("/at-fuse-transactions", async (req, res) => {
  try {
    if (!isDatabaseAvailable()) {
      return res.json({
        success: true,
        data: [],
      });
    }

    const result = await query(
      `SELECT
         wt.id, wt.user_id, wt.amount, wt.transaction_id, wt.created_at, wt.description, wt.status, wt.type,
         u.phone, u.first_name, u.last_name
       FROM wallet_transactions wt
       JOIN users u ON wt.user_id = u.id
       WHERE wt.type = 'debit'
         AND wt.description LIKE '%AT Fuse%'
       ORDER BY wt.created_at DESC
       LIMIT 100`
    );

    res.json({ success: true, data: result.rows });
  } catch (error) {
    console.error("Error fetching AT Fuse transactions:", error);
    res.status(500).json({ success: false, error: "Failed to fetch AT Fuse transactions" });
  }
});

// Get AFA minutes transactions (admin only)
router.get("/afa/minutes-transactions", async (req, res) => {
  try {
    if (!isDatabaseAvailable()) {
      return res.json({
        success: true,
        data: [],
      });
    }

    const result = await query(
      `SELECT
         wt.id, wt.user_id, wt.amount, wt.transaction_id, wt.created_at, wt.description, wt.status, wt.type,
         u.phone, u.first_name, u.last_name
       FROM wallet_transactions wt
       JOIN users u ON wt.user_id = u.id
       WHERE wt.type = 'debit'
         AND wt.description LIKE '%AFA Minutes%'
       ORDER BY wt.created_at DESC
       LIMIT 100`
    );

    res.json({ success: true, data: result.rows });
  } catch (error) {
    console.error("Error fetching AFA minutes transactions:", error);
    res.status(500).json({ success: false, error: "Failed to fetch AFA minutes transactions" });
  }
});

// ── Data Provider Management ──────────────────────────────────────────────────

/**
 * GET /api/admin/provider-balances
 * Returns wallet balances for all configured data providers in parallel.
 * Admin-only endpoint.
 */
router.get("/provider-balances", async (_req, res) => {
  try {
    const [afaResult, databossResult] = await Promise.allSettled([
      (async () => {
        const { getAfaPortalBalance, isAfaPortalTestKey, afaPortalCallbackUrl } = await import("../services/afa-portal-data");
        const { balance, currency } = await getAfaPortalBalance();
        const warnings: string[] = [];
        if (isAfaPortalTestKey()) warnings.push("TEST key in use: orders to AFA Portal are blocked until the live key is saved.");
        if (!afaPortalCallbackUrl()) warnings.push("Instant updates are off: save the AFA Portal callback secret (whsec_) under API keys.");
        return {
          provider: "afaportal",
          name: "AFA Portal",
          balance,
          currency,
          status: "ok" as const,
          warning: warnings.join(" ") || undefined,
        };
      })(),
      (async () => {
        const svc = (await import("../services/databosshub-api")).default;
        const { balance } = await svc.getWalletBalance();
        return { provider: "databosshub", name: "DataBossHub", balance, currency: "GHS", status: "ok" as const };
      })(),
    ]);

    const names = [
      { provider: "afaportal", name: "AFA Portal" },
      { provider: "databosshub", name: "DataBossHub" },
    ];
    const providers = [afaResult, databossResult].map((result, i) =>
      result.status === "fulfilled"
        ? result.value
        : {
            ...names[i],
            balance: null,
            currency: "GHS",
            status: "error" as const,
            error: (result.reason as any)?.message ?? "Could not reach the provider",
          },
    );

    const { getMainDataProvider } = await import("../services/data-purchase");
    res.json({ success: true, data: { providers, mainDataProvider: await getMainDataProvider() } });
  } catch (error: any) {
    console.error("Error fetching provider balances:", error);
    res.status(500).json({ success: false, error: "Failed to fetch provider balances" });
  }
});

/**
 * POST /api/admin/main-data-provider  { provider: "afaportal" | "databosshub" }
 * The main provider takes every order it can; the other is the backup for
 * bundles the main one does not sell. Switch here when the main one is down.
 */
router.post("/main-data-provider", async (req, res) => {
  const provider = String(req.body?.provider || "");
  if (provider !== "afaportal" && provider !== "databosshub") {
    return res.status(400).json({ success: false, error: "Pick AFA Portal or DataBossHub." });
  }
  try {
    if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });
    await query(
      `UPDATE platform_settings SET main_data_provider = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = (SELECT id FROM platform_settings ORDER BY id LIMIT 1)`,
      [provider],
    );
    const label = provider === "afaportal" ? "AFA Portal" : "DataBossHub";
    const backup = provider === "afaportal" ? "DataBossHub" : "AFA Portal";
    console.warn(`🔀 Main data provider switched to ${label}`);
    res.json({
      success: true,
      data: { mainDataProvider: provider },
      message: `${label} is now the main provider. ${backup} is the backup. New orders only.`,
    });
  } catch (error: any) {
    console.error("Error switching main data provider:", error);
    res.status(500).json({ success: false, error: "Could not switch the main provider" });
  }
});

/**
 * POST /api/admin/test-provider
 * Body: { provider: "bisdel-gh" | "databosshub" }
 * Tests connectivity to the specified provider and returns its balance.
 */
router.post("/test-provider", async (req, res) => {
  const { provider } = req.body as { provider: string };

  if (!provider || !["afaportal", "databosshub", "bisdel-gh"].includes(provider)) {
    return res.status(400).json({
      success: false,
      error: "Invalid provider. Must be 'afaportal' or 'databosshub'",
    });
  }

  try {
    if (provider === "afaportal") {
      const { getAfaPortalBalance } = await import("../services/afa-portal-data");
      const { balance } = await getAfaPortalBalance();
      return res.json({
        success: true,
        data: { provider: "afaportal", name: "AFA Portal", balance },
        message: `AFA Portal connected. Balance: GHS ${balance.toFixed(2)}`,
      });
    }

    if (provider === "databosshub") {
      const svc = (await import("../services/databosshub-api")).default;
      const { balance, raw } = await svc.getWalletBalance();
      return res.json({
        success: true,
        data: { provider: "databosshub", name: "DataBossHub", balance, raw },
        message: `DataBossHub connected. Balance: GHS ${balance.toFixed(2)}`,
      });
    }

    // bisdel-gh
    const svc = (await import("../services/bisdel-gh-api")).default;
    const data = await svc.getWalletBalance();
    const balance = Number(data.data?.wallet_balance ?? 0);
    return res.json({
      success: true,
      data: { provider: "bisdel-gh", name: "Bisdel GH", balance, raw: data },
      message: `Bisdel GH connected. Balance: GHS ${balance.toFixed(2)}`,
    });
  } catch (error: any) {
    console.error(`Error testing provider "${provider}":`, error);
    return res.status(500).json({
      success: false,
      error: error.message || `Failed to connect to provider "${provider}"`,
    });
  }
});

/**
 * SMS (Moolre) — status, on/off switch, test message and log.
 *   GET  /api/admin/sms           setup, switch, balance, last-24h counts
 *   POST /api/admin/sms/enabled   { enabled: boolean }
 *   POST /api/admin/sms/test      { phone } — sent even while switched off
 *   GET  /api/admin/sms/log       ?status=sent|failed|skipped&limit=100&offset=0
 */
router.get("/sms", async (_req, res) => {
  const smsService = (await import("../services/sms")).default;
  const provider = smsService.provider();
  const [enabled, balance, counts] = await Promise.all([
    smsService.isEnabled(),
    provider ? smsService.checkBalance() : Promise.resolve(null),
    isDatabaseAvailable()
      ? query(
          `SELECT status, COUNT(*)::int AS n FROM sms_log
           WHERE created_at > NOW() - INTERVAL '24 hours' GROUP BY status`,
        ).then((r) => Object.fromEntries(r.rows.map((x: any) => [x.status, x.n]))).catch(() => ({}))
      : Promise.resolve({}),
  ]);
  res.json({
    success: true,
    data: {
      provider,
      keySet: provider === "moolre" ? Boolean(getSecret("MOOLRE_SMS_VASKEY")) : Boolean(getSecret("SMS_API_KEY")),
      senderId: smsService.senderId() || null,
      phoneFormat: smsService.formatPhone("0241234567"),
      enabled,
      balance: balance?.success ? balance.balance : null,
      balanceError: balance && !balance.success ? balance.message : null,
      last24h: counts,
    },
  });
});

router.post("/sms/enabled", async (req, res) => {
  const { enabled } = req.body as { enabled?: unknown };
  if (typeof enabled !== "boolean") {
    return res.status(400).json({ success: false, error: "Send { enabled: true } or { enabled: false }" });
  }
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });
  const smsService = (await import("../services/sms")).default;
  try {
    await smsService.setEnabled(enabled);
    console.log(`⚙️ Customer SMS switched ${enabled ? "ON" : "OFF"}`);
    res.json({ success: true, data: { enabled } });
  } catch (error: any) {
    console.error("Error switching SMS:", error);
    res.status(500).json({ success: false, error: "Couldn't change the setting" });
  }
});

router.post("/sms/test", async (req, res) => {
  const { phoneNumberProblem } = await import("../../shared/phone");
  const phone = String((req.body as any)?.phone || "");
  const problem = phoneNumberProblem(phone);
  if (problem) return res.status(400).json({ success: false, error: problem });
  const smsService = (await import("../services/sms")).default;
  const { smsText } = await import("../services/sms-messages");
  const result = await smsService.send(phone, "test", smsText.test(), { force: true });
  res.status(result.success ? 200 : 502).json({
    success: result.success,
    message: result.message,
    error: result.success ? undefined : result.message,
    data: { sentTo: smsService.formatPhone(phone), code: result.statusCode ?? null, providerReply: result.raw ?? null },
  });
});

router.get("/sms/log", async (req, res) => {
  if (!isDatabaseAvailable()) return res.json({ success: true, data: [], total: 0 });
  const status = String(req.query.status || "");
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
  const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
  const filterParams: any[] = [];
  let where = "";
  if (["sent", "failed", "skipped"].includes(status)) {
    filterParams.push(status);
    where = "WHERE status = $1";
  }
  const n = filterParams.length;
  const [r, c] = await Promise.all([
    query(
      `SELECT id, created_at, phone, event, message, provider, status, detail
       FROM sms_log ${where} ORDER BY created_at DESC LIMIT $${n + 1} OFFSET $${n + 2}`,
      [...filterParams, limit, offset],
    ).catch(() => ({ rows: [] })),
    query(`SELECT COUNT(*)::int AS total FROM sms_log ${where}`, filterParams).catch(() => ({ rows: [{ total: 0 }] })),
  ]);
  res.json({ success: true, data: r.rows, total: Number(c.rows[0]?.total) || 0 });
});

/**
 * GET/POST /api/admin/order-fulfilment
 * Automatic (orders go straight to the provider) or manual (admins send them).
 */
router.get("/order-fulfilment", async (_req, res) => {
  const { isAutoSendEnabled, forcedManualByEnv } = await import("../services/fulfilment-mode");
  res.json({ success: true, data: { auto: await isAutoSendEnabled(), forcedByServer: forcedManualByEnv() } });
});

router.post("/order-fulfilment", async (req, res) => {
  const { auto } = req.body as { auto?: unknown };
  if (typeof auto !== "boolean") {
    return res.status(400).json({ success: false, error: "Send { auto: true } or { auto: false }" });
  }
  if (!isDatabaseAvailable()) {
    return res.status(503).json({ success: false, error: "Database not available" });
  }
  const { setAutoSendEnabled, forcedManualByEnv } = await import("../services/fulfilment-mode");
  if (auto && forcedManualByEnv()) {
    return res.status(409).json({
      success: false,
      error: "Automatic sending is switched off on the server (AUTO_SEND_ORDERS=off). Remove that setting on Render first.",
    });
  }
  try {
    await setAutoSendEnabled(auto);
    console.log(`⚙️ Order fulfilment switched to ${auto ? "AUTOMATIC" : "MANUAL"}`);
    res.json({ success: true, data: { auto, forcedByServer: false } });
  } catch (error: any) {
    if (error?.code === "42703") {
      return res.status(503).json({ success: false, error: "Database migration pending. Restart the server to apply it." });
    }
    console.error("Error switching order fulfilment:", error);
    res.status(500).json({ success: false, error: "Couldn't change the setting" });
  }
});

/**
 * POST /api/admin/switch-mtn-provider
 * Body: { provider: "bisdel-gh" | "databosshub" }
 * Switches the active MTN provider in platform_settings.
 */
router.post("/switch-mtn-provider", async (req, res) => {
  const { provider } = req.body as { provider: string };

  if (!provider || !["bisdel-gh", "databosshub"].includes(provider)) {
    return res.status(400).json({
      success: false,
      error: "Invalid provider. Must be 'bisdel-gh' or 'databosshub'",
    });
  }

  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database not available" });
    }

    // Check if mtn_provider column exists; fall back gracefully if not
    try {
      await query(
        `UPDATE platform_settings SET mtn_provider = $1, updated_at = CURRENT_TIMESTAMP WHERE id = (SELECT id FROM platform_settings ORDER BY id LIMIT 1)`,
        [provider]
      );
    } catch (dbErr: any) {
      if (dbErr.code === "42703") {
        // Column doesn't exist yet — migration hasn't run
        return res.status(503).json({
          success: false,
          error: "Database migration pending. Please restart the server to apply the latest schema.",
        });
      }
      throw dbErr;
    }

    console.log(`✅ MTN provider switched to: ${provider}`);
    res.json({
      success: true,
      data: { activeMtnProvider: provider },
      message: `MTN provider switched to ${provider === "databosshub" ? "DataBossHub" : "Bisdel GH"}`,
    });
  } catch (error: any) {
    console.error("Error switching MTN provider:", error);
    res.status(500).json({ success: false, error: "Failed to switch MTN provider" });
  }
});

/**
 * exceljs is a CommonJS package: a dynamic import() returns it under
 * `default` in the built server, so `ExcelJS.Workbook` was undefined there
 * ("ExcelJS.Workbook is not a constructor") and every Excel download failed.
 */
async function loadExcelJS(): Promise<any> {
  const mod: any = await import("exceljs");
  return mod?.Workbook ? mod : mod.default;
}

// ── Phone Numbers Export (admin) ────────────────────────────────────────────
/**
 * GET /api/admin/phone-numbers/export?status=completed&network=all&format=csv
 * Returns all recipient phone numbers where data was sent (completed orders).
 * Query params:
 *  - status: completed|all (default completed)
 *  - network: mtn|telecel|at|all
 *  - format: csv|xlsx (default csv)
 *  - from, to: ISO date filters on created_at
 */
router.get("/phone-numbers/export", async (req, res) => {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database not available" });
    }

    const status = String(req.query.status || "completed");
    const network = String(req.query.network || "all");
    const format = String(req.query.format || "csv").toLowerCase();
    const from = req.query.from ? String(req.query.from) : null;
    const to = req.query.to ? String(req.query.to) : null;

    const conditions: string[] = [];
    const params: any[] = [];

    if (status !== "all") {
      params.push(status);
      conditions.push(`o.status = $${params.length}`);
    } else {
      // all = completed + maybe others where data was sent; default to completed if not specified
      params.push("completed");
      conditions.push(`o.status = $${params.length}`);
    }

    if (network && network !== "all") {
      params.push(network);
      conditions.push(`o.network = $${params.length}`);
    }

    if (from) {
      params.push(from);
      conditions.push(`o.created_at >= $${params.length}`);
    }
    if (to) {
      params.push(to);
      conditions.push(`o.created_at <= $${params.length}`);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    // Only recipient numbers (phone_number from orders), not buyer/user phones. Deduplicate.
    const q = `
      SELECT DISTINCT o.phone_number
      FROM orders o
      ${whereClause}
      ORDER BY o.phone_number ASC
    `;

    const result = await query(q, params);

    // Filter empty and normalize
    const phones: string[] = result.rows
      .map((r: any) => String(r.phone_number || "").trim())
      .filter((p: string) => p.length >= 10);

    if (format === "xlsx" || format === "excel") {
      const ExcelJS = await loadExcelJS();
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet("Phone Numbers");
      sheet.columns = [{ header: "phone_number", key: "phone_number", width: 18 }];
      sheet.getRow(1).font = { bold: true };
      phones.forEach((p) => sheet.addRow({ phone_number: p }));

      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="phone_numbers_${new Date().toISOString().split("T")[0]}.xlsx"`);
      await workbook.xlsx.write(res);
      return res.end();
    }

    // Default CSV - single column: phone_number only
    const csvRows = ["phone_number", ...phones];
    const csv = csvRows.join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="phone_numbers_${new Date().toISOString().split("T")[0]}.csv"`);
    return res.send(csv);
  } catch (error: any) {
    console.error("Error exporting phone numbers:", error);
    return res.status(500).json({ success: false, error: error.message || "Failed to export phone numbers" });
  }
});

// ── Provider API keys (admin) ────────────────────────────────────────────────
// Replace AFA Portal / DataBossHub / Bisdel / SMS / XrayGH keys from the
// dashboard. Keys are never sent back; changing one needs the admin's
// password, is recorded, and texts the admin's phone.

const passwordFailures = new Map<string, { count: number; until: number }>();
const MAX_PASSWORD_FAILURES = 5;
const PASSWORD_LOCK_MS = 15 * 60 * 1000;

async function confirmAdminPassword(req: express.Request, password: unknown): Promise<{ ok: true; adminId: string; phone: string | null; name: string } | { ok: false; status: number; error: string }> {
  const { checkAdminAuth } = await import("../utils/admin-auth");
  const auth = await checkAdminAuth(req as any, { fresh: true });
  if (auth.ok === false) return { ok: false, status: auth.status, error: auth.error };
  const adminId = auth.adminId;

  const lock = passwordFailures.get(adminId);
  if (lock && lock.count >= MAX_PASSWORD_FAILURES && Date.now() < lock.until) {
    return { ok: false, status: 429, error: "Too many wrong passwords. Try again in 15 minutes." };
  }
  if (typeof password !== "string" || !password) {
    return { ok: false, status: 400, error: "Enter your admin password to confirm." };
  }
  const r = await query(`SELECT password_hash, phone, first_name, last_name FROM users WHERE id = $1`, [adminId]);
  const user = r.rows[0];
  const bcrypt = (await import("bcryptjs")).default;
  const good = user?.password_hash ? await bcrypt.compare(password, user.password_hash) : false;
  if (!good) {
    const prev = lock && Date.now() < lock.until ? lock.count : 0;
    passwordFailures.set(adminId, { count: prev + 1, until: Date.now() + PASSWORD_LOCK_MS });
    return { ok: false, status: 403, error: "That password is not right." };
  }
  passwordFailures.delete(adminId);
  return { ok: true, adminId, phone: user?.phone ?? null, name: [user?.first_name, user?.last_name].filter(Boolean).join(" ") || "An admin" };
}

/** Clean the submitted values: only this provider's fields, trimmed, sane length. Pure. */
export function cleanProviderKeyValues(fields: { name: string; label: string }[], raw: unknown): { ok: true; values: Record<string, string> } | { ok: false; error: string } {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const values: Record<string, string> = {};
  for (const field of fields) {
    const v = typeof source[field.name] === "string" ? String(source[field.name]).trim() : "";
    if (!v) continue;
    if (v.length < 8 || v.length > 500 || /\s/.test(v)) return { ok: false, error: `${field.label} does not look right. Paste the whole key with no spaces.` };
    values[field.name] = v;
  }
  if (Object.keys(values).length === 0) return { ok: false, error: "Paste the new key first." };
  return { ok: true, values };
}

router.get("/provider-keys", async (_req, res) => {
  try {
    if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });
    const { describeProviderKeys } = await import("../services/provider-keys");
    return res.json({ success: true, data: await describeProviderKeys() });
  } catch (error: any) {
    console.error("Error listing provider keys:", error);
    return res.status(500).json({ success: false, error: "Could not load the provider keys" });
  }
});

/** Check keys with the provider without saving (the current key when none is given). */
router.post("/provider-keys/:provider/check", async (req, res) => {
  try {
    const { providerSpec, checkProviderKeys } = await import("../services/provider-keys");
    const spec = providerSpec(req.params.provider);
    if (!spec) return res.status(404).json({ success: false, error: "Unknown provider" });
    const cleaned = cleanProviderKeyValues(spec.fields, req.body?.values);
    const result = await checkProviderKeys(spec.id, cleaned.ok ? cleaned.values : {});
    return res.json({ success: true, data: result });
  } catch (error: any) {
    return res.status(500).json({ success: false, error: error?.message || "Check failed" });
  }
});

router.put("/provider-keys/:provider", async (req, res) => {
  try {
    if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });
    const { providerSpec, checkProviderKeys, saveProviderKeys, lastFour } = await import("../services/provider-keys");
    const spec = providerSpec(req.params.provider);
    if (!spec) return res.status(404).json({ success: false, error: "Unknown provider" });

    const confirmed = await confirmAdminPassword(req, req.body?.password);
    if (confirmed.ok === false) return res.status(confirmed.status).json({ success: false, error: confirmed.error });

    const cleaned = cleanProviderKeyValues(spec.fields, req.body?.values);
    if (cleaned.ok === false) return res.status(400).json({ success: false, error: cleaned.error });

    // Ask the provider first, so a mistyped key never replaces a working one.
    if (!req.body?.skipCheck) {
      const check = await checkProviderKeys(spec.id, cleaned.values);
      if (!check.ok) {
        return res.status(400).json({
          success: false,
          error: `${spec.label} did not accept this key: ${check.message}`,
          code: "CHECK_FAILED",
        });
      }
    }

    await saveProviderKeys(spec.id, cleaned.values, confirmed.adminId);
    const ends = Object.values(cleaned.values).map(lastFour).join(", ");
    console.warn(`🔑 ${confirmed.name} replaced the ${spec.label} key (ends ${ends})`);
    const sms = (await import("../services/sms")).default;
    void sms.send(confirmed.phone, "security_alert", `Security: the ${spec.label} API key on your site was changed by ${confirmed.name}. If this was not you, change it back now.`, { force: true });
    return res.json({ success: true, message: `${spec.label} key saved. New orders use it within a minute.` });
  } catch (error: any) {
    console.error("Error saving provider key:", error);
    return res.status(500).json({ success: false, error: error?.message || "Could not save the key" });
  }
});

/** Go back to the Render environment value. */
router.delete("/provider-keys/:provider", async (req, res) => {
  try {
    if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });
    const { providerSpec, clearProviderKeys } = await import("../services/provider-keys");
    const spec = providerSpec(req.params.provider);
    if (!spec) return res.status(404).json({ success: false, error: "Unknown provider" });

    const confirmed = await confirmAdminPassword(req, req.body?.password);
    if (confirmed.ok === false) return res.status(confirmed.status).json({ success: false, error: confirmed.error });

    await clearProviderKeys(spec.id, confirmed.adminId);
    console.warn(`🔑 ${confirmed.name} switched the ${spec.label} key back to the Render value`);
    const sms = (await import("../services/sms")).default;
    void sms.send(confirmed.phone, "security_alert", `Security: the ${spec.label} API key on your site was switched back to the server value by ${confirmed.name}.`, { force: true });
    return res.json({ success: true, message: `${spec.label} now uses the key set on the server (Render).` });
  } catch (error: any) {
    console.error("Error clearing provider key:", error);
    return res.status(500).json({ success: false, error: error?.message || "Could not switch the key back" });
  }
});

// ── Commission audit (admin, read-only) ─────────────────────────────────────
/**
 * GET /api/admin/commission-audit?days=90&limit=300
 *
 * Delivered orders that never earned a commission, with the reason. Read-only:
 * it never credits, refunds or changes a balance. Use it before pressing
 * "Recheck commissions" so nobody pays twice.
 */
router.get("/commission-audit", async (req, res) => {
  try {
    if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });
    const days = Math.min(3650, Math.max(1, Number(req.query.days) || 90));
    const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 300));
    const { auditCommissions } = await import("../services/commission-audit");
    const audit = await auditCommissions(days, limit);
    return res.json({ success: true, data: { days, ...audit } });
  } catch (error: any) {
    console.error("Error auditing commissions:", error);
    return res.status(500).json({ success: false, error: "Could not audit commissions" });
  }
});

// ── Profit (admin) ───────────────────────────────────────────────────────────
/**
 * GET /api/admin/profit?from=2026-11-01&to=2026-11-25
 * Delivered orders: sales, provider cost, commission and profit, in total and
 * per day, network and bundle. Orders whose cost is not known yet are counted
 * (unknownCost) but left out of cost and profit.
 */
router.get("/profit", async (req, res) => {
  try {
    if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });
    const range = exportDayRange(req.query.from, req.query.to);
    if (range.ok === false) return res.status(400).json({ success: false, error: range.error });
    const { loadProfitRows, summarizeProfit } = await import("../services/order-costs");
    const summary = summarizeProfit(await loadProfitRows(range.start, range.end));
    return res.json({ success: true, data: { from: req.query.from, to: req.query.to || req.query.from, ...summary } });
  } catch (error: any) {
    console.error("Error building profit report:", error);
    return res.status(500).json({ success: false, error: "Could not build the profit report" });
  }
});

// ── Orders export by day (admin) ─────────────────────────────────────────────
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_EXPORT_DAYS = 366;

/** "3GB" → "3", "1.5 GB" → "1.5", "500MB" → "500". Same idea as Copy orders. Pure. */
export function bundleNumber(size: unknown): string {
  const m = String(size ?? "").match(/\d+(?:\.\d+)?/);
  return m ? m[0] : "1";
}

/** Inclusive day range → [start, endExclusive) ISO strings, or an error. Ghana time is UTC. Pure. */
export function exportDayRange(from: unknown, to: unknown): { ok: true; start: string; end: string; days: number } | { ok: false; error: string } {
  const f = String(from ?? "");
  const t = String(to ?? f);
  if (!DATE_ONLY.test(f) || !DATE_ONLY.test(t)) return { ok: false, error: "Pick a start and end date (YYYY-MM-DD)." };
  const start = Date.parse(`${f}T00:00:00Z`);
  const last = Date.parse(`${t}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(last)) return { ok: false, error: "That date is not valid." };
  if (last < start) return { ok: false, error: "The end date is before the start date." };
  const days = Math.round((last - start) / 864e5) + 1;
  if (days > MAX_EXPORT_DAYS) return { ok: false, error: `Pick at most ${MAX_EXPORT_DAYS} days at a time.` };
  return { ok: true, start: new Date(start).toISOString(), end: new Date(last + 864e5).toISOString(), days };
}

/**
 * GET /api/admin/orders/export?from=2026-11-01&to=2026-11-14&status=all|completed&format=xlsx|csv
 * Every data order placed on those days (inclusive) with the bundle bought.
 * The Excel file also has a "Daily totals" sheet: orders and money per day.
 */
router.get("/orders/export", async (req, res) => {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database not available" });
    }
    const range = exportDayRange(req.query.from, req.query.to);
    if (range.ok === false) return res.status(400).json({ success: false, error: range.error });

    const onlyDelivered = String(req.query.status || "all") === "completed";
    const requested = String(req.query.format || "xlsx").toLowerCase();
    const format = requested === "csv" || requested === "lines" ? requested : "xlsx";

    const result = await query(
      `SELECT o.id, o.created_at, o.completed_at, o.network, o.package_name, o.package_size, o.amount,
              o.status, o.phone_number, o.payment_method, o.external_provider, o.is_refunded,
              o.provider_cost, o.provider_cost_source,
              COALESCE((
                SELECT SUM(wt.amount) FROM wallet_transactions wt
                WHERE wt.order_id = o.id AND wt.type = 'credit'
                  AND (wt.transaction_id LIKE 'COMM\\_%' OR wt.description ILIKE '%commission%'
                       OR wt.description ILIKE '%QR sale%' OR wt.description ILIKE '%Referrer agent%'
                       OR COALESCE(wt.metadata->>'kind', '') ILIKE '%commission%')
              ), 0) AS commission,
              u.first_name, u.last_name, u.phone AS buyer_phone, u.role AS buyer_role
       FROM orders o
       LEFT JOIN users u ON u.id = o.user_id
       WHERE o.created_at >= $1 AND o.created_at < $2
         ${onlyDelivered ? "AND o.status = 'completed'" : ""}
       ORDER BY o.created_at ASC`,
      [range.start, range.end],
    );

    const rows = result.rows.map((o: any) => {
      const created = new Date(o.created_at);
      return {
        date: created.toISOString().slice(0, 10),
        time: created.toISOString().slice(11, 16),
        order_id: String(o.id),
        buyer: [o.first_name, o.last_name].filter(Boolean).join(" ") || (o.payment_method === "paystack" ? "QR / guest" : "Unknown"),
        buyer_phone: o.buyer_phone || "",
        buyer_type: o.buyer_role || "",
        recipient_phone: o.phone_number || "",
        network: String(o.network || "").toUpperCase(),
        bundle: o.package_name || "",
        size: o.package_size || "",
        amount: Number(o.amount || 0),
        status: o.status,
        refunded: o.is_refunded ? "yes" : "no",
        provider: o.external_provider || "",
        payment: o.payment_method || "wallet",
        delivered_at: o.completed_at ? new Date(o.completed_at).toISOString().replace("T", " ").slice(0, 16) : "",
        // Profit: delivered orders only (cost left blank when unknown).
        cost: o.status === "completed" && o.provider_cost !== null ? Number(o.provider_cost) : "",
        cost_from: o.status === "completed" && o.provider_cost !== null ? String(o.provider_cost_source || "") : "",
        commission: o.status === "completed" ? Number(o.commission || 0) : "",
        profit:
          o.status === "completed" && o.provider_cost !== null
            ? Math.round(((o.is_refunded ? 0 : Number(o.amount || 0)) - Number(o.provider_cost) - Number(o.commission || 0)) * 100) / 100
            : "",
      };
    });

    // Totals per day, every day in the range (days with no orders show 0).
    const byDay = new Map<string, { orders: number; completed: number; failed: number; rejected: number; open: number; revenue: number }>();
    for (let i = 0; i < range.days; i++) {
      const day = new Date(Date.parse(range.start) + i * 864e5).toISOString().slice(0, 10);
      byDay.set(day, { orders: 0, completed: 0, failed: 0, rejected: 0, open: 0, revenue: 0 });
    }
    for (const r of rows) {
      const d = byDay.get(r.date);
      if (!d) continue;
      d.orders++;
      if (r.status === "completed") {
        d.completed++;
        d.revenue += r.amount;
      } else if (r.status === "failed") d.failed++;
      else if (r.status === "rejected") d.rejected++;
      else d.open++;
    }

    const name = range.days === 1
      ? `orders_${String(req.query.from)}`
      : `orders_${String(req.query.from)}_to_${String(req.query.to)}`;

    // "0553055056   3": recipient number and bundle size, one order per line,
    // the same format as Copy orders on the Orders page.
    if (format === "lines") {
      const lines = rows
        .filter((r: any) => r.recipient_phone)
        .map((r: any) => `${r.recipient_phone}   ${bundleNumber(r.size || r.bundle)}`);
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("X-Order-Count", String(lines.length));
      return res.send(lines.join("\n"));
    }

    if (format === "csv") {
      const headers = Object.keys(rows[0] ?? { date: "", time: "", order_id: "", buyer: "", buyer_phone: "", buyer_type: "", recipient_phone: "", network: "", bundle: "", size: "", amount: "", status: "", refunded: "", provider: "", payment: "", delivered_at: "" });
      const cell = (v: unknown) => {
        const s = String(v ?? "");
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const csv = [headers.join(","), ...rows.map((r: any) => headers.map((h) => cell(r[h])).join(","))].join("\n");
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${name}.csv"`);
      return res.send(csv);
    }

    const ExcelJS = await loadExcelJS();
    const workbook = new ExcelJS.Workbook();

    const orders = workbook.addWorksheet("Orders");
    orders.columns = [
      { header: "Date", key: "date", width: 12 },
      { header: "Time", key: "time", width: 8 },
      { header: "Buyer", key: "buyer", width: 22 },
      { header: "Buyer phone", key: "buyer_phone", width: 14 },
      { header: "Buyer type", key: "buyer_type", width: 11 },
      { header: "Recipient phone", key: "recipient_phone", width: 15 },
      { header: "Network", key: "network", width: 12 },
      { header: "Bundle", key: "bundle", width: 18 },
      { header: "Size", key: "size", width: 8 },
      { header: "Amount (GHS)", key: "amount", width: 12 },
      { header: "Status", key: "status", width: 11 },
      { header: "Refunded", key: "refunded", width: 9 },
      { header: "Provider", key: "provider", width: 12 },
      { header: "Payment", key: "payment", width: 10 },
      { header: "Delivered at", key: "delivered_at", width: 17 },
      { header: "Cost (GHS)", key: "cost", width: 11 },
      { header: "Commission (GHS)", key: "commission", width: 16 },
      { header: "Profit (GHS)", key: "profit", width: 12 },
      { header: "Cost from", key: "cost_from", width: 11 },
      { header: "Order ID", key: "order_id", width: 38 },
    ];
    orders.getRow(1).font = { bold: true };
    rows.forEach((r: any) => orders.addRow(r));

    const totals = workbook.addWorksheet("Daily totals");
    totals.columns = [
      { header: "Date", key: "date", width: 12 },
      { header: "Orders", key: "orders", width: 9 },
      { header: "Delivered", key: "completed", width: 10 },
      { header: "Failed", key: "failed", width: 8 },
      { header: "Refunded", key: "rejected", width: 10 },
      { header: "Still open", key: "open", width: 10 },
      { header: "Delivered value (GHS)", key: "revenue", width: 20 },
    ];
    totals.getRow(1).font = { bold: true };
    let sum = { orders: 0, completed: 0, failed: 0, rejected: 0, open: 0, revenue: 0 };
    for (const [date, d] of byDay) {
      totals.addRow({ date, ...d, revenue: Math.round(d.revenue * 100) / 100 });
      sum = { orders: sum.orders + d.orders, completed: sum.completed + d.completed, failed: sum.failed + d.failed, rejected: sum.rejected + d.rejected, open: sum.open + d.open, revenue: sum.revenue + d.revenue };
    }
    const totalRow = totals.addRow({ date: "Total", ...sum, revenue: Math.round(sum.revenue * 100) / 100 });
    totalRow.font = { bold: true };

    // Profit: per day, network and bundle (delivered orders).
    const { loadProfitRows, summarizeProfit } = await import("../services/order-costs");
    const profit = summarizeProfit(await loadProfitRows(range.start, range.end));
    const profitSheet = workbook.addWorksheet("Profit");
    profitSheet.columns = [
      { header: "Group", key: "key", width: 22 },
      { header: "Delivered", key: "orders", width: 10 },
      { header: "Sales (GHS)", key: "revenue", width: 12 },
      { header: "Cost (GHS)", key: "cost", width: 12 },
      { header: "Commission (GHS)", key: "commission", width: 16 },
      { header: "Profit (GHS)", key: "profit", width: 12 },
      { header: "Cost unknown", key: "unknownCost", width: 13 },
      { header: "Cost estimated", key: "estimated", width: 14 },
    ];
    profitSheet.getRow(1).font = { bold: true };
    const section = (title: string, list: any[]) => {
      const head = profitSheet.addRow({ key: title });
      head.font = { bold: true };
      list.forEach((r) => profitSheet.addRow(r));
      profitSheet.addRow({});
    };
    const totalProfit = profitSheet.addRow({ key: "Total", ...profit.total });
    totalProfit.font = { bold: true };
    profitSheet.addRow({});
    section("By day", profit.byDay);
    section("By network", profit.byNetwork);
    section("By bundle", profit.byBundle);

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${name}.xlsx"`);
    await workbook.xlsx.write(res);
    return res.end();
  } catch (error: any) {
    console.error("Error exporting orders:", error);
    return res.status(500).json({ success: false, error: error.message || "Failed to export orders" });
  }
});

export default router;

