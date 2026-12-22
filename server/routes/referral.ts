import { Request, Response } from "express";
import { checkAdminAuth } from "../utils/admin-auth";
import { query, isDatabaseAvailable } from "../database";
import { generateReferralCode } from "../utils/referral";

/**
 * Helper to verify admin access from token
 */
async function verifyAdminAccess(req: Request): Promise<{ success: boolean; userId?: string; error?: string }> {
  const check = await checkAdminAuth(req, { fresh: true });
  return check.ok === true
    ? { success: true, userId: check.adminId }
    : { success: false, error: check.error };
}

/**
 * Promote a sub-agent to agent (Admin only)
 * POST /api/referral/promote/:userId
 */
export async function promoteToAgent(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    // Verify admin access
    const authCheck = await verifyAdminAccess(req);
    if (!authCheck.success) {
      return res.status(401).json({
        success: false,
        error: authCheck.error || "Admin access required",
      });
    }

    const { userId } = req.params;

    // Check if user exists
    const userResult = await query(
      "SELECT id, role, pricing_tier, referral_code, username, first_name, last_name, phone FROM users WHERE id = $1",
      [userId]
    );

    if (userResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }

    const user = userResult.rows[0];

    // Check if user is already an agent
    if (user.role === 'agent') {
      return res.status(400).json({
        success: false,
        error: "User is already an agent",
      });
    }

    // Agents must have a unique username. Auto-generate if not set.
    let username = user.username?.trim() || null;
    if (!username) {
      const { generateUniqueUsername } = await import("../utils/username");
      username = await generateUniqueUsername(user.first_name, user.last_name);
    }

    // Check if referral_code exists, generate if not
    let referralCode = user.referral_code;
    if (!referralCode) {
      referralCode = await generateReferralCode(username, user.phone);
    }

    // Update user to agent with Tier 1 pricing and username
    await query(
      "UPDATE users SET role = 'agent', pricing_tier = 'Tier 1', referral_code = COALESCE(referral_code, $1), username = COALESCE(username, $2), updated_at = CURRENT_TIMESTAMP WHERE id = $3",
      [referralCode, username, userId]
    );

    // Get updated user data
    const updatedUser = await query(
      "SELECT id, role, pricing_tier, referral_code FROM users WHERE id = $1",
      [userId]
    );

    res.json({
      success: true,
      data: {
        userId: updatedUser.rows[0].id,
        role: updatedUser.rows[0].role,
        pricingTier: updatedUser.rows[0].pricing_tier,
        referralCode: updatedUser.rows[0].referral_code,
      },
      message: "User promoted to agent successfully",
    });
  } catch (error: any) {
    console.error("Error promoting user to agent:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to promote user",
    });
  }
}

/**
 * Get user's referral code
 * GET /api/referral/code/:userId
 */
export async function getUserReferralCode(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { userId } = req.params;

    // Ownership: your referral code is yours; admins may look up anyone's.
    {
      const { checkSelfOrAdmin } = await import("../utils/admin-auth");
      const self = await checkSelfOrAdmin(req, userId);
      if (self.ok === false) {
        return res.status(self.status).json({ success: false, error: self.error });
      }
    }

    const userResult = await query(
      "SELECT id, referral_code, role, pricing_tier FROM users WHERE id = $1",
      [userId]
    );

    if (userResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }

    const user = userResult.rows[0];

    // Generate referral code if it doesn't exist
    let referralCode = user.referral_code;
    if (!referralCode) {
      const userDetails = await query(
        "SELECT username, phone FROM users WHERE id = $1",
        [userId]
      );
      const username = userDetails.rows[0]?.username;
      const phone = userDetails.rows[0]?.phone;
      referralCode = await generateReferralCode(username, phone);

      // Save to database
      await query(
        "UPDATE users SET referral_code = $1 WHERE id = $2",
        [referralCode, userId]
      );
    }

    res.json({
      success: true,
      data: {
        referralCode,
        role: user.role,
        pricingTier: user.pricing_tier,
      },
    });
  } catch (error: any) {
    console.error("Error getting referral code:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to get referral code",
    });
  }
}

/**
 * Get user's referral network stats
 * GET /api/referral/stats/:userId
 */
export async function getReferralStats(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { userId } = req.params;

    // Ownership: referral network stats (earnings, code, tier) are private.
    {
      const { checkSelfOrAdmin } = await import("../utils/admin-auth");
      const self = await checkSelfOrAdmin(req, userId);
      if (self.ok === false) {
        return res.status(self.status).json({ success: false, error: self.error });
      }
    }

    // Count direct referrals
    const referralsResult = await query(
      "SELECT COUNT(*) as count FROM users WHERE referrer_id = $1",
      [userId]
    );
    const directReferrals = parseInt(referralsResult.rows[0].count || 0);

    // Current (withdrawable) balance + identity for the UI.
    const userResult = await query(
      `SELECT commission_balance, referral_code, role, pricing_tier FROM users WHERE id = $1`,
      [userId]
    );
    const commissionBalance = Number(userResult.rows[0]?.commission_balance || 0);
    const referralCode = userResult.rows[0]?.referral_code || null;
    const userRole = userResult.rows[0]?.role || null;
    const pricingTier = userResult.rows[0]?.pricing_tier || null;

    // Lifetime earnings come from the commission LEDGER, not from
    // balance + withdrawals. The old formula counted balance movements that
    // are not commissions (a failed-transfer refund lands in
    // commission_balance with a non-commission description, so the ledger
    // never sees it), which inflated the number — agents saw "lifetime
    // earnings" above every commission they had actually earned. The ledger
    // is also exactly what /api/commissions/history reports, so both pages
    // now agree.
    const commissionResult = await query(
      `SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count
       FROM wallet_transactions
       WHERE user_id = $1
         AND type = 'credit'
         AND status = 'completed'
         AND (
           description ILIKE '%commission%'
           OR description ILIKE '%profit%'
           OR COALESCE(metadata->>'kind','') ILIKE '%commission%'
         )`,
      [userId]
    );
    const totalCommission = parseFloat(commissionResult.rows[0]?.total || 0);

    // Referral-tree size (direct referrals) is the network stat; commission
    // history itself is served by /api/commissions/history.
    res.json({
      success: true,
      data: {
        referralCode,
        directReferrals,
        totalCommission,
        commissionCount: Number(commissionResult.rows[0]?.count || 0),
        currentCommissionBalance: commissionBalance,
        role: userRole,
        pricingTier: pricingTier,
      },
    });
  } catch (error: any) {
    console.error("Error getting referral stats:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch referral stats",
    });
  }
}



