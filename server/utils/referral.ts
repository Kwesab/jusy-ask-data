import { query } from "../database";

/**
 * Generate a unique referral code based on username or phone
 */
export async function generateReferralCode(username?: string, phone?: string): Promise<string> {
  // If username exists, use it as base
  if (username) {
    const baseCode = username.toUpperCase().replace(/[^A-Z0-9]/g, '').substring(0, 6);
    const code = `${baseCode}${Math.floor(Math.random() * 1000)}`;
    
    // Check if code exists
    const existing = await query(
      "SELECT id FROM users WHERE referral_code = $1",
      [code]
    );
    
    if (existing.rows.length === 0) {
      return code;
    }
  }
  
  // Fallback: Generate from phone or random
  let attempts = 0;
  while (attempts < 10) {
    const randomPart = Math.random().toString(36).substring(2, 8).toUpperCase();
    const numericPart = phone ? phone.slice(-4) : Math.floor(Math.random() * 10000).toString();
    const code = `${randomPart}${numericPart}`.substring(0, 10);
    
    const existing = await query(
      "SELECT id FROM users WHERE referral_code = $1",
      [code]
    );
    
    if (existing.rows.length === 0) {
      return code;
    }
    attempts++;
  }
  
  // Final fallback
  return `REF${Date.now().toString(36).toUpperCase().slice(-7)}`;
}

/**
 * Find user by referral code or username.
 * Any of these roles can send referral links:
 *   agent, sub-agent, admin, super-admin
 */
export async function findUserByReferralCode(referralCode: string): Promise<any | null> {
  const ALLOWED_ROLES = "('agent','sub-agent','admin','super-admin')";
  try {
    // Try referral_code column first
    const result = await query(
      `SELECT id, role, pricing_tier FROM users
       WHERE referral_code = $1 AND is_active = true
         AND role IN ${ALLOWED_ROLES} LIMIT 1`,
      [referralCode.toUpperCase()]
    );
    if (result.rows.length > 0) return result.rows[0];

    // Fall back: username match (e.g. /signup?ref=kwameasante)
    const byUsername = await query(
      `SELECT id, role, pricing_tier FROM users
       WHERE LOWER(username) = LOWER($1) AND is_active = true
         AND role IN ${ALLOWED_ROLES} LIMIT 1`,
      [referralCode]
    );
    return byUsername.rows[0] ?? null;
  } catch (error) {
    console.error("Error finding user by referral code:", error);
    return null;
  }
}

/**
 * Calculate commission amount based on pricing tiers
 * Tier 1 (Agents): Base price (no extra commission charge)
 * Tier 2 (Sub-agents): Base price + commission margin
 */
export function calculateCommissionAmount(
  basePrice: number,
  buyerTier: 'Tier 1' | 'Tier 2',
  commissionRate: number = 0.05 // 5% commission margin
): { chargeAmount: number; commissionAmount: number } {
  if (buyerTier === 'Tier 1') {
    // Agents pay base price, no commission
    return {
      chargeAmount: basePrice,
      commissionAmount: 0
    };
  } else {
    // Sub-agents pay base price + commission margin
    const commissionAmount = basePrice * commissionRate;
    const chargeAmount = basePrice + commissionAmount;
    
    return {
      chargeAmount,
      commissionAmount
    };
  }
}

/**
 * Process commission payment to referrer
 * Returns true if commission was paid, false if referrer is not eligible
 */
export async function processReferralCommission(
  buyerId: string,
  orderId: string,
  commissionAmount: number,
  description: string
): Promise<{ success: boolean; referrerId?: string; message?: string }> {
  try {
    // Get buyer's referrer
    const buyerResult = await query(
      "SELECT referrer_id FROM users WHERE id = $1",
      [buyerId]
    );
    
    if (buyerResult.rows.length === 0 || !buyerResult.rows[0].referrer_id) {
      return {
        success: false,
        message: "No referrer found"
      };
    }
    
    const referrerId = buyerResult.rows[0].referrer_id;
    
    // Get referrer's role
    const referrerResult = await query(
      "SELECT id, role, wallet_balance FROM users WHERE id = $1",
      [referrerId]
    );
    
    if (referrerResult.rows.length === 0) {
      return {
        success: false,
        message: "Referrer not found"
      };
    }
    
    const referrer = referrerResult.rows[0];
    
    // Check if referrer is eligible (must be 'agent', not 'sub-agent')
    if (referrer.role !== 'agent') {
      // Sub-agents can refer but don't earn until promoted
      return {
        success: false,
        referrerId,
        message: "Referrer is not eligible (sub-agent, must be promoted to agent)"
      };
    }
    
    // Pay commission to referrer
    const newBalance = Number(referrer.wallet_balance || 0) + commissionAmount;
    
    await query("BEGIN");
    try {
      // Update referrer's wallet
      await query(
        "UPDATE users SET wallet_balance = $1 WHERE id = $2",
        [newBalance, referrerId]
      );
      
      // Record commission transaction
      await query(
        `INSERT INTO wallet_transactions (user_id, type, amount, description, order_id)
         VALUES ($1, 'credit', $2, $3, $4)`,
        [referrerId, commissionAmount, description, orderId]
      );
      
      await query("COMMIT");
      
      return {
        success: true,
        referrerId,
        message: "Commission paid successfully"
      };
    } catch (error) {
      await query("ROLLBACK");
      throw error;
    }
  } catch (error: any) {
    console.error("Error processing referral commission:", error);
    return {
      success: false,
      message: error.message || "Failed to process commission"
    };
  }
}



