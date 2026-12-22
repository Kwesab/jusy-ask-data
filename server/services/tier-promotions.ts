/**
 * Tier Promotion Service — JEHUCAL E-Business Centre
 *
 * Rules (from spec):
 *  - Count successful, delivered, non-refunded orders this calendar month
 *  - Exclude pending, processing, failed, cancelled, refunded
 *  - Promote automatically when monthly sales reach a configured threshold
 *  - Support manual override with audit record
 *
 * Tiers (default):
 *   regular  → 0 orders/month     → Tier 2 pricing
 *   vip      → 50+ orders/month   → Tier 1 pricing
 *   premium  → 150+ orders/month  → Tier 1 pricing + bonus perks
 */

import { query, isDatabaseAvailable } from "../database";

export interface TierConfig {
  name: string;         // "regular" | "vip" | "premium"
  label: string;        // display name
  monthlyThreshold: number;   // orders needed to reach this tier
  pricingTier: string;  // "Tier 1" | "Tier 2"
  description: string;
}

const DEFAULT_TIERS: TierConfig[] = [
  { name: "regular",  label: "Regular",  monthlyThreshold: 0,   pricingTier: "Tier 2", description: "Standard pricing" },
  { name: "vip",      label: "VIP",      monthlyThreshold: 50,  pricingTier: "Tier 1", description: "Better pricing after 50 orders/month" },
  { name: "premium",  label: "Premium",  monthlyThreshold: 150, pricingTier: "Tier 1", description: "Best pricing after 150 orders/month" },
];

/** Load tier config from DB, fall back to defaults */
async function loadTierConfig(): Promise<TierConfig[]> {
  try {
    const r = await query(`SELECT config FROM agent_tier_config ORDER BY created_at DESC LIMIT 1`, []);
    if (r.rows[0]?.config) {
      const cfg = typeof r.rows[0].config === "string"
        ? JSON.parse(r.rows[0].config) : r.rows[0].config;
      if (Array.isArray(cfg) && cfg.length > 0) return cfg;
    }
  } catch { /* table may not exist yet */ }
  return DEFAULT_TIERS;
}

/** Count this month's eligible orders for a user */
async function countMonthlyOrders(userId: string): Promise<number> {
  const r = await query(
    `SELECT COUNT(*) AS cnt FROM orders
     WHERE user_id = $1
       AND status = 'completed'
       AND is_refunded = false
       AND created_at >= DATE_TRUNC('month', NOW())`,
    [userId]
  );
  return Number(r.rows[0]?.cnt ?? 0);
}

/** Determine what tier a user should be in based on monthly orders */
export function calculateTier(monthlyOrders: number, tiers: TierConfig[]): TierConfig {
  const sorted = [...tiers].sort((a, b) => b.monthlyThreshold - a.monthlyThreshold);
  return sorted.find(t => monthlyOrders >= t.monthlyThreshold) ?? tiers[0];
}

/**
 * Run automatic tier promotion for a single agent.
 * Returns whether a promotion/demotion occurred.
 */
export async function checkAndPromoteAgent(userId: string): Promise<{
  changed: boolean;
  oldTier?: string;
  newTier?: string;
  monthlyOrders?: number;
}> {
  if (!isDatabaseAvailable()) return { changed: false };

  try {
    const [userRow, monthlyOrders, tiers] = await Promise.all([
      query(`SELECT tier, role FROM users WHERE id = $1`, [userId]),
      countMonthlyOrders(userId),
      loadTierConfig(),
    ]);

    if (userRow.rows.length === 0) return { changed: false };
    const user = userRow.rows[0];

    // Only promote agents and sub-agents
    if (!["agent", "sub-agent"].includes(user.role)) return { changed: false };

    const targetTier = calculateTier(monthlyOrders, tiers);
    const currentTier = user.tier || "regular";

    if (currentTier === targetTier.name) return { changed: false };

    // Apply new tier + pricing tier
    await query(
      `UPDATE users SET tier = $1, pricing_tier = $2, updated_at = NOW() WHERE id = $3`,
      [targetTier.name, targetTier.pricingTier, userId]
    );

    // Record in tier history
    await query(
      `INSERT INTO agent_tier_history
         (user_id, old_tier, new_tier, monthly_orders, reason, changed_by)
       VALUES ($1,$2,$3,$4,'auto_promotion','system')`,
      [userId, currentTier, targetTier.name, monthlyOrders]
    ).catch(() => {}); // non-critical

    console.log(`🏆 Tier promotion: user ${userId} ${currentTier} → ${targetTier.name} (${monthlyOrders} orders this month)`);

    return { changed: true, oldTier: currentTier, newTier: targetTier.name, monthlyOrders };
  } catch (err: any) {
    console.error("Tier promotion error:", err.message);
    return { changed: false };
  }
}

/**
 * Run tier checks for ALL active agents.
 * Called at the start of each month or on-demand from admin.
 */
export async function runTierPromotionForAll(): Promise<{ checked: number; promoted: number }> {
  if (!isDatabaseAvailable()) return { checked: 0, promoted: 0 };

  try {
    const agents = await query(
      `SELECT id FROM users WHERE role IN ('agent','sub-agent') AND is_active = true`,
      []
    );

    let promoted = 0;
    for (const row of agents.rows) {
      const result = await checkAndPromoteAgent(row.id);
      if (result.changed) promoted++;
    }

    console.log(`✅ Tier promotion run: ${agents.rows.length} agents checked, ${promoted} promoted`);
    return { checked: agents.rows.length, promoted };
  } catch (err: any) {
    console.error("Batch tier promotion error:", err.message);
    return { checked: 0, promoted: 0 };
  }
}

/**
 * Manual tier override — admin sets a user's tier directly.
 * Requires reason and actor for audit trail.
 */
export async function manualTierOverride(
  userId: string,
  newTier: string,
  reason: string,
  adminId: string,
): Promise<{ success: boolean; error?: string }> {
  if (!isDatabaseAvailable()) return { success: false, error: "Database not available" };

  try {
    const tiers = await loadTierConfig();
    const tierConfig = tiers.find(t => t.name === newTier);
    if (!tierConfig) return { success: false, error: `Invalid tier: ${newTier}` };

    const userRow = await query(`SELECT tier FROM users WHERE id = $1`, [userId]);
    if (userRow.rows.length === 0) return { success: false, error: "User not found" };

    const oldTier = userRow.rows[0].tier;

    await query(
      `UPDATE users SET tier = $1, pricing_tier = $2, updated_at = NOW() WHERE id = $3`,
      [tierConfig.name, tierConfig.pricingTier, userId]
    );

    // History + audit
    await Promise.all([
      query(
        `INSERT INTO agent_tier_history
           (user_id, old_tier, new_tier, monthly_orders, reason, changed_by)
         VALUES ($1,$2,$3,0,'manual_override',$4)`,
        [userId, oldTier, newTier, adminId]
      ),
      query(
        `INSERT INTO admin_audit_logs
           (admin_id, action, target_user_id, reason_code, note)
         VALUES ($1,'user_edit',$2,'Tier Override',$3)`,
        [adminId, userId, `Tier changed from ${oldTier} to ${newTier}: ${reason}`]
      ),
    ]).catch(() => {});

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}
