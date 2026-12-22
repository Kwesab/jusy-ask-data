import { pool } from "../database";

/**
 * Refunding a rejected certificate or passport application.
 *
 * Policy (owner's call): only ACCOUNT-HOLDER fees move automatically — the
 * applicant paid from their wallet, so the fee goes back as wallet credit and
 * the money never leaves the business.
 *
 * GUESTS paid by card and have no wallet to credit. Their rejection is a pure
 * status change: no money is moved. The admin is told how much was paid by
 * card and the Paystack reference (which is the same reference we initialised
 * the transaction with) so a manual refund from the Paystack dashboard is one
 * search away. Deciding to send that money back is the admin's, not code's.
 *
 * The wallet credit claims the amount first (amount_charged -> 0) so a
 * repeated reject can never pay twice; if the claim fails or the credit is
 * interrupted, the claim rolls back with it and the admin can retry.
 */

export type RefundOutcome =
  | {
      ok: true;
      amount: number;
      via: "wallet" | "none";
      /** Present when a guest paid by card — for manual refund in Paystack. */
      cardPayment?: { reference: string; amount: number };
    }
  | { ok: false; amount: 0; error: string };

export interface RefundOptions {
  applicationId: string;
  /** The applications table the row lives in. */
  table: "certificate_applications" | "passport_applications";
  /** NULL for guest applicants. */
  userId: string | null;
  amountCharged: number;
  /** Application reference, used in the wallet transaction description. */
  reference: string;
  kind: "certificate" | "passport";
}

export async function refundRejectedApplication(
  options: RefundOptions,
): Promise<RefundOutcome> {
  const { applicationId, table, userId, amountCharged, reference, kind } = options;
  const amount = Number(amountCharged || 0);
  if (amount <= 0) {
    return { ok: true, amount: 0, via: "none" };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    if (!userId) {
      // Guest: no automatic refund. Surface the card payment so the admin
      // can refund manually from the Paystack dashboard if they choose.
      const payment = await client.query(
        `SELECT reference, amount FROM document_payments
         WHERE application_id = $1::UUID AND status = 'completed'
         ORDER BY created_at DESC LIMIT 1`,
        [applicationId],
      );
      const cardPayment = payment.rows[0]
        ? {
            reference: String(payment.rows[0].reference),
            amount: Number(payment.rows[0].amount),
          }
        : undefined;
      await client.query("COMMIT");
      return { ok: true, amount: 0, via: "none", cardPayment };
    }

    // Claim the refund so a repeated reject cannot double-pay.
    const claimed = await client.query(
      `UPDATE ${table} SET amount_charged = 0, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1::UUID AND amount_charged = $2::DECIMAL RETURNING amount_charged`,
      [applicationId, amountCharged],
    );
    if (claimed.rows.length === 0) {
      await client.query("COMMIT");
      return { ok: true, amount: 0, via: "none" };
    }

    await client.query(
      `UPDATE users SET wallet_balance = wallet_balance + $1 WHERE id = $2`,
      [amount, userId],
    );
    await client.query(
      `INSERT INTO wallet_transactions (user_id, type, amount, description, metadata)
       VALUES ($1,'credit',$2,$3,$4)`,
      [
        userId,
        amount,
        `Refund: ${kind} application ${reference} rejected`,
        { kind: `${kind}_refund`, reference },
      ],
    );
    await client.query("COMMIT");
    return { ok: true, amount, via: "wallet" };
  } catch (error: any) {
    try {
      await client.query("ROLLBACK");
    } catch {}
    return {
      ok: false,
      amount: 0,
      error: error?.message || "The wallet refund could not be completed.",
    };
  } finally {
    client.release();
  }
}

/** Where a refund went, for the admin message. */
export function refundMessage(
  outcome: RefundOutcome,
  reference: string,
  kind: "certificate" | "passport",
): string {
  const label = kind === "passport" ? "Passport" : "Certificate";
  if (outcome.ok === false) {
    return `${label} application ${reference} marked as rejected, but the wallet refund did not go through: ${outcome.error}. Try rejecting again to retry the refund.`;
  }
  if (outcome.via === "wallet") {
    return `${label} application ${reference} marked as rejected. GHS ${outcome.amount.toFixed(2)} has been refunded to the applicant's wallet.`;
  }
  if (outcome.cardPayment) {
    return `${label} application ${reference} marked as rejected. The guest paid GHS ${outcome.cardPayment.amount.toFixed(2)} by card (Paystack reference ${outcome.cardPayment.reference}). No automatic refund. Refund manually from the Paystack dashboard if you choose.`;
  }
  return `${label} application ${reference} marked as rejected. No automatic refund applies to this application.`;
}
