/**
 * Owner Dashboard Routes
 * Provides JEHUCAL owner/super-admin level monitoring:
 *   GET  /api/admin/owner/summary           — full KPI snapshot
 *   GET  /api/admin/audit-log               — paginated immutable audit trail
 *   POST /api/admin/owner/log-action        — write an audit entry (internal helper)
 *   POST /api/admin/owner/reconcile         — trigger manual reconciliation
 *   GET  /api/admin/owner/reconciliation-history — past reconciliation runs
 *   GET  /api/admin/owner/agent-balances    — all agent wallet + commission balances
 *   GET  /api/admin/owner/supplier-performance — provider success/failure rates
 */

import express from "express";
import jwt from "jsonwebtoken";
import { query, isDatabaseAvailable } from "../database";

const router = express.Router();

// ── Helpers ───────────────────────────────────────────────────────────────────

function n(v: unknown): number {
  return Number(v) || 0;
}

/** Extract the calling admin's userId from the Authorization header. */
function getAdminId(req: express.Request): string | null {
  const auth = req.headers.authorization;
  if (!auth?.startsWith("Bearer ")) return null;
  const token = auth.slice(7);
  if (!token || !process.env.JWT_SECRET) return null;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET) as any;
    return (decoded.userId ?? decoded.id ?? null) as string | null;
  } catch {
    return null;
  }
}

// ── 1. Owner KPI Summary ──────────────────────────────────────────────────────
/**
 * GET /api/admin/owner/summary?period=today|week|month|all
 *
 * Returns a single payload with every financial KPI the owner needs:
 * deposits, wallet credits, total sales, gross profit, agent balances,
 * total orders (by status), refunds, and supplier performance counters.
 */
router.get("/summary", async (req, res) => {
  if (!isDatabaseAvailable()) {
    return res.status(503).json({ success: false, error: "Database not available" });
  }

  try {
    const period = String(req.query.period || "today");

    // Build date filter. Ghana is UTC year-round so DATE() is the local calendar day.
    let dateFilter = "";
    let dateParams: string[] = [];
    const now = new Date();

    if (period === "today") {
      const start = new Date(now);
      start.setHours(0, 0, 0, 0);
      const end = new Date(now);
      end.setHours(23, 59, 59, 999);
      dateFilter = "AND created_at >= $1 AND created_at <= $2";
      dateParams = [start.toISOString(), end.toISOString()];
    } else if (period === "week") {
      const start = new Date(now);
      start.setDate(now.getDate() - 7);
      start.setHours(0, 0, 0, 0);
      dateFilter = "AND created_at >= $1 AND created_at <= $2";
      dateParams = [start.toISOString(), now.toISOString()];
    } else if (period === "month") {
      const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      dateFilter = "AND created_at >= $1 AND created_at <= $2";
      dateParams = [start.toISOString(), now.toISOString()];
    }
    // period === "all" → no date filter

    const p = dateParams;
    const f = dateFilter; // e.g. "AND created_at >= $1 AND created_at <= $2"

    const [
      depositRows,
      salesRows,
      refundRows,
      orderStatusRows,
      agentBalanceRows,
      supplierRows,
      commissionRows,
      airTimeRows,
    ] = await Promise.all([
      // Total deposits (approved wallet top-ups)
      query(
        `SELECT
           COALESCE(SUM(amount), 0) AS total_deposited,
           COUNT(*) AS deposit_count,
           COALESCE(SUM(CASE WHEN description ILIKE '%paystack%' THEN amount ELSE 0 END), 0) AS paystack_deposited,
           COALESCE(SUM(CASE WHEN description ILIKE '%mobile money%' OR description ILIKE '%momo%' THEN amount ELSE 0 END), 0) AS momo_deposited,
           COALESCE(SUM(CASE WHEN description ILIKE '%manual%' THEN amount ELSE 0 END), 0) AS manual_deposited
         FROM wallet_transactions
         WHERE type = 'credit'
           AND status IN ('completed','approved')
           AND description NOT ILIKE '%commission%'
           AND description NOT ILIKE '%refund%' ${f}`,
        p,
      ),

      // Sales revenue (completed data bundle orders)
      query(
        `SELECT
           COALESCE(SUM(o.amount), 0) AS total_sales,
           COALESCE(SUM(o.provider_cost), 0) AS total_cost,
           COALESCE(SUM(o.amount) - SUM(COALESCE(o.provider_cost, 0)), 0) AS gross_profit,
           COUNT(*) AS order_count
         FROM orders o
         WHERE o.status = 'completed'
           AND o.is_refunded = false
           ${f.replace(/created_at/g, "o.completed_at")}`,
        p,
      ),

      // Refunds
      query(
        `SELECT
           COALESCE(SUM(amount), 0) AS total_refunded,
           COUNT(*) AS refund_count
         FROM wallet_transactions
         WHERE type = 'credit'
           AND (description ILIKE '%refund%' OR description ILIKE '%reversed%') ${f}`,
        p,
      ),

      // Orders by status
      query(
        `SELECT
           status,
           COUNT(*) AS cnt,
           COALESCE(SUM(amount), 0) AS total
         FROM orders
         WHERE 1=1 ${f}
         GROUP BY status ORDER BY cnt DESC`,
        p,
      ),

      // All agent wallet + commission balances (live, not date-filtered)
      query(
        `SELECT
           COUNT(*) AS agent_count,
           COALESCE(SUM(wallet_balance), 0) AS total_wallet_balance,
           COALESCE(SUM(COALESCE(commission_balance, 0)), 0) AS total_commission_balance,
           COALESCE(SUM(wallet_balance + COALESCE(commission_balance, 0)), 0) AS total_held
         FROM users
         WHERE role IN ('agent','sub-agent') AND is_active = true`,
        [],
      ),

      // Supplier performance (last 1000 orders, good enough proxy)
      query(
        `SELECT
           external_provider AS provider,
           COUNT(*) AS total,
           COUNT(CASE WHEN status = 'completed' THEN 1 END) AS succeeded,
           COUNT(CASE WHEN status = 'failed' THEN 1 END) AS failed,
           COUNT(CASE WHEN status IN ('pending','processing') THEN 1 END) AS in_progress
         FROM orders
         WHERE external_provider IS NOT NULL
           ${f.replace(/created_at/g, "created_at")}
         GROUP BY external_provider ORDER BY total DESC`,
        p,
      ),

      // Commission totals
      query(
        `SELECT
           COALESCE(SUM(amount), 0) AS total_commissions,
           COUNT(*) AS commission_count
         FROM wallet_transactions
         WHERE type = 'credit'
           AND (description ILIKE 'Commission%' OR COALESCE(metadata->>'kind','') ILIKE '%commission%') ${f}`,
        p,
      ),

      // Airtime sales
      query(
        `SELECT
           COALESCE(SUM(amount_charged), 0) AS total_airtime,
           COALESCE(SUM(face_value), 0) AS total_face_value,
           COUNT(*) AS airtime_count
         FROM airtime_orders
         WHERE status = 'delivered'
           ${f.replace(/created_at/g, "completed_at")}`,
        p,
      ),
    ]);

    const ordersByStatus: Record<string, { count: number; total: number }> = {};
    for (const row of orderStatusRows.rows) {
      ordersByStatus[row.status] = { count: n(row.cnt), total: n(row.total) };
    }

    const deposit = depositRows.rows[0];
    const sales = salesRows.rows[0];
    const refunds = refundRows.rows[0];
    const agentBal = agentBalanceRows.rows[0];
    const commissions = commissionRows.rows[0];
    const airtime = airTimeRows.rows[0];

    res.json({
      success: true,
      data: {
        period,
        generatedAt: new Date().toISOString(),

        deposits: {
          total: n(deposit?.total_deposited),
          count: n(deposit?.deposit_count),
          byMethod: {
            paystack: n(deposit?.paystack_deposited),
            mobileMoney: n(deposit?.momo_deposited),
            manual: n(deposit?.manual_deposited),
          },
        },

        sales: {
          totalRevenue: n(sales?.total_sales),
          totalCost: n(sales?.total_cost),
          grossProfit: n(sales?.gross_profit),
          orderCount: n(sales?.order_count),
        },

        airtime: {
          totalCharged: n(airtime?.total_airtime),
          totalFaceValue: n(airtime?.total_face_value),
          count: n(airtime?.airtime_count),
        },

        refunds: {
          total: n(refunds?.total_refunded),
          count: n(refunds?.refund_count),
        },

        commissions: {
          totalEarned: n(commissions?.total_commissions),
          count: n(commissions?.commission_count),
        },

        orders: {
          byStatus: ordersByStatus,
          totalCompleted: n(ordersByStatus["completed"]?.count),
          totalFailed: n(ordersByStatus["failed"]?.count),
          totalPending: n(
            (ordersByStatus["pending"]?.count || 0) +
              (ordersByStatus["processing"]?.count || 0),
          ),
        },

        agentBalances: {
          activeAgentCount: n(agentBal?.agent_count),
          totalWalletBalance: n(agentBal?.total_wallet_balance),
          totalCommissionBalance: n(agentBal?.total_commission_balance),
          totalHeld: n(agentBal?.total_held),
        },

        supplierPerformance: supplierRows.rows.map((r: any) => ({
          provider: r.provider || "unknown",
          total: n(r.total),
          succeeded: n(r.succeeded),
          failed: n(r.failed),
          inProgress: n(r.in_progress),
          successRate:
            n(r.total) > 0
              ? Math.round((n(r.succeeded) / n(r.total)) * 100)
              : null,
        })),
      },
    });
  } catch (error: any) {
    console.error("Error building owner summary:", error);
    res.status(500).json({ success: false, error: "Failed to build owner summary" });
  }
});

// ── 2. Audit Log ──────────────────────────────────────────────────────────────
/**
 * GET /api/admin/audit-log?page=1&limit=50&adminId=&action=&targetUserId=&from=&to=
 *
 * Paginated read of admin_audit_logs. The table has UPDATE/DELETE revoked so
 * it is physically immutable — this endpoint exposes the full history.
 */
router.get("/audit-log", async (req, res) => {
  if (!isDatabaseAvailable()) {
    return res.status(503).json({ success: false, error: "Database not available" });
  }

  try {
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10));
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || "50"), 10)));
    const offset = (page - 1) * limit;

    const filters: string[] = [];
    const params: any[] = [];
    let idx = 1;

    if (req.query.adminId) {
      filters.push(`al.admin_id = $${idx++}`);
      params.push(req.query.adminId);
    }
    if (req.query.action) {
      filters.push(`al.action = $${idx++}`);
      params.push(req.query.action);
    }
    if (req.query.targetUserId) {
      filters.push(`al.target_user_id = $${idx++}`);
      params.push(req.query.targetUserId);
    }
    if (req.query.from) {
      filters.push(`al.created_at >= $${idx++}::date`);
      params.push(req.query.from);
    }
    if (req.query.to) {
      filters.push(`al.created_at < ($${idx++}::date + INTERVAL '1 day')`);
      params.push(req.query.to);
    }

    const whereClause = filters.length ? `WHERE ${filters.join(" AND ")}` : "";

    const [rows, countResult] = await Promise.all([
      query(
        `SELECT
           al.id, al.action, al.amount, al.reason_code, al.note,
           al.ip_address, al.created_at,
           al.admin_id,
           a.first_name AS admin_first, a.last_name AS admin_last,
           a.phone AS admin_phone, a.role AS admin_role,
           al.target_user_id,
           t.first_name AS target_first, t.last_name AS target_last,
           t.phone AS target_phone
         FROM admin_audit_logs al
         LEFT JOIN users a ON a.id = al.admin_id
         LEFT JOIN users t ON t.id = al.target_user_id
         ${whereClause}
         ORDER BY al.created_at DESC
         LIMIT $${idx} OFFSET $${idx + 1}`,
        [...params, limit, offset],
      ),
      query(
        `SELECT COUNT(*)::int AS total FROM admin_audit_logs al ${whereClause}`,
        params,
      ),
    ]);

    const total = n(countResult.rows[0]?.total);

    res.json({
      success: true,
      data: rows.rows.map((r: any) => ({
        id: r.id,
        action: r.action,
        amount: r.amount !== null ? n(r.amount) : null,
        reasonCode: r.reason_code,
        note: r.note,
        ipAddress: r.ip_address,
        createdAt: r.created_at,
        admin: {
          id: r.admin_id,
          name: `${r.admin_first || ""} ${r.admin_last || ""}`.trim() || "Unknown",
          phone: r.admin_phone,
          role: r.admin_role,
        },
        targetUser: r.target_user_id
          ? {
              id: r.target_user_id,
              name: `${r.target_first || ""} ${r.target_last || ""}`.trim() || "Unknown",
              phone: r.target_phone,
            }
          : null,
      })),
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error: any) {
    console.error("Error fetching audit log:", error);
    res.status(500).json({ success: false, error: "Failed to fetch audit log" });
  }
});

// ── 3. Write an audit entry (called by other server code) ─────────────────────
/**
 * POST /api/admin/owner/log-action
 * Body: { action, targetUserId?, amount?, reasonCode?, note?, ip?, userAgent? }
 *
 * This is an internal helper so other routes can write audit entries via HTTP.
 * In practice the helper function logAuditAction() (below) is preferred for
 * in-process calls — this endpoint is here so future microservices can also log.
 */
router.post("/log-action", async (req, res) => {
  if (!isDatabaseAvailable()) {
    return res.status(503).json({ success: false, error: "Database not available" });
  }

  const adminId = getAdminId(req);
  if (!adminId) {
    return res.status(401).json({ success: false, error: "Not authenticated" });
  }

  const { action, targetUserId, amount, reasonCode, note } = req.body as any;

  try {
    await query(
      `INSERT INTO admin_audit_logs
         (admin_id, action, target_user_id, amount, reason_code, note, ip_address, user_agent)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        adminId,
        action,
        targetUserId || null,
        amount ?? null,
        reasonCode || null,
        note || null,
        req.ip,
        req.headers["user-agent"] || null,
      ],
    );
    res.json({ success: true });
  } catch (error: any) {
    console.error("Error writing audit log:", error);
    res.status(500).json({ success: false, error: "Failed to write audit entry" });
  }
});

// ── 4. Manual Financial Reconciliation ───────────────────────────────────────
/**
 * POST /api/admin/owner/reconcile
 *
 * Runs a full wallet reconciliation:
 *  - For every user, recalculate their wallet_balance from the ledger
 *  - Flag discrepancies (balance on users row ≠ sum of wallet_transactions)
 *  - Save results to reconciliation_runs table
 *  - Returns the discrepancies list
 */
router.post("/reconcile", async (req, res) => {
  if (!isDatabaseAvailable()) {
    return res.status(503).json({ success: false, error: "Database not available" });
  }

  const adminId = getAdminId(req);
  const note = String((req.body as any)?.note || "Manual reconciliation");

  try {
    console.log(`🔄 Starting financial reconciliation triggered by admin ${adminId}…`);

    // Compute ledger balance for every user (sum of credits minus debits)
    const ledgerResult = await query(
      `SELECT
         u.id AS user_id,
         u.first_name,
         u.last_name,
         u.phone,
         u.role,
         u.wallet_balance AS recorded_balance,
         COALESCE(SUM(CASE WHEN wt.type = 'credit' AND wt.status IN ('completed','approved') THEN wt.amount ELSE 0 END), 0)
           - COALESCE(SUM(CASE WHEN wt.type = 'debit'  AND wt.status IN ('completed','approved') THEN wt.amount ELSE 0 END), 0)
           AS ledger_balance
       FROM users u
       LEFT JOIN wallet_transactions wt ON wt.user_id = u.id
       WHERE u.is_active = true
       GROUP BY u.id, u.first_name, u.last_name, u.phone, u.role, u.wallet_balance`,
      [],
    );

    const discrepancies = ledgerResult.rows.filter(
      (r: any) => Math.abs(n(r.recorded_balance) - n(r.ledger_balance)) >= 0.01,
    );

    const totalDiscrepancyAmount = discrepancies.reduce(
      (sum: number, r: any) => sum + Math.abs(n(r.recorded_balance) - n(r.ledger_balance)),
      0,
    );

    const runId = `recon_${Date.now()}`;
    const summary = {
      runId,
      runAt: new Date().toISOString(),
      triggeredBy: adminId || "system",
      note,
      usersChecked: ledgerResult.rows.length,
      discrepanciesFound: discrepancies.length,
      totalDiscrepancyAmount,
    };

    // Persist the run result
    await query(
      `INSERT INTO reconciliation_runs
         (run_id, triggered_by, note, users_checked, discrepancies_found, total_discrepancy_amount, details)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (run_id) DO NOTHING`,
      [
        runId,
        adminId || null,
        note,
        summary.usersChecked,
        summary.discrepanciesFound,
        summary.totalDiscrepancyAmount,
        JSON.stringify(discrepancies),
      ],
    );

    // Write an audit entry for the reconciliation itself
    if (adminId) {
      await query(
        `INSERT INTO admin_audit_logs
           (admin_id, action, note, ip_address)
         VALUES ($1,'reconciliation',$2,$3)`,
        [adminId, `${note} — ${discrepancies.length} discrepancies`, req.ip],
      ).catch(() => {}); // non-critical
    }

    console.log(
      `✅ Reconciliation complete: ${ledgerResult.rows.length} users checked, ` +
        `${discrepancies.length} discrepancies (GHS ${totalDiscrepancyAmount.toFixed(2)})`,
    );

    res.json({
      success: true,
      data: {
        ...summary,
        discrepancies: discrepancies.map((r: any) => ({
          userId: r.user_id,
          name: `${r.first_name || ""} ${r.last_name || ""}`.trim(),
          phone: r.phone,
          role: r.role,
          recordedBalance: n(r.recorded_balance),
          ledgerBalance: n(r.ledger_balance),
          difference: n(r.recorded_balance) - n(r.ledger_balance),
        })),
      },
    });
  } catch (error: any) {
    console.error("Reconciliation failed:", error);
    res.status(500).json({ success: false, error: "Reconciliation failed: " + error.message });
  }
});

// ── 5. Reconciliation History ─────────────────────────────────────────────────
/**
 * GET /api/admin/owner/reconciliation-history?limit=20&page=1
 */
router.get("/reconciliation-history", async (req, res) => {
  if (!isDatabaseAvailable()) {
    return res.status(503).json({ success: false, error: "Database not available" });
  }
  try {
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || "20"), 10)));
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10));
    const offset = (page - 1) * limit;

    const [rows, total] = await Promise.all([
      query(
        `SELECT
           rr.run_id, rr.created_at, rr.note, rr.users_checked,
           rr.discrepancies_found, rr.total_discrepancy_amount,
           u.first_name, u.last_name, u.phone
         FROM reconciliation_runs rr
         LEFT JOIN users u ON u.id = rr.triggered_by
         ORDER BY rr.created_at DESC
         LIMIT $1 OFFSET $2`,
        [limit, offset],
      ),
      query(`SELECT COUNT(*)::int AS total FROM reconciliation_runs`, []),
    ]);

    res.json({
      success: true,
      data: rows.rows.map((r: any) => ({
        runId: r.run_id,
        runAt: r.created_at,
        note: r.note,
        usersChecked: n(r.users_checked),
        discrepanciesFound: n(r.discrepancies_found),
        totalDiscrepancyAmount: n(r.total_discrepancy_amount),
        triggeredBy: r.first_name
          ? `${r.first_name} ${r.last_name || ""}`.trim()
          : "system",
        triggeredByPhone: r.phone || null,
      })),
      pagination: {
        page,
        limit,
        total: n(total.rows[0]?.total),
        pages: Math.ceil(n(total.rows[0]?.total) / limit),
      },
    });
  } catch (error: any) {
    console.error("Error fetching reconciliation history:", error);
    res.status(500).json({ success: false, error: "Failed to fetch reconciliation history" });
  }
});

// ── 6. Agent Balances Detail ──────────────────────────────────────────────────
/**
 * GET /api/admin/owner/agent-balances?page=1&limit=50&search=
 */
router.get("/agent-balances", async (req, res) => {
  if (!isDatabaseAvailable()) {
    return res.status(503).json({ success: false, error: "Database not available" });
  }
  try {
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || "50"), 10)));
    const page = Math.max(1, parseInt(String(req.query.page || "1"), 10));
    const offset = (page - 1) * limit;
    const search = String(req.query.search || "").trim();

    const params: any[] = [];
    let searchWhere = "";
    if (search) {
      params.push(`%${search}%`);
      searchWhere = `AND (first_name ILIKE $1 OR last_name ILIKE $1 OR phone ILIKE $1 OR username ILIKE $1)`;
    }

    const [rows, total] = await Promise.all([
      query(
        `SELECT
           id, first_name, last_name, phone, username, role, tier,
           wallet_balance, COALESCE(commission_balance, 0) AS commission_balance,
           overdraft_limit, is_active, created_at
         FROM users
         WHERE role IN ('agent','sub-agent')
         ${searchWhere}
         ORDER BY wallet_balance DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset],
      ),
      query(
        `SELECT COUNT(*)::int AS total FROM users WHERE role IN ('agent','sub-agent') ${searchWhere}`,
        params,
      ),
    ]);

    res.json({
      success: true,
      data: rows.rows.map((r: any) => ({
        id: r.id,
        name: `${r.first_name || ""} ${r.last_name || ""}`.trim(),
        phone: r.phone,
        username: r.username,
        role: r.role,
        tier: r.tier,
        walletBalance: n(r.wallet_balance),
        commissionBalance: n(r.commission_balance),
        overdraftLimit: n(r.overdraft_limit),
        isActive: r.is_active,
        memberSince: r.created_at,
      })),
      pagination: {
        page,
        limit,
        total: n(total.rows[0]?.total),
        pages: Math.ceil(n(total.rows[0]?.total) / limit),
      },
    });
  } catch (error: any) {
    console.error("Error fetching agent balances:", error);
    res.status(500).json({ success: false, error: "Failed to fetch agent balances" });
  }
});

// ── 7. Supplier Performance ───────────────────────────────────────────────────
/**
 * GET /api/admin/owner/supplier-performance?from=YYYY-MM-DD&to=YYYY-MM-DD
 */
router.get("/supplier-performance", async (req, res) => {
  if (!isDatabaseAvailable()) {
    return res.status(503).json({ success: false, error: "Database not available" });
  }
  try {
    const day = /^\d{4}-\d{2}-\d{2}$/;
    const today = new Date().toISOString().slice(0, 10);
    const from = day.test(String(req.query.from || "")) ? String(req.query.from) : today;
    const to = day.test(String(req.query.to || "")) ? String(req.query.to) : today;

    const [byProvider, daily] = await Promise.all([
      query(
        `SELECT
           COALESCE(external_provider, 'unknown') AS provider,
           network,
           COUNT(*) AS total_orders,
           COUNT(CASE WHEN status = 'completed' THEN 1 END) AS completed,
           COUNT(CASE WHEN status = 'failed' THEN 1 END) AS failed,
           COUNT(CASE WHEN status IN ('pending','processing') THEN 1 END) AS in_progress,
           COALESCE(SUM(CASE WHEN status = 'completed' THEN amount END), 0) AS revenue,
           COALESCE(SUM(CASE WHEN status = 'completed' THEN provider_cost END), 0) AS cost,
           AVG(EXTRACT(EPOCH FROM (completed_at - created_at))) AS avg_delivery_seconds
         FROM orders
         WHERE created_at >= $1::date AND created_at < ($2::date + INTERVAL '1 day')
         GROUP BY provider, network
         ORDER BY total_orders DESC`,
        [from, to],
      ),
      query(
        `SELECT
           DATE(created_at) AS day,
           COUNT(*) AS total,
           COUNT(CASE WHEN status = 'completed' THEN 1 END) AS completed,
           COUNT(CASE WHEN status = 'failed' THEN 1 END) AS failed
         FROM orders
         WHERE created_at >= $1::date AND created_at < ($2::date + INTERVAL '1 day')
         GROUP BY DATE(created_at)
         ORDER BY day`,
        [from, to],
      ),
    ]);

    res.json({
      success: true,
      data: {
        from,
        to,
        byProvider: byProvider.rows.map((r: any) => ({
          provider: r.provider,
          network: r.network,
          totalOrders: n(r.total_orders),
          completed: n(r.completed),
          failed: n(r.failed),
          inProgress: n(r.in_progress),
          revenue: n(r.revenue),
          cost: n(r.cost),
          successRate:
            n(r.total_orders) > 0
              ? Math.round((n(r.completed) / n(r.total_orders)) * 100)
              : null,
          avgDeliverySeconds: r.avg_delivery_seconds
            ? Math.round(n(r.avg_delivery_seconds))
            : null,
        })),
        daily: daily.rows.map((r: any) => ({
          date: r.day instanceof Date ? r.day.toISOString().slice(0, 10) : String(r.day).slice(0, 10),
          total: n(r.total),
          completed: n(r.completed),
          failed: n(r.failed),
          successRate:
            n(r.total) > 0 ? Math.round((n(r.completed) / n(r.total)) * 100) : null,
        })),
      },
    });
  } catch (error: any) {
    console.error("Error fetching supplier performance:", error);
    res.status(500).json({ success: false, error: "Failed to fetch supplier performance" });
  }
});

export default router;
