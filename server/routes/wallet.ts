import { Request, Response } from "express";
import { checkAdminAuth } from "../utils/admin-auth";
import bcrypt from "bcryptjs";
import { query, pool, isDatabaseAvailable } from "../database";
import smsService from "../services/sms";
import { Router } from "express";
import { roundCurrency, validateAmount } from "../utils/wallet";
import { logWalletOperation } from "../utils/wallet-reconciliation";
const router = Router();

async function verifyAdminFromToken(
  req: Request,
): Promise<{ success: boolean; adminId?: string; error?: string }> {
  const check = await checkAdminAuth(req, { fresh: true });
  return check.ok === true
    ? { success: true, adminId: check.adminId }
    : { success: false, error: check.error };
}

// Get wallet balance and transactions
export async function getWallet(req: Request, res: Response) {
  const isVerboseLogging = process.env.DEBUG_VERBOSE_LOGS === "true";

  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { userId } = req.params;

    // Ownership: your wallet is yours; admins may view anyone's.
    const { checkSelfOrAdmin } = await import("../utils/admin-auth");
    const self = await checkSelfOrAdmin(req, userId);
    if (self.ok === false) {
      return res.status(self.status).json({ success: false, error: self.error });
    }

    if (!userId) {
      return res.status(400).json({
        success: false,
        error: "User ID is required",
      });
    }

    // Get user wallet info - handle potential missing columns gracefully
    let userResult;
    try {
      userResult = await query(
        "SELECT wallet_balance FROM users WHERE id = $1",
        [userId],
      );
    } catch (queryError: any) {
      console.error("Error querying user wallet:", queryError);
      // If query fails due to missing columns, try with just basic user check
      try {
        userResult = await query(
          "SELECT id FROM users WHERE id = $1",
          [userId],
        );
        // If user exists but columns don't, return default values
        if (userResult.rows.length > 0) {
          return res.json({
            success: true,
            data: {
              walletBalance: 0,
              availableBalance: 0,
              transactions: [],
            },
          });
        }
      } catch (fallbackError: any) {
        console.error("Error in fallback query:", fallbackError);
        throw queryError; // Re-throw original error
      }
    }

    if (!userResult || userResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }

    const user = userResult.rows[0];

    // Guardrail: previously auto-created a ledger rebuild entry here.
    // Incremental robustness: do NOT mint transactions on read path – reconciliation must be explicit via /admin/reconcile/:userId/apply
    // We only log an inconsistency for ops review, without writing.
    try {
      const walletBalance = Number(user.wallet_balance || 0);
      if (walletBalance > 0) {
        const countRes = await query(`SELECT COUNT(*) as c FROM wallet_transactions WHERE user_id = $1`, [userId]);
        const txCount = Number(countRes.rows[0]?.c || 0);
        if (txCount === 0 && walletBalance > 0) {
          console.warn(`⚠️ Ledger inconsistency detected for user ${userId}: wallet_balance GHS ${walletBalance.toFixed(2)} but zero ledger rows – run admin reconciliation to rebuild explicitly`);
        }
      }
    } catch (rebuildError: any) {
      console.warn("⚠️ Ledger consistency check failed in getWallet:", rebuildError.message);
    }

    // Get recent FUNDING-related transactions only (top-ups, Paystack, approvals/rejections)
    // This intentionally excludes data purchase debits and other internal movements
    // Optimized query with better indexing hints
    let transactions = [];
    try {
      const transactionsResult = await query(
        `SELECT id, type, amount, description, transaction_id, created_at
         FROM wallet_transactions
         WHERE user_id = $1
           AND (
             description ILIKE 'Top-up request (pending admin approval)%'
             OR description ILIKE 'Manual top-up%'
             OR description ILIKE 'Admin top-up%'
             OR description ILIKE 'Top-up rejected:%'
             OR description ILIKE 'Paystack top-up%'
             OR description ILIKE 'Paystack top-up failed:%'
           )
         ORDER BY created_at DESC
         LIMIT 20`,
        [userId],
      );
      transactions = transactionsResult.rows;
    } catch (transError: any) {
      // If table doesn't exist or query fails, log but continue with empty transactions
      console.warn("⚠️ Could not fetch wallet transactions:", transError.message);
      // Continue without transactions - wallet balance will still be returned
      // Don't throw - wallet balance is more important than transaction history
    }


    // CRITICAL: Always use the ACTUAL database value, ensure it's a number
    const walletBalance = Number(user.wallet_balance || 0);
    const availableBalance = walletBalance;

    if (isVerboseLogging) {
      console.log(
        `✅ Wallet API: Returning balance from database for user ${userId}: GHS ${walletBalance.toFixed(
          2,
        )}`,
      );
    }

    res.json({
      success: true,
      data: {
        walletBalance: walletBalance, // Always return database balance
        availableBalance: availableBalance,
        transactions: transactions,
      },
    });
  } catch (error: any) {
    console.error("Error fetching wallet:", error);
    console.error("Error details:", {
      message: error.message,
      stack: error.stack,
      userId: req.params.userId,
    });
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch wallet information",
    });
  }
}

// Submit top-up request
export async function submitTopUpRequest(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { userId } = req.params;
    const { amount, transactionId } = req.body;

    // Ownership: top-up requests are filed for your own wallet (admins exempt).
    const { checkSelfOrAdmin } = await import("../utils/admin-auth");
    const self = await checkSelfOrAdmin(req, userId);
    if (self.ok === false) {
      return res.status(self.status).json({ success: false, error: self.error });
    }

    // Validate required fields
    if (!amount || !transactionId) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: amount, transactionId",
      });
    }

    // amount is the desired credit amount (what user wants in wallet)
    const creditAmount = parseFloat(amount);
    const validation = validateAmount(creditAmount);
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        error: validation.error,
      });
    }

    // Check if transaction ID is already used (duplicate prevention).
    // Advisory lock keyed on the transaction id: two concurrent submits with the same
    // id previously both passed the pre-check (TOCTOU) and created two pending rows,
    // allowing a double credit from one payment. The lock serializes them; the in-tx
    // re-check below catches the loser. A partial unique index on transaction_id
    // (created in database.ts) is the final backstop.
    const dupClient = await pool.connect();
    let duplicate = false;
    let alreadyProcessed = false;
    try {
      await dupClient.query("BEGIN");
      await dupClient.query(
        "SELECT pg_advisory_xact_lock(hashtext($1)::bigint)",
        [`topup-tx:${transactionId}`],
      );
      const existing = await dupClient.query(
        `SELECT id, description FROM wallet_transactions WHERE transaction_id = $1 LIMIT 1`,
        [transactionId],
      );
      if (existing.rows.length > 0) {
        duplicate = true;
        // Same processed predicate as verifyTransactionNotProcessed, evaluated
        // on the in-lock row — no second connection, no TOCTOU gap.
        const desc = String(existing.rows[0].description || "").toLowerCase();
        alreadyProcessed =
          !desc.includes("pending") ||
          desc.includes("approved") ||
          desc.includes("success") ||
          desc.includes("completed");
      }
      if (!duplicate) {
        await dupClient.query(
          `INSERT INTO wallet_transactions (user_id, type, amount, description, transaction_id)
           VALUES ($1, 'credit', $2, 'Top-up request (pending admin approval)', $3)`,
          [userId, amount, transactionId],
        );
      }
      await dupClient.query("COMMIT");
    } catch (e) {
      try { await dupClient.query("ROLLBACK"); } catch {}
      throw e;
    } finally {
      dupClient.release();
    }

    if (duplicate) {
      if (alreadyProcessed) {
        return res.status(400).json({
          success: false,
          error: "Transaction ID has already been used and processed",
        });
      }
      // Transaction exists but not processed - could be retry
      return res.status(400).json({
        success: false,
        error: "Transaction ID already exists. Please wait for admin approval or contact support.",
      });
    }

    // Get user info
    const userResult = await query(
      "SELECT phone, first_name, last_name FROM users WHERE id = $1",
      [userId],
    );

    if (userResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }

    // NOTE: the pending row was already inserted inside the locked transaction
    // above — inserting again here would create a duplicate the admin could
    // approve twice (double credit).

    res.json({
      success: true,
      message:
        "Top-up request submitted successfully. Awaiting admin approval.",
    });
  } catch (error) {
    console.error("Error submitting top-up request:", error);
    res.status(500).json({
      success: false,
      error: "Failed to submit top-up request",
    });
  }
}

// Get pending top-up requests (admin only)
export async function getPendingTopUps(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const result = await query(
      `SELECT
         wt.id, wt.user_id, wt.amount, wt.transaction_id, wt.created_at,
         u.phone, u.first_name, u.last_name
       FROM wallet_transactions wt
       JOIN users u ON wt.user_id = u.id
       WHERE wt.description = 'Top-up request (pending admin approval)'
       ORDER BY wt.created_at DESC`,
    );

    res.json({
      success: true,
      data: result.rows,
    });
  } catch (error) {
    console.error("Error fetching pending top-ups:", error);
    res.status(500).json({
      success: false,
      error: "Failed to fetch pending top-ups",
    });
  }
}

// Approve top-up request (admin only)
export async function approveTopUp(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { transactionId } = req.params;
    const { verificationAmount, adminAmount, adminTransactionId } = req.body;

    // Pinned client: `query()` checks out/releases a pool connection per call, so a
    // BEGIN/COMMIT built from sequential `query()` calls is not really atomic — the
    // FOR UPDATE lock below needs to hold across every statement in this block, which
    // requires them all to run on the same connection (otherwise a double-click approve
    // could double-credit the wallet).
    const client = await pool.connect();

    try {
      await client.query("BEGIN");
      const transactionResult = await client.query(
        `SELECT wt.id, wt.user_id, wt.amount, wt.description, wt.status,
                u.phone, u.first_name, u.wallet_balance, u.overdraft_limit
         FROM wallet_transactions wt
         JOIN users u ON wt.user_id = u.id
         WHERE wt.id = $1 AND wt.description LIKE 'Top-up request (pending admin approval)%'
         FOR UPDATE`,
        [transactionId],
      );

      if (transactionResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({
          success: false,
          error: "Pending transaction not found",
        });
      }

      const transaction = transactionResult.rows[0];

      // Extract credit amount from stored transaction
      const creditAmount = Number(transaction.amount) || 0;
      // Manual top-ups: no fee - user pays exactly the credit amount
      const expectedPaymentAmount = roundCurrency(creditAmount);

      // Use adminAmount if provided (what admin verified was paid), fallback to verificationAmount
      const actualPaymentAmount = adminAmount !== undefined ? adminAmount : verificationAmount;

      // Verify payment amount matches expected (credit amount only - no fee for manual)
      if (actualPaymentAmount) {
        const paymentAmountNum = parseFloat(actualPaymentAmount);
        if (Math.abs(paymentAmountNum - expectedPaymentAmount) > 0.10) {
          await client.query("ROLLBACK");
          return res.status(400).json({
            success: false,
            error: `Payment amount mismatch. Expected GHS ${expectedPaymentAmount.toFixed(2)}, got GHS ${paymentAmountNum.toFixed(2)}`,
          });
        }
      }

      const currentBalance = Number(transaction.wallet_balance) || 0;
      const topUpAmount = roundCurrency(creditAmount);
      const newBalance = roundCurrency(currentBalance + topUpAmount);

      // Update user balance - ensure numeric values are properly converted
      await client.query("UPDATE users SET wallet_balance = $1 WHERE id = $2", [
        newBalance,
        transaction.user_id,
      ]);

      // Update transaction description with simple description
      const description = "Manual top-up";

      await client.query(
        "UPDATE wallet_transactions SET description = $1, amount = $2 WHERE id = $3",
        [
          description,
          topUpAmount, // Store the credited amount
          transactionId,
        ],
      );

      await client.query("COMMIT");

      // Send SMS confirmation (after commit — best-effort, don't hold the tx open for it)
      try {
        void smsService.sendWalletTopUpConfirmation(
          transaction.phone,
          topUpAmount,
          newBalance,
        );
      } catch (smsError) {
        console.error("SMS notification failed:", smsError);
        // Continue with approval even if SMS fails
      }

      console.log(`✅ Manual top-up approved - Credit: GHS ${topUpAmount.toFixed(2)}, Payment: GHS ${(Number(actualPaymentAmount) || expectedPaymentAmount).toFixed(2)}, Balance: GHS ${newBalance.toFixed(2)}`);

      res.json({
        success: true,
        message: "Top-up approved successfully",
        data: {
          creditAmount: topUpAmount,
          paymentAmount: actualPaymentAmount || expectedPaymentAmount,
          newBalance, // The balance just written in-transaction — no extra round trip
        },
      });
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  } catch (error: any) {
    console.error("Error approving top-up:", error);
    
    // Audit log for errors
    logWalletOperation("MANUAL_TOPUP_ERROR", req.params.transactionId, {
      error: error.message,
      stack: error.stack,
    });
    
    res.status(500).json({
      success: false,
      error: error.message || "Failed to approve top-up",
    });
  }
}

// Get total deposits (admin only)
export async function getTotalDeposits(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const result = await query(`
      SELECT
        COALESCE(SUM(amount), 0) as total_deposited,
        COUNT(*) as total_transactions
      FROM wallet_transactions
      WHERE type = 'credit'
      AND description LIKE '%approved%'
    `);

    res.json({
      success: true,
      data: {
        totalDeposited: Number(result.rows[0].total_deposited) || 0,
        totalTransactions: Number(result.rows[0].total_transactions) || 0,
      },
    });
  } catch (error) {
    console.error("Error fetching total deposits:", error);
    res.status(500).json({
      success: false,
      error: "Failed to fetch total deposits",
    });
  }
}

// Reject top-up request (admin only)
export async function rejectTopUp(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { transactionId } = req.params;
    const { reason = "Transaction verification failed" } = req.body;

    // Pinned client + FOR UPDATE: reject previously read and rewrote the row without
    // any lock, so a concurrent approveTopUp could credit the wallet and then have
    // this handler clobber the ledger entry on an already-credited top-up.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const transactionResult = await client.query(
        `SELECT wt.*, u.phone, u.first_name
         FROM wallet_transactions wt
         JOIN users u ON wt.user_id = u.id
         WHERE wt.id = $1
         FOR UPDATE OF wt`,
        [transactionId],
      );

      if (transactionResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({
          success: false,
          error: "Pending transaction not found",
        });
      }

      const transaction = transactionResult.rows[0];

      // Guard: only a still-pending top-up can be rejected. If it was already
      // approved (credited) or previously rejected, refuse instead of mutating.
      if (transaction.description !== "Top-up request (pending admin approval)") {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error: `Top-up is no longer pending (current state: "${transaction.description}"). Cannot reject.`,
        });
      }

      // Update transaction to rejected
      await client.query(
        "UPDATE wallet_transactions SET description = $1 WHERE id = $2",
        [`Top-up rejected: ${reason}`, transactionId],
      );

      await client.query("COMMIT");

      res.json({
        success: true,
        message: "Top-up request rejected",
      });
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("Error rejecting top-up:", error);
    res.status(500).json({
      success: false,
      error: "Failed to reject top-up",
    });
  }
}

// Deduct from wallet (internal use for orders) – atomic, race-free
export async function deductWallet(
  userId: string,
  amount: number,
  description: string,
  orderId?: string,
): Promise<{ success: boolean; newBalance?: number; error?: string }> {
  try {
    if (!isDatabaseAvailable()) {
      return { success: false, error: "Database is not available" };
    }
    if (!amount || amount <= 0) return { success: false, error: "Invalid amount" };

    // Pinned client: `query()` checks out/releases a pool connection per call, so the
    // FOR UPDATE lock below needs a single connection held across every statement.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const locked = await client.query(`SELECT wallet_balance FROM users WHERE id = $1 FOR UPDATE`, [userId]);
      if (locked.rows.length === 0) {
        await client.query("ROLLBACK");
        return { success: false, error: "User not found" };
      }
      const current = Number(locked.rows[0].wallet_balance || 0);
      if (current < amount) {
        await client.query("ROLLBACK");
        return { success: false, error: "Insufficient balance" };
      }
      const updateRes = await client.query(
        `UPDATE users SET wallet_balance = wallet_balance - $1 WHERE id = $2 AND wallet_balance >= $1 RETURNING wallet_balance`,
        [amount, userId],
      );
      if (updateRes.rows.length === 0) {
        await client.query("ROLLBACK");
        return { success: false, error: "Insufficient balance (concurrent)" };
      }
      const newBalance = Number(updateRes.rows[0].wallet_balance || 0);
      await client.query(
        `INSERT INTO wallet_transactions (user_id, type, amount, description, order_id)
         VALUES ($1, 'debit', $2, $3, $4)`,
        [userId, amount, description, orderId],
      );
      await client.query("COMMIT");
      logWalletOperation("WALLET_DEDUCTION", userId, {
        amount,
        description,
        previousBalance: current,
        newBalance,
        orderId,
      });
      return { success: true, newBalance };
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  } catch (error: any) {
    console.error("Error deducting from wallet:", error);
    
    // Audit log for errors
    logWalletOperation("WALLET_DEDUCTION_ERROR", userId, {
      amount,
      description,
      error: error.message,
    });
    
    return { success: false, error: error.message || "Failed to deduct from wallet" };
  }
}

/**
 * Admin directly credits a user's wallet (no pending approval flow).
 * POST /api/wallet/admin/topup/:userId
 * Body: { amount, adminPassword, note? }
 */
export async function adminTopUpUser(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { userId: targetUserId } = req.params;
    const { amount, adminPassword, note, clientRequestId } = req.body;

    const auth = await verifyAdminFromToken(req);
    if (!auth.success || !auth.adminId) {
      return res.status(auth.error === "Admin access required" ? 403 : 401).json({
        success: false,
        error: auth.error || "Authentication failed",
      });
    }

    const adminPwd =
      typeof adminPassword === "string" ? adminPassword.trim() : "";
    if (!adminPwd) {
      return res.status(400).json({
        success: false,
        error: "Admin password is required",
      });
    }

    const adminResult = await query(
      "SELECT password_hash FROM users WHERE id = $1",
      [auth.adminId],
    );
    if (
      adminResult.rows.length === 0 ||
      !(await bcrypt.compare(adminPwd, adminResult.rows[0].password_hash))
    ) {
      return res.status(401).json({
        success: false,
        error: "Incorrect admin password",
      });
    }

    const creditAmount = roundCurrency(Number(amount));
    if (!creditAmount || creditAmount <= 0) {
      return res.status(400).json({
        success: false,
        error: "Amount must be greater than 0",
      });
    }
    if (creditAmount > 50000) {
      return res.status(400).json({
        success: false,
        error: "Maximum admin top-up is GHS 50,000",
      });
    }

    const noteText =
      typeof note === "string" && note.trim() ? note.trim().slice(0, 200) : null;

    // Idempotency: a slow response used to invite "try again" retries that
    // credited twice (two ADMIN_TOPUP_<Date.now()> rows in the same minute).
    // When the client sends a per-intent clientRequestId we serialize on it,
    // replay the original result for duplicates, and store it as the
    // transaction_id so the unique index is a final backstop.
    const requestKey =
      typeof clientRequestId === "string" && clientRequestId.trim()
        ? clientRequestId.trim().slice(0, 100)
        : null;

    // Pinned client: `query()` checks out/releases a pool connection per call, so a
    // BEGIN/COMMIT built from sequential `query()` calls is not really atomic — the
    // FOR UPDATE lock below needs to hold across every statement in this block.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      if (requestKey) {
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [
          `admintopup:${requestKey}`,
        ]);
        const replay = await client.query(
          `SELECT wt.amount, u.wallet_balance
           FROM wallet_transactions wt
           JOIN users u ON wt.user_id = u.id
           WHERE wt.transaction_id = $1 AND wt.user_id = $2
           LIMIT 1`,
          [requestKey, targetUserId],
        );
        if (replay.rows.length > 0) {
          await client.query("ROLLBACK");
          return res.json({
            success: true,
            message: "Wallet already topped up for this request (duplicate ignored)",
            data: {
              userId: targetUserId,
              creditAmount: Number(replay.rows[0].amount || 0),
              newBalance: Number(replay.rows[0].wallet_balance || 0),
              duplicate: true,
            },
          });
        }
      }

      const userResult = await client.query(
        `SELECT id, phone, first_name, wallet_balance
         FROM users WHERE id = $1 FOR UPDATE`,
        [targetUserId],
      );

      if (userResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({
          success: false,
          error: "User not found",
        });
      }

      const user = userResult.rows[0];
      const currentBalance = Number(user.wallet_balance || 0);
      const newBalance = roundCurrency(currentBalance + creditAmount);

      await client.query("UPDATE users SET wallet_balance = $1 WHERE id = $2", [
        newBalance,
        targetUserId,
      ]);

      const txId = requestKey || `ADMIN_TOPUP_${targetUserId}_${Date.now()}`;
      const description = noteText
        ? `Admin top-up: ${noteText}`
        : "Admin top-up";

      await client.query(
        `INSERT INTO wallet_transactions
          (user_id, type, amount, description, transaction_id, status, metadata)
         VALUES ($1, 'credit', $2, $3, $4, 'completed', $5)`,
        [
          targetUserId,
          creditAmount,
          description,
          txId,
          JSON.stringify({
            kind: "admin_topup",
            admin_id: auth.adminId,
            note: noteText,
          }),
        ],
      );

      await client.query("COMMIT");

      try {
        void smsService.sendWalletTopUpConfirmation(
          user.phone,
          creditAmount,
          newBalance,
        );
      } catch (smsError) {
        console.error("SMS notification failed:", smsError);
      }

      logWalletOperation("ADMIN_TOPUP", targetUserId, {
        adminId: auth.adminId,
        creditAmount,
        previousBalance: currentBalance,
        newBalance,
        note: noteText,
      });

      return res.json({
        success: true,
        message: "Wallet topped up successfully",
        data: {
          userId: targetUserId,
          creditAmount,
          previousBalance: currentBalance,
          newBalance,
        },
      });
    } catch (innerError: any) {
      try { await client.query("ROLLBACK"); } catch {}
      // Unique-index backstop: a concurrent same-key insert won the race.
      // Replay its result instead of failing — the wallet was credited once.
      if (innerError?.code === "23505" && requestKey) {
        try {
          const replay = await query(
            `SELECT wt.amount, u.wallet_balance
             FROM wallet_transactions wt
             JOIN users u ON wt.user_id = u.id
             WHERE wt.transaction_id = $1 AND wt.user_id = $2
             LIMIT 1`,
            [requestKey, targetUserId],
          );
          if (replay.rows.length > 0) {
            return res.json({
              success: true,
              message: "Wallet already topped up for this request (duplicate ignored)",
              data: {
                userId: targetUserId,
                creditAmount: Number(replay.rows[0].amount || 0),
                newBalance: Number(replay.rows[0].wallet_balance || 0),
                duplicate: true,
              },
            });
          }
        } catch {}
      }
      throw innerError;
    } finally {
      client.release();
    }
  } catch (error: any) {
    console.error("Error in admin top-up:", error);
    return res.status(500).json({
      success: false,
      error: error.message || "Failed to top up wallet",
    });
  }
}

// Get wallet transactions (admin only).
// ?type=credit (default, preserves old behaviour) | debit | all
// Note: This is exported as a function and registered in server/index.ts
export async function getAllWalletTransactions(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database is not available" });
    }

    const typeParam = String(req.query.type || "credit").toLowerCase();
    const typeFilter =
      typeParam === "debit"
        ? `AND wt.type = 'debit'`
        : typeParam === "all"
          ? ``
          : `AND wt.type = 'credit'`;

    const result = await query(
      `SELECT
         wt.id,
         wt.user_id,
         wt.amount,
         wt.transaction_id,
         wt.created_at,
         wt.description,
         wt.status,
         wt.type,
         u.phone,
         u.first_name,
         u.last_name
       FROM wallet_transactions wt
       JOIN users u ON wt.user_id = u.id
       WHERE 1 = 1 ${typeFilter}
       ORDER BY wt.created_at DESC
       LIMIT 100`,
    );

    res.json({ success: true, data: result.rows });
  } catch (error) {
    console.error("Error fetching all top-ups:", error);
    res.status(500).json({ success: false, error: "Failed to fetch all top-ups" });
  }
}


