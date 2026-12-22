/**
 * Complaints / Support Ticket Routes — JEHUCAL E-Business Centre
 *
 * User endpoints (JWT required):
 *   POST   /api/issues                    — submit a complaint
 *   GET    /api/issues/mine               — my own complaints
 *   POST   /api/issues/:id/reply          — agent adds a message to their ticket
 *
 * Support / Admin endpoints:
 *   GET    /api/issues/admin              — all complaints (filterable)
 *   GET    /api/issues/admin/:id          — single complaint detail
 *   PATCH  /api/issues/:id/status         — update status + reply
 *   PATCH  /api/issues/:id/assign         — assign to a support officer
 *   PATCH  /api/issues/:id/escalate       — escalate to admin
 *   DELETE /api/issues/:id               — admin delete
 */

import { Router, Request, Response } from "express";
import { checkAdminAuth } from "../utils/admin-auth";
import jwt from "jsonwebtoken";
import { query, isDatabaseAvailable } from "../database";

const router = Router();
const JWT_SECRET = process.env.JWT_SECRET!;

// ── Auth helpers ──────────────────────────────────────────────────────────────

function getUserId(req: Request): string | null {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return null;
    const decoded = jwt.verify(token, JWT_SECRET) as any;
    return decoded.userId ?? decoded.id ?? null;
  } catch { return null; }
}

function getUserRole(req: Request): string | null {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return null;
    const decoded = jwt.verify(token, JWT_SECRET) as any;
    return decoded.role ?? null;
  } catch { return null; }
}

async function isStaff(req: Request): Promise<boolean> {
  const role = getUserRole(req);
  if (["super-admin", "admin", "support", "finance"].includes(role || "")) return true;
  const check = await checkAdminAuth(req, { fresh: false });
  return check.ok === true;
}

function notAvailable(res: Response) {
  return res.status(503).json({ success: false, error: "Service temporarily unavailable." });
}

// JEHUCAL complaint categories from the spec
const VALID_CATEGORIES = [
  "failed_order",
  "delivered_not_received",
  "wallet_funding",
  "cashout",
  "refund",
  "account",
  "technical",
  "other",
];
const VALID_STATUSES = ["open", "in_progress", "resolved", "closed", "escalated"];

// ── POST /api/issues ──────────────────────────────────────────────────────────

router.post("/", async (req: Request, res: Response) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ success: false, error: "Authentication required." });
  if (!isDatabaseAvailable()) return notAvailable(res);

  const { subject, category = "other", description, relatedOrderId, relatedTransactionId } =
    req.body as any;

  if (!subject?.trim())     return res.status(400).json({ success: false, error: "subject is required." });
  if (!description?.trim()) return res.status(400).json({ success: false, error: "description is required." });

  const cat = VALID_CATEGORIES.includes(category) ? category : "other";

  try {
    // Add columns if they don't exist yet (safe on existing DBs)
    const result = await query(
      `INSERT INTO user_issues
         (user_id, subject, category, description, related_order_id, related_transaction_id)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id, subject, category, status, created_at`,
      [
        userId,
        subject.trim().slice(0, 200),
        cat,
        description.trim().slice(0, 2000),
        relatedOrderId || null,
        relatedTransactionId || null,
      ]
    );

    res.status(201).json({
      success: true,
      data: result.rows[0],
      message: "Complaint submitted. Our support team will respond shortly.",
    });
  } catch (err: any) {
    console.error("[Issues] POST error:", err.message);
    res.status(500).json({ success: false, error: "Failed to submit complaint." });
  }
});

// ── GET /api/issues/mine ──────────────────────────────────────────────────────

router.get("/mine", async (req: Request, res: Response) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ success: false, error: "Authentication required." });
  if (!isDatabaseAvailable()) return notAvailable(res);

  try {
    const result = await query(
      `SELECT id, subject, category, description, status, priority,
              admin_reply, replied_at, assigned_to_name,
              related_order_id, related_transaction_id,
              created_at, updated_at
       FROM user_issues
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [userId]
    );
    res.json({ success: true, data: result.rows });
  } catch (err: any) {
    res.status(500).json({ success: false, error: "Failed to fetch complaints." });
  }
});

// ── POST /api/issues/:id/reply — user adds a follow-up message ────────────────

router.post("/:id/reply", async (req: Request, res: Response) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ success: false, error: "Authentication required." });
  if (!isDatabaseAvailable()) return notAvailable(res);

  const { message } = req.body as any;
  if (!message?.trim()) return res.status(400).json({ success: false, error: "message is required." });

  try {
    // Confirm the issue belongs to this user
    const check = await query(
      `SELECT id, status FROM user_issues WHERE id = $1 AND user_id = $2`,
      [req.params.id, userId]
    );
    if (check.rows.length === 0)
      return res.status(404).json({ success: false, error: "Complaint not found." });
    if (check.rows[0].status === "closed")
      return res.status(400).json({ success: false, error: "This complaint is closed." });

    // Append to messages JSON array
    await query(
      `UPDATE user_issues
       SET messages = COALESCE(messages, '[]'::jsonb) || $1::jsonb,
           status   = CASE WHEN status = 'resolved' THEN 'open' ELSE status END,
           updated_at = NOW()
       WHERE id = $2`,
      [
        JSON.stringify([{ from: "user", userId, message: message.trim(), at: new Date().toISOString() }]),
        req.params.id,
      ]
    );

    res.json({ success: true, message: "Reply added." });
  } catch (err: any) {
    res.status(500).json({ success: false, error: "Failed to add reply." });
  }
});

// ── GET /api/issues/admin — staff: all complaints ─────────────────────────────

router.get("/admin", async (req: Request, res: Response) => {
  if (!(await isStaff(req)))
    return res.status(403).json({ success: false, error: "Staff access required." });
  if (!isDatabaseAvailable()) return notAvailable(res);

  const { status, category, priority, assignedTo, search } = req.query as Record<string, string>;
  const conditions: string[] = [];
  const params: any[] = [];
  let i = 1;

  if (status   && VALID_STATUSES.includes(status))     { conditions.push(`i.status   = $${i++}`); params.push(status); }
  if (category && VALID_CATEGORIES.includes(category)) { conditions.push(`i.category = $${i++}`); params.push(category); }
  if (priority)  { conditions.push(`i.priority = $${i++}`); params.push(priority); }
  if (assignedTo){ conditions.push(`i.assigned_to = $${i++}`); params.push(assignedTo); }
  if (search)    {
    params.push(`%${search}%`);
    conditions.push(`(i.subject ILIKE $${i} OR u.phone ILIKE $${i} OR u.first_name ILIKE $${i})`);
    i++;
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

  try {
    const [issues, counts] = await Promise.all([
      query(
        `SELECT
           i.id, i.subject, i.category, i.description, i.status, i.priority,
           i.admin_reply, i.replied_at, i.assigned_to, i.assigned_to_name,
           i.escalated_at, i.related_order_id, i.related_transaction_id,
           i.messages, i.created_at, i.updated_at,
           u.first_name || ' ' || u.last_name AS user_name,
           u.phone AS user_phone, u.id AS user_id, u.role AS user_role
         FROM user_issues i
         JOIN users u ON u.id = i.user_id
         ${where}
         ORDER BY
           CASE i.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 ELSE 4 END,
           CASE i.status   WHEN 'escalated' THEN 1 WHEN 'open' THEN 2 WHEN 'in_progress' THEN 3 ELSE 4 END,
           i.created_at DESC
         LIMIT 200`,
        params
      ),
      query(`SELECT status, COUNT(*)::int AS count FROM user_issues GROUP BY status`),
    ]);

    const summary = Object.fromEntries(counts.rows.map((r: any) => [r.status, r.count]));
    res.json({ success: true, data: { issues: issues.rows, summary } });
  } catch (err: any) {
    res.status(500).json({ success: false, error: "Failed to fetch complaints." });
  }
});

// ── GET /api/issues/admin/:id — single complaint detail ──────────────────────

router.get("/admin/:id", async (req: Request, res: Response) => {
  if (!(await isStaff(req)))
    return res.status(403).json({ success: false, error: "Staff access required." });
  if (!isDatabaseAvailable()) return notAvailable(res);

  try {
    const result = await query(
      `SELECT
         i.*, u.first_name || ' ' || u.last_name AS user_name,
         u.phone AS user_phone, u.id AS user_id, u.role AS user_role,
         o.package_name, o.phone_number AS order_phone, o.network, o.amount AS order_amount, o.status AS order_status
       FROM user_issues i
       JOIN users u ON u.id = i.user_id
       LEFT JOIN orders o ON o.id = i.related_order_id
       WHERE i.id = $1`,
      [req.params.id]
    );
    if (result.rows.length === 0)
      return res.status(404).json({ success: false, error: "Complaint not found." });
    res.json({ success: true, data: result.rows[0] });
  } catch (err: any) {
    res.status(500).json({ success: false, error: "Failed to fetch complaint." });
  }
});

// ── PATCH /api/issues/:id/status — staff: update status + reply ───────────────

router.patch("/:id/status", async (req: Request, res: Response) => {
  if (!(await isStaff(req)))
    return res.status(403).json({ success: false, error: "Staff access required." });
  if (!isDatabaseAvailable()) return notAvailable(res);

  const staffId = getUserId(req);
  const { status, adminReply, priority } = req.body as any;

  if (status && !VALID_STATUSES.includes(status))
    return res.status(400).json({ success: false, error: `Invalid status.` });

  const sets: string[] = ["updated_at = NOW()"];
  const params: any[]  = [];
  let i = 1;

  if (status)   { sets.push(`status   = $${i++}`); params.push(status); }
  if (priority) { sets.push(`priority = $${i++}`); params.push(priority); }
  if (adminReply !== undefined) {
    sets.push(`admin_reply = $${i++}`, `replied_by = $${i++}`, `replied_at = NOW()`);
    params.push(adminReply.trim() || null, staffId);
    // Append to messages thread
    sets.push(`messages = COALESCE(messages,'[]'::jsonb) || $${i++}::jsonb`);
    params.push(JSON.stringify([{
      from: "staff", staffId,
      message: adminReply.trim(),
      at: new Date().toISOString(),
    }]));
  }

  params.push(req.params.id);

  try {
    const result = await query(
      `UPDATE user_issues SET ${sets.join(", ")} WHERE id = $${i}
       RETURNING id, subject, status, priority, admin_reply, replied_at, updated_at`,
      params
    );
    if (result.rows.length === 0)
      return res.status(404).json({ success: false, error: "Complaint not found." });
    res.json({ success: true, data: result.rows[0] });
  } catch (err: any) {
    res.status(500).json({ success: false, error: "Failed to update complaint." });
  }
});

// ── PATCH /api/issues/:id/assign — assign to a staff member ──────────────────

router.patch("/:id/assign", async (req: Request, res: Response) => {
  if (!(await isStaff(req)))
    return res.status(403).json({ success: false, error: "Staff access required." });
  if (!isDatabaseAvailable()) return notAvailable(res);

  const { assignedTo, assignedToName } = req.body as any;

  try {
    const result = await query(
      `UPDATE user_issues
       SET assigned_to = $1, assigned_to_name = $2, status = 'in_progress', updated_at = NOW()
       WHERE id = $3
       RETURNING id, assigned_to, assigned_to_name, status`,
      [assignedTo || null, assignedToName || null, req.params.id]
    );
    if (result.rows.length === 0)
      return res.status(404).json({ success: false, error: "Complaint not found." });
    res.json({ success: true, data: result.rows[0] });
  } catch (err: any) {
    res.status(500).json({ success: false, error: "Failed to assign complaint." });
  }
});

// ── PATCH /api/issues/:id/escalate ───────────────────────────────────────────

router.patch("/:id/escalate", async (req: Request, res: Response) => {
  if (!(await isStaff(req)))
    return res.status(403).json({ success: false, error: "Staff access required." });
  if (!isDatabaseAvailable()) return notAvailable(res);

  const { reason } = req.body as any;

  try {
    const result = await query(
      `UPDATE user_issues
       SET status = 'escalated', priority = 'high',
           escalated_at = NOW(), escalation_reason = $1, updated_at = NOW()
       WHERE id = $2
       RETURNING id, status, priority, escalated_at`,
      [reason || null, req.params.id]
    );
    if (result.rows.length === 0)
      return res.status(404).json({ success: false, error: "Complaint not found." });
    res.json({ success: true, data: result.rows[0] });
  } catch (err: any) {
    res.status(500).json({ success: false, error: "Failed to escalate complaint." });
  }
});

// ── DELETE /api/issues/:id ────────────────────────────────────────────────────

router.delete("/:id", async (req: Request, res: Response) => {
  const check = await checkAdminAuth(req, { fresh: true });
  if (!check.ok) return res.status(403).json({ success: false, error: "Admin access required." });
  if (!isDatabaseAvailable()) return notAvailable(res);

  try {
    const result = await query(
      `DELETE FROM user_issues WHERE id = $1 RETURNING id, subject`,
      [req.params.id]
    );
    if (result.rows.length === 0)
      return res.status(404).json({ success: false, error: "Complaint not found." });
    res.json({ success: true, message: `Complaint deleted.` });
  } catch (err: any) {
    res.status(500).json({ success: false, error: "Failed to delete complaint." });
  }
});

export default router;
