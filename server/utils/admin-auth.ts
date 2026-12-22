import jwt from "jsonwebtoken";
import { query } from "../database";

/**
 * Admin authentication shared by hot routes.
 *
 * Every admin endpoint used to SELECT the user row on every request. The role
 * lookup is cached 60s per admin: deactivation can take up to a minute to
 * lock someone out of these endpoints, which is acceptable for a back office
 * (password verification paths must NOT use this — they need a fresh hash).
 */
type CachedAdmin = { role: string; isActive: boolean; expiresAt: number };
const cache = new Map<string, CachedAdmin>();
const TTL_MS = 60 * 1000;

export type AdminCheck =
  | { ok: true; adminId: string }
  | { ok: false; status: number; error: string };

/**
 * `fresh: true` skips the 60s role cache — use it on money-moving routes so a
 * freeze or demotion takes effect on the very next request.
 */
export async function checkAdminAuth(
  req: { headers: { authorization?: string } },
  options: { fresh?: boolean } = {},
): Promise<AdminCheck> {
  const auth = req.headers.authorization;
  const token = auth?.startsWith("Bearer ") ? auth.slice(7) : undefined;
  if (!token) return { ok: false, status: 401, error: "Authentication required" };
  if (!process.env.JWT_SECRET)
    return { ok: false, status: 500, error: "Server misconfiguration" };
  let userId: string | null = null;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;
    userId = (decoded.userId ?? decoded.id ?? null) as string | null;
    if (!userId) return { ok: false, status: 401, error: "Invalid token" };
  } catch {
    return { ok: false, status: 401, error: "Invalid or expired token" };
  }

  const now = Date.now();
  let cached = cache.get(userId);
  if (options.fresh || !cached || cached.expiresAt <= now) {
    let r;
    try {
      r = await query("SELECT id, role, is_active FROM users WHERE id = $1", [userId]);
    } catch {
      // Callers include handlers outside try blocks — never throw from here.
      return { ok: false, status: 503, error: "Service temporarily unavailable" };
    }
    if (r.rows.length === 0)
      return { ok: false, status: 401, error: "Admin not found" };
    cached = {
      role: r.rows[0].role,
      isActive: r.rows[0].is_active !== false,
      expiresAt: now + TTL_MS,
    };
    cache.set(userId, cached);
  }
  if (cached.role !== "admin")
    return { ok: false, status: 403, error: "Admin access required" };
  if (!cached.isActive)
    return { ok: false, status: 403, error: "Admin account frozen" };
  return { ok: true, adminId: String(userId) };
}

export type SelfCheck =
  | { ok: true; userId: string; isAdmin: boolean }
  | { ok: false; status: number; error: string };

/**
 * Ownership gate for self-service routes: the token owner may act on their
 * own userId; admins may act on anyone. Fresh (uncached) role read — these
 * paths guard money/PII, not hot loops.
 */
export async function checkSelfOrAdmin(
  req: { headers: { authorization?: string } },
  targetUserId: string,
): Promise<SelfCheck> {
  const auth = req.headers.authorization;
  const token = auth?.startsWith("Bearer ") ? auth.slice(7) : undefined;
  if (!token) return { ok: false, status: 401, error: "Authentication required" };
  if (!process.env.JWT_SECRET)
    return { ok: false, status: 500, error: "Server misconfiguration" };
  let callerId: string | null = null;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;
    callerId = (decoded.userId ?? decoded.id ?? null) as string | null;
    if (!callerId) return { ok: false, status: 401, error: "Invalid token" };
  } catch {
    return { ok: false, status: 401, error: "Invalid or expired token" };
  }
  if (callerId === targetUserId) {
    // Even acting on yourself, a frozen (is_active=false) account is locked
    // out of writes — otherwise an issued token keeps working after a fraud
    // freeze for the rest of its 7-day life. Admins are exempt below.
    const self = await query("SELECT role, is_active FROM users WHERE id = $1", [callerId]);
    if (self.rows.length === 0 || self.rows[0].is_active === false)
      return { ok: false, status: 403, error: "This account is frozen. Contact support." };
    return { ok: true, userId: callerId, isAdmin: self.rows[0].role === "admin" };
  }
  const r = await query("SELECT role, is_active FROM users WHERE id = $1", [callerId]);
  if (r.rows.length === 0)
    return { ok: false, status: 401, error: "Account not found" };
  if (r.rows[0].is_active === false)
    return { ok: false, status: 403, error: "This account is frozen. Contact support." };
  if (r.rows[0].role !== "admin")
    return { ok: false, status: 403, error: "You can only act on your own account" };
  return { ok: true, userId: callerId, isAdmin: true };
}
