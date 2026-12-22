/**
 * Utility to fix Paystack transactions that were incorrectly marked as failed
 * due to amount mismatch (comparing payment amount with credit amount)
 * 
 * Run this script to credit wallets for transactions where payment was successful
 * but verification failed due to the old comparison logic
 */

import { query, pool } from "../database";
import { roundCurrency, calculatePaymentAmount, calculateFeeAmount } from "./wallet";
import { pesewasToGHS } from "../services/paystack";
import { verifyTransaction } from "../services/paystack";

export async function fixFailedPaystackTransactions() {
  try {
    // Find transactions marked as failed due to amount mismatch
    const failedTransactions = await query(
      `SELECT id, user_id, amount, transaction_id, description, created_at
       FROM wallet_transactions
       WHERE description LIKE 'Paystack top-up failed: Amount mismatch%'
          OR description LIKE 'Paystack top-up failed: Payment amount mismatch%'
          OR description LIKE 'Paystack top-up failed (webhook): Payment amount mismatch%'
       ORDER BY created_at DESC`
    );

    console.log(`Found ${failedTransactions.rows.length} failed transactions to check`);

    for (const transaction of failedTransactions.rows) {
      const creditAmount = Number(transaction.amount) || 0;
      const expectedPaymentAmount = roundCurrency(calculatePaymentAmount(creditAmount));
      const reference = transaction.transaction_id;

      console.log(`\nChecking transaction ${reference}:`);
      console.log(`  Credit amount: GHS ${creditAmount.toFixed(2)}`);
      console.log(`  Expected payment: GHS ${expectedPaymentAmount.toFixed(2)}`);

      // Verify with Paystack
      const verification = await verifyTransaction(reference);

      if (!verification.status) {
        console.log(`  ❌ Paystack verification failed: ${verification.message}`);
        continue;
      }

      const transactionData = verification.data;

      if (transactionData.status !== "success") {
        console.log(`  ❌ Transaction status: ${transactionData.status}`);
        continue;
      }

      const paymentAmountReceived = pesewasToGHS(transactionData.amount);
      console.log(`  Payment received: GHS ${paymentAmountReceived.toFixed(2)}`);

      // Check if payment matches expected
      if (Math.abs(paymentAmountReceived - expectedPaymentAmount) > 0.10) {
        console.log(`  ⚠️  Payment amount doesn't match expected. Skipping.`);
        continue;
      }

      // Transaction is valid - credit the wallet
      console.log(`  ✅ Transaction is valid. Crediting wallet...`);

      // One real transaction on one connection (the shared query() helper may
      // use a different connection per call, so BEGIN/COMMIT there did nothing).
      const client = await pool.connect();
      try {
        await client.query("BEGIN");

        // Claim the row first: only the run that flips it from this exact
        // failed description credits the wallet. A second run, or the webhook,
        // finds nothing to claim.
        const claimed = await client.query(
          `UPDATE wallet_transactions
           SET description = 'Paystack top-up', amount = $2, status = 'completed'
           WHERE id = $1 AND description = $3
           RETURNING id`,
          [transaction.id, creditAmount, transaction.description]
        );
        if (claimed.rows.length === 0) {
          await client.query("ROLLBACK");
          console.log(`  Already handled by someone else. Skipping.`);
          continue;
        }

        // Add to the balance in the database, never write back a total.
        const credited = await client.query(
          `UPDATE users SET wallet_balance = COALESCE(wallet_balance, 0) + $1 WHERE id = $2 RETURNING wallet_balance`,
          [creditAmount, transaction.user_id]
        );
        if (credited.rows.length === 0) {
          await client.query("ROLLBACK");
          console.log(`  User not found`);
          continue;
        }

        await client.query("COMMIT");
        const newBalance = Number(credited.rows[0].wallet_balance || 0);
        console.log(`  Wallet credited. New balance: GHS ${newBalance.toFixed(2)}`);
      } catch (error: any) {
        try { await client.query("ROLLBACK"); } catch {}
        console.error(`  Error crediting wallet: ${error.message}`);
      } finally {
        client.release();
      }
    }

    console.log(`\n✅ Finished processing failed transactions`);
  } catch (error: any) {
    console.error("Error fixing failed transactions:", error);
    throw error;
  }
}

// Note: This utility is meant to be called via the API endpoint
// or run directly with: node --loader ts-node/esm server/utils/fix-failed-paystack-transactions.ts
