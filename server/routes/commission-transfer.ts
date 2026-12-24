/**
 * Commission Transfer Routes
 *
 * POST /api/commission/to-wallet    — move commission balance → wallet balance
 * POST /api/commission/payout       — request MoMo payout (≥ GHS 200)
 * GET  /api/commission/payouts/my   — agent views own payout requests
 * GET  /api/admin/commission/payouts — admin views all pending payout requests
 * POST /api/admin/commission/payouts/:id/approve — admin approves payout
 * POST /api/admin/commission/payouts/:id/reject  — admin rejects payout
 */

import express, { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { randomUUID } from "crypto";
import { checkAdminAuth } from "../utils/admin-auth";
import { query, pool, isDatabaseAvailable } from "../database";

const router = express.Router();

function getUserId(req: Request): string | null {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return null;
    const d = jwt.verify(token, process.env.JWT_SECRET!) as any;
    return d.userId ?? d.id ?? null;
  } catch { return null; }
}

const MIN_PAYOUT = 200; // GHS 200 minimum payout request

// ── POST /api/commission/to-wallet ────────────────────────────────────────────
/**
 * Agent transfers their commission balance into their spendable wallet balance.
 * Idempotent via unique transaction ID.
 */
router.post("/to-wallet", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ success: false, error: "Not authenticated" });

  const { amount } = req.body as any;
  const transferAmount = Number(amount);
  if (!transferAmount || transferAmount <= 0)
    return res.status(400).json({ success: false, error: "Enter a valid amount to transfer" });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Lock agent row
    const agentRow = await client.query(
      `SELECT wallet_balance, COALESCE(commission_balance, 0) AS commission_balance
       FROM users WHERE id = $1 FOR UPDATE`,
      [userId]
    );
    if (agentRow.rows.length === 0) { await client.query("ROLLBACK"); return res.status(404).json({ success: false, error: "Agent not found" }); }

    const commBalance = Number(agentRow.rows[0].commission_balance);
    if (transferAmount > commBalance)
      return res.status(400).json({ success: false, error: `You only have ${commBalance.toFixed(2)} in commissions` });

    const txId = `CTW_${Date.now()}_${randomUUID().slice(0, 8).toUpperCase()}`;

    // Deduct from commission, add to wallet
    await client.query(
      `UPDATE users SET
         commission_balance = commission_balance - $1,
         wallet_balance     = wallet_balance + $1,
         updated_at         = NOW()
       WHERE id = $2`,
      [transferAmount, userId]
    );

    // Ledger: commission side
    await client.query(
      `INSERT INTO wallet_transactions
         (user_id, type, amount, description, status, metadata)
       VALUES ($1, 'debit', $2, $3, 'completed', $4)`,
      [userId, transferAmount, `Commission transferred to wallet`, JSON.stringify({ kind: "commission_to_wallet", txId })]
    );

    // Ledger: wallet side
    await client.query(
      `INSERT INTO wallet_transactions
         (user_id, type, amount, description, status, metadata)
       VALUES ($1, 'credit', $2, $3, 'completed', $4)`,
      [userId, transferAmount, `Commission transferred to wallet`, JSON.stringify({ kind: "COMMISSION_TO_WALLET", txId })]
    );

    await client.query("COMMIT");

    return res.json({
      success: true,
      message: `GH₵${transferAmount.toFixed(2)} moved from commissions to your wallet`,
      data: { transferred: transferAmount },
    });
  } catch (err: any) {
    await client.query("ROLLBACK");
    console.error("Commission transfer error:", err);
    return res.status(500).json({ success: false, error: "Transfer failed: " + err.message });
  } finally {
    client.release();
  }
});

// ── POST /api/commission/payout ───────────────────────────────────────────────
/**
 * Agent requests a MoMo payout from their commission balance.
 * Minimum GHS 200. Only one PENDING request at a time.
 */
router.post("/payout", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ success: false, error: "Not authenticated" });

  const { amount, network, phoneNumber, note } = req.body as any;
  const payoutAmount = Number(amount);

  if (!payoutAmount || payoutAmount < MIN_PAYOUT)
    return res.status(400).json({ success: false, error: `Minimum payout is GH₵${MIN_PAYOUT}` });
  if (!network || !["mtn", "telecel", "at"].includes(network))
    return res.status(400).json({ success: false, error: "Select a valid network: mtn, telecel, or at" });
  if (!phoneNumber?.trim())
    return res.status(400).json({ success: false, error: "Enter your MoMo number" });

  try {
    // Check commission balance
    const agentRow = await query(
      `SELECT COALESCE(commission_balance, 0) AS commission_balance FROM users WHERE id = $1`,
      [userId]
    );
    const commBalance = Number(agentRow.rows[0]?.commission_balance ?? 0);
    if (payoutAmount > commBalance)
      return res.status(400).json({ success: false, error: `Insufficient commission balance. You have GH₵${commBalance.toFixed(2)}` });

    // One pending request at a time
    const existing = await query(
      `SELECT id FROM commission_payout_requests WHERE agent_id = $1 AND status = 'pending' LIMIT 1`,
      [userId]
    );
    if (existing.rows.length > 0)
      return res.status(409).json({ success: false, error: "You already have a pending payout request. Wait for it to be processed before submitting another." });

    await query(
      `INSERT INTO commission_payout_requests
         (agent_id, amount, network, phone_number, note, status)
       VALUES ($1, $2, $3, $4, $5, 'pending')`,
      [userId, payoutAmount, network, String(phoneNumber).trim(), note?.trim() || null]
    );

    return res.json({
      success: true,
      message: `Payout request of GH₵${payoutAmount.toFixed(2)} submitted. Admin will review and send to your ${network.toUpperCase()} number.`,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to submit payout request" });
  }
});

// ── GET /api/commission/payouts/my ────────────────────────────────────────────
router.get("/payouts/my", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ success: false, error: "Not authenticated" });

  try {
    const r = await query(
      `SELECT id, amount, network, phone_number, note, status, rejection_reason, created_at, resolved_at
       FROM commission_payout_requests WHERE agent_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [userId]
    );
    return res.json({ success: true, data: r.rows });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to load payout history" });
  }
});

// ── GET /api/admin/commission/payouts ─────────────────────────────────────────
router.get("/admin/payouts", async (req: Request, res: Response) => {
  const check = await checkAdminAuth(req, { fresh: true });
  if (!check.ok) return res.status(403).json({ success: false, error: "Admin access required" });
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const status = String(req.query.status || "pending");
  const limit  = Math.min(100, parseInt(String(req.query.limit || "50"), 10));
  const page   = Math.max(1, parseInt(String(req.query.page || "1"), 10));

  try {
    const r = await query(
      `SELECT
         pr.id, pr.amount, pr.network, pr.phone_number, pr.note,
         pr.status, pr.rejection_reason, pr.created_at, pr.resolved_at,
         u.first_name, u.last_name, u.phone, u.id AS agent_id,
         COALESCE(u.commission_balance, 0) AS current_commission
       FROM commission_payout_requests pr
       JOIN users u ON u.id = pr.agent_id
       ${status !== "all" ? `WHERE pr.status = $1` : ""}
       ORDER BY pr.created_at DESC
       LIMIT $${status !== "all" ? 2 : 1} OFFSET $${status !== "all" ? 3 : 2}`,
      status !== "all" ? [status, limit, (page - 1) * limit] : [limit, (page - 1) * limit]
    );

    return res.json({
      success: true,
      data: r.rows.map((row: any) => ({
        id: row.id,
        amount: Number(row.amount),
        network: row.network,
        phoneNumber: row.phone_number,
        note: row.note,
        status: row.status,
        rejectionReason: row.rejection_reason,
        createdAt: row.created_at,
        resolvedAt: row.resolved_at,
        agent: {
          id: row.agent_id,
          name: `${row.first_name} ${row.last_name}`.trim(),
          phone: row.phone,
          currentCommission: Number(row.current_commission),
        },
      })),
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to load payout requests" });
  }
});

// ── POST /api/admin/commission/payouts/:id/approve ────────────────────────────
router.post("/admin/payouts/:id/approve", async (req: Request, res: Response) => {
  const check = await checkAdminAuth(req, { fresh: true });
  if (!check.ok) return res.status(403).json({ success: false, error: "Admin access required" });
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const { id } = req.params;
  const { note } = req.body as any;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const reqRow = await client.query(
      `SELECT * FROM commission_payout_requests WHERE id = $1 FOR UPDATE`,
      [id]
    );
    if (reqRow.rows.length === 0) { await client.query("ROLLBACK"); return res.status(404).json({ success: false, error: "Request not found" }); }

    const pr = reqRow.rows[0];
    if (pr.status !== "pending") { await client.query("ROLLBACK"); return res.status(409).json({ success: false, error: `Already ${pr.status}` }); }

    // Re-check commission balance
    const agentRow = await client.query(
      `SELECT COALESCE(commission_balance, 0) AS cb FROM users WHERE id = $1 FOR UPDATE`,
      [pr.agent_id]
    );
    const cb = Number(agentRow.rows[0]?.cb ?? 0);
    if (Number(pr.amount) > cb) {
      await client.query("ROLLBACK");
      return res.status(400).json({ success: false, error: `Agent only has GH₵${cb.toFixed(2)} in commissions` });
    }

    const txId = `CWR_${id.replace(/-/g, "").slice(0, 12).toUpperCase()}`;

    // Deduct commission
    await client.query(
      `UPDATE users SET commission_balance = commission_balance - $1 WHERE id = $2`,
      [pr.amount, pr.agent_id]
    );

    // Ledger entry
    await client.query(
      `INSERT INTO wallet_transactions (user_id, type, amount, description, status, metadata)
       VALUES ($1, 'debit', $2, $3, 'completed', $4)`,
      [pr.agent_id, pr.amount, `Commission payout — ${pr.network.toUpperCase()} ${pr.phone_number}`,
       JSON.stringify({ kind: "commission_payout", payoutId: id, approvedBy: check.adminId, txId })]
    );

    // Mark approved
    await client.query(
      `UPDATE commission_payout_requests
       SET status = 'approved', resolved_at = NOW(), processed_by = $2, admin_note = $3
       WHERE id = $1`,
      [id, check.adminId, note?.trim() || null]
    );

    await client.query("COMMIT");
    return res.json({ success: true, message: `Payout of GH₵${Number(pr.amount).toFixed(2)} approved. Send to ${pr.phone_number} (${pr.network.toUpperCase()}).` });
  } catch (err: any) {
    await client.query("ROLLBACK");
    return res.status(500).json({ success: false, error: "Approval failed: " + err.message });
  } finally { client.release(); }
});

// ── POST /api/admin/commission/payouts/:id/reject ─────────────────────────────
router.post("/admin/payouts/:id/reject", async (req: Request, res: Response) => {
  const check = await checkAdminAuth(req, { fresh: true });
  if (!check.ok) return res.status(403).json({ success: false, error: "Admin access required" });
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const { reason } = req.body as any;
  if (!reason?.trim()) return res.status(400).json({ success: false, error: "Rejection reason required" });

  try {
    const r = await query(
      `UPDATE commission_payout_requests
       SET status = 'rejected', rejection_reason = $1, resolved_at = NOW(), processed_by = $2
       WHERE id = $3 AND status = 'pending'
       RETURNING id`,
      [reason.trim(), check.adminId, req.params.id]
    );
    if (r.rows.length === 0) return res.status(404).json({ success: false, error: "Request not found or already processed" });
    return res.json({ success: true, message: "Payout request rejected" });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Rejection failed" });
  }
});

export default router;
