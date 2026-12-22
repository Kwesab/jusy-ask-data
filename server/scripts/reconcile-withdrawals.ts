/**
 * Heal withdrawals that are stuck in `processing`.
 *
 * A withdrawal is marked `processing` when the admin approves it and Paystack
 * accepts the transfer. Paystack's webhook is supposed to finish it off; when that
 * webhook never arrives the request stays open forever, which blocks the agent
 * from requesting another withdrawal. This asks Paystack directly and settles it.
 *
 * Dry run (writes nothing):
 *   npx tsx server/scripts/reconcile-withdrawals.ts
 * Apply the fixes:
 *   npx tsx server/scripts/reconcile-withdrawals.ts --apply
 */

import dotenv from "dotenv";
dotenv.config();

import { initializeDatabaseAsync } from "../database";
import { reconcileProcessingWithdrawals } from "../routes/withdrawals";

const apply = process.argv.includes("--apply");

await initializeDatabaseAsync();

console.log(
  `\n${apply ? "APPLYING" : "DRY RUN"} — checking every withdrawal stuck in processing…\n`,
);

const result = await reconcileProcessingWithdrawals({
  limit: 100,
  minAgeMinutes: 0,
  dryRun: !apply,
});

console.log(`Checked ${result.checked} withdrawal(s):`);
for (const finding of result.findings) {
  console.log(
    `   #${finding.id}  GHS ${finding.amount}  paystack=${finding.paystackStatus}  → ${finding.action}`,
  );
}
if (result.findings.length === 0) console.log("   (nothing stuck — all good)");

console.log(
  apply
    ? `\n✅ Settled ${result.resolved} withdrawal(s).`
    : `\n${result.resolved} withdrawal(s) would be settled. Re-run with --apply to write the changes.`,
);

process.exit(0);
