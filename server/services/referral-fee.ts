/**
 * Referral Fee Service — JEHUCAL E-Business Centre
 *
 * When an admin activates a new user who was referred by an agent:
 *   - Referrer receives GH₵30 (60%) into their commission_balance
 *   - Platform retains GH₵20 (40%) — recorded as an audit entry only
 *   - Full audit trail written to admin_audit_logs and wallet_transactions
 *
 * Default fee: GH₵50 (configurable via platform_settings.referral_fee)
 * Default split: 60% referrer / 40% platform
 */

import { query, isDatabaseAvailable } from "../database";

const DEFAULT_FEE = 50;
const DEFAULT_REFERRER_SHARE = 0.6; // 60%

/** Load referral fee config from platform_settings (falls back to defaults). */
async function loadReferralConfig(): Promise<{ fee: number; referrerShare: number }> {
  try {
    const r = await query(
      `SELECT referral_fee, referral_referrer_share
       FROM platform_settings LIMIT 1`,
      [],
    );
    const row = r.rows[0];
    const fee = row?.referral_fee ? Number(row.referral_fee) : DEFAULT_FEE;
    const share = row?.referral_referrer_share
      ? Number(row.referral_referrer_share)
      : DEFAULT_REFERRER_SHARE;
    return { fee: fee || DEFAULT_FEE, referrerShare: share || DEFAULT_REFERRER_SHARE };
  } catch {
    return { fee: DEFAULT_FEE, referrerShare: DEFAULT_REFERRER_SHARE };
  }
}

/**
 * Pay the referral fee to the referring agent.
 * Called when an admin sets is_active = true on a referred user.
 *
 * Safe to call multiple times — checks for an existing referral_fee credit
 * for this user before inserting to prevent double-pay.
 */
export async function payReferralFee(
  activatedUserId: string,
  activatedByAdminId: string,
): Promise<{ paid: boolean; amount?: number; referrerId?: string; reason?: string }> {
  if (!isDatabaseAvailable()) return { paid: false, reason: "db_unavailable" };

  try {
    // Load the new user and find their referrer
    const userResult = await query(
      `SELECT id, first_name, last_name, phone, referrer_id, is_active
       FROM users WHERE id = $1`,
      [activatedUserId],
    );
    if (userResult.rows.length === 0) return { paid: false, reason: "user_not_found" };

    const user = userResult.rows[0];
    if (!user.referrer_id) return { paid: false, reason: "no_referrer" };

    // Load the referrer — must be an agent to receive the fee
    const referrerResult = await query(
      `SELECT id, first_name, last_name, phone, role FROM users WHERE id = $1`,
      [user.referrer_id],
    );
    if (referrerResult.rows.length === 0) return { paid: false, reason: "referrer_not_found" };

    const referrer = referrerResult.rows[0];
    if (referrer.role !== "agent" && referrer.role !== "sub-agent") {
      return { paid: false, reason: "referrer_not_agent" };
    }

    // Idempotency: check if we already paid for this activation
    const existing = await query(
      `SELECT id FROM wallet_transactions
       WHERE user_id = $1
         AND description ILIKE '%referral fee%'
         AND COALESCE(metadata->>'referred_user_id','') = $2
       LIMIT 1`,
      [referrer.id, activatedUserId],
    );
    if (existing.rows.length > 0) return { paid: false, reason: "already_paid" };

    // Load config
    const { fee, referrerShare } = await loadReferralConfig();
    const referrerAmount = Math.round(fee * referrerShare * 100) / 100; // e.g. 30.00

    const activatedName = `${user.first_name} ${user.last_name}`.trim();
    const description = `Referral fee — ${activatedName} (${user.phone}) activated`;

    // Atomic: credit commission_balance + write ledger entry
    await query("BEGIN", []);
    try {
      // Credit referrer's commission balance
      await query(
        `UPDATE users
         SET commission_balance = COALESCE(commission_balance, 0) + $1
         WHERE id = $2`,
        [referrerAmount, referrer.id],
      );

      // Ledger entry
      await query(
        `INSERT INTO wallet_transactions
           (user_id, type, amount, description, status, metadata)
         VALUES ($1, 'credit', $2, $3, 'completed', $4)`,
        [
          referrer.id,
          referrerAmount,
          description,
          JSON.stringify({
            kind: "referral_fee",
            referred_user_id: activatedUserId,
            referred_phone: user.phone,
            total_fee: fee,
            referrer_share: referrerShare,
            platform_share: fee - referrerAmount,
            approved_by: activatedByAdminId,
          }),
        ],
      );

      // Audit log
      await query(
        `INSERT INTO admin_audit_logs
           (admin_id, action, target_user_id, amount, reason_code, note)
         VALUES ($1, 'wallet_credit', $2, $3, 'Referral Fee', $4)`,
        [
          activatedByAdminId,
          referrer.id,
          referrerAmount,
          `Referral fee for activating ${activatedName} (${user.phone}). Total fee GH₵${fee} — referrer gets GH₵${referrerAmount} (${Math.round(referrerShare * 100)}%).`,
        ],
      ).catch(() => {}); // non-critical

      await query("COMMIT", []);

      console.log(
        `💰 Referral fee paid: GH₵${referrerAmount} → ${referrer.first_name} ${referrer.last_name} (${referrer.phone}) for referring ${activatedName}`,
      );

      return { paid: true, amount: referrerAmount, referrerId: referrer.id };
    } catch (innerErr) {
      await query("ROLLBACK", []);
      throw innerErr;
    }
  } catch (err: any) {
    console.error("Referral fee payment failed:", err.message);
    return { paid: false, reason: err.message };
  }
}
