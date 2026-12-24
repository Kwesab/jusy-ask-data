/**
 * Phone Blocking — Admin only
 *
 * GET  /api/admin/blocked-phones              — list blocked phones
 * POST /api/admin/blocked-phones              — block a single phone
 * POST /api/admin/blocked-phones/bulk         — block up to 500 phones
 * DELETE /api/admin/blocked-phones/:phone     — unblock a phone
 *
 * Enforcement: order creation checks this table before deducting wallet.
 */

import express, { Request, Response } from "express";
import { checkAdminAuth } from "../utils/admin-auth";
import { query, isDatabaseAvailable } from "../database";
import { normalizePhoneNumber } from "../utils/phone-validation";

const router = express.Router();

async function requireAdmin(req: Request, res: Response) {
  const check = await checkAdminAuth(req, { fresh: true });
  if (!check.ok) { res.status(403).json({ success: false, error: "Admin access required" }); return null; }
  return check.adminId;
}

// ── List blocked phones ───────────────────────────────────────────────────────
router.get("/", async (req: Request, res: Response) => {
  const adminId = await requireAdmin(req, res);
  if (!adminId) return;
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const search = String(req.query.search || "").trim();
  const limit  = Math.min(200, Math.max(1, parseInt(String(req.query.limit || "50"), 10)));
  const page   = Math.max(1, parseInt(String(req.query.page || "1"), 10));
  const offset = (page - 1) * limit;

  try {
    const where = search ? `WHERE phone ILIKE $3` : "";
    const params: any[] = [limit, offset, ...(search ? [`%${search}%`] : [])];

    const [rows, total] = await Promise.all([
      query(
        `SELECT phone, reason, is_blocked, blocked_by_name, created_at, updated_at
         FROM blocked_phones ${where}
         ORDER BY created_at DESC LIMIT $1 OFFSET $2`,
        params
      ),
      query(`SELECT COUNT(*)::int AS total FROM blocked_phones ${where}`, search ? [`%${search}%`] : []),
    ]);

    return res.json({
      success: true,
      data: rows.rows,
      pagination: { page, limit, total: total.rows[0]?.total ?? 0 },
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to load blocked phones" });
  }
});

// ── Block a single phone ──────────────────────────────────────────────────────
router.post("/", async (req: Request, res: Response) => {
  const adminId = await requireAdmin(req, res);
  if (!adminId) return;
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const { phoneNumber, reason } = req.body as any;
  if (!phoneNumber?.trim()) return res.status(400).json({ success: false, error: "phoneNumber is required" });

  const normalized = normalizePhoneNumber(String(phoneNumber).trim());

  // Get admin name for audit
  const adminRow = await query(`SELECT first_name, last_name FROM users WHERE id = $1`, [adminId]);
  const adminName = adminRow.rows[0] ? `${adminRow.rows[0].first_name} ${adminRow.rows[0].last_name}`.trim() : "Admin";

  try {
    await query(
      `INSERT INTO blocked_phones (phone, reason, is_blocked, blocked_by, blocked_by_name)
       VALUES ($1, $2, true, $3, $4)
       ON CONFLICT (phone) DO UPDATE SET
         is_blocked = true, reason = EXCLUDED.reason,
         blocked_by = EXCLUDED.blocked_by, blocked_by_name = EXCLUDED.blocked_by_name,
         updated_at = NOW()`,
      [normalized, reason?.trim() || null, adminId, adminName]
    );
    return res.json({ success: true, message: `${normalized} has been blocked` });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to block phone" });
  }
});

// ── Block phones in bulk (≤500) ───────────────────────────────────────────────
router.post("/bulk", async (req: Request, res: Response) => {
  const adminId = await requireAdmin(req, res);
  if (!adminId) return;
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const { phones, reason } = req.body as any;
  if (!Array.isArray(phones) || phones.length === 0)
    return res.status(400).json({ success: false, error: "phones array required" });
  if (phones.length > 500)
    return res.status(400).json({ success: false, error: "Maximum 500 phones per bulk block" });

  const adminRow = await query(`SELECT first_name, last_name FROM users WHERE id = $1`, [adminId]);
  const adminName = adminRow.rows[0] ? `${adminRow.rows[0].first_name} ${adminRow.rows[0].last_name}`.trim() : "Admin";

  try {
    let blocked = 0;
    for (const phone of phones) {
      const normalized = normalizePhoneNumber(String(phone).trim());
      if (!normalized) continue;
      await query(
        `INSERT INTO blocked_phones (phone, reason, is_blocked, blocked_by, blocked_by_name)
         VALUES ($1, $2, true, $3, $4)
         ON CONFLICT (phone) DO UPDATE SET is_blocked = true, reason = EXCLUDED.reason,
           blocked_by = EXCLUDED.blocked_by, blocked_by_name = EXCLUDED.blocked_by_name, updated_at = NOW()`,
        [normalized, reason?.trim() || null, adminId, adminName]
      ).catch(() => {});
      blocked++;
    }
    return res.json({ success: true, message: `${blocked} phone(s) blocked`, data: { blocked } });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Bulk block failed" });
  }
});

// ── Unblock a phone ───────────────────────────────────────────────────────────
router.delete("/:phone", async (req: Request, res: Response) => {
  const adminId = await requireAdmin(req, res);
  if (!adminId) return;
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const normalized = normalizePhoneNumber(req.params.phone);

  try {
    await query(
      `UPDATE blocked_phones SET is_blocked = false, updated_at = NOW() WHERE phone = $1`,
      [normalized]
    );
    return res.json({ success: true, message: `${normalized} has been unblocked` });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to unblock phone" });
  }
});

export default router;

/**
 * Check if a phone number is blocked.
 * Used by order creation, storefront checkout, and bulk order validation.
 */
export async function isPhoneBlocked(phone: string): Promise<boolean> {
  if (!isDatabaseAvailable()) return false;
  try {
    const normalized = normalizePhoneNumber(phone);
    // Check both 0XX and 233XX variants
    const r = await query(
      `SELECT 1 FROM blocked_phones
       WHERE phone IN ($1, $2) AND is_blocked = true LIMIT 1`,
      [
        normalized,
        normalized.startsWith("0") ? `233${normalized.slice(1)}` : normalized,
      ]
    );
    return r.rows.length > 0;
  } catch { return false; }
}
