import { Request, Response } from "express";
import { checkAdminAuth } from "../utils/admin-auth";
import { query, pool, isDatabaseAvailable } from "../database";
import jwt from "jsonwebtoken";
import smsService from "../services/sms";
import { smsText } from "../services/sms-messages";

// Minimum commission withdrawal (GHS) — agents and sub-agents
const MIN_WITHDRAWAL = 30.0;

function getMinWithdrawal(_role: string): number {
  return MIN_WITHDRAWAL;
}

/** Statuses that mean "the agent is still waiting", and block a new request. */
export const OPEN_WITHDRAWAL_STATUSES = ["pending", "processing"] as const;

export type WithdrawalResolution = "completed" | "failed" | null;

/**
 * Maps a Paystack transfer status onto our own record.
 *
 * `null` means the transfer is still in flight (pending/otp/received/unknown) and
 * the record must be left exactly as it is.
 */
export function decideWithdrawalAction(paystackStatus?: string | null): {
  status: WithdrawalResolution;
  refund: boolean;
} {
  const value = String(paystackStatus ?? "")
    .trim()
    .toLowerCase();
  if (value === "success") return { status: "completed", refund: false };
  if (value === "failed" || value === "reversed" || value === "abandoned") {
    return { status: "failed", refund: true };
  }
  return { status: null, refund: false };
}

/**
 * A transfer call that errored in an unexpected way may still have reached
 * Paystack. Approve rolls back to pending and leaves this note; until Paystack
 * is checked, refunding the agent could pay them twice.
 */
export const MAYBE_SENT_NOTE_PREFIX = "Paystack error:";

export function isMaybeSentWithdrawal(row: { status?: string; transfer_reference?: string | null; admin_note?: string | null }): boolean {
  return (
    row.status === "pending" &&
    !!row.transfer_reference &&
    String(row.admin_note || "").startsWith(MAYBE_SENT_NOTE_PREFIX)
  );
}

/**
 * Helper to verify agent access from token
 */
async function verifyAgentAccess(req: Request): Promise<{ success: boolean; userId?: string; role?: string; error?: string }> {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.split(" ")[1];

    if (!token) {
      return { success: false, error: "No token provided" };
    }
    if (!process.env.JWT_SECRET) {
      return { success: false, error: "Server misconfiguration: JWT_SECRET missing" };
    }

    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET!
    ) as any;

    // Tokens carry userId (older ones: id) — support both claims.
    const tokenUserId = decoded.userId ?? decoded.id;
    if (!tokenUserId) return { success: false, error: "Invalid token" };

    // Verify user is an agent or sub-agent
    const userResult = await query(
      "SELECT id, role FROM users WHERE id = $1",
      [tokenUserId]
    );

    if (userResult.rows.length === 0) {
      return { success: false, error: "User not found" };
    }

    const role = userResult.rows[0].role;
    if (role !== "agent" && role !== "sub-agent") {
      return { success: false, error: "Agent access required" };
    }

    return { success: true, userId: tokenUserId, role };
  } catch (error: any) {
    return { success: false, error: "Invalid token" };
  }
}

/**
 * Helper to verify admin access from token
 */
async function verifyAdminAccess(req: Request): Promise<{ success: boolean; userId?: string; error?: string }> {
  const check = await checkAdminAuth(req, { fresh: true });
  return check.ok === true
    ? { success: true, userId: check.adminId }
    : { success: false, error: check.error };
}

/**
 * Create a withdrawal request (Agent only)
 * POST /api/withdrawals
 */
export async function createWithdrawalRequest(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    // Verify agent access
    const authCheck = await verifyAgentAccess(req);
    if (!authCheck.success) {
      return res.status(401).json({
        success: false,
        error: authCheck.error || "Agent access required",
      });
    }

    const agentId = authCheck.userId!;
    const role = authCheck.role || "agent";
    const minWithdrawal = getMinWithdrawal(role);
    const { amount: rawAmount } = req.body;

    // Validate amount (accept numeric strings from JSON clients)
    const amount = typeof rawAmount === "string" ? Number(rawAmount) : rawAmount;
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({
        success: false,
        error: "Invalid amount. Amount must be a positive number.",
      });
    }

    // Check minimum withdrawal (GHS 30 for all agents and sub-agents)
    if (amount < minWithdrawal) {
      return res.status(400).json({
        success: false,
        error: `Minimum withdrawal amount is GHS ${minWithdrawal.toFixed(2)}`,
      });
    }

    // Pinned client: `query()` checks out/releases a pool connection per call, so a
    // BEGIN/COMMIT built from sequential `query()` calls is not really atomic under
    // concurrent load — a double-submit (two withdrawal requests in flight at once)
    // could both pass the "pending request" check and both escrow the balance.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      // Check if agent has a pending or processing request
      const pendingCheck = await client.query(
        "SELECT id FROM withdrawal_requests WHERE agent_id = $1 AND status IN ('pending', 'processing')",
        [agentId]
      );

      if (pendingCheck.rows.length > 0) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error: "You already have a withdrawal in progress. Please wait for it to be processed.",
        });
      }

      // Get agent's commission balance and Paystack recipient (required for Transfers).
      // Locked so a concurrent request can't read the same starting balance.
      const agentResult = await client.query(
        "SELECT commission_balance, first_name, last_name, paystack_recipient_code FROM users WHERE id = $1 FOR UPDATE",
        [agentId]
      );
      if (agentResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({
          success: false,
          error: "Agent not found",
        });
      }

      // Re-check inside the user lock: a concurrent request may have created
      // a pending row after our first check but before we acquired the lock.
      const pendingRecheck = await client.query(
        "SELECT id FROM withdrawal_requests WHERE agent_id = $1 AND status IN ('pending', 'processing')",
        [agentId]
      );

      if (pendingRecheck.rows.length > 0) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error: "You already have a withdrawal in progress. Please wait for it to be processed.",
        });
      }

      const agent = agentResult.rows[0];
      const commissionBalance = parseFloat(agent.commission_balance || 0);

      if (!agent.paystack_recipient_code) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error: "Please set up your payout details (bank account) before requesting a withdrawal.",
        });
      }

      // Check if amount exceeds balance
      if (amount > commissionBalance) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error: `Insufficient balance. Your available commission balance is GHS ${commissionBalance.toFixed(2)}`,
        });
      }

      // Deduct amount from commission balance immediately (escrow)
      const newBalance = commissionBalance - amount;
      await client.query(
        "UPDATE users SET commission_balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2",
        [newBalance, agentId]
      );

      // Create withdrawal request (transfer_reference set below for idempotency and webhooks)
      const withdrawalResult = await client.query(
        `INSERT INTO withdrawal_requests (agent_id, amount, status)
         VALUES ($1, $2, 'pending')
         RETURNING id, agent_id, amount, status, created_at`,
        [agentId, amount]
      );

      const withdrawalId = withdrawalResult.rows[0].id;
      const transferReference = `wd_${withdrawalId}_${Date.now()}`;
      await client.query(
        `UPDATE withdrawal_requests SET transfer_reference = $1 WHERE id = $2`,
        [transferReference, withdrawalId]
      );
      withdrawalResult.rows[0].transfer_reference = transferReference;

      // Record transaction for audit
      await client.query(
        `INSERT INTO wallet_transactions (user_id, type, amount, description, status)
         VALUES ($1, 'debit', $2, $3, 'completed')`,
        [
          agentId,
          amount,
          `Withdrawal request #${withdrawalResult.rows[0].id} - Amount escrowed`
        ]
      );

      await client.query("COMMIT");

      res.status(201).json({
        success: true,
        data: withdrawalResult.rows[0],
        message: `Withdrawal request of GHS ${amount.toFixed(2)} created successfully. Your balance has been updated.`,
      });
    } catch (error: any) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  } catch (error: any) {
    console.error("Error creating withdrawal request:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to create withdrawal request",
    });
  }
}

/**
 * Get agent's withdrawal requests
 * GET /api/withdrawals/agent/:agentId
 */
export async function getAgentWithdrawals(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    // Verify agent access
    const authCheck = await verifyAgentAccess(req);
    if (!authCheck.success) {
      return res.status(401).json({
        success: false,
        error: authCheck.error || "Agent access required",
      });
    }

    const { agentId } = req.params;
    // For /withdrawals/my — no agentId param, use the token userId
    const targetId = agentId || authCheck.userId;

    // Verify agent is accessing their own data or is admin
    if (authCheck.userId !== targetId) {
      const adminCheck = await verifyAdminAccess(req);
      if (!adminCheck.success) {
        return res.status(403).json({
          success: false,
          error: "Access denied",
        });
      }
    }

    // Heal anything Paystack already settled but the webhook never reported, so the
    // agent can request again instead of being blocked by a stuck "processing" row.
    try {
      await reconcileProcessingWithdrawals({ agentId, limit: 5, minAgeMinutes: 2 });
    } catch (error: any) {
      console.warn("⚠️ Withdrawal reconciliation skipped:", error?.message || error);
    }

    const result = await query(
      `SELECT wr.*, 
              u.first_name, u.last_name, u.phone,
              admin.first_name as admin_first_name, admin.last_name as admin_last_name
       FROM withdrawal_requests wr
       JOIN users u ON wr.agent_id = u.id
       LEFT JOIN users admin ON wr.processed_by_admin_id = admin.id
       WHERE wr.agent_id = $1
       ORDER BY wr.created_at DESC`,
      [agentId]
    );

    res.json({
      success: true,
      data: result.rows,
      count: result.rows.length,
    });
  } catch (error: any) {
    console.error("Error fetching agent withdrawals:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch withdrawal requests",
    });
  }
}

/**
 * Get all pending withdrawal requests (Admin only)
 * GET /api/withdrawals/pending
 */
export async function getPendingWithdrawals(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    // Verify admin access
    const authCheck = await verifyAdminAccess(req);
    if (!authCheck.success) {
      return res.status(401).json({
        success: false,
        error: authCheck.error || "Admin access required",
      });
    }

    // Settle anything Paystack has already finished, then show the admin both the
    // pending queue *and* any transfer stuck in processing (otherwise a missed
    // webhook leaves a request nobody can see or fix).
    try {
      await reconcileProcessingWithdrawals({ limit: 10, minAgeMinutes: 2 });
    } catch (error: any) {
      console.warn("⚠️ Withdrawal reconciliation skipped:", error?.message || error);
    }

    const result = await query(
      `SELECT wr.*, 
              u.first_name, u.last_name, u.phone, u.commission_balance, u.paystack_recipient_code,
              admin.first_name as admin_first_name, admin.last_name as admin_last_name
       FROM withdrawal_requests wr
       JOIN users u ON wr.agent_id = u.id
       LEFT JOIN users admin ON wr.processed_by_admin_id = admin.id
       WHERE wr.status IN ('pending', 'processing')
       ORDER BY CASE WHEN wr.status = 'processing' THEN 0 ELSE 1 END, wr.created_at ASC`,
      []
    );

    res.json({
      success: true,
      data: result.rows,
      count: result.rows.length,
    });
  } catch (error: any) {
    console.error("Error fetching pending withdrawals:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch pending withdrawal requests",
    });
  }
}

/**
 * Approve a withdrawal request (Admin only)
 * POST /api/withdrawals/:requestId/approve
 */
export async function approveWithdrawal(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    // Verify admin access
    const authCheck = await verifyAdminAccess(req);
    if (!authCheck.success) {
      return res.status(401).json({
        success: false,
        error: authCheck.error || "Admin access required",
      });
    }

    const adminId = authCheck.userId!;
    const { requestId } = req.params;

    // Pinned client for the whole request: `query()` checks out/releases a pool
    // connection per call, so a BEGIN/COMMIT built from sequential `query()` calls is not
    // really atomic. The original SELECT also had no FOR UPDATE at all — two concurrent
    // approve clicks on the same withdrawal could both read status='pending' and both
    // trigger a real Paystack transfer, paying the agent twice.
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      // Get withdrawal request and agent's Paystack recipient code (locked)
      const requestResult = await client.query(
        `SELECT wr.*, u.first_name, u.last_name, u.phone, u.commission_balance, u.paystack_recipient_code
         FROM withdrawal_requests wr
         JOIN users u ON wr.agent_id = u.id
         WHERE wr.id = $1
         FOR UPDATE`,
        [requestId]
      );

      if (requestResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({
          success: false,
          error: "Withdrawal request not found",
        });
      }

      const withdrawal = requestResult.rows[0];

      // Check if already processed
      if (withdrawal.status !== "pending") {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error: `Withdrawal request has already been ${withdrawal.status}`,
        });
      }

      const hasPaystackFlow = withdrawal.paystack_recipient_code && withdrawal.transfer_reference;

      if (hasPaystackFlow) {
        // Initiate Paystack transfer (money sent from main balance to agent's bank).
        // Held inside the locked transaction on purpose: this is what stops a second
        // concurrent approve from also reading status='pending' and firing a second transfer.
        try {
          const { initiateTransfer } = await import("../services/paystack-transfers");
          const amountGhs = parseFloat(withdrawal.amount);
          const transferResult = await initiateTransfer({
            recipient_code: withdrawal.paystack_recipient_code,
            amount_ghs: amountGhs,
            reference: withdrawal.transfer_reference,
            reason: `Withdrawal #${requestId}`,
          });

          const paystackTransferId =
            transferResult.data?.id != null ? String(transferResult.data.id) : null;

          // Mark as processing; webhook will set completed or failed
          await client.query(
            `UPDATE withdrawal_requests
             SET status = 'processing',
                 processed_by_admin_id = $1,
                 processed_at = CURRENT_TIMESTAMP,
                 paystack_transfer_id = $2
             WHERE id = $3`,
            [adminId, paystackTransferId, requestId]
          );

          await client.query(
            `UPDATE wallet_transactions
             SET description = $1, status = 'completed'
             WHERE user_id = $2 AND description ILIKE $3`,
            [
              `Withdrawal approved #${requestId} - Paystack transfer initiated`,
              withdrawal.agent_id,
              `Withdrawal request #${requestId} - Amount escrowed%`
            ]
          );

          await client.query("COMMIT");
          void smsService.sendToUser(withdrawal.agent_id, "withdrawal_sent", smsText.withdrawalSent({ amount: Number(withdrawal.amount) }));

          return res.json({
            success: true,
            message: `Withdrawal of GHS ${withdrawal.amount} approved; transfer initiated. Status will update when Paystack confirms.`,
            data: {
              requestId,
              status: "processing",
              transferReference: withdrawal.transfer_reference,
              processedAt: new Date().toISOString(),
            },
          });
        } catch (transferError: any) {
          await client.query("ROLLBACK");
          const errorMessage = transferError.message || "Failed to initiate Paystack transfer";
          const statusCode = transferError.status || transferError.response?.status;
          const rawPaystackError = transferError.paystackError || transferError.response?.data;
          const rawMessage = String(rawPaystackError?.message || rawPaystackError?.error || "").toLowerCase();
          const rawCode = String(rawPaystackError?.code || "").toLowerCase();
          const isStarterLimit = statusCode === 403 || errorMessage.toLowerCase().includes("starter") || rawMessage.includes("starter business") || rawMessage.includes("starter");
          const isInsufficientBalance = rawMessage.includes("insufficient") || rawCode.includes("insufficient") || errorMessage.toLowerCase().includes("insufficient");
          // Persist failure reason atomically so admin dashboard shows actionable error (without refunding escrow)
          try {
            await client.query("BEGIN");
            const note = isStarterLimit
              ? `Paystack compliance review: ${rawMessage || errorMessage}`.slice(0, 500)
              : isInsufficientBalance
                ? `Paystack insufficient balance: ${rawMessage || errorMessage}`.slice(0, 500)
                : `Paystack error: ${rawMessage || errorMessage}`.slice(0, 500);
            await client.query(`UPDATE withdrawal_requests SET admin_note = $1 WHERE id = $2`, [note, requestId]);
            await client.query("COMMIT");
          } catch {
            try { await client.query("ROLLBACK"); } catch {}
          }
          if (isStarterLimit) {
            console.error("❌ Paystack Transfers Starter/limit error:", { statusCode, reference: withdrawal.transfer_reference, paystackError: rawPaystackError });
            return res.status(400).json({ success: false, error: "Paystack has not enabled third‑party transfers on your account yet. Please contact Paystack support to enable Transfers, or pay this withdrawal manually.", code: "PAYSTACK_COMPLIANCE_REVIEW" });
          }
          if (isInsufficientBalance) {
            console.error("❌ Paystack insufficient balance for transfer:", { statusCode, reference: withdrawal.transfer_reference, paystackError: rawPaystackError });
            return res.status(400).json({ success: false, error: "Your Paystack balance is too low to complete this withdrawal. Please top up your Paystack balance and try again, or pay manually.", code: "PAYSTACK_INSUFFICIENT_BALANCE" });
          }
          console.error("❌ Unexpected Paystack transfer error:", { statusCode, reference: withdrawal.transfer_reference, paystackError: rawPaystackError, errorMessage });
          return res.status(502).json({ success: false, error: "Unexpected error from Paystack while initiating this withdrawal. The transfer may still have gone through. Click \"Check with Paystack\" before retrying or paying manually.", code: "PAYSTACK_TRANSFER_ERROR" });
        }
      }

      // Legacy: no Paystack recipient/reference – mark approved and record debit only
      await client.query(
        `UPDATE withdrawal_requests
         SET status = 'approved',
             processed_by_admin_id = $1,
             processed_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [adminId, requestId]
      );
      await client.query(
        `UPDATE wallet_transactions
         SET description = $1, status = 'completed'
         WHERE user_id = $2 AND description ILIKE $3`,
        [
          `Withdrawal approved #${requestId} - Payment sent`,
          withdrawal.agent_id,
          `Withdrawal request #${requestId} - Amount escrowed%`
        ]
      );
      await client.query("COMMIT");
      void smsService.sendToUser(withdrawal.agent_id, "withdrawal_paid", smsText.withdrawalPaid({ amount: Number(withdrawal.amount) }));

      res.json({
        success: true,
        message: `Withdrawal request of GHS ${withdrawal.amount} approved successfully`,
        data: {
          requestId,
          status: "approved",
          processedAt: new Date().toISOString(),
        },
      });
    } catch (error: any) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  } catch (error: any) {
    console.error("Error approving withdrawal:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to approve withdrawal request",
    });
  }
}

/**
 * Reject a withdrawal request (Admin only)
 * POST /api/withdrawals/:requestId/reject
 */
export async function rejectWithdrawal(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    // Verify admin access
    const authCheck = await verifyAdminAccess(req);
    if (!authCheck.success) {
      return res.status(401).json({
        success: false,
        error: authCheck.error || "Admin access required",
      });
    }

    const adminId = authCheck.userId!;
    const { requestId } = req.params;
    const { admin_note } = req.body;

    // Pinned client + row lock: without FOR UPDATE, two concurrent reject clicks on the
    // same withdrawal could both read status='pending' and both refund the commission
    // balance (double refund). See approveWithdrawal for the same fix applied there.
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      // Get withdrawal request (locked)
      const requestResult = await client.query(
        `SELECT wr.*, u.first_name, u.last_name, u.phone, u.commission_balance
         FROM withdrawal_requests wr
         JOIN users u ON wr.agent_id = u.id
         WHERE wr.id = $1
         FOR UPDATE`,
        [requestId]
      );

      if (requestResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({
          success: false,
          error: "Withdrawal request not found",
        });
      }

      const withdrawal = requestResult.rows[0];

      // Check if already processed
      if (withdrawal.status !== "pending") {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error: `Withdrawal request has already been ${withdrawal.status}`,
        });
      }

      // A transfer attempt errored and may have gone out. Refunding now could
      // pay the agent twice.
      if (isMaybeSentWithdrawal(withdrawal)) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          success: false,
          error: 'A Paystack transfer for this withdrawal may have gone through. Click "Check with Paystack" first.',
          code: "TRANSFER_MAYBE_SENT",
        });
      }

      // Refund the amount back to agent's commission balance
      const currentBalance = parseFloat(withdrawal.commission_balance || 0);
      const newBalance = currentBalance + parseFloat(withdrawal.amount);
      await client.query(
        "UPDATE users SET commission_balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2",
        [newBalance, withdrawal.agent_id]
      );

      // Update withdrawal request status
      await client.query(
        `UPDATE withdrawal_requests
         SET status = 'rejected',
             admin_note = $1,
             processed_by_admin_id = $2,
             processed_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [admin_note || "Withdrawal rejected by admin", adminId, requestId]
      );

      // Record refund transaction for audit
      await client.query(
        `INSERT INTO wallet_transactions (user_id, type, amount, description, status)
         VALUES ($1, 'credit', $2, $3, 'completed')`,
        [
          withdrawal.agent_id,
          withdrawal.amount,
          `Withdrawal rejected #${requestId} - Amount refunded${admin_note ? `: ${admin_note}` : ""}`
        ]
      );

      await client.query("COMMIT");
      void smsService.sendToUser(
        withdrawal.agent_id,
        "withdrawal_rejected",
        smsText.withdrawalRejected({ amount: Number(withdrawal.amount), reason: admin_note || null }),
      );

      res.json({
        success: true,
        message: `Withdrawal request of GHS ${withdrawal.amount} rejected. Amount refunded to agent's balance.`,
        data: {
          requestId,
          status: "rejected",
          processedAt: new Date().toISOString(),
        },
      });
    } catch (error: any) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  } catch (error: any) {
    console.error("Error rejecting withdrawal:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to reject withdrawal request",
    });
  }
}

// ── Reconciliation: settle withdrawals the Paystack webhook never finished ──

interface ProcessingWithdrawalRow {
  id: string;
  agent_id: string;
  amount: string;
  paystack_transfer_id: string | null;
  transfer_reference: string | null;
}

/**
 * Writes the outcome of a Paystack lookup back to our records, in one locked
 * transaction. Returns false when someone else (the webhook, or an admin) already
 * settled the row, which keeps this idempotent.
 */
async function settleProcessingWithdrawal(
  withdrawalId: string,
  resolution: Exclude<WithdrawalResolution, null>,
  refund: boolean,
): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const locked = await client.query(
      `SELECT wr.id, wr.agent_id, wr.amount, wr.status, u.commission_balance
       FROM withdrawal_requests wr
       JOIN users u ON u.id = wr.agent_id
       WHERE wr.id = $1
       FOR UPDATE`,
      [withdrawalId],
    );

    if (locked.rows.length === 0 || locked.rows[0].status !== "processing") {
      await client.query("ROLLBACK");
      return false;
    }

    const withdrawal = locked.rows[0];

    if (refund) {
      const refunded =
        parseFloat(withdrawal.commission_balance || 0) + parseFloat(withdrawal.amount);
      await client.query(
        "UPDATE users SET commission_balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2",
        [refunded, withdrawal.agent_id],
      );
      await client.query(
        `INSERT INTO wallet_transactions (user_id, type, amount, description, status)
         VALUES ($1, 'credit', $2, $3, 'completed')`,
        [
          withdrawal.agent_id,
          withdrawal.amount,
          `Withdrawal #${withdrawal.id} failed - amount refunded (Paystack reconciliation)`,
        ],
      );
    }

    await client.query(
      `UPDATE withdrawal_requests
       SET status = $1,
           admin_note = COALESCE(admin_note, $2),
           processed_at = COALESCE(processed_at, CURRENT_TIMESTAMP)
       WHERE id = $3`,
      [
        resolution,
        refund
          ? "Paystack reported this transfer failed, so the amount was put back into the agent's commission balance."
          : "Paystack confirmed this transfer succeeded (reconciled after a missed webhook).",
        withdrawal.id,
      ],
    );

    await client.query("COMMIT");
    console.log(
      `✅ Reconciled withdrawal #${withdrawal.id} → ${resolution}${refund ? " (escrow refunded)" : ""}`,
    );
    void smsService.sendToUser(
      withdrawal.agent_id,
      refund ? "withdrawal_failed" : "withdrawal_paid",
      refund
        ? smsText.withdrawalFailed({ amount: Number(withdrawal.amount) })
        : smsText.withdrawalPaid({ amount: Number(withdrawal.amount) }),
    );
    return true;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* ignore */
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Ask Paystack what really happened to withdrawals still held as `processing`.
 *
 * An approval marks the request `processing` and waits for the Paystack webhook.
 * If that webhook never arrives (server asleep on a free instance, a deploy in
 * between, a reference Paystack cannot match) the request is stuck forever: the
 * agent's commission stays escrowed *and* `createWithdrawalRequest` refuses to
 * let them ask again — which looks exactly like "withdrawals don't work".
 */
export async function reconcileProcessingWithdrawals(
  options: {
    requestId?: string;
    agentId?: string;
    limit?: number;
    /** Skip rows approved more recently than this, so a settling webhook wins. */
    minAgeMinutes?: number;
    /** Look at Paystack but write nothing (used by the maintenance script). */
    dryRun?: boolean;
  } = {},
): Promise<{ checked: number; resolved: number; findings: any[] }> {
  const { requestId, agentId, limit = 10, minAgeMinutes = 2, dryRun = false } = options;

  const params: any[] = [];
  const where: string[] = ["status = 'processing'", "transfer_reference IS NOT NULL"];
  if (requestId) {
    params.push(requestId);
    where.push(`id = $${params.length}`);
  }
  if (agentId) {
    params.push(agentId);
    where.push(`agent_id = $${params.length}`);
  }
  if (minAgeMinutes > 0) {
    params.push(minAgeMinutes);
    where.push(
      `COALESCE(processed_at, created_at) < NOW() - ($${params.length} || ' minutes')::interval`,
    );
  }
  params.push(limit);

  const result = (await query(
    `SELECT id, agent_id, amount, paystack_transfer_id, transfer_reference
     FROM withdrawal_requests
     WHERE ${where.join(" AND ")}
     ORDER BY created_at DESC
     LIMIT $${params.length}`,
    params,
  )) as { rows: ProcessingWithdrawalRow[] };

  const findings: any[] = [];
  let resolved = 0;

  for (const row of result.rows) {
    try {
      const { getTransfer } = await import("../services/paystack-transfers");
      const lookup = await getTransfer(row.paystack_transfer_id || row.transfer_reference!);
      const decision = decideWithdrawalAction(lookup?.data?.status);

      findings.push({
        id: row.id,
        amount: row.amount,
        paystackStatus: lookup?.data?.status ?? "unknown",
        action: decision.status ?? "left as processing",
      });

      if (!decision.status) continue;

      if (dryRun) {
        resolved += 1;
        continue;
      }

      const settled = await settleProcessingWithdrawal(row.id, decision.status, decision.refund);
      if (settled) resolved += 1;
    } catch (error: any) {
      // Never let a Paystack hiccup break a read path — log and move on.
      console.warn(`⚠️ Could not reconcile withdrawal #${row.id}:`, error?.message || error);
    }
  }

  return { checked: result.rows.length, resolved, findings };
}

/**
 * Check a pending withdrawal whose transfer call errored ("may have gone
 * through") with Paystack, by our reference, and record the answer:
 *  - paid: completed;
 *  - still in progress at Paystack: processing (the normal checks finish it);
 *  - failed, reversed, abandoned or no such transfer: stays pending, note
 *    replaced, so the admin can approve again or reject.
 */
export async function checkMaybeSentWithdrawal(requestId: string): Promise<{ changed: boolean; message: string }> {
  const first = await query(
    `SELECT id, status, transfer_reference, admin_note FROM withdrawal_requests WHERE id = $1`,
    [requestId],
  );
  const row = first.rows[0];
  if (!row || !isMaybeSentWithdrawal(row)) return { changed: false, message: "Nothing to check." };

  const { verifyTransferByReference } = await import("../services/paystack-transfers");
  const lookup = await verifyTransferByReference(row.transfer_reference);
  const paystackStatus = String(lookup.status || "").toLowerCase();

  let status: "completed" | "processing" | "pending";
  let note: string;
  if (lookup.found && paystackStatus === "success") {
    status = "completed";
    note = "Paystack confirms this transfer was paid (checked after a transfer error).";
  } else if (!lookup.found || ["failed", "reversed", "abandoned"].includes(paystackStatus)) {
    status = "pending";
    note = lookup.found
      ? `Paystack confirms this transfer did not go out (${paystackStatus}). Safe to approve again or reject.`
      : "Paystack has no transfer for this withdrawal. Safe to approve again or reject.";
  } else {
    status = "processing";
    note = `Paystack is still processing this transfer (${paystackStatus || "unknown"}). It will update when Paystack confirms.`;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query(
      `SELECT id, status, transfer_reference, admin_note FROM withdrawal_requests WHERE id = $1 FOR UPDATE`,
      [requestId],
    );
    if (!locked.rows[0] || !isMaybeSentWithdrawal(locked.rows[0])) {
      await client.query("ROLLBACK");
      return { changed: false, message: "This withdrawal was already updated." };
    }
    await client.query(
      `UPDATE withdrawal_requests
       SET status = $2::VARCHAR, admin_note = $3,
           paystack_transfer_id = COALESCE(paystack_transfer_id, $4),
           processed_at = CASE WHEN $2::TEXT = 'pending' THEN processed_at ELSE COALESCE(processed_at, CURRENT_TIMESTAMP) END
       WHERE id = $1`,
      [requestId, status, note, lookup.data?.id ? String(lookup.data.id) : null],
    );
    await client.query("COMMIT");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
  console.log(`🔎 Withdrawal #${requestId} checked after a transfer error: ${status} (${note})`);
  return { changed: true, message: note };
}

/**
 * POST /api/withdrawals/:requestId/sync (Admin only)
 * Manual "check with Paystack now" for a withdrawal stuck in processing.
 */
export async function syncWithdrawal(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database is not available" });
    }

    const authCheck = await verifyAdminAccess(req);
    if (!authCheck.success) {
      return res.status(401).json({
        success: false,
        error: authCheck.error || "Admin access required",
      });
    }

    const { requestId } = req.params;

    // A pending withdrawal whose transfer call errored: look it up by reference.
    const current = await query(
      `SELECT id, status, transfer_reference, admin_note FROM withdrawal_requests WHERE id = $1`,
      [requestId],
    );
    if (current.rows[0] && isMaybeSentWithdrawal(current.rows[0])) {
      const checked = await checkMaybeSentWithdrawal(requestId);
      const after = await query(
        `SELECT wr.*, u.first_name, u.last_name, u.phone, u.commission_balance
         FROM withdrawal_requests wr JOIN users u ON u.id = wr.agent_id WHERE wr.id = $1`,
        [requestId],
      );
      return res.json({ success: true, message: checked.message, data: after.rows[0], resolved: checked.changed ? 1 : 0 });
    }

    const result = await reconcileProcessingWithdrawals({
      requestId,
      limit: 1,
      minAgeMinutes: 0,
    });

    const fresh = await query(
      `SELECT wr.*, u.first_name, u.last_name, u.phone, u.commission_balance
       FROM withdrawal_requests wr
       JOIN users u ON u.id = wr.agent_id
       WHERE wr.id = $1`,
      [requestId],
    );

    if (fresh.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Withdrawal request not found" });
    }

    const row = fresh.rows[0];
    const message =
      result.resolved > 0
        ? `Checked with Paystack. This withdrawal is now ${row.status}.`
        : `Paystack still reports this transfer as ${
            result.findings[0]?.paystackStatus ?? "in progress"
          }, so nothing changed.`;

    return res.json({ success: true, message, data: row, resolved: result.resolved });
  } catch (error: any) {
    console.error("Error syncing withdrawal:", error);
    return res.status(500).json({
      success: false,
      error: error.message || "Failed to check this withdrawal with Paystack",
    });
  }
}





