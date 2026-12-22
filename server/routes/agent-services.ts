import { Request, Response } from "express";
import { checkAdminAuth } from "../utils/admin-auth";
import { isDatabaseAvailable, query } from "../database";

/**
 * Extra services the office offers, managed by the admin.
 *
 * The admin keeps groups of services (name, optional price, optional note).
 * Anyone can see them (storefront /store/services, and /services for agents)
 * and deal with the admin on WhatsApp. There is no order form: nothing is
 * bought or submitted here. Adding a service posts an in-app notice to agents
 * and sub-agents.
 */

const MAX_NAME = 120;
const MAX_NOTE = 500;

export interface AgentServiceDto {
  id: string;
  groupId: string;
  name: string;
  price: number | null;
  note: string | null;
  isActive: boolean;
  createdAt: string | null;
}

export interface AgentServiceGroupDto {
  id: string;
  name: string;
  sortOrder: number;
  services: AgentServiceDto[];
}

function mapService(row: any): AgentServiceDto {
  return {
    id: row.id,
    groupId: row.group_id,
    name: row.name,
    price: row.price === null || row.price === undefined ? null : Number(row.price),
    note: row.note || null,
    isActive: row.is_active !== false,
    createdAt: row.created_at ?? null,
  };
}

/** Name: required, trimmed. Price: blank means "no price shown", else a number of 0 or more. */
export function parseServiceInput(body: any, { partial = false } = {}) {
  const values: { name?: string; price?: number | null; note?: string | null; isActive?: boolean } = {};
  if (body?.name !== undefined || !partial) {
    const name = String(body?.name ?? "").trim();
    if (!name) return { error: "Enter the service name." };
    if (name.length > MAX_NAME) return { error: `Keep the name under ${MAX_NAME} characters.` };
    values.name = name;
  }
  if (body?.price !== undefined) {
    const raw = body.price;
    if (raw === null || String(raw).trim() === "") {
      values.price = null;
    } else {
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) return { error: "Enter a price of 0 or more, or leave it blank." };
      values.price = Math.round(n * 100) / 100;
    }
  }
  if (body?.note !== undefined) {
    const note = String(body.note ?? "").trim();
    if (note.length > MAX_NOTE) return { error: `Keep the note under ${MAX_NOTE} characters.` };
    values.note = note || null;
  }
  if (body?.isActive !== undefined) values.isActive = Boolean(body.isActive);
  return { values };
}

async function requireAdmin(req: Request, res: Response): Promise<boolean> {
  const check = await checkAdminAuth(req, { fresh: true });
  if (check.ok === false) {
    res.status(check.status).json({ success: false, error: check.error });
    return false;
  }
  if (!isDatabaseAvailable()) {
    res.status(503).json({ success: false, error: "Database is not available" });
    return false;
  }
  return true;
}

async function loadGroups(includeInactive: boolean): Promise<AgentServiceGroupDto[]> {
  const groups = await query(
    `SELECT id, name, sort_order FROM agent_service_groups ORDER BY sort_order ASC, created_at ASC`,
  );
  const services = await query(
    `SELECT * FROM agent_services
     ${includeInactive ? "" : "WHERE is_active = true"}
     ORDER BY created_at ASC`,
  );
  const byGroup = new Map<string, AgentServiceDto[]>();
  for (const row of services.rows) {
    const list = byGroup.get(row.group_id) ?? [];
    list.push(mapService(row));
    byGroup.set(row.group_id, list);
  }
  return groups.rows
    .map((g: any) => ({
      id: g.id,
      name: g.name,
      sortOrder: Number(g.sort_order || 0),
      services: byGroup.get(g.id) ?? [],
    }))
    // Agents never see an empty group; the admin sees all of them.
    .filter((g: AgentServiceGroupDto) => includeInactive || g.services.length > 0);
}

// GET /api/agent-services — public: the storefront Services page shows them to everyone.
export async function getAgentServices(_req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) return res.json({ success: true, data: [] });
    return res.json({ success: true, data: await loadGroups(false) });
  } catch (error) {
    console.error("getAgentServices error:", error);
    return res.status(500).json({ success: false, error: "Could not load services." });
  }
}

// GET /api/admin/agent-services
export async function adminListAgentServices(req: Request, res: Response) {
  try {
    if (!(await requireAdmin(req, res))) return;
    return res.json({ success: true, data: await loadGroups(true) });
  } catch (error) {
    console.error("adminListAgentServices error:", error);
    return res.status(500).json({ success: false, error: "Could not load services." });
  }
}

// POST /api/admin/agent-services/groups  { name }
export async function adminCreateServiceGroup(req: Request, res: Response) {
  try {
    if (!(await requireAdmin(req, res))) return;
    const name = String(req.body?.name ?? "").trim();
    if (!name) return res.status(400).json({ success: false, error: "Enter the group name." });
    if (name.length > MAX_NAME) return res.status(400).json({ success: false, error: `Keep the name under ${MAX_NAME} characters.` });
    const result = await query(
      `INSERT INTO agent_service_groups (name, sort_order)
       VALUES ($1, COALESCE((SELECT MAX(sort_order) + 1 FROM agent_service_groups), 0))
       RETURNING id, name, sort_order`,
      [name],
    );
    const g = result.rows[0];
    return res.status(201).json({ success: true, data: { id: g.id, name: g.name, sortOrder: Number(g.sort_order || 0), services: [] } });
  } catch (error) {
    console.error("adminCreateServiceGroup error:", error);
    return res.status(500).json({ success: false, error: "Could not add the group." });
  }
}

// PUT /api/admin/agent-services/groups/:id  { name }
export async function adminUpdateServiceGroup(req: Request, res: Response) {
  try {
    if (!(await requireAdmin(req, res))) return;
    const name = String(req.body?.name ?? "").trim();
    if (!name) return res.status(400).json({ success: false, error: "Enter the group name." });
    if (name.length > MAX_NAME) return res.status(400).json({ success: false, error: `Keep the name under ${MAX_NAME} characters.` });
    const result = await query(
      `UPDATE agent_service_groups SET name = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING id`,
      [name, req.params.id],
    );
    if (result.rows.length === 0) return res.status(404).json({ success: false, error: "Group not found." });
    return res.json({ success: true });
  } catch (error) {
    console.error("adminUpdateServiceGroup error:", error);
    return res.status(500).json({ success: false, error: "Could not save the group." });
  }
}

// DELETE /api/admin/agent-services/groups/:id  (its services go with it)
export async function adminDeleteServiceGroup(req: Request, res: Response) {
  try {
    if (!(await requireAdmin(req, res))) return;
    const result = await query(`DELETE FROM agent_service_groups WHERE id = $1 RETURNING id`, [req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ success: false, error: "Group not found." });
    return res.json({ success: true });
  } catch (error) {
    console.error("adminDeleteServiceGroup error:", error);
    return res.status(500).json({ success: false, error: "Could not delete the group." });
  }
}

/** In-app notice to everyone, linking to the public Other services page. */
async function announceNewService(groupName: string, service: AgentServiceDto) {
  const price = service.price !== null ? ` · GHS ${service.price.toFixed(2)}` : "";
  await query(
    `INSERT INTO notifications (type, title, message, is_active, dismissible, audience, link)
     VALUES ('info', $1, $2, true, true, 'all', '/store/services')`,
    [
      `New service: ${service.name}`.slice(0, 100),
      `${groupName}: ${service.name}${price}. Open Other services to see it and chat with us on WhatsApp.`.slice(0, 1000),
    ],
  );
}

// POST /api/admin/agent-services/services  { groupId, name, price?, note? }
export async function adminCreateService(req: Request, res: Response) {
  try {
    if (!(await requireAdmin(req, res))) return;
    const parsed = parseServiceInput(req.body);
    if ("error" in parsed) return res.status(400).json({ success: false, error: parsed.error });
    const group = await query(`SELECT id, name FROM agent_service_groups WHERE id = $1`, [req.body?.groupId]);
    if (group.rows.length === 0) return res.status(400).json({ success: false, error: "Choose a group for this service." });

    const result = await query(
      `INSERT INTO agent_services (group_id, name, price, note, is_active)
       VALUES ($1, $2, $3, $4, true)
       RETURNING *`,
      [group.rows[0].id, parsed.values.name, parsed.values.price ?? null, parsed.values.note ?? null],
    );
    const service = mapService(result.rows[0]);
    // The service is saved either way; a failed notice must not undo it.
    await announceNewService(group.rows[0].name, service).catch((e) =>
      console.error("announceNewService failed:", e?.message || e),
    );
    return res.status(201).json({ success: true, data: service });
  } catch (error) {
    console.error("adminCreateService error:", error);
    return res.status(500).json({ success: false, error: "Could not add the service." });
  }
}

// PUT /api/admin/agent-services/services/:id  { name?, price?, note?, isActive? }
export async function adminUpdateService(req: Request, res: Response) {
  try {
    if (!(await requireAdmin(req, res))) return;
    const parsed = parseServiceInput(req.body, { partial: true });
    if ("error" in parsed) return res.status(400).json({ success: false, error: parsed.error });
    const v = parsed.values;
    const sets: string[] = [];
    const params: any[] = [];
    const add = (col: string, value: any) => {
      params.push(value);
      sets.push(`${col} = $${params.length}`);
    };
    if (v.name !== undefined) add("name", v.name);
    if (v.price !== undefined) add("price", v.price);
    if (v.note !== undefined) add("note", v.note);
    if (v.isActive !== undefined) add("is_active", v.isActive);
    if (sets.length === 0) return res.status(400).json({ success: false, error: "Nothing to change." });
    params.push(req.params.id);
    const result = await query(
      `UPDATE agent_services SET ${sets.join(", ")}, updated_at = CURRENT_TIMESTAMP
       WHERE id = $${params.length} RETURNING *`,
      params,
    );
    if (result.rows.length === 0) return res.status(404).json({ success: false, error: "Service not found." });
    return res.json({ success: true, data: mapService(result.rows[0]) });
  } catch (error) {
    console.error("adminUpdateService error:", error);
    return res.status(500).json({ success: false, error: "Could not save the service." });
  }
}

// DELETE /api/admin/agent-services/services/:id
export async function adminDeleteService(req: Request, res: Response) {
  try {
    if (!(await requireAdmin(req, res))) return;
    const result = await query(`DELETE FROM agent_services WHERE id = $1 RETURNING id`, [req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ success: false, error: "Service not found." });
    return res.json({ success: true });
  } catch (error) {
    console.error("adminDeleteService error:", error);
    return res.status(500).json({ success: false, error: "Could not delete the service." });
  }
}
