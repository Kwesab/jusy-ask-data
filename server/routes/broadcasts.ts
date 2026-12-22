/**
 * SMS Broadcast Routes — JEHUCAL E-Business Centre
 *
 * POST /api/admin/broadcasts          — create + send a broadcast
 * GET  /api/admin/broadcasts          — list broadcasts
 * GET  /api/admin/broadcasts/:id      — detail + delivery report
 * POST /api/admin/broadcasts/:id/retry — retry failed sends
 */

import express, { Request, Response } from "express";
import { checkAdminAuth } from "../utils/admin-auth";
import { query, isDatabaseAvailable } from "../database";
import smsService from "../services/sms";

const router = express.Router();

async function requireAdmin(req: Request, res: Response): Promise<string | null> {
  const check = await checkAdminAuth(req, { fresh: true });
  if (!check.ok) { res.status(403).json({ success: false, error: "Admin access required" }); return null; }
  return check.adminId;
}

// ── POST /api/admin/broadcasts ────────────────────────────────────────────────
router.post("/", async (req: Request, res: Response) => {
  const adminId = await requireAdmin(req, res);
  if (!adminId) return;
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const { message, audience, audienceValue, subject } = req.body as {
    message?: string;
    audience?: string;    // "all" | "role" | "tier" | "network" | "specific"
    audienceValue?: string;
    subject?: string;
  };

  if (!message?.trim() || message.trim().length < 5)
    return res.status(400).json({ success: false, error: "Message must be at least 5 characters" });

  const VALID_AUDIENCES = ["all", "role", "tier", "network", "specific"];
  if (!audience || !VALID_AUDIENCES.includes(audience))
    return res.status(400).json({ success: false, error: "Invalid audience" });

  if (["role", "tier", "network"].includes(audience) && !audienceValue)
    return res.status(400).json({ success: false, error: `audienceValue required for audience="${audience}"` });

  try {
    // Build recipient list
    let recipientQuery = `
      SELECT id, phone, first_name, last_name, role, tier
      FROM users
      WHERE is_active = true AND phone NOT LIKE 'del-%'
    `;
    const params: any[] = [];
    let p = 1;

    if (audience === "role" && audienceValue) {
      recipientQuery += ` AND role = $${p++}`;
      params.push(audienceValue);
    } else if (audience === "tier" && audienceValue) {
      recipientQuery += ` AND tier = $${p++}`;
      params.push(audienceValue);
    } else if (audience === "network" && audienceValue) {
      // Agents who ordered on this network
      recipientQuery += ` AND id IN (
        SELECT DISTINCT user_id FROM orders WHERE network = $${p++}
      )`;
      params.push(audienceValue);
    } else if (audience === "specific" && audienceValue) {
      // Comma-separated phone numbers
      const phones = audienceValue.split(",").map(p => p.trim()).filter(Boolean);
      recipientQuery += ` AND phone = ANY($${p++}::text[])`;
      params.push(phones);
    }
    // "all" — no extra filter

    const recipients = await query(recipientQuery, params);

    if (recipients.rows.length === 0)
      return res.status(400).json({ success: false, error: "No recipients found for this audience" });

    // Create broadcast record
    const broadcastResult = await query(
      `INSERT INTO sms_broadcasts
         (created_by, subject, message, audience, audience_value,
          total_recipients, status)
       VALUES ($1,$2,$3,$4,$5,$6,'sending')
       RETURNING id`,
      [adminId, subject?.trim() || null, message.trim(), audience, audienceValue || null, recipients.rows.length]
    );
    const broadcastId = broadcastResult.rows[0].id;

    // Send asynchronously — respond immediately with broadcastId
    res.json({
      success: true,
      data: { broadcastId, totalRecipients: recipients.rows.length },
      message: `Sending to ${recipients.rows.length} recipient${recipients.rows.length !== 1 ? "s" : ""}…`,
    });

    // Fire sends in background
    sendBroadcast(broadcastId, recipients.rows, message.trim()).catch(err =>
      console.error("Broadcast send error:", err?.message)
    );
  } catch (err: any) {
    console.error("Broadcast create error:", err);
    return res.status(500).json({ success: false, error: "Failed to create broadcast" });
  }
});

// ── GET /api/admin/broadcasts ─────────────────────────────────────────────────
router.get("/", async (req: Request, res: Response) => {
  const adminId = await requireAdmin(req, res);
  if (!adminId) return;
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const limit  = Math.min(100, parseInt(String(req.query.limit || "20"), 10));
  const offset = Math.max(0, parseInt(String(req.query.offset || "0"), 10));

  try {
    const result = await query(
      `SELECT
         b.id, b.subject, b.message, b.audience, b.audience_value,
         b.total_recipients, b.sent_count, b.failed_count, b.status,
         b.created_at,
         u.first_name || ' ' || u.last_name AS created_by_name
       FROM sms_broadcasts b
       LEFT JOIN users u ON u.id = b.created_by
       ORDER BY b.created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    return res.json({ success: true, data: result.rows });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to load broadcasts" });
  }
});

// ── GET /api/admin/broadcasts/:id ─────────────────────────────────────────────
router.get("/:id", async (req: Request, res: Response) => {
  const adminId = await requireAdmin(req, res);
  if (!adminId) return;
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  try {
    const [bcast, deliveries] = await Promise.all([
      query(`SELECT * FROM sms_broadcasts WHERE id = $1`, [req.params.id]),
      query(
        `SELECT phone, first_name, last_name, status, error, sent_at
         FROM sms_broadcast_deliveries WHERE broadcast_id = $1
         ORDER BY sent_at DESC LIMIT 500`,
        [req.params.id]
      ),
    ]);

    if (bcast.rows.length === 0)
      return res.status(404).json({ success: false, error: "Broadcast not found" });

    return res.json({
      success: true,
      data: { ...bcast.rows[0], deliveries: deliveries.rows },
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to load broadcast" });
  }
});

// ── Background sender ─────────────────────────────────────────────────────────
async function sendBroadcast(broadcastId: string, recipients: any[], message: string) {
  let sent = 0, failed = 0;

  for (const recipient of recipients) {
    let status = "sent";
    let error: string | null = null;

    try {
      await smsService.send(recipient.phone, "broadcast", message);
      sent++;
    } catch (err: any) {
      status = "failed";
      error = err?.message || "Unknown error";
      failed++;
    }

    // Record delivery
    await query(
      `INSERT INTO sms_broadcast_deliveries
         (broadcast_id, user_id, phone, first_name, last_name, status, error, sent_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
       ON CONFLICT DO NOTHING`,
      [broadcastId, recipient.id, recipient.phone, recipient.first_name, recipient.last_name, status, error]
    ).catch(() => {});
  }

  // Update broadcast totals
  await query(
    `UPDATE sms_broadcasts
     SET sent_count = $1, failed_count = $2, status = 'completed', completed_at = NOW()
     WHERE id = $3`,
    [sent, failed, broadcastId]
  ).catch(() => {});

  console.log(`📢 Broadcast ${broadcastId} done: ${sent} sent, ${failed} failed`);
}

export default router;
