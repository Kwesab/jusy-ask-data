/**
 * Wallet reconciliation and verification utilities
 * Ensures wallet balances are accurate and trustworthy
 */

import { query } from "../database";
import { roundCurrency } from "./wallet";

export interface BalanceReconciliationResult {
  userId: string;
  calculatedBalance: number;
  databaseBalance: number;
  difference: number;
  isBalanced: boolean;
  transactions: {
    id: string | number;
    type: string;
    amount: number;
    description: string;
    created_at: string;
  }[];
}

function shouldCountForBalance(transaction: {
  type: string;
  description?: string | null;
  status?: string | null;
}): boolean {
  if (transaction.type !== "credit") {
    return true;
  }

  const description = String(transaction.description || "").toLowerCase();
  const status = String(transaction.status || "").toLowerCase();

  // Never treat failed/pending Paystack top-ups as spendable money.
  if (status === "pending" || status === "failed") {
    return false;
  }
  if (description.includes("paystack top-up failed:")) {
    return false;
  }
  if (description.includes("paystack top-up (pending)")) {
    return false;
  }

  return true;
}

/**
 * Reconcile user's wallet balance by calculating from transactions
 * @param userId - User ID to reconcile
 * @returns Reconciliation result with calculated vs database balance
 */
export async function reconcileUserBalance(
  userId: string
): Promise<BalanceReconciliationResult> {
  // Get all transactions for user
  const transactionsResult = await query(
    `SELECT id, type, amount, description, status, created_at
     FROM wallet_transactions
     WHERE user_id = $1
     ORDER BY created_at ASC`,
    [userId]
  );

  const transactions = transactionsResult.rows;

  // Calculate balance from transactions
  let calculatedBalance = 0;
  for (const transaction of transactions) {
    const amount = Number(transaction.amount) || 0;
    if (!shouldCountForBalance(transaction)) {
      continue;
    }
    if (transaction.type === "credit") {
      calculatedBalance += amount;
    } else if (transaction.type === "debit") {
      calculatedBalance -= amount;
    }
  }

  calculatedBalance = roundCurrency(calculatedBalance);

  // Get database balance
  const userResult = await query(
    "SELECT wallet_balance FROM users WHERE id = $1",
    [userId]
  );

  const databaseBalance =
    userResult.rows.length > 0
      ? roundCurrency(Number(userResult.rows[0].wallet_balance || 0))
      : 0;

  const difference = roundCurrency(calculatedBalance - databaseBalance);
  const isBalanced = Math.abs(difference) < 0.01; // Allow 0.01 rounding difference

  return {
    userId,
    calculatedBalance,
    databaseBalance,
    difference,
    isBalanced,
    transactions,
  };
}

/**
 * Check for duplicate transactions
 * @param transactionId - External transaction ID to check
 * @returns True if duplicate exists
 */
export async function checkDuplicateTransaction(
  transactionId: string
): Promise<boolean> {
  const result = await query(
    `SELECT id FROM wallet_transactions WHERE transaction_id = $1`,
    [transactionId]
  );

  return result.rows.length > 0;
}

/**
 * Verify transaction hasn't been processed already
 * @param transactionId - Transaction ID to check
 * @returns Object with status and existing transaction if found
 */
export async function verifyTransactionNotProcessed(
  transactionId: string
): Promise<{
  isProcessed: boolean;
  existingTransaction?: any;
  error?: string;
}> {
  const result = await query(
    `SELECT id, user_id, description, amount, created_at
     FROM wallet_transactions
     WHERE transaction_id = $1`,
    [transactionId]
  );

  if (result.rows.length === 0) {
    return { isProcessed: false };
  }

  const transaction = result.rows[0];
  const description = (transaction.description || "").toLowerCase();

  // Check if transaction is already approved/completed (or no longer pending)
  // Paystack top-up: when credited we set description to "Paystack top-up" (no "pending")
  const isProcessed =
    !description.includes("pending") ||
    description.includes("approved") ||
    description.includes("success") ||
    description.includes("completed");

  return {
    isProcessed,
    // Always hand the row back so callers never re-query the same predicate.
    existingTransaction: transaction,
    error: isProcessed
      ? "Transaction has already been processed"
      : undefined,
  };
}

/**
 * Audit log for wallet operations
 */
export function logWalletOperation(
  operation: string,
  userId: string,
  details: Record<string, any>
): void {
  const timestamp = new Date().toISOString();
  console.log(`[WALLET AUDIT] ${timestamp}`, {
    operation,
    userId,
    ...details,
  });
}

/**
 * Get wallet statistics for a user
 */
export async function getWalletStatistics(userId: string): Promise<{
  totalCredits: number;
  totalDebits: number;
  transactionCount: number;
  averageTransactionAmount: number;
}> {
  const result = await query(
    `SELECT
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
           ELSE 0
         END
       ) as total_credits,
       SUM(CASE WHEN type = 'debit' THEN amount ELSE 0 END) as total_debits,
       COUNT(*) as transaction_count
     FROM wallet_transactions
     WHERE user_id = $1`,
    [userId]
  );

  const row = result.rows[0] || {};
  const totalCredits = roundCurrency(Number(row.total_credits || 0));
  const totalDebits = roundCurrency(Number(row.total_debits || 0));
  const transactionCount = Number(row.transaction_count || 0);
  const averageTransactionAmount =
    transactionCount > 0
      ? roundCurrency((totalCredits + totalDebits) / transactionCount)
      : 0;

  return {
    totalCredits,
    totalDebits,
    transactionCount,
    averageTransactionAmount,
  };
}
