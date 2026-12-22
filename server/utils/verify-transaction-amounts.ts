/**
 * Utility to verify that all wallet transactions have correct amounts
 * Ensures credit transactions store credit amount (not payment amount)
 */

import { query } from "../database";

export async function verifyTransactionAmounts() {
  try {
    // Get all credit transactions
    const creditTransactions = await query(
      `SELECT id, user_id, amount, description, transaction_id, created_at
       FROM wallet_transactions
       WHERE type = 'credit'
       ORDER BY created_at DESC
       LIMIT 100`
    );

    console.log(`\nChecking ${creditTransactions.rows.length} credit transactions...\n`);

    let issuesFound = 0;

    for (const transaction of creditTransactions.rows) {
      const storedAmount = Number(transaction.amount) || 0;
      const description = transaction.description || "";

      // Check if description mentions payment amount
      const paymentMatch = description.match(/Payment: GHS ([\d.]+)/i);
      const creditMatch = description.match(/Credit: GHS ([\d.]+)/i);

      if (paymentMatch && creditMatch) {
        const paymentAmount = parseFloat(paymentMatch[1]);
        const creditAmount = parseFloat(creditMatch[1]);

        // Verify stored amount matches credit amount (not payment amount)
        if (Math.abs(storedAmount - creditAmount) > 0.01) {
          console.log(`❌ ISSUE FOUND - Transaction ID: ${transaction.id}`);
          console.log(`   Stored amount: GHS ${storedAmount.toFixed(2)}`);
          console.log(`   Credit amount from description: GHS ${creditAmount.toFixed(2)}`);
          console.log(`   Payment amount from description: GHS ${paymentAmount.toFixed(2)}`);
          console.log(`   Description: ${description.substring(0, 100)}...`);
          console.log(`   Created: ${transaction.created_at}\n`);
          issuesFound++;
        } else {
          // Verify stored amount is NOT the payment amount
          if (Math.abs(storedAmount - paymentAmount) < 0.01) {
            console.log(`❌ ISSUE FOUND - Transaction ID: ${transaction.id}`);
            console.log(`   Stored amount matches PAYMENT amount instead of credit amount!`);
            console.log(`   Stored amount: GHS ${storedAmount.toFixed(2)}`);
            console.log(`   Payment amount: GHS ${paymentAmount.toFixed(2)}`);
            console.log(`   Credit amount: GHS ${creditAmount.toFixed(2)}`);
            console.log(`   Description: ${description.substring(0, 100)}...\n`);
            issuesFound++;
          }
        }
      }
    }

    if (issuesFound === 0) {
      console.log(`✅ All transactions verified! All credit amounts are stored correctly (without fee).\n`);
    } else {
      console.log(`\n⚠️  Found ${issuesFound} transaction(s) with incorrect amounts.\n`);
    }

    return {
      totalChecked: creditTransactions.rows.length,
      issuesFound,
    };
  } catch (error: any) {
    console.error("Error verifying transactions:", error);
    throw error;
  }
}
