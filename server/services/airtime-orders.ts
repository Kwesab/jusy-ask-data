/**
 * Airtime orders: wallet debit, provider progress and refunds.
 *
 * Airtime is charged at face value by DataSika. Our fee (default 0) is the
 * only possible margin, so it is stored separately on the order and never
 * folded into `face_value`. Orders live in their own table: data-order profit
 * and agent commissions must not include a zero-margin top-up.
 *
 * The customer is debited before the provider call. Every outcome that is not
 * a delivery puts the money back exactly once — the row lock plus
 * `is_refunded` makes a repeated refund a no-op.
 */
import { pool, query } from "../database";
import { ensureTable } from "../utils/ensure-table";
import { wakeAirtimeStatusPoller } from "./airtime-status-poller";

export type AirtimeStatus =
  | "pending"
  | "processing"
  | "delivered"
  | "failed"
  | "refunded";

export type ProviderNetwork = "MTN" | "Telecel" | "AirtelTigo";

export const AIRTIME_ORDERS_DDL = [
  `CREATE TABLE IF NOT EXISTS airtime_orders (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    idempotency_key VARCHAR(200) NOT NULL UNIQUE,
    network VARCHAR(20) NOT NULL,
    phone_number VARCHAR(15) NOT NULL,
    recipient_e164 VARCHAR(20),
    face_value DECIMAL(10,2) NOT NULL,
    fee DECIMAL(10,2) NOT NULL DEFAULT 0.00,
    amount_charged DECIMAL(10,2) NOT NULL,
    status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'delivered', 'failed', 'refunded')),
    provider VARCHAR(50) DEFAULT 'datasika',
    payment_method VARCHAR(20) DEFAULT 'wallet',
    payment_reference VARCHAR(120),
    paid_amount DECIMAL(10,2),
    paid_at TIMESTAMP,
    provider_order_id VARCHAR(100),
    provider_status VARCHAR(40),
    provider_reference VARCHAR(255),
    supplier_reference VARCHAR(255),
    correlation_id VARCHAR(100),
    is_refunded BOOLEAN DEFAULT false,
    refunded_at TIMESTAMP,
    failure_reason TEXT,
    attempts INTEGER DEFAULT 0,
    last_attempt_at TIMESTAMP,
    needs_review BOOLEAN DEFAULT false,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_airtime_orders_user ON airtime_orders(user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_airtime_orders_status ON airtime_orders(status, created_at DESC)`,
  // Existing deployments: the card-payment columns arrived after the table.
  `ALTER TABLE airtime_orders ADD COLUMN IF NOT EXISTS provider VARCHAR(50) DEFAULT 'datasika'`,
  `ALTER TABLE airtime_orders ADD COLUMN IF NOT EXISTS payment_method VARCHAR(20) DEFAULT 'wallet'`,
  `ALTER TABLE airtime_orders ADD COLUMN IF NOT EXISTS payment_reference VARCHAR(120)`,
  `ALTER TABLE airtime_orders ADD COLUMN IF NOT EXISTS paid_amount DECIMAL(10,2)`,
  `ALTER TABLE airtime_orders ADD COLUMN IF NOT EXISTS paid_at TIMESTAMP`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_airtime_orders_payment_reference
     ON airtime_orders(payment_reference) WHERE payment_reference IS NOT NULL`,
];

export function ensureAirtimeOrdersTable(): Promise<void> {
  return ensureTable("airtime_orders", AIRTIME_ORDERS_DDL);
}

export interface AirtimeOrderRow {
  id: string;
  user_id: string;
  idempotency_key: string;
  network: string;
  phone_number: string;
  recipient_e164: string | null;
  face_value: string | number;
  fee: string | number;
  amount_charged: string | number;
  status: AirtimeStatus;
  /** "datasika" or "techlink"; fixed when the order is created. */
  provider: string | null;
  payment_method: string | null;
  payment_reference: string | null;
  paid_amount: string | number | null;
  paid_at: string | null;
  provider_order_id: string | null;
  provider_status: string | null;
  supplier_reference: string | null;
  correlation_id: string | null;
  is_refunded: boolean;
  refunded_at: string | null;
  failure_reason: string | null;
  attempts: number | string | null;
  last_attempt_at: string | null;
  needs_review: boolean;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Our service fee on top of the face value. Both knobs default to zero, so a
 * fresh deployment sells at exactly face value. Set AIRTIME_FEE_PERCENT and/or
 * AIRTIME_FEE_FLAT to make airtime self-funding (card top-ups cost ~1.95%).
 */
export function airtimeFeeFor(amount: number, env = process.env): number {
  const percent = Math.max(0, Number(env.AIRTIME_FEE_PERCENT) || 0);
  const flat = Math.max(0, Number(env.AIRTIME_FEE_FLAT) || 0);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  return roundMoney((amount * percent) / 100 + flat);
}

/**
 * What the provider adds on top of the face value. DataSika charges exactly
 * face value. Techlink adds a service fee to the wallet debit, so the rate has
 * to be configured from Techlink's current schedule (`TECHLINK_FEE_PERCENT`
 * and `TECHLINK_FEE_FLAT`). Defaults are zero until the real rate is known.
 */
export function providerFeeFor(
  amount: number,
  provider: string | null | undefined,
  env = process.env,
): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  if (String(provider || "datasika").toLowerCase() !== "techlink") return 0;
  const percent = Math.max(0, Number(env.TECHLINK_FEE_PERCENT) || 0);
  const flat = Math.max(0, Number(env.TECHLINK_FEE_FLAT) || 0);
  return roundMoney((amount * percent) / 100 + flat);
}

/** Our margin on a delivered top-up: customer fee minus the provider's fee. */
export function airtimeProfitFor(
  input: { faceValue: number; fee: number; provider: string | null | undefined },
  env = process.env,
): number {
  return roundMoney(
    Number(input.fee || 0) - providerFeeFor(Number(input.faceValue || 0), input.provider, env),
  );
}

/** API shape the page consumes; money is numeric, never a SQL string. */
export function airtimeOrderView(row: AirtimeOrderRow) {
  return {
    id: row.id,
    network: row.network,
    phoneNumber: row.phone_number,
    recipient: row.recipient_e164,
    faceValue: Number(row.face_value),
    fee: Number(row.fee),
    amountCharged: Number(row.amount_charged),
    status: row.status,
    provider: row.provider || "datasika",
    paymentMethod: row.payment_method || "wallet",
    paymentReference: row.payment_reference ?? null,
    paidAmount: row.paid_amount === null || row.paid_amount === undefined ? null : Number(row.paid_amount),
    paidAt: row.paid_at ?? null,
    providerStatus: row.provider_status,
    providerOrderId: row.provider_order_id,
    isRefunded: Boolean(row.is_refunded),
    failureReason: row.failure_reason,
    needsReview: Boolean(row.needs_review),
    createdAt: row.created_at,
    completedAt: row.completed_at,
    refundedAt: row.refunded_at,
  };
}

export async function findAirtimeOrderByKey(
  userId: string,
  idempotencyKey: string,
): Promise<AirtimeOrderRow | null> {
  const result = await query(
    `SELECT * FROM airtime_orders WHERE user_id = $1 AND idempotency_key = $2 LIMIT 1`,
    [userId, idempotencyKey],
  );
  return (result.rows[0] as AirtimeOrderRow) || null;
}

export async function getAirtimeOrderById(
  orderId: string,
): Promise<AirtimeOrderRow | null> {
  const result = await query(`SELECT * FROM airtime_orders WHERE id = $1 LIMIT 1`, [
    orderId,
  ]);
  return (result.rows[0] as AirtimeOrderRow) || null;
}

export type DebitResult =
  | { ok: true; order: AirtimeOrderRow }
  | { ok: false; reason: "duplicate"; order: AirtimeOrderRow }
  | { ok: false; reason: "insufficient_balance"; balance: number };

/**
 * Debit the buyer and create the order in one transaction. The per-key
 * advisory lock means two simultaneous submissions with the same
 * Idempotency-Key cannot both pass the existence check and both debit.
 */
export async function createAirtimeOrderWithDebit(input: {
  userId: string;
  network: ProviderNetwork;
  phoneNumber: string;
  faceValue: number;
  fee: number;
  idempotencyKey: string;
  provider?: string;
}): Promise<DebitResult> {
  const total = roundMoney(input.faceValue + input.fee);
  const provider = String(input.provider || "datasika").toLowerCase() === "techlink" ? "techlink" : "datasika";
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`, [
      `airtime:${input.userId}:${input.idempotencyKey}`,
    ]);

    const existing = await client.query(
      `SELECT * FROM airtime_orders WHERE user_id = $1 AND idempotency_key = $2 LIMIT 1`,
      [input.userId, input.idempotencyKey],
    );
    if (existing.rows[0]) {
      await client.query("COMMIT");
      return { ok: false, reason: "duplicate", order: existing.rows[0] as AirtimeOrderRow };
    }

    const user = await client.query(
      `SELECT wallet_balance FROM users WHERE id = $1 FOR UPDATE`,
      [input.userId],
    );
    if (user.rows.length === 0) {
      await client.query("ROLLBACK");
      throw new Error("user_not_found");
    }
    const balance = Number(user.rows[0].wallet_balance || 0);
    if (balance < total) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "insufficient_balance", balance };
    }

    const debited = await client.query(
      `UPDATE users SET wallet_balance = wallet_balance - $1
        WHERE id = $2 AND wallet_balance >= $1
        RETURNING wallet_balance`,
      [total, input.userId],
    );
    if (debited.rows.length === 0) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "insufficient_balance", balance };
    }

    const inserted = await client.query(
      `INSERT INTO airtime_orders
        (user_id, idempotency_key, network, phone_number, face_value, fee, amount_charged, status, provider)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8)
       RETURNING *`,
      [
        input.userId,
        input.idempotencyKey,
        input.network,
        input.phoneNumber,
        input.faceValue,
        input.fee,
        total,
        provider,
      ],
    );
    const order = inserted.rows[0] as AirtimeOrderRow;

    await client.query(
      `INSERT INTO wallet_transactions (user_id, type, amount, description, metadata)
       VALUES ($1,'debit',$2,$3,$4)`,
      [
        input.userId,
        total,
        `Airtime ${input.network} GHS ${input.faceValue.toFixed(2)} for ${input.phoneNumber}`,
        {
          kind: "airtime_purchase",
          airtime_order_id: order.id,
          network: input.network,
          phone: input.phoneNumber,
          face_value: input.faceValue,
          fee: input.fee,
        },
      ],
    );

    await client.query("COMMIT");
    wakeAirtimeStatusPoller();
    return { ok: true, order };
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* already rolled back */
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Create a card-paid order before sending the buyer to Paystack. No wallet
 * debit: the money arrives from Paystack, and the order stays pending until
 * the charge is verified.
 */
export async function createPendingAirtimeOrder(input: {
  userId: string;
  network: ProviderNetwork;
  phoneNumber: string;
  faceValue: number;
  fee: number;
  idempotencyKey: string;
  paymentReference: string;
  provider?: string;
}): Promise<
  | { ok: true; order: AirtimeOrderRow }
  | { ok: false; reason: "duplicate"; order: AirtimeOrderRow }
> {
  const total = roundMoney(input.faceValue + input.fee);
  const provider = String(input.provider || "datasika").toLowerCase() === "techlink" ? "techlink" : "datasika";
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`, [
      `airtime:${input.userId}:${input.idempotencyKey}`,
    ]);
    const existing = await client.query(
      `SELECT * FROM airtime_orders WHERE user_id = $1 AND idempotency_key = $2 LIMIT 1`,
      [input.userId, input.idempotencyKey],
    );
    if (existing.rows[0]) {
      await client.query("COMMIT");
      return { ok: false, reason: "duplicate", order: existing.rows[0] as AirtimeOrderRow };
    }
    const inserted = await client.query(
      `INSERT INTO airtime_orders
        (user_id, idempotency_key, network, phone_number, face_value, fee,
         amount_charged, status, payment_method, payment_reference, provider)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'pending','paystack',$8,$9)
       RETURNING *`,
      [
        input.userId,
        input.idempotencyKey,
        input.network,
        input.phoneNumber,
        input.faceValue,
        input.fee,
        total,
        input.paymentReference,
        provider,
      ],
    );
    await client.query("COMMIT");
    return { ok: true, order: inserted.rows[0] as AirtimeOrderRow };
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* already rolled back */
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function findAirtimeOrderByPaymentReference(
  reference: string,
): Promise<AirtimeOrderRow | null> {
  const result = await query(
    `SELECT * FROM airtime_orders WHERE payment_reference = $1 LIMIT 1`,
    [reference],
  );
  return (result.rows[0] as AirtimeOrderRow) || null;
}

/**
 * Record the Paystack charge once. The conditional update is the race guard:
 * the webhook and the redirect callback both call this, and only the first
 * one gets the row back (and sends the top-up).
 */
export async function markAirtimePaid(
  orderId: string,
  reference: string,
  paidAmount: number,
): Promise<AirtimeOrderRow | null> {
  const result = await query(
    `UPDATE airtime_orders
        SET paid_at = NOW(),
            paid_amount = $3,
            updated_at = NOW()
      WHERE id = $1
        AND payment_reference = $2
        AND paid_at IS NULL
        AND status = 'pending'
      RETURNING *`,
    [orderId, reference, roundMoney(paidAmount)],
  );
  const row = (result.rows[0] as AirtimeOrderRow) || null;
  if (row) wakeAirtimeStatusPoller();
  return row;
}

/** A charge that Paystack says did not succeed: close the order, no wallet money involved. */
export async function markAirtimePaymentFailed(
  orderId: string,
  reason: string,
): Promise<AirtimeOrderRow | null> {
  const result = await query(
    `UPDATE airtime_orders
        SET status = 'failed',
            failure_reason = $2,
            updated_at = NOW()
      WHERE id = $1
        AND paid_at IS NULL
        AND status = 'pending'
      RETURNING *`,
    [orderId, reason.slice(0, 500)],
  );
  return (result.rows[0] as AirtimeOrderRow) || null;
}

/** The charge landed but not for the expected amount: hold it for a person. */
export async function markAirtimePaymentMismatch(
  orderId: string,
  reason: string,
): Promise<AirtimeOrderRow | null> {
  const result = await query(
    `UPDATE airtime_orders
        SET needs_review = true,
            failure_reason = $2,
            updated_at = NOW()
      WHERE id = $1
      RETURNING *`,
    [orderId, reason.slice(0, 500)],
  );
  return (result.rows[0] as AirtimeOrderRow) || null;
}


export async function refundAirtimeOrder(
  orderId: string,
  reason: string,
): Promise<AirtimeOrderRow | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query(
      `SELECT * FROM airtime_orders WHERE id = $1 FOR UPDATE`,
      [orderId],
    );
    const order = found.rows[0] as AirtimeOrderRow | undefined;
    if (!order) {
      await client.query("ROLLBACK");
      return null;
    }
    if (order.is_refunded) {
      await client.query("COMMIT");
      return order;
    }

    const amount = roundMoney(Number(order.amount_charged));
    const paidByCard = String(order.payment_method || "wallet") === "paystack";
    if (!paidByCard) {
      await client.query(
        `UPDATE users SET wallet_balance = wallet_balance + $1 WHERE id = $2`,
        [amount, order.user_id],
      );
      await client.query(
        `INSERT INTO wallet_transactions (user_id, type, amount, description, metadata)
         VALUES ($1,'credit',$2,$3,$4)`,
        [
          order.user_id,
          amount,
          `Airtime refund: GHS ${amount.toFixed(2)} for ${order.phone_number}`,
          {
            kind: "airtime_refund",
            airtime_order_id: order.id,
            reason: reason.slice(0, 300),
          },
        ],
      );
    }
    const finalNote = paidByCard
      ? `Card payment: refund GHS ${amount.toFixed(2)} in Paystack (${order.payment_reference || "no reference"}). ${reason}`.slice(0, 500)
      : reason.slice(0, 500);
    const updated = await client.query(
      `UPDATE airtime_orders
          SET status = 'refunded',
              is_refunded = true,
              refunded_at = NOW(),
              updated_at = NOW(),
              needs_review = CASE WHEN $3::BOOLEAN THEN true ELSE needs_review END,
              failure_reason = COALESCE($2, failure_reason)
        WHERE id = $1
        RETURNING *`,
      [orderId, finalNote, paidByCard],
    );
    await client.query("COMMIT");
    return updated.rows[0] as AirtimeOrderRow;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* already rolled back */
    }
    throw error;
  } finally {
    client.release();
  }
}

/** Mark a delivered order. Never overwrites a refunded/delivered row. */
export async function markAirtimeDelivered(
  orderId: string,
  patch: {
    providerStatus?: string | null;
    providerOrderId?: string | null;
    recipient?: string | null;
    supplierReference?: string | null;
    correlationId?: string | null;
  } = {},
): Promise<AirtimeOrderRow | null> {
  const result = await query(
    `UPDATE airtime_orders
        SET status = 'delivered',
            completed_at = COALESCE(completed_at, NOW()),
            updated_at = NOW(),
            provider_status = COALESCE($2, provider_status),
            provider_order_id = COALESCE($3, provider_order_id),
            recipient_e164 = COALESCE($4, recipient_e164),
            supplier_reference = COALESCE($5, supplier_reference),
            correlation_id = COALESCE($6, correlation_id),
            failure_reason = NULL
      WHERE id = $1
        AND status IN ('pending', 'processing')
        AND is_refunded = false
      RETURNING *`,
    [
      orderId,
      patch.providerStatus ?? null,
      patch.providerOrderId ?? null,
      patch.recipient ?? null,
      patch.supplierReference ?? null,
      patch.correlationId ?? null,
    ],
  );
  return (result.rows[0] as AirtimeOrderRow) || null;
}

/** Store provider progress without changing a terminal state. */
export async function updateAirtimeProviderState(
  orderId: string,
  patch: {
    providerStatus?: string | null;
    providerOrderId?: string | null;
    recipient?: string | null;
    supplierReference?: string | null;
    correlationId?: string | null;
    failureReason?: string | null;
  } = {},
): Promise<AirtimeOrderRow | null> {
  const result = await query(
    `UPDATE airtime_orders
        SET status = CASE WHEN status = 'pending' THEN 'processing' ELSE status END,
            provider_status = COALESCE($2, provider_status),
            provider_order_id = COALESCE($3, provider_order_id),
            recipient_e164 = COALESCE($4, recipient_e164),
            supplier_reference = COALESCE($5, supplier_reference),
            correlation_id = COALESCE($6, correlation_id),
            failure_reason = COALESCE($7, failure_reason),
            updated_at = NOW()
      WHERE id = $1
        AND status IN ('pending', 'processing')
      RETURNING *`,
    [
      orderId,
      patch.providerStatus ?? null,
      patch.providerOrderId ?? null,
      patch.recipient ?? null,
      patch.supplierReference ?? null,
      patch.correlationId ?? null,
      patch.failureReason ?? null,
    ],
  );
  return (result.rows[0] as AirtimeOrderRow) || null;
}

/**
 * Claim an order for a provider send. The conditional update is the guard:
 * of two concurrent senders only one gets a row back.
 */
export async function claimAirtimeOrderForSend(
  orderId: string,
): Promise<AirtimeOrderRow | null> {
  const result = await query(
    `UPDATE airtime_orders
        SET status = 'processing',
            attempts = COALESCE(attempts, 0) + 1,
            last_attempt_at = NOW(),
            updated_at = NOW()
      WHERE id = $1
        AND status IN ('pending', 'processing')
        AND provider_order_id IS NULL
        AND is_refunded = false
        AND COALESCE(needs_review, false) = false
        -- A card order exists before the charge is confirmed. It must never
        -- reach the provider until Paystack has marked it paid.
        AND (COALESCE(payment_method, 'wallet') <> 'paystack' OR paid_at IS NOT NULL)
      RETURNING *`,
    [orderId],
  );
  return (result.rows[0] as AirtimeOrderRow) || null;
}

/** Stop retrying an order whose provider outcome never arrived. */
export async function markAirtimeForReview(
  orderId: string,
  reason: string,
): Promise<AirtimeOrderRow | null> {
  const result = await query(
    `UPDATE airtime_orders
        SET needs_review = true,
            failure_reason = $2,
            updated_at = NOW()
      WHERE id = $1
        AND status IN ('pending', 'processing')
        AND is_refunded = false
      RETURNING *`,
    [orderId, reason.slice(0, 500)],
  );
  return (result.rows[0] as AirtimeOrderRow) || null;
}

export async function listAirtimeOrdersForUser(
  userId: string,
  limit = 20,
): Promise<AirtimeOrderRow[]> {
  const result = await query(
    `SELECT * FROM airtime_orders
      WHERE user_id = $1
      ORDER BY created_at DESC
      LIMIT $2`,
    [userId, Math.max(1, Math.min(100, Number(limit) || 20))],
  );
  return result.rows as AirtimeOrderRow[];
}
