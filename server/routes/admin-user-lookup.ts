import { Request, Response } from "express";
import { checkAdminAuth } from "../utils/admin-auth";
import { z } from "zod";
import { query, pool, isDatabaseAvailable } from "../database";
import { checkRateLimit, checkRateLimitDb } from "../utils/rate-limiter";

// ── Helpers ────────────────────────────────────────────────────────────────
async function requireAdmin(req: Request): Promise<{ ok: true; adminId: string } | { ok: false; status: number; error: string }> {
  return checkAdminAuth(req, { fresh: true });
}

function clientIp(req: Request): string {
  const fwd = (req.headers["x-forwarded-for"] as string) || "";
  return fwd.split(",")[0].trim() || (req as any).ip || req.socket.remoteAddress || "";
}

async function writeAudit(
  adminId: string,
  action: string,
  targetUserId: string | null,
  amount: number | null,
  reasonCode: string | null,
  note: string | null,
  req: Request,
) {
  await query(
    `INSERT INTO admin_audit_logs (admin_id, action, target_user_id, amount, reason_code, note, ip_address, user_agent)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [adminId, action, targetUserId, amount, reasonCode, note?.slice(0, 500) || null, clientIp(req)?.slice(0, 45) || null, String(req.headers["user-agent"] || "").slice(0, 500)],
  );
}
// The `sessions` table is not part of our schema (it may be created by an external
// session store, e.g. connect-pg-simple, whose columns are sid/sess/expire). Probe
// whether it has the columns we need so the best-effort session queries below never
// emit "no parameter $1" / "column user_id does not exist" errors in production logs.
async function sessionsTableReady(): Promise<boolean> {
  try {
    const cols = await query(`SELECT column_name FROM information_schema.columns WHERE table_name='sessions'`);
    const names = new Set(cols.rows.map((r: any) => r.column_name));
    return ["user_id", "id", "created_at", "expires_at"].every((c) => names.has(c));
  } catch {
    return false;
  }
}

// ── 0. Autocomplete suggestions (lightweight) ────────────────────────────
// GET /api/admin/user-suggest?q=<term>
// Cheap live suggestions for the search dropdown (max 8 rows, no history pulls).
// Deliberately NOT audited — one audit entry per keystroke would flood
// admin_audit_logs; the full support-view lookup remains the audited action.
let emailColumnReady: boolean | null = null;

export async function suggestUsers(req: Request, res: Response) {
  const admin = await requireAdmin(req);
  if (!admin.ok) return res.status((admin as any).status).json({ success: false, error: (admin as any).error });

  // Generous limit: debounced keystrokes, still capped to prevent abuse
  const rl = checkRateLimit(`user_suggest:${admin.adminId}`, 120, 60_000);
  if (!rl.allowed) return res.status(429).json({ success: false, error: "Too many suggestions, slow down" });

  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const rawQuery = String(req.query.q || req.query.query || "").trim();
  if (rawQuery.length < 2) return res.json({ success: true, data: [] });

  // Same safe LIKE escaping as support-view (% and _ are wildcards)
  const escaped = rawQuery.replace(/[%_\\]/g, (c) => `\\${c}`);
  const contains = `%${escaped}%`;
  const prefix = `${escaped}%`;
  const digits = rawQuery.replace(/\D/g, "");

  try {
    if (emailColumnReady === null) {
      const hasEmail = await query(`SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='email'`);
      emailColumnReady = hasEmail.rows.length > 0;
    }

    // $1 = %term% everywhere, optional $2 = digits-only %..%, then prefix patterns for ranking
    const params: any[] = [contains];
    let digitsFilter = "";
    if (digits.length >= 2) {
      params.push(`%${digits}%`);
      digitsFilter = ` OR regexp_replace(phone, '[^0-9]', '', 'g') ILIKE $${params.length} ESCAPE '\\'`;
    }
    params.push(prefix);
    let rank = `phone ILIKE $${params.length} ESCAPE '\\'`;
    if (digits.length >= 2) {
      params.push(`${digits}%`);
      rank += ` OR regexp_replace(phone, '[^0-9]', '', 'g') ILIKE $${params.length} ESCAPE '\\'`;
    }

    const emailFilter = emailColumnReady ? ` OR email ILIKE $1 ESCAPE '\\'` : "";
    const r = await query(
      `SELECT id, phone, first_name, last_name, username, role, is_active
       FROM users
       WHERE (phone ILIKE $1 ESCAPE '\\' OR username ILIKE $1 ESCAPE '\\'
              OR first_name ILIKE $1 ESCAPE '\\' OR last_name ILIKE $1 ESCAPE '\\'
              OR (first_name || ' ' || last_name) ILIKE $1 ESCAPE '\\'${emailFilter}${digitsFilter})
       ORDER BY (${rank}) DESC, phone ASC
       LIMIT 8`,
      params,
    );

    return res.json({
      success: true,
      data: r.rows.map((u: any) => ({
        id: u.id,
        phone: u.phone,
        name: `${u.first_name || ""} ${u.last_name || ""}`.trim(),
        username: u.username || null,
        role: u.role,
        frozen: u.is_active === false,
      })),
    });
  } catch (e: any) {
    console.error("suggestUsers error:", e.message);
    return res.status(500).json({ success: false, error: "Failed to fetch suggestions" });
  }
}

// ── 1. Spectator Mode (read-only) ────────────────────────────────────────
// GET /api/admin/support-view?query=0550... | email | name
// Returns: user core (no password_hash), balances, last 10 orders, last 10 wallet tx, recent verifications, frozen state
export async function supportView(req: Request, res: Response) {
  const admin = await requireAdmin(req);
  if (!admin.ok) return res.status((admin as any).status).json({ success: false, error: (admin as any).error });

  // Rate limit: 30/min per admin
  const rl = checkRateLimit(`support_view:${admin.adminId}`, 30, 60_000);
  if (!rl.allowed) return res.status(429).json({ success: false, error: "Too many lookups, slow down" });

  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const rawQuery = String(req.query.query || req.query.q || "").trim();
  if (!rawQuery || rawQuery.length < 3) {
    return res.status(400).json({ success: false, error: "Query must be at least 3 characters (phone, email, or name)" });
  }

  // Safe LIKE escape: % and _ are wildcards
  const escaped = rawQuery.replace(/[%_\\]/g, (c) => `\\${c}`);
  const like = `%${escaped}%`;

  try {
    // Search by phone (exact + prefix), email (if column exists), name
    const hasEmail = await query(`SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='email'`);
    const emailExists = hasEmail.rows.length > 0;

    let userRow: any = null;
    // Try exact phone first (fast, indexed) — include email only if column exists
    const byPhone = await query(
      emailExists
        ? `SELECT id, phone, first_name, last_name, username, email, role, tier, pricing_tier, wallet_balance, commission_balance, is_active, frozen_reason, frozen_at, created_at
           FROM users WHERE phone ILIKE $1 LIMIT 1`
        : `SELECT id, phone, first_name, last_name, username, role, tier, pricing_tier, wallet_balance, commission_balance, is_active, frozen_reason, frozen_at, created_at
           FROM users WHERE phone ILIKE $1 LIMIT 1`,
      [rawQuery],
    );
    if (byPhone.rows.length > 0) {
      userRow = byPhone.rows[0];
    } else {
      const searchSql = emailExists
        ? `SELECT id, phone, first_name, last_name, username, email, role, tier, pricing_tier, wallet_balance, commission_balance, is_active, frozen_reason, frozen_at, created_at
           FROM users
           WHERE phone ILIKE $1 ESCAPE '\\' OR username ILIKE $1 ESCAPE '\\' OR (first_name || ' ' || last_name) ILIKE $1 ESCAPE '\\' OR email ILIKE $1 ESCAPE '\\'
           LIMIT 5`
        : `SELECT id, phone, first_name, last_name, username, role, tier, pricing_tier, wallet_balance, commission_balance, is_active, frozen_reason, frozen_at, created_at
           FROM users
           WHERE phone ILIKE $1 ESCAPE '\\' OR username ILIKE $1 ESCAPE '\\' OR (first_name || ' ' || last_name) ILIKE $1 ESCAPE '\\'
           LIMIT 5`;
      const r = await query(searchSql, [like]);
      if (r.rows.length === 0) return res.status(404).json({ success: false, error: "No user found" });
      if (r.rows.length > 1) {
        // Return lightweight picker, don't leak full history for ambiguous queries
        return res.json({ success: true, ambiguous: true, data: r.rows.map((u: any) => ({ id: u.id, phone: u.phone, name: `${u.first_name} ${u.last_name}`.trim(), username: u.username, role: u.role })) });
      }
      userRow = r.rows[0];
    }

    const userId = userRow.id;

    // Parallel read-only pulls (no locks) — each best-effort so one missing table doesn't 500 the whole view
    const sessionsReady = await sessionsTableReady();
    const [orders, walletTx, verifications, sessions] = await Promise.all([
      query(`SELECT id, phone_number, network, package_name, package_size, amount, status, is_refunded, created_at FROM orders WHERE user_id=$1 ORDER BY created_at DESC LIMIT 10`, [userId]).catch(() => ({ rows: [] })),
      query(`SELECT id, type, amount, description, status, created_at FROM wallet_transactions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 10`, [userId]).catch(() => ({ rows: [] })),
      query(`SELECT reference, created_at FROM verification_logs WHERE user_id=$1 ORDER BY created_at DESC LIMIT 5`, [userId]).catch(() => ({ rows: [] })),
      sessionsReady
        ? query(`SELECT id, created_at, expires_at FROM sessions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 5`, [userId]).catch(() => ({ rows: [] }))
        : Promise.resolve({ rows: [] }),
    ]);

    // Audit the view itself (compliance: who looked at whom)
    await writeAudit(admin.adminId, "view_support", userId, null, "Support View", `query=${rawQuery.slice(0,100)}`, req);

    return res.json({
      success: true,
      data: {
        user: {
          id: userRow.id,
          phone: userRow.phone,
          name: `${userRow.first_name} ${userRow.last_name}`.trim(),
          username: userRow.username || null,
          email: (userRow as any).email || null,
          role: userRow.role,
          tier: userRow.tier,
          pricingTier: userRow.pricing_tier,
          walletBalance: Number(userRow.wallet_balance || 0),
          commissionBalance: Number(userRow.commission_balance || 0),
          isActive: userRow.is_active,
          frozenReason: userRow.frozen_reason || null,
          frozenAt: userRow.frozen_at || null,
          createdAt: userRow.created_at,
        },
        recentOrders: orders.rows,
        recentWalletTransactions: walletTx.rows,
        recentVerifications: verifications.rows,
        recentSessions: sessions.rows,
      },
    });
  } catch (e: any) {
    console.error("supportView error:", e.message);
    return res.status(500).json({ success: false, error: "Failed to load support view" });
  }
}

// ── 2. Financial Control Center ─────────────────────────────────────────
// POST /api/admin/wallet-adjust
const WalletAdjustSchema = z.object({
  userId: z.string().min(1, "userId required"),
  amount: z.number().refine((n) => Number.isFinite(n) && n !== 0 && Math.abs(n) <= 50000, "Amount must be non-zero and within ±50,000"),
  reasonCode: z.enum(["Fraud Recovery", "Refund", "System Error", "Promotional Bonus"]),
  note: z.string().min(10, "Note must be at least 10 characters").max(500),
  // For debits, allow overdraft only for Fraud Recovery with explicit confirm
  allowOverdraft: z.boolean().optional().default(false),
});

export async function walletAdjust(req: Request, res: Response) {
  const admin = await requireAdmin(req);
  if (!admin.ok) return res.status((admin as any).status).json({ success: false, error: (admin as any).error });

  // Rate limit: 20 adjustments/min per admin (prevents bulk abuse)
  const rl = await checkRateLimitDb(`wallet_adjust:${admin.adminId}`, 20, 60_000);
  if (!rl.allowed) return res.status(429).json({ success: false, error: "Too many adjustments, slow down" });

  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  let parsed: z.infer<typeof WalletAdjustSchema>;
  try {
    parsed = WalletAdjustSchema.parse({
      ...req.body,
      amount: Number(req.body?.amount),
      allowOverdraft: Boolean(req.body?.allowOverdraft),
    });
  } catch (e: any) {
    const msg = e.errors?.[0]?.message || e.message || "Invalid input";
    return res.status(400).json({ success: false, error: msg });
  }

  const { userId, amount, reasonCode, note, allowOverdraft } = parsed;
  const isCredit = amount > 0;
  const absAmount = Math.abs(amount);

  if (!isCredit && reasonCode !== "Fraud Recovery" && reasonCode !== "Refund" && reasonCode !== "System Error") {
    // Promotional Bonus should never debit — that's a logic error
    if (reasonCode === "Promotional Bonus") {
      return res.status(400).json({ success: false, error: "Promotional Bonus can only credit (positive amount)" });
    }
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const userRes = await client.query(`SELECT id, wallet_balance, is_active, frozen_reason FROM users WHERE id=$1 FOR UPDATE`, [userId]);
    if (userRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ success: false, error: "User not found" });
    }
    const user = userRes.rows[0];
    const current = Number(user.wallet_balance || 0);

    if (!isCredit) {
      // Debit path — never let balance go negative unless Fraud Recovery + explicit allowOverdraft
      if (current < absAmount && !(reasonCode === "Fraud Recovery" && allowOverdraft)) {
        await client.query("ROLLBACK");
        return res.status(402).json({
          success: false,
          error: `Insufficient wallet balance for debit. Available GHS ${current.toFixed(2)}, requested GHS ${absAmount.toFixed(2)}. For fraud, check 'allow overdraft' to proceed.`,
          code: "INSUFFICIENT_BALANCE",
        });
      }
    }

    const newBalance = isCredit ? current + absAmount : current - absAmount;

    // Atomic balance update + ledger entry
    await client.query(`UPDATE users SET wallet_balance=$1, updated_at=CURRENT_TIMESTAMP WHERE id=$2`, [newBalance, userId]);

    const txDesc = isCredit
      ? `Admin credit (${reasonCode}): ${note.slice(0,120)}`
      : `Admin debit (${reasonCode}): ${note.slice(0,120)}`;

    await client.query(
      `INSERT INTO wallet_transactions (user_id, type, amount, description, metadata, status)
       VALUES ($1,$2,$3,$4,$5,'completed')`,
      [
        userId,
        isCredit ? "credit" : "debit",
        absAmount,
        txDesc,
        JSON.stringify({ kind: "admin_adjustment", reason_code: reasonCode, admin_id: admin.adminId, note: note.slice(0,500) }),
      ],
    );

    const action = isCredit ? "wallet_credit" : "wallet_debit";
    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_user_id, amount, reason_code, note, ip_address, user_agent)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [admin.adminId, action, userId, absAmount, reasonCode, note.slice(0,500), clientIp(req).slice(0,45), String(req.headers["user-agent"] || "").slice(0,500)],
    );

    await client.query("COMMIT");
    return res.json({
      success: true,
      message: isCredit ? `Credited GHS ${absAmount.toFixed(2)}` : `Debited GHS ${absAmount.toFixed(2)}`,
      data: { userId, previousBalance: current, newBalance, reasonCode },
    });
  } catch (e: any) {
    try { await client.query("ROLLBACK"); } catch {}
    console.error("walletAdjust error:", e.message);
    return res.status(500).json({ success: false, error: "Failed to adjust wallet" });
  } finally {
    client.release();
  }
}

// ── 3. Kill Switch ───────────────────────────────────────────────────────
// POST /api/admin/users/:userId/freeze  { reason }
// POST /api/admin/users/:userId/unfreeze
export async function freezeUser(req: Request, res: Response) {
  const admin = await requireAdmin(req);
  if (!admin.ok) return res.status((admin as any).status).json({ success: false, error: (admin as any).error });
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const { userId } = req.params;
  const { reason } = req.body as { reason?: string };
  if (!reason || String(reason).trim().length < 10) {
    return res.status(400).json({ success: false, error: "Reason required (at least 10 characters)" });
  }

  const rl = await checkRateLimitDb(`freeze:${admin.adminId}`, 20, 60_000);
  if (!rl.allowed) return res.status(429).json({ success: false, error: "Too many freeze actions" });

  try {
    const u = await query(`SELECT id, is_active, role FROM users WHERE id=$1`, [userId]);
    if (u.rows.length === 0) return res.status(404).json({ success: false, error: "User not found" });
    if (u.rows[0].role === "admin") return res.status(400).json({ success: false, error: "Cannot freeze an admin account" });
    if (u.rows[0].is_active === false) return res.json({ success: true, message: "User already frozen" });

    await query(`UPDATE users SET is_active=false, frozen_reason=$1, frozen_at=NOW(), updated_at=NOW() WHERE id=$2`, [String(reason).slice(0,500), userId]);
    // Best-effort session kill — only if the sessions table actually supports user_id
    if (await sessionsTableReady()) {
      await query(`DELETE FROM sessions WHERE user_id=$1`, [userId]).catch(() => {});
    }
    // Revoke every refresh-token family: an issued token must not keep
    // working for its full expiry after a fraud freeze.
    try {
      const { revokeAllRefreshTokens } = await import("../utils/refresh-tokens");
      await revokeAllRefreshTokens(userId);
    } catch (revokeError) {
      console.error("Failed to revoke refresh sessions on freeze:", revokeError);
    }
    await writeAudit(admin.adminId, "freeze", userId, null, "Account Freeze", String(reason).slice(0,500), req);

    return res.json({ success: true, message: "Account frozen. User is logged out and blocked" });
  } catch (e: any) {
    return res.status(500).json({ success: false, error: "Failed to freeze account" });
  }
}

export async function unfreezeUser(req: Request, res: Response) {
  const admin = await requireAdmin(req);
  if (!admin.ok) return res.status((admin as any).status).json({ success: false, error: (admin as any).error });
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const { userId } = req.params;
  const { reason } = req.body as { reason?: string };

  const rl = await checkRateLimitDb(`unfreeze:${admin.adminId}`, 20, 60_000);
  if (!rl.allowed) return res.status(429).json({ success: false, error: "Too many actions" });

  try {
    const u = await query(`SELECT id, is_active FROM users WHERE id=$1`, [userId]);
    if (u.rows.length === 0) return res.status(404).json({ success: false, error: "User not found" });
    if (u.rows[0].is_active === true) return res.json({ success: true, message: "User already active" });

    await query(`UPDATE users SET is_active=true, frozen_reason=NULL, frozen_at=NULL, updated_at=NOW() WHERE id=$1`, [userId]);
    await writeAudit(admin.adminId, "unfreeze", userId, null, "Account Unfreeze", String(reason || "unfrozen by admin").slice(0,500), req);
    return res.json({ success: true, message: "Account unfrozen" });
  } catch (e: any) {
    return res.status(500).json({ success: false, error: "Failed to unfreeze" });
  }
}

// ── 4. Audit Log (read-only) ────────────────────────────────────────────
// GET /api/admin/audit-logs?targetUserId=&limit=50
export async function getAuditLogs(req: Request, res: Response) {
  const admin = await requireAdmin(req);
  if (!admin.ok) return res.status((admin as any).status).json({ success: false, error: (admin as any).error });
  if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });

  const { targetUserId, limit = "50" } = req.query as Record<string, string>;
  const lim = Math.min(200, Math.max(1, parseInt(limit) || 50));

  try {
    if (targetUserId) {
      const r = await query(
        `SELECT l.id, l.action, l.target_user_id, l.amount, l.reason_code, l.note, l.ip_address, l.created_at,
                a.phone as admin_phone, a.first_name as admin_first, a.last_name as admin_last
         FROM admin_audit_logs l LEFT JOIN users a ON l.admin_id=a.id
         WHERE l.target_user_id=$1 ORDER BY l.created_at DESC LIMIT $2`,
        [targetUserId, lim],
      );
      return res.json({ success: true, data: r.rows });
    }
    const r = await query(
      `SELECT l.id, l.action, l.target_user_id, l.amount, l.reason_code, l.note, l.ip_address, l.created_at,
              a.phone as admin_phone, u.phone as target_phone
       FROM admin_audit_logs l
       LEFT JOIN users a ON l.admin_id=a.id
       LEFT JOIN users u ON l.target_user_id=u.id
       ORDER BY l.created_at DESC LIMIT $1`,
      [lim],
    );
    return res.json({ success: true, data: r.rows });
  } catch (e: any) {
    return res.status(500).json({ success: false, error: "Failed to fetch audit logs" });
  }
}

