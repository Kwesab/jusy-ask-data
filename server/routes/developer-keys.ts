/**
 * Admin API — Developer Key Management
 * Mounted at /api/admin/developer-keys
 *
 * POST   /                     → issue a new API key (bound to a user account)
 * GET    /                     → list all keys (with bound user info + usage stats)
 * GET    /users/search         → search platform users to bind a key to
 * PATCH  /:id                  → update a key (name, limits, networks, notes)
 * DELETE /:id                  → revoke a key
 * POST   /:id/reset-usage      → reset daily/monthly counters
 */

import { Router, Request, Response } from "express";
import { checkAdminAuth } from "../utils/admin-auth";
import { query, isDatabaseAvailable } from "../database";
import { generateApiKey } from "../middleware/apiKeyAuth";

const router = Router();

// ── Admin auth helper ─────────────────────────────────────────────────────────

async function requireAdmin(
  req: Request,
  res: Response
): Promise<{ adminId: string } | null> {
  const check = await checkAdminAuth(req, { fresh: true });
  if (check.ok === false) {
    res.status(check.status).json({ success: false, error: check.error });
    return null;
  }
  return { adminId: check.adminId };
}

function notAvailable(res: Response) {
  return res.status(503).json({ success: false, error: "Database unavailable." });
}

const VALID_NETWORKS = ["mtn", "telecel", "at-ishare", "at-bigtime"];

// ── GET /users/search — find a user to bind a key to ─────────────────────────
// Must be registered BEFORE /:id routes to avoid "search" matching as an id.

router.get("/users/search", async (req: Request, res: Response) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (!isDatabaseAvailable()) return notAvailable(res);

  const { q } = req.query as { q?: string };
  if (!q || q.trim().length < 2) {
    return res.status(400).json({ success: false, error: "Search query must be at least 2 characters." });
  }

  try {
    const result = await query(
      `SELECT id, phone, first_name, last_name, role, wallet_balance, is_active
       FROM users
       WHERE is_active = true
         AND (
           phone ILIKE $1
           OR first_name ILIKE $1
           OR last_name  ILIKE $1
           OR (first_name || ' ' || last_name) ILIKE $1
         )
       ORDER BY first_name, last_name
       LIMIT 10`,
      [`%${q.trim()}%`]
    );

    res.json({
      success: true,
      data: result.rows.map((u: any) => ({
        id: u.id,
        phone: u.phone,
        name: `${u.first_name} ${u.last_name}`.trim(),
        role: u.role,
        walletBalance: Number(u.wallet_balance),
        isActive: u.is_active,
      })),
    });
  } catch (error: any) {
    console.error("[Dev Keys] GET /users/search error:", error.message);
    res.status(500).json({ success: false, error: "Search failed." });
  }
});

// ── POST / — issue a new key ──────────────────────────────────────────────────

router.post("/", async (req: Request, res: Response) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (!isDatabaseAvailable()) return notAvailable(res);

  const {
    name,
    userId,
    allowedNetworks = VALID_NETWORKS,
    dailyLimit = 500,
    monthlyLimit = 5000,
    notes,
  } = req.body as {
    name?: string;
    userId?: string;
    allowedNetworks?: string[];
    dailyLimit?: number;
    monthlyLimit?: number;
    notes?: string;
  };

  if (!name?.trim()) {
    return res.status(400).json({ success: false, error: "name is required." });
  }

  if (!userId?.trim()) {
    return res.status(400).json({ success: false, error: "userId is required. The key must be bound to a platform user." });
  }

  // Verify the user exists
  const userCheck = await query(
    `SELECT id, first_name, last_name, phone, role FROM users WHERE id = $1 AND is_active = true`,
    [userId]
  );
  if (userCheck.rows.length === 0) {
    return res.status(404).json({ success: false, error: "User not found or inactive." });
  }
  const boundUser = userCheck.rows[0];

  // Validate networks
  const nets = Array.isArray(allowedNetworks) ? allowedNetworks : VALID_NETWORKS;
  const invalidNets = nets.filter((n) => !VALID_NETWORKS.includes(n));
  if (invalidNets.length) {
    return res.status(400).json({
      success: false,
      error: `Invalid network(s): ${invalidNets.join(", ")}. Must be one of: ${VALID_NETWORKS.join(", ")}.`,
    });
  }

  try {
    const { raw, prefix, hash } = generateApiKey();

    const result = await query(
      `INSERT INTO developer_api_keys
         (name, key_hash, key_prefix, user_id,
          allowed_networks, daily_limit, monthly_limit, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id, name, key_prefix, user_id,
                 allowed_networks, daily_limit, monthly_limit,
                 notes, is_active, created_at`,
      [
        name.trim(),
        hash,
        prefix,
        userId,
        nets,
        Number(dailyLimit),
        Number(monthlyLimit),
        notes?.trim() ?? null,
        admin.adminId,
      ]
    );

    const row = result.rows[0];

    res.status(201).json({
      success: true,
      data: {
        ...row,
        boundUser: {
          id: boundUser.id,
          name: `${boundUser.first_name} ${boundUser.last_name}`.trim(),
          phone: boundUser.phone,
          role: boundUser.role,
        },
        apiKey: raw,
        message: "Copy your API key now. It will not be shown again. Pass it as the X-API-Key header.",
      },
    });
  } catch (error: any) {
    console.error("[Dev Keys] POST / error:", error.message);
    res.status(500).json({ success: false, error: "Failed to issue API key." });
  }
});

// ── GET / — list keys ─────────────────────────────────────────────────────────

router.get("/", async (req: Request, res: Response) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (!isDatabaseAvailable()) return notAvailable(res);

  try {
    const result = await query(
      `SELECT
         k.id, k.name, k.key_prefix, k.user_id,
         k.allowed_networks, k.daily_limit, k.monthly_limit,
         k.requests_today, k.requests_month,
         k.last_used_at, k.last_reset_date,
         k.notes, k.is_active, k.created_at, k.revoked_at,
         u.first_name || ' ' || u.last_name AS user_name,
         u.phone AS user_phone,
         u.role  AS user_role,
         u.wallet_balance AS user_wallet_balance
       FROM developer_api_keys k
       LEFT JOIN users u ON u.id = k.user_id
       ORDER BY k.created_at DESC`
    );

    res.json({ success: true, data: { keys: result.rows } });
  } catch (error: any) {
    console.error("[Dev Keys] GET / error:", error.message);
    res.status(500).json({ success: false, error: "Failed to list API keys." });
  }
});

// ── PATCH /:id — update a key ─────────────────────────────────────────────────

router.patch("/:id", async (req: Request, res: Response) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (!isDatabaseAvailable()) return notAvailable(res);

  const { id } = req.params;
  const { name, allowedNetworks, dailyLimit, monthlyLimit, notes } =
    req.body as Record<string, any>;

  const sets: string[] = [];
  const params: any[]  = [];
  let i = 1;

  if (name !== undefined)           { sets.push(`name = $${i++}`);           params.push(name.trim()); }
  if (notes !== undefined)          { sets.push(`notes = $${i++}`);          params.push(notes?.trim() ?? null); }
  if (dailyLimit !== undefined)     { sets.push(`daily_limit = $${i++}`);    params.push(Number(dailyLimit)); }
  if (monthlyLimit !== undefined)   { sets.push(`monthly_limit = $${i++}`);  params.push(Number(monthlyLimit)); }

  if (allowedNetworks !== undefined) {
    const nets = Array.isArray(allowedNetworks) ? allowedNetworks : [];
    const invalid = nets.filter((n: string) => !VALID_NETWORKS.includes(n));
    if (invalid.length) {
      return res.status(400).json({ success: false, error: `Invalid network(s): ${invalid.join(", ")}.` });
    }
    sets.push(`allowed_networks = $${i++}`);
    params.push(nets);
  }

  if (sets.length === 0) {
    return res.status(400).json({ success: false, error: "No fields to update." });
  }

  params.push(id);

  try {
    const result = await query(
      `UPDATE developer_api_keys SET ${sets.join(", ")} WHERE id = $${i}
       RETURNING id, name, key_prefix, user_id,
                 allowed_networks, daily_limit, monthly_limit, notes, is_active`,
      params
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: "API key not found." });
    }

    res.json({ success: true, data: result.rows[0] });
  } catch (error: any) {
    console.error("[Dev Keys] PATCH /:id error:", error.message);
    res.status(500).json({ success: false, error: "Failed to update API key." });
  }
});

// ── DELETE /:id — revoke a key ────────────────────────────────────────────────

router.delete("/:id", async (req: Request, res: Response) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (!isDatabaseAvailable()) return notAvailable(res);

  try {
    const result = await query(
      `UPDATE developer_api_keys
       SET is_active = false, revoked_at = NOW()
       WHERE id = $1
       RETURNING id, name, key_prefix`,
      [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: "API key not found." });
    }

    res.json({
      success: true,
      message: `Key '${result.rows[0].name}' (${result.rows[0].key_prefix}…) has been revoked.`,
    });
  } catch (error: any) {
    console.error("[Dev Keys] DELETE /:id error:", error.message);
    res.status(500).json({ success: false, error: "Failed to revoke API key." });
  }
});

// ── POST /:id/reset-usage ─────────────────────────────────────────────────────

router.post("/:id/reset-usage", async (req: Request, res: Response) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  if (!isDatabaseAvailable()) return notAvailable(res);

  try {
    const result = await query(
      `UPDATE developer_api_keys
       SET requests_today = 0, requests_month = 0, last_reset_date = CURRENT_DATE
       WHERE id = $1
       RETURNING id, name`,
      [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: "API key not found." });
    }

    res.json({
      success: true,
      message: `Usage counters reset for key '${result.rows[0].name}'.`,
    });
  } catch (error: any) {
    console.error("[Dev Keys] POST /:id/reset-usage error:", error.message);
    res.status(500).json({ success: false, error: "Failed to reset usage." });
  }
});

export default router;


