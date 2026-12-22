/**
 * Wallet reconciliation endpoints (admin only)
 * For verifying wallet balances and detecting discrepancies
 */

import { Request, Response } from "express";
import { pool, query, isDatabaseAvailable } from "../database";
import {
  reconcileUserBalance,
  getWalletStatistics,
  logWalletOperation,
} from "../utils/wallet-reconciliation";
import { verifyTransactionAmounts } from "../utils/verify-transaction-amounts";

/**
 * Reconcile a specific user's wallet balance
 * GET /api/wallet/admin/reconcile/:userId
 */
export async function reconcileUserWallet(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { userId } = req.params;

    if (!userId) {
      return res.status(400).json({
        success: false,
        error: "User ID is required",
      });
    }

    const reconciliation = await reconcileUserBalance(userId);

    logWalletOperation("RECONCILE_BALANCE", userId, {
      calculatedBalance: reconciliation.calculatedBalance,
      databaseBalance: reconciliation.databaseBalance,
      difference: reconciliation.difference,
      isBalanced: reconciliation.isBalanced,
    });

    res.json({
      success: true,
      data: reconciliation,
    });
  } catch (error: any) {
    console.error("Error reconciling wallet:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to reconcile wallet",
    });
  }
}

/**
 * Get wallet statistics for a user
 * GET /api/wallet/admin/statistics/:userId
 */
export async function getUserWalletStatistics(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { userId } = req.params;

    if (!userId) {
      return res.status(400).json({
        success: false,
        error: "User ID is required",
      });
    }

    const statistics = await getWalletStatistics(userId);

    res.json({
      success: true,
      data: statistics,
    });
  } catch (error: any) {
    console.error("Error fetching wallet statistics:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch wallet statistics",
    });
  }
}

/**
 * Verify all transaction amounts are correct
 * GET /api/wallet/admin/verify-amounts
 */
export async function verifyAllTransactionAmounts(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const result = await verifyTransactionAmounts();

    res.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error("Error verifying transaction amounts:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to verify transaction amounts",
    });
  }
}

/**
 * Inspect wallet consistency by phone number
 * GET /api/wallet/admin/inspect-by-phone/:phone
 */
export async function inspectWalletByPhone(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { phone } = req.params;
    if (!phone) {
      return res.status(400).json({
        success: false,
        error: "Phone is required",
      });
    }

    const normalizedPhone = String(phone).replace(/\s+/g, "");
    const altPhone =
      normalizedPhone.startsWith("0") && normalizedPhone.length >= 10
        ? `233${normalizedPhone.slice(1)}`
        : normalizedPhone.startsWith("233") && normalizedPhone.length >= 12
          ? `0${normalizedPhone.slice(3)}`
          : null;

    const phonesToCheck = altPhone
      ? Array.from(new Set([normalizedPhone, altPhone]))
      : [normalizedPhone];

    const usersResult = await query(
      `SELECT id, phone, first_name, last_name, role, wallet_balance, created_at
       FROM users
       WHERE phone = ANY($1::text[])
       ORDER BY created_at DESC`,
      [phonesToCheck],
    );

    const users = usersResult.rows || [];

    const inspected = await Promise.all(
      users.map(async (u: any) => {
        const ledgerResult = await query(
          `SELECT COALESCE(
             SUM(
               CASE
                 WHEN type = 'credit'
                  AND NOT (
                    COALESCE(status, '') = 'pending'
                    OR COALESCE(status, '') = 'failed'
                    OR description ILIKE 'Paystack top-up failed:%'
                    OR description ILIKE 'Paystack top-up (pending)%'
                  )
                 THEN amount
                 WHEN type = 'debit' THEN -amount
                 ELSE 0
               END
             ),
             0
           ) as ledger_balance
           FROM wallet_transactions
           WHERE user_id = $1`,
          [u.id],
        );

        const ledgerBalance = Number(ledgerResult.rows?.[0]?.ledger_balance || 0);
        const databaseBalance = Number(u.wallet_balance || 0);
        const delta = databaseBalance - ledgerBalance;

        return {
          userId: u.id,
          phone: u.phone,
          firstName: u.first_name || "",
          lastName: u.last_name || "",
          role: u.role || "customer",
          createdAt: u.created_at,
          databaseBalance,
          ledgerBalance,
          delta,
          isBalanced: Math.abs(delta) <= 0.01,
        };
      }),
    );

    return res.json({
      success: true,
      data: {
        requestedPhone: normalizedPhone,
        checkedPhones: phonesToCheck,
        matches: inspected,
      },
    });
  } catch (error: any) {
    console.error("Error inspecting wallet by phone:", error);
    return res.status(500).json({
      success: false,
      error: error.message || "Failed to inspect wallet by phone",
    });
  }
}

/**
 * Apply wallet reconciliation by writing a correction ledger entry.
 * POST /api/wallet/admin/reconcile/:userId/apply
 */
export async function applyWalletReconciliation(req: Request, res: Response) {
  const round = (value: number) => Number((value || 0).toFixed(2));

  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { userId } = req.params;
    if (!userId) {
      return res.status(400).json({
        success: false,
        error: "User ID is required",
      });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      // Lock user row to avoid concurrent balance updates during reconciliation
      const userResult = await client.query(
        "SELECT wallet_balance FROM users WHERE id = $1 FOR UPDATE",
        [userId],
      );

      if (userResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({
          success: false,
          error: "User not found",
        });
      }

      const databaseBalance = round(Number(userResult.rows[0].wallet_balance || 0));

      // Recalculate ledger inside the same request (never trust frontend numbers)
      const ledgerResult = await client.query(
        `SELECT COALESCE(
            SUM(
              CASE
                WHEN type = 'credit'
                 AND NOT (
                   COALESCE(status, '') = 'pending'
                   OR COALESCE(status, '') = 'failed'
                   OR description ILIKE 'Paystack top-up failed:%'
                   OR description ILIKE 'Paystack top-up (pending)%'
                 )
                THEN amount
                WHEN type = 'debit' THEN -amount
                ELSE 0
              END
            ),
            0
          ) as ledger_balance
         FROM wallet_transactions
         WHERE user_id = $1`,
        [userId],
      );

      const calculatedBalance = round(
        Number(ledgerResult.rows[0]?.ledger_balance || 0),
      );

      // Amount needed to align database balance to trusted (filtered) ledger
      const adjustment = round(calculatedBalance - databaseBalance);

      // SAFETY: refuse to apply a downward reconciliation.
      //
      // Reconciling DOWN (calculatedBalance < databaseBalance) means we'd be telling
      // the user "you have less money than your wallet says". This is almost always
      // wrong: the wallet_transactions ledger is missing legitimate credits (older
      // refunds/top-ups/commissions written via direct UPDATE without a matching tx
      // row), not that the user's wallet was over-credited.
      //
      // Applying a downward reconciliation in that case silently destroys real
      // customer money. Block it and require the admin to manually backfill the
      // missing credit transactions instead.
      if (adjustment < -0.01) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          success: false,
          error:
            "Refused to reduce wallet_balance. The ledger is LOWER than the database " +
            "balance, which means wallet_transactions is missing legitimate credit rows " +
            "(top-ups, refunds, or commissions written via direct UPDATE). Reconciling " +
            "down would destroy real customer funds. Investigate and backfill the missing " +
            "credit rows before reconciling.",
          data: {
            userId,
            databaseBalance,
            calculatedBalance,
            difference: round(calculatedBalance - databaseBalance),
            isBalanced: false,
          },
        });
      }

      let correctionTransactionId: string | null = null;
      if (Math.abs(adjustment) > 0.01) {
        correctionTransactionId = `RECON_NOTE_${userId}_${Date.now()}`;
        // Write a zero-amount audit note row instead of a monetary mutation.
        await client.query(
          `INSERT INTO wallet_transactions
            (user_id, type, amount, description, transaction_id, status)
           VALUES ($1, 'credit', 0, $2, $3, 'completed')`,
          [
            userId,
            `System Reconciliation Note: users.wallet_balance adjusted from GHS ${databaseBalance.toFixed(
              2,
            )} to trusted ledger GHS ${calculatedBalance.toFixed(2)} (invalid Paystack pending/failed credits excluded)`,
            correctionTransactionId,
          ],
        );
      }

      // Final sync: set users.wallet_balance to match corrected ledger target
      await client.query(
        "UPDATE users SET wallet_balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2",
        [calculatedBalance, userId],
      );

      await client.query("COMMIT");

      // Honest re-read: report the ACTUAL stored balance after commit,
      // not a tautological self-comparison.
      const verifyResult = await query("SELECT wallet_balance FROM users WHERE id = $1", [
        userId,
      ]);
      const finalDatabaseBalance = round(Number(verifyResult.rows[0]?.wallet_balance));
      const finalDifference = round(finalDatabaseBalance - calculatedBalance);
      const finalIsBalanced = Math.abs(finalDifference) <= 0.01;

      logWalletOperation("APPLY_RECONCILE_BALANCE", userId, {
        calculatedBalance,
        databaseBalance,
        adjustment,
        correctionTransactionId,
        finalDatabaseBalance,
        finalDifference,
        finalIsBalanced,
      });

      return res.json({
        success: true,
        data: {
          userId,
          before: {
            calculatedBalance,
            databaseBalance,
            difference: round(calculatedBalance - databaseBalance),
          },
          applied: {
            adjustment,
            correctionTransactionId,
          },
          after: {
            calculatedBalance,
            databaseBalance: finalDatabaseBalance,
            difference: finalDifference,
            isBalanced: finalIsBalanced,
          },
        },
      });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } catch (error: any) {
    console.error("Error applying wallet reconciliation:", error);
    return res.status(500).json({
      success: false,
      error: error.message || "Failed to apply wallet reconciliation",
    });
  }
}
