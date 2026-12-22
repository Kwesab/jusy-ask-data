/**
 * Contact & Payment Settings — Super Admin only
 *
 * GET  /api/admin/contact-settings   — load all contact/payment config
 * POST /api/admin/contact-settings   — save all contact/payment config
 * GET  /api/public/payment-numbers   — public: which MoMo numbers to pay to
 */

import { Request, Response } from "express";
import { query, isDatabaseAvailable } from "../database";
import { checkAdminAuth } from "../utils/admin-auth";
import jwt from "jsonwebtoken";

function getUserRole(req: Request): string | null {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return null;
    const d = jwt.verify(token, process.env.JWT_SECRET!) as any;
    return d.role ?? null;
  } catch { return null; }
}

// ── GET /api/admin/contact-settings ──────────────────────────────────────────
export async function getContactSettings(req: Request, res: Response) {
  const check = await checkAdminAuth(req, { fresh: true });
  if (!check.ok) return res.status(403).json({ success: false, error: "Admin access required" });

  if (!isDatabaseAvailable())
    return res.status(503).json({ success: false, error: "Database not available" });

  try {
    const r = await query(
      `SELECT
         COALESCE(site_name, 'Just Ask Data')                AS "siteName",
         COALESCE(company_name, 'JEHUCAL E-Business Centre') AS "companyName",
         COALESCE(admin_phone, '')         AS "adminPhone",
         COALESCE(admin_email, '')         AS "adminEmail",
         COALESCE(whatsapp_number, '')     AS "whatsappNumber",
         COALESCE(support_email, '')       AS "supportEmail",
         COALESCE(admin_momo_number, '')   AS "generalMomoNumber",
         COALESCE(admin_momo_name, '')     AS "generalMomoName",
         COALESCE(mtn_momo_number, '')     AS "mtnMomoNumber",
         COALESCE(mtn_momo_name, '')       AS "mtnMomoName",
         COALESCE(telecel_momo_number, '') AS "telecelMomoNumber",
         COALESCE(telecel_momo_name, '')   AS "telecelMomoName",
         COALESCE(at_momo_number, '')      AS "atMomoNumber",
         COALESCE(at_momo_name, '')        AS "atMomoName"
       FROM platform_settings LIMIT 1`,
      []
    );

    const row = r.rows[0] ?? {};
    return res.json({ success: true, data: row });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to load settings" });
  }
}

// ── POST /api/admin/contact-settings ─────────────────────────────────────────
export async function saveContactSettings(req: Request, res: Response) {
  const check = await checkAdminAuth(req, { fresh: true });
  if (!check.ok) return res.status(403).json({ success: false, error: "Admin access required" });

  // Only super-admin can update these
  const role = getUserRole(req);
  if (role !== "super-admin") {
    return res.status(403).json({ success: false, error: "Super Admin access required to change contact and payment settings" });
  }

  if (!isDatabaseAvailable())
    return res.status(503).json({ success: false, error: "Database not available" });

  const {
    siteName, companyName,
    adminPhone, adminEmail,
    whatsappNumber, supportEmail,
    generalMomoNumber, generalMomoName,
    mtnMomoNumber, mtnMomoName,
    telecelMomoNumber, telecelMomoName,
    atMomoNumber, atMomoName,
  } = req.body as Record<string, string>;

  try {
    // Check if a row exists
    const existing = await query(`SELECT id FROM platform_settings LIMIT 1`, []);

    if (existing.rows.length === 0) {
      // Insert first row
      await query(
        `INSERT INTO platform_settings
           (site_name, company_name, admin_phone, admin_email,
            whatsapp_number, support_email,
            admin_momo_number, admin_momo_name,
            mtn_momo_number, mtn_momo_name,
            telecel_momo_number, telecel_momo_name,
            at_momo_number, at_momo_name,
            updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW())`,
        [
          siteName || "Just Ask Data",
          companyName || "JEHUCAL E-Business Centre",
          adminPhone || null, adminEmail || null,
          whatsappNumber || null, supportEmail || null,
          generalMomoNumber || null, generalMomoName || null,
          mtnMomoNumber || null, mtnMomoName || null,
          telecelMomoNumber || null, telecelMomoName || null,
          atMomoNumber || null, atMomoName || null,
        ]
      );
    } else {
      await query(
        `UPDATE platform_settings SET
           site_name            = COALESCE($1,  site_name),
           company_name         = COALESCE($2,  company_name),
           admin_phone          = $3,
           admin_email          = $4,
           whatsapp_number      = $5,
           support_email        = $6,
           admin_momo_number    = $7,
           admin_momo_name      = $8,
           mtn_momo_number      = $9,
           mtn_momo_name        = $10,
           telecel_momo_number  = $11,
           telecel_momo_name    = $12,
           at_momo_number       = $13,
           at_momo_name         = $14,
           updated_at           = NOW()
         WHERE id = $15`,
        [
          siteName || null,
          companyName || null,
          adminPhone || null, adminEmail || null,
          whatsappNumber || null, supportEmail || null,
          generalMomoNumber || null, generalMomoName || null,
          mtnMomoNumber || null, mtnMomoName || null,
          telecelMomoNumber || null, telecelMomoName || null,
          atMomoNumber || null, atMomoName || null,
          existing.rows[0].id,
        ]
      );
    }

    // Write audit log
    await query(
      `INSERT INTO admin_audit_logs (admin_id, action, reason_code, note)
       VALUES ($1, 'system_config_change', 'Contact & Payment Update',
               'Super Admin updated contact/payment settings')`,
      [check.adminId]
    ).catch(() => {});

    return res.json({ success: true, message: "Contact and payment settings saved" });
  } catch (err: any) {
    console.error("Save contact settings error:", err);
    return res.status(500).json({ success: false, error: "Failed to save: " + err.message });
  }
}

// ── GET /api/public/payment-numbers — public endpoint ─────────────────────────
export async function getPublicPaymentNumbers(req: Request, res: Response) {
  if (!isDatabaseAvailable())
    return res.json({ success: true, data: {} });

  try {
    const r = await query(
      `SELECT
         COALESCE(site_name, 'Just Ask Data')                AS "siteName",
         COALESCE(admin_momo_number, '')   AS "generalMomoNumber",
         COALESCE(admin_momo_name, '')     AS "generalMomoName",
         COALESCE(mtn_momo_number, '')     AS "mtnMomoNumber",
         COALESCE(mtn_momo_name, '')       AS "mtnMomoName",
         COALESCE(telecel_momo_number, '') AS "telecelMomoNumber",
         COALESCE(telecel_momo_name, '')   AS "telecelMomoName",
         COALESCE(at_momo_number, '')      AS "atMomoNumber",
         COALESCE(at_momo_name, '')        AS "atMomoName",
         COALESCE(whatsapp_number, '')     AS "whatsappNumber",
         COALESCE(support_email, '')       AS "supportEmail"
       FROM platform_settings LIMIT 1`,
      []
    );
    return res.json({ success: true, data: r.rows[0] ?? {} });
  } catch {
    return res.json({ success: true, data: {} });
  }
}
