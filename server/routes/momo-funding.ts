/**
 * MoMo Funding Routes — JEHUCAL E-Business Centre
 * 
 * Agents submit direct Mobile Money deposit requests.
 * Finance Officers verify and approve/reject them.
 * 
 * Routes:
 *   POST /api/wallet/momo-request          — agent submits a funding request
 *   GET  /api/wallet/momo-requests          — agent views their own requests
 *   GET  /api/finance/momo-requests         — finance views all pending requests
 *   POST /api/finance/momo-requests/:id/approve — finance approves (credits wallet)
 *   POST /api/finance/momo-requests/:id/reject  — finance rejects with reason
 *   GET  /api/finance/momo-requests/:id         — finance views one request detail
 */

import express, { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { query, isDatabaseAvailable } from "../database";

const router = express.Router();

// ── Helpers ───────────────────────────────────────────────────────────────────

function getUserId(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth?.startsWith("Bearer ")) return null;
  const token = auth.slice(7);
  if (!token || !process.env.JWT_SECRET) return null;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET) as any;
    return (decoded.userId ?? decoded.id ?? null) as string | null;
  } catch { return null; }
}

function getUserRole(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth?.startsWith("Bearer ")) return null;
  const token = auth.slice(7);
  if (!token || !process.env.JWT_SECRET) return null;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET) as any;
    return decoded.role ?? null;
  } catch { return null; }
}

const FINANCE_ROLES = ["super-admin", "admin", "finance"];
const AGENT_ROLES = ["agent", "sub-agent", "customer", "admin", "super-admin", "finance", "support"];

// ── Create a MoMo funding request (agent) ────────────────────────────────────
router.post("/momo-request", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable())
    return res.status(503).json({ success: false, error: "Database not available" });

  const userId = getUserId(req);
  if (!userId)
    return res.status(401).json({ success: false, error: "Not authenticated" });

  const { amount, network, transactionId, senderPhone, note } = req.body as any;

  if (!amount || isNaN(Number(amount)) || Number(amount) < 1)
    return res.status(400).json({ success: false, error: "Enter a valid amount (minimum GH₵1)" });

  if (!network || !["mtn", "telecel", "at"].includes(network))
    return res.status(400).json({ success: false, error: "Select a valid network: mtn, telecel, or at" });

  if (!transactionId || String(transactionId).trim().length < 4)
    return res.status(400).json({ success: false, error: "Enter the transaction ID from your Mobile Money receipt" });

  try {
    // Prevent duplicate transaction IDs
    const dupCheck = await query(
      `SELECT id FROM momo_funding_requests WHERE transaction_id = $1 LIMIT 1`,
      [String(transactionId).trim()]
    );
    if (dupCheck.rows.length > 0)
      return res.status(409).json({ success: false, error: "This transaction ID has already been submitted. Contact support if this is a mistake." });

    const result = await query(
      `INSERT INTO momo_funding_requests
         (user_id, amount, network, transaction_id, sender_phone, note, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending')
       RETURNING id, amount, network, transaction_id, status, created_at`,
      [
        userId,
        Number(amount),
        network,
        String(transactionId).trim(),
        senderPhone ? String(senderPhone).trim() : null,
        note ? String(note).trim().slice(0, 300) : null,
      ]
    );

    return res.json({
      success: true,
      message: "Funding request submitted. Finance will verify and credit your wallet.",
      data: result.rows[0],
    });
  } catch (err: any) {
    console.error("MoMo request error:", err);
    return res.status(500).json({ success: false, error: "Failed to submit request" });
  }
});

// ── Agent views own requests ──────────────────────────────────────────────────
router.get("/momo-requests", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable())
    return res.status(503).json({ success: false, error: "Database not available" });

  const userId = getUserId(req);
  if (!userId)
    return res.status(401).json({ success: false, error: "Not authenticated" });

  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || "20"), 10)));
  const page  = Math.max(1, parseInt(String(req.query.page || "1"), 10));
  const offset = (page - 1) * limit;

  try {
    const [rows, total] = await Promise.all([
      query(
        `SELECT id, amount, network, transaction_id, sender_phone, note,
                status, rejection_reason, approved_amount, created_at, resolved_at
         FROM momo_funding_requests
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT $2 OFFSET $3`,
        [userId, limit, offset]
      ),
      query(`SELECT COUNT(*)::int AS total FROM momo_funding_requests WHERE user_id = $1`, [userId]),
    ]);

    return res.json({
      success: true,
      data: rows.rows,
      pagination: { page, limit, total: total.rows[0]?.total ?? 0 },
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to load requests" });
  }
});

// ── Finance: list all requests ────────────────────────────────────────────────
router.get("/finance/momo-requests", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable())
    return res.status(503).json({ success: false, error: "Database not available" });

  const role = getUserRole(req);
  if (!role || !FINANCE_ROLES.includes(role))
    return res.status(403).json({ success: false, error: "Finance access required" });

  const status = String(req.query.status || "pending");
  const network = req.query.network ? String(req.query.network) : null;
  const limit   = Math.min(200, Math.max(1, parseInt(String(req.query.limit || "50"), 10)));
  const page    = Math.max(1, parseInt(String(req.query.page || "1"), 10));
  const offset  = (page - 1) * limit;

  const filters: string[] = [];
  const params: any[] = [];
  let idx = 1;

  if (status !== "all") { filters.push(`r.status = $${idx++}`); params.push(status); }
  if (network)          { filters.push(`r.network = $${idx++}`); params.push(network); }

  const where = filters.length ? `WHERE ${filters.join(" AND ")}` : "";

  try {
    const [rows, total] = await Promise.all([
      query(
        `SELECT r.id, r.amount, r.network, r.transaction_id, r.sender_phone,
                r.note, r.status, r.rejection_reason, r.approved_amount,
                r.created_at, r.resolved_at,
                u.first_name, u.last_name, u.phone, u.id AS user_id,
                u.wallet_balance,
                a.first_name AS approver_first, a.last_name AS approver_last
         FROM momo_funding_requests r
         JOIN users u ON u.id = r.user_id
         LEFT JOIN users a ON a.id = r.resolved_by
         ${where}
         ORDER BY r.created_at DESC
         LIMIT $${idx} OFFSET $${idx + 1}`,
        [...params, limit, offset]
      ),
      query(
        `SELECT COUNT(*)::int AS total FROM momo_funding_requests r ${where}`,
        params
      ),
    ]);

    return res.json({
      success: true,
      data: rows.rows.map((r: any) => ({
        id: r.id,
        amount: Number(r.amount),
        network: r.network,
        transactionId: r.transaction_id,
        senderPhone: r.sender_phone,
        note: r.note,
        status: r.status,
        rejectionReason: r.rejection_reason,
        approvedAmount: r.approved_amount ? Number(r.approved_amount) : null,
        createdAt: r.created_at,
        resolvedAt: r.resolved_at,
        agent: {
          id: r.user_id,
          name: `${r.first_name || ""} ${r.last_name || ""}`.trim(),
          phone: r.phone,
          walletBalance: Number(r.wallet_balance),
        },
        resolvedBy: r.approver_first
          ? `${r.approver_first} ${r.approver_last || ""}`.trim()
          : null,
      })),
      pagination: { page, limit, total: total.rows[0]?.total ?? 0 },
    });
  } catch (err: any) {
    console.error("Finance MoMo list error:", err);
    return res.status(500).json({ success: false, error: "Failed to load requests" });
  }
});

// ── Finance: approve a request ────────────────────────────────────────────────
router.post("/finance/momo-requests/:id/approve", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable())
    return res.status(503).json({ success: false, error: "Database not available" });

  const role = getUserRole(req);
  const financeId = getUserId(req);
  if (!role || !FINANCE_ROLES.includes(role) || !financeId)
    return res.status(403).json({ success: false, error: "Finance access required" });

  const { id } = req.params;
  const { approvedAmount, note } = req.body as any;

  try {
    // Load the request
    const reqRow = await query(
      `SELECT * FROM momo_funding_requests WHERE id = $1`,
      [id]
    );
    if (reqRow.rows.length === 0)
      return res.status(404).json({ success: false, error: "Request not found" });

    const momoReq = reqRow.rows[0];
    if (momoReq.status !== "pending")
      return res.status(409).json({ success: false, error: `Request is already ${momoReq.status}` });

    const creditAmount = approvedAmount
      ? Number(approvedAmount)
      : Number(momoReq.amount);

    if (creditAmount <= 0)
      return res.status(400).json({ success: false, error: "Approved amount must be greater than 0" });

    // Run as a transaction: credit wallet + create ledger entry + mark request approved
    await query("BEGIN", []);
    try {
      // Credit wallet
      await query(
        `UPDATE users SET wallet_balance = wallet_balance + $1 WHERE id = $2`,
        [creditAmount, momoReq.user_id]
      );

      // Ledger entry
      const description = `Direct MoMo deposit (${momoReq.network.toUpperCase()}) — Ref: ${momoReq.transaction_id}`;
      await query(
        `INSERT INTO wallet_transactions
           (user_id, type, amount, description, transaction_id, status, metadata)
         VALUES ($1, 'credit', $2, $3, $4, 'completed', $5)`,
        [
          momoReq.user_id,
          creditAmount,
          description,
          momoReq.transaction_id,
          JSON.stringify({
            source: "momo_funding",
            network: momoReq.network,
            requestId: id,
            approvedBy: financeId,
            note: note || null,
          }),
        ]
      );

      // Mark request approved
      await query(
        `UPDATE momo_funding_requests
         SET status = 'approved', approved_amount = $1, resolved_by = $2,
             resolved_at = NOW(), finance_note = $3
         WHERE id = $4`,
        [creditAmount, financeId, note || null, id]
      );

      // Audit log
      await query(
        `INSERT INTO admin_audit_logs
           (admin_id, action, target_user_id, amount, reason_code, note, ip_address)
         VALUES ($1, 'wallet_credit', $2, $3, 'Direct MoMo Deposit', $4, $5)`,
        [
          financeId,
          momoReq.user_id,
          creditAmount,
          `MoMo ${momoReq.network} approved — TxID: ${momoReq.transaction_id}${note ? " | " + note : ""}`,
          req.ip,
        ]
      ).catch(() => {}); // non-critical

      await query("COMMIT", []);

      return res.json({
        success: true,
        message: `GH₵${creditAmount.toFixed(2)} credited to agent wallet.`,
        data: { approvedAmount: creditAmount },
      });
    } catch (innerErr: any) {
      await query("ROLLBACK", []);
      throw innerErr;
    }
  } catch (err: any) {
    console.error("MoMo approve error:", err);
    return res.status(500).json({ success: false, error: "Failed to approve request: " + err.message });
  }
});

// ── Finance: reject a request ─────────────────────────────────────────────────
router.post("/finance/momo-requests/:id/reject", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable())
    return res.status(503).json({ success: false, error: "Database not available" });

  const role = getUserRole(req);
  const financeId = getUserId(req);
  if (!role || !FINANCE_ROLES.includes(role) || !financeId)
    return res.status(403).json({ success: false, error: "Finance access required" });

  const { id } = req.params;
  const { reason } = req.body as any;

  if (!reason || String(reason).trim().length < 5)
    return res.status(400).json({ success: false, error: "Provide a rejection reason (minimum 5 characters)" });

  try {
    const reqRow = await query(
      `SELECT status, user_id, transaction_id FROM momo_funding_requests WHERE id = $1`,
      [id]
    );
    if (reqRow.rows.length === 0)
      return res.status(404).json({ success: false, error: "Request not found" });

    if (reqRow.rows[0].status !== "pending")
      return res.status(409).json({ success: false, error: `Request is already ${reqRow.rows[0].status}` });

    await query(
      `UPDATE momo_funding_requests
       SET status = 'rejected', rejection_reason = $1,
           resolved_by = $2, resolved_at = NOW()
       WHERE id = $3`,
      [String(reason).trim(), financeId, id]
    );

    // Audit
    await query(
      `INSERT INTO admin_audit_logs
         (admin_id, action, target_user_id, reason_code, note, ip_address)
       VALUES ($1, 'wallet_debit', $2, 'MoMo Deposit Rejected', $3, $4)`,
      [financeId, reqRow.rows[0].user_id, String(reason).trim(), req.ip]
    ).catch(() => {});

    return res.json({ success: true, message: "Request rejected." });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to reject request" });
  }
});

export default router;
