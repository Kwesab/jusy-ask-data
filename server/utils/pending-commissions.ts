import { pool } from "../database";

/**
 * Commission is only paid once the data is delivered. A QR/link sale knows
 * its exact commission when the customer pays, but the order is only
 * accepted by the provider at that point, so the amount is held here and
 * paid when the order completes (see processCommissionForCompletedOrder).
 */

export interface HeldCommission {
  orderId: string;
  userId: string;
  amount: number;
  description: string;
  /** Fixed per order and payee; the unique index stops a second payout. */
  transactionId: string;
}

/** Hold a commission until the order is delivered. Runs in the caller's transaction. */
export async function holdCommission(client: any, c: HeldCommission): Promise<void> {
  await client.query(
    `INSERT INTO pending_commissions (order_id, user_id, amount, description, transaction_id)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (transaction_id) DO NOTHING`,
    [c.orderId, c.userId, c.amount, c.description, c.transactionId],
  );
}

/** Pay a commission now (the order is already delivered). Runs in the caller's transaction. */
export async function payCommission(client: any, c: HeldCommission): Promise<boolean> {
  const ledger = await client.query(
    `INSERT INTO wallet_transactions (user_id, type, amount, description, transaction_id, order_id)
     VALUES ($1, 'credit', $2, $3, $4, $5)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [c.userId, c.amount, c.description, c.transactionId, c.orderId],
  );
  if (ledger.rows.length === 0) return false; // already paid
  await client.query(
    "UPDATE users SET commission_balance = COALESCE(commission_balance, 0) + $1 WHERE id = $2",
    [c.amount, c.userId],
  );
  return true;
}

/**
 * Pay every commission held for a delivered order. Returns true when the
 * order had held commissions (paid now or earlier), so the caller does not
 * work the commission out a second time.
 */
export async function releasePendingCommissions(orderId: string): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const held = await client.query(
      `SELECT order_id, user_id, amount, description, transaction_id
       FROM pending_commissions WHERE order_id = $1 FOR UPDATE`,
      [orderId],
    );
    if (held.rows.length === 0) {
      await client.query("ROLLBACK");
      return false;
    }
    for (const row of held.rows) {
      const paid = await payCommission(client, {
        orderId: row.order_id,
        userId: row.user_id,
        amount: Number(row.amount),
        description: row.description,
        transactionId: row.transaction_id,
      });
      if (paid) console.log(`✅ Held commission paid to ${row.user_id} for delivered order ${orderId}: GHS ${Number(row.amount).toFixed(2)}`);
    }
    await client.query(`DELETE FROM pending_commissions WHERE order_id = $1`, [orderId]);
    await client.query("COMMIT");
    return true;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}
