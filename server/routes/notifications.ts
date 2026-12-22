import { Request, RequestHandler } from "express";
import { checkAdminAuth } from "../utils/admin-auth";
import jwt from "jsonwebtoken";
import { ApiResponse } from "@shared/api";
import { isDatabaseAvailable, query } from "../database";

/**
 * Site-wide notices shown to customers in the floating banner.
 *
 * These used to live in a module-level array, which meant every server restart,
 * redeploy, crash or free-tier wake-up silently wiped every notice an admin had
 * posted — and a second instance could never see them at all. They are now stored
 * in the `notifications` table (see createProductionSchema), so a notice survives
 * restarts and is visible everywhere.
 */

const NOTIFICATION_TYPES = ["info", "warning", "success", "error"] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Who sees the notice. Stored as one value ("all") or a comma list
 * ("agents,subagents") so any combination of groups can be ticked. */
export const NOTIFICATION_AUDIENCES = [
  "all",
  "customers",
  "agents",
  "subagents",
] as const;
export type NotificationAudience = (typeof NOTIFICATION_AUDIENCES)[number];

/** Legacy combined value from the first version — means agents+subagents. */
const LEGACY_COMBINED = "agents_subagents";

export const AUDIENCE_LABELS: Record<string, string> = {
  all: "Everyone",
  customers: "Regular customers",
  agents: "Agents only",
  subagents: "Sub-agents only",
};

export function audienceLabels(value: unknown): string {
  const list = normalizeNotificationAudienceList(value);
  if (list.includes("all")) return "Everyone";
  return list.map((a) => AUDIENCE_LABELS[a] ?? a).join(", ");
}

export const MAX_TITLE_LENGTH = 100;
export const MAX_MESSAGE_LENGTH = 1000;

export interface NotificationDto {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  isActive: boolean;
  dismissible: boolean;
  audience: string;
  audienceList: string[];
  audienceLabel: string;
  /** In-app page the notice opens, e.g. "/services". */
  link: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

/** DB row → the shape the client already expects. */
export function mapNotificationRow(row: any): NotificationDto {
  // Rows written before audiences existed have no value — they went to all.
  const raw = row.audience ?? row.audiences ?? "all";
  const parsed = normalizeNotificationAudienceList(raw);
  const expanded =
    parsed.length === 0 || parsed.includes("all")
      ? ["customers", "agents", "subagents"]
      : parsed;
  const stored = expanded.length === 3 ? "all" : expanded.join(",");
  return {
    id: row.id,
    type: (row.type ?? "info") as NotificationType,
    title: row.title,
    message: row.message,
    isActive: row.is_active ?? true,
    dismissible: row.dismissible ?? true,
    audience: stored,
    audienceList: expanded,
    audienceLabel: audienceLabels(stored),
    link: row.link ?? null,
    createdAt: row.created_at ?? row.createdAt ?? null,
    updatedAt: row.updated_at ?? row.created_at ?? row.updatedAt ?? null,
  };
}

export function normalizeNotificationType(value: unknown): NotificationType | null {
  const type = String(value ?? "")
    .trim()
    .toLowerCase();
  return (NOTIFICATION_TYPES as readonly string[]).includes(type)
    ? (type as NotificationType)
    : null;
}

export function normalizeNotificationAudience(value: unknown): NotificationAudience | null {
  const list = normalizeNotificationAudienceList(value);
  return list.length > 0 ? (list[0] as NotificationAudience) : null;
}

/**
 * Accepts "agents", ["agents","subagents"], "agents,subagents" or "all".
 * Old "agents_subagents" rows read as agents+subagents. Empty means none.
 */
export function normalizeNotificationAudienceList(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : String(value ?? "").split(",");
  const out: string[] = [];
  for (const item of raw) {
    const v = String(item ?? "").trim().toLowerCase();
    if (!v) continue;
    if (v === LEGACY_COMBINED) {
      if (!out.includes("agents")) out.push("agents");
      if (!out.includes("subagents")) out.push("subagents");
      continue;
    }
    if (
      (NOTIFICATION_AUDIENCES as readonly string[]).includes(v) &&
      !out.includes(v)
    ) {
      out.push(v);
    }
  }
  return out;
}

/** Single stored value: "all" if it reaches everybody, else comma-joined. */
export function serializeAudience(list: string[]): string {
  if (list.includes("all")) return "all";
  const groups = ["customers", "agents", "subagents"].filter((g) => list.includes(g));
  if (groups.length === 3) return "all";
  return groups.join(",");
}

/**
 * Validates a create/update payload.
 * `partial: true` is used for updates, where untouched fields are simply skipped.
 */
export function validateNotificationPayload(
  body: any,
  { partial = false }: { partial?: boolean } = {},
): { errors: Record<string, string>; values: Record<string, any> } {
  const errors: Record<string, string> = {};
  const values: Record<string, any> = {};

  if (body?.title !== undefined) {
    const title = String(body.title).trim();
    if (!title) errors.title = "Title is required";
    else if (title.length > MAX_TITLE_LENGTH)
      errors.title = `Title must be ${MAX_TITLE_LENGTH} characters or fewer`;
    else values.title = title;
  } else if (!partial) {
    errors.title = "Title is required";
  }

  if (body?.message !== undefined) {
    const message = String(body.message).trim();
    if (!message) errors.message = "Message is required";
    else if (message.length > MAX_MESSAGE_LENGTH)
      errors.message = `Message must be ${MAX_MESSAGE_LENGTH} characters or fewer`;
    else values.message = message;
  } else if (!partial) {
    errors.message = "Message is required";
  }

  if (body?.type !== undefined) {
    const type = normalizeNotificationType(body.type);
    if (!type) errors.type = `Type must be one of: ${NOTIFICATION_TYPES.join(", ")}`;
    else values.type = type;
  } else if (!partial) {
    values.type = "info";
  }

  if (body?.isActive !== undefined) values.is_active = Boolean(body.isActive);
  if (body?.dismissible !== undefined) values.dismissible = Boolean(body.dismissible);

  if (body?.audience !== undefined) {
    const list = normalizeNotificationAudienceList(body.audience);
    const inputBlank =
      (Array.isArray(body.audience) && body.audience.length === 0) ||
      (!Array.isArray(body.audience) && String(body.audience ?? "").trim() === "");
    if (list.length === 0) {
      errors.audience = inputBlank
        ? "Tick at least one group below."
        : "Audience must be regular customers, agents or sub-agents.";
    } else {
      values.audience = serializeAudience(list);
    }
  } else if (!partial) {
    values.audience = "all";
  }

  return { errors, values };
}

/** Caller's role, or null when anonymous/broken — never throws. */
async function getCallerRole(req: Request): Promise<string | null> {
  try {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
    if (!token || !process.env.JWT_SECRET) return null;

    const decoded = jwt.verify(token, process.env.JWT_SECRET) as any;
    const userId = decoded.userId ?? decoded.id;
    if (!userId) return null;

    const result = await query("SELECT role FROM users WHERE id = $1", [userId]);
    return result.rows[0]?.role ?? null;
  } catch {
    return null;
  }
}

/** Which groups a role belongs to for notice filtering. */
function groupsForRole(role: string | null): string[] {
  if (role === "agent") return ["agents"];
  if (role === "sub-agent") return ["subagents"];
  return ["customers"];
}

/** Posts, edits and deletes are admin-only; reading notices is public. */
async function requireAdmin(req: Request, res: any): Promise<boolean> {
  const check = await checkAdminAuth(req, { fresh: true });
  if (check.ok === false) {
    res.status(check.status).json({ success: false, error: check.error });
    return false;
  }
  return true;
}

// Get notifications — the caller's role decides the audience. Admins see
// everything (including switched-off notices, so they can edit them).
export const getNotifications: RequestHandler = async (req, res) => {
  try {
    if (!isDatabaseAvailable()) {
      const response: ApiResponse = { success: true, data: [] };
      return res.json(response);
    }

    const role = await getCallerRole(req);
    if (role === "admin") {
      const result = await query(
        `SELECT * FROM notifications
         ORDER BY created_at DESC
         LIMIT 100`,
      );
      const response: ApiResponse = {
        success: true,
        data: result.rows.map(mapNotificationRow),
      };
      return res.json(response);
    }

    // A notice shows when it targets everybody or shares a group with you.
    const groups = groupsForRole(role);
    const result = await query(
      `SELECT * FROM notifications
       WHERE is_active = true
         AND (audience = 'all' OR string_to_array(audience, ',') && $1::text[])
       ORDER BY created_at DESC
       LIMIT 100`,
      [groups],
    );

    const response: ApiResponse = {
      success: true,
      data: result.rows.map(mapNotificationRow),
    };
    res.json(response);
  } catch (error) {
    console.error("❌ Get notifications error:", error);
    const response: ApiResponse = { success: false, error: "Failed to fetch notifications" };
    res.status(500).json(response);
  }
};

// Create new notification (admin only)
export const createNotification: RequestHandler = async (req, res) => {
  try {
    if (!(await requireAdmin(req, res))) return;
    if (!isDatabaseAvailable()) {
      const response: ApiResponse = { success: false, error: "Database is not available" };
      return res.status(503).json(response);
    }

    const { errors, values } = validateNotificationPayload(req.body);
    if (Object.keys(errors).length > 0) {
      const response: ApiResponse = { success: false, error: Object.values(errors)[0] };
      return res.status(400).json({ ...response, fieldErrors: errors });
    }

    const result = await query(
      `INSERT INTO notifications (type, title, message, is_active, dismissible, audience)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        values.type,
        values.title,
        values.message,
        values.is_active ?? true,
        values.dismissible ?? true,
        values.audience ?? "all",
      ],
    );

    const response: ApiResponse = {
      success: true,
      data: mapNotificationRow(result.rows[0]),
      message: "Notification created successfully",
    };
    res.status(201).json(response);
  } catch (error) {
    console.error("Create notification error:", error);
    const response: ApiResponse = { success: false, error: "Failed to create notification" };
    res.status(500).json(response);
  }
};

// Update notification (admin only)
export const updateNotification: RequestHandler = async (req, res) => {
  try {
    if (!(await requireAdmin(req, res))) return;
    if (!isDatabaseAvailable()) {
      const response: ApiResponse = { success: false, error: "Database is not available" };
      return res.status(503).json(response);
    }

    const { id } = req.params;
    const { errors, values } = validateNotificationPayload(req.body, { partial: true });
    if (Object.keys(errors).length > 0) {
      const response: ApiResponse = { success: false, error: Object.values(errors)[0] };
      return res.status(400).json({ ...response, fieldErrors: errors });
    }

    const fields = Object.keys(values);
    if (fields.length === 0) {
      const response: ApiResponse = { success: false, error: "Nothing to update" };
      return res.status(400).json(response);
    }

    const assignments = fields.map((field, index) => `${field} = $${index + 1}`);
    assignments.push("updated_at = CURRENT_TIMESTAMP");
    const params = fields.map((field) => values[field]);
    params.push(id);

    const result = await query(
      `UPDATE notifications
       SET ${assignments.join(", ")}
       WHERE id = $${params.length}
       RETURNING *`,
      params,
    );

    if (result.rows.length === 0) {
      const response: ApiResponse = { success: false, error: "Notification not found" };
      return res.status(404).json(response);
    }

    const response: ApiResponse = {
      success: true,
      data: mapNotificationRow(result.rows[0]),
      message: "Notification updated successfully",
    };
    res.json(response);
  } catch (error) {
    console.error("Update notification error:", error);
    const response: ApiResponse = { success: false, error: "Failed to update notification" };
    res.status(500).json(response);
  }
};

// Delete notification (admin only)
export const deleteNotification: RequestHandler = async (req, res) => {
  try {
    if (!(await requireAdmin(req, res))) return;
    if (!isDatabaseAvailable()) {
      const response: ApiResponse = { success: false, error: "Database is not available" };
      return res.status(503).json(response);
    }

    const { id } = req.params;
    const result = await query("DELETE FROM notifications WHERE id = $1 RETURNING id", [id]);

    if (result.rows.length === 0) {
      const response: ApiResponse = { success: false, error: "Notification not found" };
      return res.status(404).json(response);
    }

    const response: ApiResponse = {
      success: true,
      message: "Notification deleted successfully",
    };
    res.json(response);
  } catch (error) {
    console.error("Delete notification error:", error);
    const response: ApiResponse = { success: false, error: "Failed to delete notification" };
    res.status(500).json(response);
  }
};
