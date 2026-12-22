/**
 * Storefront Routes — JEHUCAL E-Business Centre
 *
 * GET  /api/storefront/:username         — public: load agent + packages for /buy/:username
 * GET  /api/storefront/my/config         — agent: get own storefront config
 * PUT  /api/storefront/my/config         — agent: update storefront config
 * GET  /api/storefront/my/referrals      — agent: list referred users + fee history
 * GET  /api/storefront/my/stats          — agent: storefront performance stats
 */

import express, { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { query, isDatabaseAvailable } from "../database";

const router = express.Router();

function getUserId(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth?.startsWith("Bearer ")) return null;
  const token = auth.slice(7);
  if (!token || !process.env.JWT_SECRET) return null;
  try {
    const d = jwt.verify(token, process.env.JWT_SECRET) as any;
    return d.userId ?? d.id ?? null;
  } catch { return null; }
}

// ── Public: load agent storefront ─────────────────────────────────────────────
router.get("/storefront/:username", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable())
    return res.status(503).json({ success: false, error: "Database not available" });

  const username = String(req.params.username || "").toLowerCase().trim();
  if (!username)
    return res.status(400).json({ success: false, error: "Username required" });

  try {
    const agentResult = await query(
      `SELECT
         u.id, u.username, u.first_name, u.last_name, u.role, u.tier, u.is_active,
         u.referral_code,
         COALESCE(sc.display_name, u.first_name || ' ' || u.last_name) AS display_name,
         COALESCE(sc.tagline, 'Fast and reliable data bundles in Ghana') AS tagline,
         COALESCE(sc.accent_color, '#f59e0b') AS accent_color,
         sc.welcome_message,
         sc.show_whatsapp,
         u.whatsapp_number
       FROM users u
       LEFT JOIN storefront_configs sc ON sc.user_id = u.id
       WHERE LOWER(u.username) = $1
         AND u.role IN ('agent','sub-agent')
         AND u.is_active = true`,
      [username],
    );

    if (agentResult.rows.length === 0)
      return res.status(404).json({ success: false, error: "Agent storefront not found" });

    const agent = agentResult.rows[0];

    // Load packages with agent pricing (guest prices)
    const packagesResult = await query(
      `SELECT
         dp.id, dp.name, dp.size, dp.network, dp.expiry_days, dp.is_expiry,
         COALESCE(app.guest_price, dp.guest_price, dp.base_price) AS price,
         dp.base_price
       FROM data_packages dp
       LEFT JOIN agent_package_prices app
         ON app.package_id = dp.id AND app.user_id = $1
       WHERE dp.is_active = true AND dp.is_visible = true
       ORDER BY
         CASE dp.network
           WHEN 'mtn' THEN 1 WHEN 'mtn-express' THEN 2
           WHEN 'telecel' THEN 3 WHEN 'at-ishare' THEN 4
           WHEN 'at-bigtime' THEN 5 ELSE 6 END,
         CAST(REGEXP_REPLACE(dp.size, '[^0-9.]', '', 'g') AS NUMERIC) ASC`,
      [agent.id],
    );

    return res.json({
      success: true,
      data: {
        agent: {
          id: agent.id,
          username: agent.username,
          displayName: agent.display_name,
          tagline: agent.tagline,
          accentColor: agent.accent_color,
          welcomeMessage: agent.welcome_message,
          showWhatsapp: agent.show_whatsapp,
          whatsappNumber: agent.show_whatsapp ? agent.whatsapp_number : null,
          referralCode: agent.referral_code,
        },
        packages: packagesResult.rows.map((p: any) => ({
          id: p.id,
          name: p.name,
          size: p.size,
          network: p.network,
          price: Number(p.price),
          expiryDays: p.expiry_days,
          hasExpiry: p.is_expiry,
        })),
      },
    });
  } catch (err: any) {
    console.error("Storefront load error:", err);
    return res.status(500).json({ success: false, error: "Failed to load storefront" });
  }
});

// ── Agent: get own storefront config ──────────────────────────────────────────
router.get("/storefront/my/config", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable())
    return res.status(503).json({ success: false, error: "Database not available" });

  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ success: false, error: "Not authenticated" });

  try {
    const r = await query(
      `SELECT
         u.id, u.username, u.first_name, u.last_name, u.phone,
         u.referral_code, u.whatsapp_number,
         COALESCE(sc.display_name, u.first_name || ' ' || u.last_name) AS display_name,
         COALESCE(sc.tagline, '') AS tagline,
         COALESCE(sc.accent_color, '#f59e0b') AS accent_color,
         COALESCE(sc.welcome_message, '') AS welcome_message,
         COALESCE(sc.show_whatsapp, false) AS show_whatsapp
       FROM users u
       LEFT JOIN storefront_configs sc ON sc.user_id = u.id
       WHERE u.id = $1`,
      [userId],
    );

    if (r.rows.length === 0)
      return res.status(404).json({ success: false, error: "User not found" });

    const u = r.rows[0];
    return res.json({
      success: true,
      data: {
        username: u.username,
        displayName: u.display_name,
        tagline: u.tagline,
        accentColor: u.accent_color,
        welcomeMessage: u.welcome_message,
        showWhatsapp: u.show_whatsapp,
        whatsappNumber: u.whatsapp_number,
        referralCode: u.referral_code,
        storefrontUrl: u.username ? `/buy/${u.username}` : null,
        referralUrl: u.referral_code ? `/signup?ref=${u.referral_code}` : null,
      },
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to load config" });
  }
});

// ── Agent: update storefront config ───────────────────────────────────────────
router.put("/storefront/my/config", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable())
    return res.status(503).json({ success: false, error: "Database not available" });

  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ success: false, error: "Not authenticated" });

  const { displayName, tagline, accentColor, welcomeMessage, showWhatsapp } = req.body as any;

  // Basic validation
  if (displayName !== undefined && String(displayName).trim().length < 2)
    return res.status(400).json({ success: false, error: "Display name must be at least 2 characters" });

  if (accentColor !== undefined && !/^#[0-9a-fA-F]{6}$/.test(accentColor))
    return res.status(400).json({ success: false, error: "Invalid accent color. Use a hex color like #f59e0b" });

  try {
    await query(
      `INSERT INTO storefront_configs (user_id, display_name, tagline, accent_color, welcome_message, show_whatsapp)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id) DO UPDATE SET
         display_name   = COALESCE(EXCLUDED.display_name, storefront_configs.display_name),
         tagline        = COALESCE(EXCLUDED.tagline, storefront_configs.tagline),
         accent_color   = COALESCE(EXCLUDED.accent_color, storefront_configs.accent_color),
         welcome_message= COALESCE(EXCLUDED.welcome_message, storefront_configs.welcome_message),
         show_whatsapp  = COALESCE(EXCLUDED.show_whatsapp, storefront_configs.show_whatsapp),
         updated_at     = NOW()`,
      [
        userId,
        displayName ? String(displayName).trim().slice(0, 80) : null,
        tagline !== undefined ? String(tagline).trim().slice(0, 120) : null,
        accentColor || null,
        welcomeMessage !== undefined ? String(welcomeMessage).trim().slice(0, 300) : null,
        showWhatsapp !== undefined ? Boolean(showWhatsapp) : null,
      ],
    );

    return res.json({ success: true, message: "Storefront updated" });
  } catch (err: any) {
    console.error("Storefront update error:", err);
    return res.status(500).json({ success: false, error: "Failed to update storefront" });
  }
});

// ── Agent: referral stats ──────────────────────────────────────────────────────
router.get("/storefront/my/referrals", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable())
    return res.status(503).json({ success: false, error: "Database not available" });

  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ success: false, error: "Not authenticated" });

  try {
    const [referred, fees] = await Promise.all([
      // People I referred (sub-agents under me)
      query(
        `SELECT id, first_name, last_name, phone, username, is_active, created_at
         FROM users WHERE referrer_id = $1 ORDER BY created_at DESC`,
        [userId],
      ),
      // Referral fee credits I received
      query(
        `SELECT id, amount, description, created_at, metadata
         FROM wallet_transactions
         WHERE user_id = $1
           AND type = 'credit'
           AND (description ILIKE '%referral fee%' OR COALESCE(metadata->>'kind','') = 'referral_fee')
         ORDER BY created_at DESC`,
        [userId],
      ),
    ]);

    const totalEarned = fees.rows.reduce((s: number, r: any) => s + Number(r.amount), 0);

    return res.json({
      success: true,
      data: {
        totalReferred: referred.rows.length,
        activeReferred: referred.rows.filter((r: any) => r.is_active).length,
        totalEarned,
        referred: referred.rows.map((r: any) => ({
          id: r.id,
          name: `${r.first_name} ${r.last_name}`.trim(),
          phone: r.phone,
          username: r.username,
          isActive: r.is_active,
          joinedAt: r.created_at,
        })),
        fees: fees.rows.map((r: any) => ({
          id: r.id,
          amount: Number(r.amount),
          description: r.description,
          createdAt: r.created_at,
          referredPhone: r.metadata?.referred_phone ?? null,
        })),
      },
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to load referral stats" });
  }
});

// ── Agent: storefront performance stats ───────────────────────────────────────
router.get("/storefront/my/stats", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable())
    return res.status(503).json({ success: false, error: "Database not available" });

  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ success: false, error: "Not authenticated" });

  try {
    const [salesStats, topPackages] = await Promise.all([
      query(
        `SELECT
           COUNT(*) FILTER (WHERE status = 'completed') AS total_sales,
           COALESCE(SUM(amount) FILTER (WHERE status = 'completed'), 0) AS total_revenue,
           COUNT(*) FILTER (WHERE status = 'completed' AND DATE(created_at) = CURRENT_DATE) AS today_sales,
           COALESCE(SUM(amount) FILTER (WHERE status = 'completed' AND DATE(created_at) = CURRENT_DATE), 0) AS today_revenue,
           COUNT(*) FILTER (WHERE status = 'completed' AND created_at >= DATE_TRUNC('month', NOW())) AS month_sales,
           COALESCE(SUM(amount) FILTER (WHERE status = 'completed' AND created_at >= DATE_TRUNC('month', NOW())), 0) AS month_revenue
         FROM orders WHERE user_id = $1`,
        [userId],
      ),
      query(
        `SELECT package_name, network, COUNT(*) AS cnt, SUM(amount) AS revenue
         FROM orders WHERE user_id = $1 AND status = 'completed'
         GROUP BY package_name, network ORDER BY cnt DESC LIMIT 5`,
        [userId],
      ),
    ]);

    const s = salesStats.rows[0];
    return res.json({
      success: true,
      data: {
        totalSales: Number(s.total_sales),
        totalRevenue: Number(s.total_revenue),
        todaySales: Number(s.today_sales),
        todayRevenue: Number(s.today_revenue),
        monthSales: Number(s.month_sales),
        monthRevenue: Number(s.month_revenue),
        topPackages: topPackages.rows.map((r: any) => ({
          name: r.package_name,
          network: r.network,
          count: Number(r.cnt),
          revenue: Number(r.revenue),
        })),
      },
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to load stats" });
  }
});

export default router;
