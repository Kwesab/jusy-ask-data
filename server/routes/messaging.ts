/**
 * Internal Messaging Routes — JEHUCAL E-Business Centre
 *
 * GET  /api/messages/threads              — my conversations
 * POST /api/messages/threads              — start a new conversation (admin→agent or agent→admin)
 * GET  /api/messages/threads/:threadId    — messages in a thread
 * POST /api/messages/threads/:threadId    — send a message in a thread
 * PATCH /api/messages/threads/:threadId/read — mark thread as read
 * GET  /api/admin/messages/threads        — admin: all threads
 */

import express, { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { checkAdminAuth } from "../utils/admin-auth";
import { query, isDatabaseAvailable } from "../database";

const router = express.Router();

function getUserId(req: Request): string | null {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return null;
    const d = jwt.verify(token, process.env.JWT_SECRET!) as any;
    return d.userId ?? d.id ?? null;
  } catch { return null; }
}

async function isStaff(req: Request): Promise<boolean> {
  const check = await checkAdminAuth(req, { fresh: false });
  return check.ok === true;
}

// ── GET /api/messages/threads — my threads ────────────────────────────────────
router.get("/threads", async (req: Request, res: Response) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ success: false, error: "Not authenticated" });
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  try {
    const result = await query(
      `SELECT
         t.id, t.subject, t.created_at, t.updated_at,
         t.participant_a, t.participant_b,
         ua.first_name || ' ' || ua.last_name AS name_a, ua.phone AS phone_a, ua.role AS role_a,
         ub.first_name || ' ' || ub.last_name AS name_b, ub.phone AS phone_b, ub.role AS role_b,
         (SELECT content FROM message_items mi WHERE mi.thread_id = t.id ORDER BY mi.created_at DESC LIMIT 1) AS last_message,
         (SELECT created_at FROM message_items mi WHERE mi.thread_id = t.id ORDER BY mi.created_at DESC LIMIT 1) AS last_message_at,
         (SELECT COUNT(*)::int FROM message_items mi WHERE mi.thread_id = t.id AND mi.sender_id != $1 AND mi.read_at IS NULL) AS unread_count
       FROM message_threads t
       JOIN users ua ON ua.id = t.participant_a
       JOIN users ub ON ub.id = t.participant_b
       WHERE t.participant_a = $1 OR t.participant_b = $1
       ORDER BY COALESCE(t.updated_at, t.created_at) DESC
       LIMIT 100`,
      [userId]
    );

    return res.json({ success: true, data: result.rows.map((r: any) => {
      const isA = r.participant_a === userId;
      return {
        id: r.id,
        subject: r.subject,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        lastMessage: r.last_message,
        lastMessageAt: r.last_message_at,
        unreadCount: r.unread_count,
        other: {
          id: isA ? r.participant_b : r.participant_a,
          name: isA ? r.name_b : r.name_a,
          phone: isA ? r.phone_b : r.phone_a,
          role: isA ? r.role_b : r.role_a,
        },
      };
    })});
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to load threads" });
  }
});

// ── POST /api/messages/threads — start a conversation ────────────────────────
router.post("/threads", async (req: Request, res: Response) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ success: false, error: "Not authenticated" });
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const { recipientId, subject, message } = req.body as any;
  if (!recipientId) return res.status(400).json({ success: false, error: "recipientId required" });
  if (!message?.trim()) return res.status(400).json({ success: false, error: "message required" });

  try {
    // Confirm recipient exists
    const recipientRow = await query(`SELECT id, role FROM users WHERE id = $1 AND is_active = true`, [recipientId]);
    if (recipientRow.rows.length === 0)
      return res.status(404).json({ success: false, error: "Recipient not found" });

    // Check for existing thread between the two users
    const existing = await query(
      `SELECT id FROM message_threads
       WHERE (participant_a = $1 AND participant_b = $2)
          OR (participant_a = $2 AND participant_b = $1)
       LIMIT 1`,
      [userId, recipientId]
    );

    let threadId: string;
    if (existing.rows.length > 0) {
      threadId = existing.rows[0].id;
    } else {
      const created = await query(
        `INSERT INTO message_threads (participant_a, participant_b, subject)
         VALUES ($1,$2,$3) RETURNING id`,
        [userId, recipientId, subject?.trim().slice(0, 200) || "Message"]
      );
      threadId = created.rows[0].id;
    }

    // Insert the first message
    await query(
      `INSERT INTO message_items (thread_id, sender_id, content)
       VALUES ($1,$2,$3)`,
      [threadId, userId, message.trim().slice(0, 2000)]
    );

    // Update thread timestamp
    await query(`UPDATE message_threads SET updated_at = NOW() WHERE id = $1`, [threadId]);

    return res.status(201).json({ success: true, data: { threadId }, message: "Message sent" });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to send message" });
  }
});

// ── GET /api/messages/threads/:threadId — thread messages ─────────────────────
router.get("/threads/:threadId", async (req: Request, res: Response) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ success: false, error: "Not authenticated" });
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  try {
    // Verify user is a participant
    const threadRow = await query(
      `SELECT * FROM message_threads WHERE id = $1 AND (participant_a = $2 OR participant_b = $2)`,
      [req.params.threadId, userId]
    );
    if (threadRow.rows.length === 0)
      return res.status(404).json({ success: false, error: "Thread not found" });

    const messages = await query(
      `SELECT
         mi.id, mi.content, mi.created_at, mi.read_at,
         mi.sender_id,
         u.first_name || ' ' || u.last_name AS sender_name,
         u.role AS sender_role
       FROM message_items mi
       JOIN users u ON u.id = mi.sender_id
       WHERE mi.thread_id = $1
       ORDER BY mi.created_at ASC
       LIMIT 500`,
      [req.params.threadId]
    );

    // Mark received messages as read
    await query(
      `UPDATE message_items SET read_at = NOW()
       WHERE thread_id = $1 AND sender_id != $2 AND read_at IS NULL`,
      [req.params.threadId, userId]
    ).catch(() => {});

    return res.json({ success: true, data: { thread: threadRow.rows[0], messages: messages.rows } });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to load messages" });
  }
});

// ── POST /api/messages/threads/:threadId — reply ──────────────────────────────
router.post("/threads/:threadId", async (req: Request, res: Response) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ success: false, error: "Not authenticated" });
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const { message } = req.body as any;
  if (!message?.trim()) return res.status(400).json({ success: false, error: "message required" });

  try {
    const threadRow = await query(
      `SELECT id FROM message_threads WHERE id = $1 AND (participant_a = $2 OR participant_b = $2)`,
      [req.params.threadId, userId]
    );
    if (threadRow.rows.length === 0)
      return res.status(404).json({ success: false, error: "Thread not found" });

    const result = await query(
      `INSERT INTO message_items (thread_id, sender_id, content) VALUES ($1,$2,$3) RETURNING id, created_at`,
      [req.params.threadId, userId, message.trim().slice(0, 2000)]
    );

    await query(`UPDATE message_threads SET updated_at = NOW() WHERE id = $1`, [req.params.threadId]);

    return res.json({ success: true, data: result.rows[0] });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to send reply" });
  }
});

// ── GET /api/admin/messages/threads — admin: all threads ─────────────────────
router.get("/admin/threads", async (req: Request, res: Response) => {
  if (!(await isStaff(req)))
    return res.status(403).json({ success: false, error: "Staff access required" });
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const search = String(req.query.search || "").trim();
  const params: any[] = [];
  let where = "";
  if (search) {
    params.push(`%${search}%`);
    where = `WHERE ua.phone ILIKE $1 OR ub.phone ILIKE $1 OR ua.first_name ILIKE $1 OR ub.first_name ILIKE $1`;
  }

  try {
    const result = await query(
      `SELECT
         t.id, t.subject, t.created_at, t.updated_at,
         ua.first_name || ' ' || ua.last_name AS name_a, ua.phone AS phone_a, ua.role AS role_a,
         ub.first_name || ' ' || ub.last_name AS name_b, ub.phone AS phone_b, ub.role AS role_b,
         (SELECT content FROM message_items mi WHERE mi.thread_id = t.id ORDER BY mi.created_at DESC LIMIT 1) AS last_message,
         (SELECT COUNT(*)::int FROM message_items WHERE thread_id = t.id) AS message_count
       FROM message_threads t
       JOIN users ua ON ua.id = t.participant_a
       JOIN users ub ON ub.id = t.participant_b
       ${where}
       ORDER BY COALESCE(t.updated_at, t.created_at) DESC
       LIMIT 200`,
      params
    );
    return res.json({ success: true, data: result.rows });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to load threads" });
  }
});

export default router;
