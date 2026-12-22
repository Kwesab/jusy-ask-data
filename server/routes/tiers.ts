/**
 * Tier Management Routes — JEHUCAL E-Business Centre
 *
 * GET  /api/tiers/config                 — public: load tier config
 * GET  /api/tiers/my                     — agent: my tier + monthly progress
 * POST /api/admin/tiers/run-promotions   — admin: run promotions for all agents
 * POST /api/admin/tiers/override/:userId — admin: manually set a user's tier
 * PUT  /api/admin/tiers/config           — admin: update tier thresholds
 * GET  /api/admin/tiers/history          — admin: tier change history
 */

import express, { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { checkAdminAuth } from "../utils/admin-auth";
import { query, isDatabaseAvailable } from "../database";
import {
  checkAndPromoteAgent,
  runTierPromotionForAll,
  manualTierOverride,
  calculateTier,
} from "../services/tier-promotions";

const router = express.Router();

function getUserId(req: Request): string | null {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return null;
    const d = jwt.verify(token, process.env.JWT_SECRET!) as any;
    return d.userId ?? d.id ?? null;
  } catch { return null; }
}

// ── GET /api/tiers/config ─────────────────────────────────────────────────────
router.get("/config", async (_req, res) => {
  const tiers = [
    { name: "regular",  label: "Regular",  monthlyThreshold: 0,   pricingTier: "Tier 2", description: "Standard pricing" },
    { name: "vip",      label: "VIP",      monthlyThreshold: 50,  pricingTier: "Tier 1", description: "Better pricing after 50 orders/month" },
    { name: "premium",  label: "Premium",  monthlyThreshold: 150, pricingTier: "Tier 1", description: "Best pricing after 150 orders/month" },
  ];
  try {
    const r = await query(`SELECT config FROM agent_tier_config ORDER BY created_at DESC LIMIT 1`, []).catch(() => ({ rows: [] as any[] }));
    if (r.rows[0]?.config) {
      const cfg = typeof r.rows[0].config === "string" ? JSON.parse(r.rows[0].config) : r.rows[0].config;
      if (Array.isArray(cfg)) return res.json({ success: true, data: cfg });
    }
  } catch { /* fall through to defaults */ }
  return res.json({ success: true, data: tiers });
});

// ── GET /api/tiers/my ─────────────────────────────────────────────────────────
router.get("/my", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ success: false, error: "Not authenticated" });

  try {
    const [userRow, monthlyCount, history] = await Promise.all([
      query(`SELECT tier, pricing_tier, role FROM users WHERE id = $1`, [userId]),
      query(
        `SELECT COUNT(*)::int AS cnt FROM orders
         WHERE user_id = $1 AND status = 'completed' AND is_refunded = false
           AND created_at >= DATE_TRUNC('month', NOW())`,
        [userId]
      ),
      query(
        `SELECT old_tier, new_tier, monthly_orders, reason, created_at
         FROM agent_tier_history WHERE user_id = $1
         ORDER BY created_at DESC LIMIT 12`,
        [userId]
      ).catch(() => ({ rows: [] as any[] })),
    ]);

    if (userRow.rows.length === 0) return res.status(404).json({ success: false, error: "User not found" });

    const user = userRow.rows[0];
    const monthly = Number(monthlyCount.rows[0]?.cnt ?? 0);

    // Load tiers to show next milestone
    const tiersRes = await query(`SELECT config FROM agent_tier_config ORDER BY created_at DESC LIMIT 1`, []).catch(() => ({ rows: [] as any[] }));
    const tiers = tiersRes.rows[0]?.config
      ? (typeof tiersRes.rows[0].config === "string" ? JSON.parse(tiersRes.rows[0].config) : tiersRes.rows[0].config)
      : [
          { name: "regular", label: "Regular", monthlyThreshold: 0, pricingTier: "Tier 2" },
          { name: "vip",     label: "VIP",     monthlyThreshold: 50, pricingTier: "Tier 1" },
          { name: "premium", label: "Premium", monthlyThreshold: 150, pricingTier: "Tier 1" },
        ];

    const sorted = [...tiers].sort((a: any, b: any) => a.monthlyThreshold - b.monthlyThreshold);
    const nextTier = sorted.find((t: any) => t.monthlyThreshold > monthly);

    return res.json({
      success: true,
      data: {
        currentTier: user.tier || "regular",
        pricingTier: user.pricing_tier || "Tier 2",
        monthlyOrders: monthly,
        nextTier: nextTier
          ? { name: nextTier.name, label: nextTier.label, threshold: nextTier.monthlyThreshold, ordersNeeded: nextTier.monthlyThreshold - monthly }
          : null,
        history: history.rows,
      },
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to load tier info" });
  }
});

// ── POST /api/admin/tiers/run-promotions ──────────────────────────────────────
router.post("/run-promotions", async (req: Request, res: Response) => {
  const check = await checkAdminAuth(req, { fresh: true });
  if (!check.ok) return res.status(403).json({ success: false, error: "Admin access required" });

  try {
    const result = await runTierPromotionForAll();
    return res.json({ success: true, data: result, message: `Checked ${result.checked} agents, promoted ${result.promoted}` });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Promotion run failed: " + err.message });
  }
});

// ── POST /api/admin/tiers/override/:userId ────────────────────────────────────
router.post("/override/:userId", async (req: Request, res: Response) => {
  const check = await checkAdminAuth(req, { fresh: true });
  if (!check.ok) return res.status(403).json({ success: false, error: "Admin access required" });

  const { tier, reason } = req.body as any;
  if (!tier) return res.status(400).json({ success: false, error: "tier is required" });
  if (!reason || reason.trim().length < 5) return res.status(400).json({ success: false, error: "reason is required (min 5 chars)" });

  const result = await manualTierOverride(req.params.userId, tier, reason, check.adminId);
  if (result.success) return res.json({ success: true, message: `Tier set to ${tier}` });
  return res.status(400).json({ success: false, error: result.error });
});

// ── PUT /api/admin/tiers/config ───────────────────────────────────────────────
router.put("/config", async (req: Request, res: Response) => {
  const check = await checkAdminAuth(req, { fresh: true });
  if (!check.ok) return res.status(403).json({ success: false, error: "Admin access required" });

  const { tiers } = req.body as any;
  if (!Array.isArray(tiers) || tiers.length === 0)
    return res.status(400).json({ success: false, error: "tiers array required" });

  try {
    await query(
      `INSERT INTO agent_tier_config (config, updated_by) VALUES ($1::jsonb, $2)`,
      [JSON.stringify(tiers), check.adminId]
    );
    return res.json({ success: true, message: "Tier config saved" });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to save config: " + err.message });
  }
});

// ── GET /api/admin/tiers/history ──────────────────────────────────────────────
router.get("/history", async (req: Request, res: Response) => {
  const check = await checkAdminAuth(req, { fresh: true });
  if (!check.ok) return res.status(403).json({ success: false, error: "Admin access required" });
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const limit  = Math.min(200, parseInt(String(req.query.limit  || "50"), 10));
  const offset = Math.max(0,   parseInt(String(req.query.offset || "0"),  10));

  try {
    const result = await query(
      `SELECT
         h.id, h.old_tier, h.new_tier, h.monthly_orders, h.reason, h.created_at,
         u.first_name || ' ' || u.last_name AS user_name, u.phone, u.username
       FROM agent_tier_history h
       JOIN users u ON u.id = h.user_id
       ORDER BY h.created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    return res.json({ success: true, data: result.rows });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to load tier history" });
  }
});

export default router;
