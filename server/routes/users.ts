import { Request, Response } from "express";
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR } from "../../shared/password";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { query, pool, isDatabaseAvailable } from "../database";
import { getTableColumns } from "../utils/schema-cache";

// Get users (admin only) — paginated, filterable, single aggregated query.
// Lifetime totals (e.g. commission sums) live on /api/admin/dashboard-summary;
// this endpoint is for browsing, so it stays capped.
export async function getUsers(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const search = String(req.query.search || "").trim();
    const role = String(req.query.role || "all").toLowerCase();
    const status = String(req.query.status || "all").toLowerCase();
    // System placeholder accounts (phone LIKE 'del-%', first_name 'deleted')
    // are history keepers from the database move — never listed or counted
    // unless explicitly requested.
    const includePlaceholders = String(req.query.include_placeholders || "").toLowerCase() === "true";
    let limit = parseInt(String(req.query.limit ?? "100"), 10);
    if (!Number.isFinite(limit) || limit <= 0) limit = 100;
    limit = Math.min(500, limit);
    let offset = parseInt(String(req.query.offset ?? "0"), 10);
    if (!Number.isFinite(offset) || offset < 0) offset = 0;

    const conditions: string[] = [];
    const params: any[] = [];
    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(
        `(users.first_name ILIKE $${idx} OR users.last_name ILIKE $${idx} OR users.phone ILIKE $${idx} OR COALESCE(users.username,'') ILIKE $${idx})`,
      );
    }
    if (role !== "all") {
      params.push(role);
      conditions.push(`users.role = $${params.length}`);
    }
    if (status === "active") conditions.push(`users.is_active IS DISTINCT FROM false`);
    else if (status === "inactive") conditions.push(`users.is_active = false`);
    if (!includePlaceholders) {
      conditions.push(`NOT (users.phone LIKE 'del-%' AND users.first_name ILIKE 'deleted')`);
    }
    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    // whatsapp_number is added by a startup migration — only select it once it exists.
    const userColumns = await getTableColumns("users");
    const whatsappSelect = userColumns.has("whatsapp_number") ? "users.whatsapp_number," : "";

    // One grouped query replaces the old per-row COUNT/SUM subqueries (2N scans).
    const result = await query(
      `SELECT
         users.id, users.phone, users.first_name, users.last_name, users.username,
         users.role, users.tier, users.wallet_balance, users.overdraft_limit,
         users.is_active, users.created_at, users.commission_balance, ${whatsappSelect}
         COUNT(orders.id) AS total_orders,
         COALESCE(SUM(CASE WHEN orders.status = 'completed' THEN orders.amount ELSE 0 END), 0) AS total_spent,
         COUNT(*) OVER() AS full_count
       FROM users
       LEFT JOIN orders ON orders.user_id = users.id
       ${whereSql}
       GROUP BY users.id
       ORDER BY users.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    );

    const total = result.rows.length > 0 ? Number(result.rows[0].full_count || 0) : 0;
    const data = result.rows.map(({ full_count, ...row }: any) => row);

    res.json({
      success: true,
      data,
      total,
      limit,
      offset,
    });
  } catch (error: any) {
    console.error("Error fetching users:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch users",
    });
  }
}

// Get user by ID
export async function getUserById(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { userId } = req.params;

    // Ownership: you may read your own record (the Commissions page loads
    // commission_balance + payout details from it); admins may read anyone.
    // The response never includes password_hash.
    {
      const { checkSelfOrAdmin } = await import("../utils/admin-auth");
      const self = await checkSelfOrAdmin(req, userId);
      if (self.ok === false) {
        return res.status(self.status).json({ success: false, error: self.error });
      }
    }

    // Check what columns exist (cached)
    let columns: Set<string>;
    try {
      columns = await getTableColumns("users");
    } catch (error) {
      return res.status(500).json({
        success: false,
        error: "Failed to check database structure",
      });
    }

    const hasUsername = columns.has("username");
    const hasEmail = columns.has("email");
    const hasWhatsapp = columns.has("whatsapp_number");
    const hasReferrerId = columns.has("referrer_id");
    const hasCommissionBalance = columns.has("commission_balance");
    const hasPaystackRecipientCode = columns.has("paystack_recipient_code");
    const hasPayoutBankCode = columns.has("payout_bank_code");
    const hasPayoutAccountNumber = columns.has("payout_account_number");
    const hasPayoutAccountName = columns.has("payout_account_name");

    // Build query based on available columns
    let selectColumns = "id, phone, first_name, last_name, role, tier, wallet_balance, overdraft_limit, is_active";
    if (hasUsername) selectColumns += ", username";
    if (hasEmail) selectColumns += ", email";
    if (hasWhatsapp) selectColumns += ", whatsapp_number";
    if (hasReferrerId) selectColumns += ", referrer_id";
    if (hasCommissionBalance) selectColumns += ", commission_balance";
    if (hasPaystackRecipientCode) selectColumns += ", paystack_recipient_code";
    if (hasPayoutBankCode) selectColumns += ", payout_bank_code";
    if (hasPayoutAccountNumber) selectColumns += ", payout_account_number";
    if (hasPayoutAccountName) selectColumns += ", payout_account_name";

    const result = await query(
      `SELECT ${selectColumns} FROM users WHERE id = $1`,
      [userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }

    const user = result.rows[0];
    const userData: any = {
      id: user.id,
      firstName: user.first_name,
      lastName: user.last_name,
      phone: user.phone,
      username: user.username || null,
      email: user.email || null,
      whatsappNumber: user.whatsapp_number || null,
      role: user.role || "customer",
      tier: user.tier || "regular",
      walletBalance: user.wallet_balance || 0,
      isActive: user.is_active !== undefined ? user.is_active : true,
    };

    if (hasReferrerId && user.referrer_id) {
      userData.referrer_id = user.referrer_id;
    }

    if (hasCommissionBalance) {
      userData.commission_balance = Number(user.commission_balance || 0);
    }

    // Include payout details if available
    if (hasPaystackRecipientCode && user.paystack_recipient_code) {
      userData.paystack_recipient_code = user.paystack_recipient_code;
      if (hasPayoutBankCode) userData.payout_bank_code = user.payout_bank_code;
      if (hasPayoutAccountNumber) userData.payout_account_number = user.payout_account_number;
      if (hasPayoutAccountName) userData.payout_account_name = user.payout_account_name;
    }

    res.json({
      success: true,
      data: userData,
    });
  } catch (error: any) {
    console.error("Error fetching user:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch user",
    });
  }
}

// Create user (admin only)
export async function createUser(req: Request, res: Response) {
  try {
    console.log("🔄 Create user request received");
    if (!isDatabaseAvailable()) {
      console.log("⚠️ User creation failed - database not available");
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }
    console.log("✅ Database is available for user creation");

    const {
      phone,
      password,
      firstName,
      lastName,
      username,
      tier = "regular",
      overdraftLimit = 0,
      isActive = true,
    } = req.body;

    // Validate required fields
    if (!phone || !password || !firstName || !lastName) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: phone, password, firstName, lastName",
      });
    }

    if (String(password).length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({ success: false, error: PASSWORD_LENGTH_ERROR });
    }

    // Validate tier value (must be one of: regular, vip, premium)
    const validTiers = ['regular', 'vip', 'premium'];
    const validatedTier = validTiers.includes(tier) ? tier : 'regular';
    if (!validTiers.includes(tier)) {
      console.log(`⚠️ Invalid tier '${tier}' provided, defaulting to 'regular'`);
    }

    // Check if user already exists by phone
    const existingUser = await query("SELECT id FROM users WHERE phone = $1", [
      phone,
    ]);

    if (existingUser.rows.length > 0) {
      return res.status(400).json({
        success: false,
        error: "User with this phone number already exists",
      });
    }

    // Check what columns exist in users table (cached)
    let columns: Set<string> = new Set();
    try {
      columns = await getTableColumns("users");
    } catch (error) {
      console.log("⚠️ Could not check table structure:", error);
    }

    const hasUsernameColumn = columns.has("username");
    const hasReferralCodeColumn = columns.has("referral_code");
    const hasReferrerIdColumn = columns.has("referrer_id");
    const hasPricingTierColumn = columns.has("pricing_tier");

    // Check if username already exists (if provided and column exists)
    if (username && hasUsernameColumn) {
      try {
        const existingUsername = await query("SELECT id FROM users WHERE username = $1", [
          username,
        ]);

        if (existingUsername.rows.length > 0) {
          return res.status(400).json({
            success: false,
            error: "Username already taken. Please choose another.",
          });
        }
      } catch (error: any) {
        console.error("Error checking username:", error);
        // Continue if check fails - might be column doesn't exist yet
      }
    }

    // Hash password
    const passwordHash = await bcrypt.hash(password, 10);

    // Default role for admin-created users can be specified in body, default to 'sub-agent'.
    // Allowlisted: even though this route is admin-gated, never persist an
    // arbitrary role string (privilege escalation + broken role checks).
    const ALLOWED_ROLES = ["customer", "agent", "sub-agent", "admin"];
    const requestedRole = String(req.body.role || "sub-agent").toLowerCase();
    if (!ALLOWED_ROLES.includes(requestedRole)) {
      return res.status(400).json({
        success: false,
        error: `Invalid role. Allowed: ${ALLOWED_ROLES.join(", ")}`,
      });
    }
    const defaultRole = requestedRole;
    const defaultPricingTier = defaultRole === 'agent' ? 'Tier 1' : 'Tier 2';
    // Sub-agents and agents have the same privileges, so assign tier 'vip'
    // Override validatedTier if role is agent or sub-agent
    const finalTier = (defaultRole === 'agent' || defaultRole === 'sub-agent') ? 'vip' : validatedTier;

    // Agents and sub-agents must have a unique username. Auto-generate if not provided.
    let finalUsername = username?.trim() || null;
    if (
      hasUsernameColumn &&
      (defaultRole === 'agent' || defaultRole === 'sub-agent') &&
      !finalUsername
    ) {
      const { generateUniqueUsername } = await import("../utils/username");
      finalUsername = await generateUniqueUsername(firstName, lastName);
    }

    // Generate referral code if column exists (use finalUsername for agents/sub-agents)
    let userReferralCode: string | null = null;
    if (hasReferralCodeColumn) {
      const { generateReferralCode } = await import("../utils/referral");
      userReferralCode = await generateReferralCode(finalUsername ?? username, phone);
    }

    // Build INSERT query with all available columns
    let insertFields: string[] = ["phone", "password_hash", "first_name", "last_name"];
    let queryParams: any[] = [phone, passwordHash, firstName, lastName];
    let paramIndex = queryParams.length + 1;

    if (hasUsernameColumn) {
      insertFields.push("username");
      queryParams.push(finalUsername || null);
      paramIndex++;
    }

    insertFields.push("role");
    queryParams.push(defaultRole);
    paramIndex++;

    if (hasPricingTierColumn) {
      insertFields.push("pricing_tier");
      queryParams.push(defaultPricingTier);
      paramIndex++;
    }

    if (hasReferralCodeColumn && userReferralCode) {
      insertFields.push("referral_code");
      queryParams.push(userReferralCode);
      paramIndex++;
    }

    insertFields.push("tier");
    queryParams.push(finalTier);
    paramIndex++;

    insertFields.push("overdraft_limit");
    queryParams.push(overdraftLimit);
    paramIndex++;

    insertFields.push("is_active");
    queryParams.push(isActive);
    paramIndex++;

    // Build parameterized VALUES string
    const placeholders = queryParams.map((_, index) => `$${index + 1}`).join(", ");

    // Build RETURNING clause
    let returningColumns = "id, phone, first_name, last_name, role, tier, wallet_balance, overdraft_limit, is_active, created_at";
    if (hasUsernameColumn) returningColumns += ", username";
    if (hasReferralCodeColumn) returningColumns += ", referral_code";
    if (hasPricingTierColumn) returningColumns += ", pricing_tier";

    const insertQuery = `
      INSERT INTO users (${insertFields.join(", ")})
      VALUES (${placeholders})
      RETURNING ${returningColumns}
    `;

    const result = await query(insertQuery, queryParams);

    res.status(201).json({
      success: true,
      data: result.rows[0],
      message: "User created successfully",
    });
  } catch (error: any) {
    console.error("Error creating user:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to create user",
    });
  }
}

// Update user (admin only)
export async function updateUser(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { userId } = req.params;
    const { firstName, lastName, tier, isActive } = req.body;

    // Validate required fields
    if (!firstName || !lastName) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: firstName, lastName",
      });
    }
    const ALLOWED_TIERS = ["regular", "vip", "premium"];
    if (tier !== undefined && !ALLOWED_TIERS.includes(String(tier))) {
      return res.status(400).json({
        success: false,
        error: `Invalid tier. Allowed: ${ALLOWED_TIERS.join(", ")}`,
      });
    }
    if (isActive !== undefined && typeof isActive !== "boolean") {
      return res.status(400).json({
        success: false,
        error: "isActive must be true or false",
      });
    }

    // Update user (remembering whether it was active, to spot an approval)
    const result = await query(
      `WITH before AS (SELECT is_active FROM users WHERE id = $5)
       UPDATE users
       SET first_name = $1, last_name = $2, tier = $3, is_active = $4, updated_at = CURRENT_TIMESTAMP
       WHERE id = $5 AND role != 'admin'
       RETURNING id, phone, first_name, last_name, role, tier, wallet_balance, is_active,
                 (SELECT is_active FROM before) AS was_active`,
      [firstName, lastName, tier, isActive, userId],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found or cannot update admin user",
      });
    }

    const { was_active: wasActive, ...updated } = result.rows[0];
    if (updated.is_active && wasActive === false) {
      const smsService = (await import("../services/sms")).default;
      const { smsText } = await import("../services/sms-messages");
      void smsService.send(updated.phone, "account_approved", smsText.accountApproved({ firstName: updated.first_name }));

      // Pay referral fee to the referring agent (async — never blocks the response)
      const adminId = (() => {
        try {
          const auth = req.headers.authorization;
          if (!auth?.startsWith("Bearer ")) return null;
          const decoded = (require("jsonwebtoken") as any).verify(
            auth.slice(7), process.env.JWT_SECRET!
          ) as any;
          return decoded.userId ?? decoded.id ?? null;
        } catch { return null; }
      })();
      if (adminId) {
        import("../services/referral-fee").then(({ payReferralFee }) =>
          payReferralFee(userId, adminId)
            .then(r => { if (r.paid) console.log(`💰 Referral fee paid: GH₵${r.amount} for activating user ${userId}`); })
            .catch(e => console.error("Referral fee error:", e))
        );
      }
    }

    res.json({
      success: true,
      data: updated,
      message: "User updated successfully",
    });
  } catch (error) {
    console.error("Error updating user:", error);
    res.status(500).json({
      success: false,
      error: "Failed to update user",
    });
  }
}

// Verify admin password for sensitive actions
export async function verifyAdminPassword(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { password } = req.body;
    const authHeader = req.headers.authorization;
    const token = authHeader?.split(" ")[1];

    if (!token) {
      return res.status(401).json({
        success: false,
        error: "Authentication required",
      });
    }

    const passwordTrimmed = typeof password === "string" ? password.trim() : "";
    if (!passwordTrimmed) {
      return res.status(400).json({
        success: false,
        error: "Password is required",
      });
    }

    // Verify JWT token
    let decoded: any;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET!);
    } catch (error) {
      return res.status(401).json({
        success: false,
        error: "Invalid token",
      });
    }

    // Resolve admin user id (support both userId and id in token)
    const adminId = decoded.userId ?? decoded.id;
    if (!adminId) {
      return res.status(401).json({
        success: false,
        error: "Invalid token: missing user id",
      });
    }

    // Get admin user
    const userResult = await query(
      "SELECT id, password_hash, role FROM users WHERE id = $1",
      [adminId]
    );

    if (userResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }

    const user = userResult.rows[0];

    // Verify user is admin
    if (user.role !== "admin") {
      return res.status(403).json({
        success: false,
        error: "Admin access required",
      });
    }

    // Verify password
    if (!user.password_hash) {
      return res.status(500).json({
        success: false,
        error: "Password verification not available",
      });
    }

    const isValidPassword = await bcrypt.compare(passwordTrimmed, user.password_hash);

    // Log password verification attempt (for security monitoring)
    console.log(`🔐 Password verification attempt for admin ${adminId}: ${isValidPassword ? "SUCCESS" : "FAILED"}`);

    if (!isValidPassword) {
      return res.status(401).json({
        success: false,
        error: "Incorrect password. Check for typos or extra spaces, and use the same password you use to log in.",
      });
    }

    res.json({
      success: true,
      message: "Password verified",
    });
  } catch (error: any) {
    console.error("Error verifying admin password:", error);
    res.status(500).json({
      success: false,
      error: "Failed to verify password",
    });
  }
}

// Delete user (admin only)
export async function deleteUser(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { userId } = req.params;
    const { password } = req.body; // Require password in body

    // Password confirmation is mandatory (second factor for deletion) —
    // omitting it must fail, not skip verification.
    {
      const passwordTrimmed = typeof password === "string" ? password.trim() : "";
      if (!passwordTrimmed) {
        return res.status(400).json({
          success: false,
          error: "Password is required",
        });
      }

      const authHeader = req.headers.authorization;
      const token = authHeader?.split(" ")[1];

      if (token) {
        try {
          const decoded = jwt.verify(
            token,
            process.env.JWT_SECRET!,
          ) as any;
          // Resolve admin user id (support both userId and id in token)
          const adminId = decoded.userId ?? decoded.id;
          if (!adminId) {
            return res.status(401).json({
              success: false,
              error: "Invalid token: missing user id",
            });
          }

          const userResult = await query(
            "SELECT password_hash, role FROM users WHERE id = $1",
            [adminId]
          );

          if (userResult.rows.length > 0 && userResult.rows[0].role === "admin") {
            const isValidPassword = await bcrypt.compare(passwordTrimmed, userResult.rows[0].password_hash);
            if (!isValidPassword) {
              return res.status(401).json({
                success: false,
                error: "Incorrect password",
              });
            }
          } else {
            return res.status(403).json({
              success: false,
              error: "Admin access required",
            });
          }
        } catch (error) {
          return res.status(401).json({
            success: false,
            error: "Invalid token",
          });
        }
      } else {
        return res.status(401).json({
          success: false,
          error: "Authentication required",
        });
      }
    }

    // Check if user exists and is not admin
    const userCheck = await query("SELECT role FROM users WHERE id = $1", [
      userId,
    ]);

    if (userCheck.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }

    if (userCheck.rows[0].role === "admin") {
      return res.status(400).json({
        success: false,
        error: "Cannot delete admin user",
      });
    }

    const kept = await deleteUserKeepingRecords(userId);
    console.log(`🗑️ Admin deleted user ${userId} (kept as anonymous records: ${kept.join(", ") || "nothing"})`);

    res.json({
      success: true,
      message: kept.length
        ? "User deleted. Their orders and payments are kept for your records, without their name."
        : "User deleted successfully",
    });
  } catch (error: any) {
    console.error("Error deleting user:", error);
    // Say what blocked it (e.g. which table still points at this user).
    const detail = error?.code === "23503"
      ? ` Another record still points at this user (${error?.table || error?.constraint || "unknown table"}).`
      : String(error?.message || "").includes("cannot be kept")
        ? ` ${error.message}`
        : "";
    res.status(500).json({
      success: false,
      error: `Failed to delete user.${detail}`,
    });
  }
}

/**
 * Records that must outlive the account: money and orders. Deleting the user
 * used to CASCADE them away (or fail on them). They are detached instead, like
 * guest orders, so revenue, payouts and audits stay correct.
 */
const KEEP_ON_USER_DELETE: { table: string; column: string }[] = [
  { table: "orders", column: "user_id" },
  { table: "wallet_transactions", column: "user_id" },
  { table: "withdrawal_requests", column: "agent_id" },
];

/** Columns of foreign keys pointing at users(id), with their delete rule. */
async function userForeignKeys(client: any): Promise<{ table: string; column: string; rule: string; nullable: boolean }[]> {
  const r = await client.query(`
    SELECT cl.relname AS "table", att.attname AS "column", con.confdeltype::text AS rule, NOT att.attnotnull AS nullable
    FROM pg_constraint con
    JOIN pg_class cl ON cl.oid = con.conrelid
    JOIN pg_namespace ns ON ns.oid = cl.relnamespace
    JOIN unnest(con.conkey) AS k(attnum) ON true
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = k.attnum
    WHERE con.contype = 'f'
      AND con.confrelid = 'users'::regclass
      AND ns.nspname = current_schema()`);
  return r.rows;
}

const quoteIdent = (name: string) => `"${String(name).replace(/"/g, '""')}"`;

/**
 * Delete a user in one transaction:
 *  1. money and order records are detached (kept, without the user);
 *  2. every other reference without a delete rule (e.g. "copied by admin",
 *     verification logs) is cleared or removed, so it cannot block the delete;
 *  3. the user row goes; sessions, prices and other personal rows cascade.
 * Returns the tables where records were kept.
 */
async function deleteUserKeepingRecords(userId: string): Promise<string[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const fks = await userForeignKeys(client);
    const kept: string[] = [];

    for (const fk of fks) {
      const keep = KEEP_ON_USER_DELETE.some((k) => k.table === fk.table && k.column === fk.column);
      // confdeltype: a = no action, r = restrict, c = cascade, n = set null, d = set default
      const blocks = fk.rule === "a" || fk.rule === "r";
      if (!keep && !blocks) continue;

      const t = quoteIdent(fk.table);
      const c = quoteIdent(fk.column);
      if (fk.nullable) {
        const r = await client.query(`UPDATE ${t} SET ${c} = NULL WHERE ${c} = $1`, [userId]);
        if (keep && (r.rowCount ?? 0) > 0) kept.push(fk.table);
      } else if (!keep) {
        await client.query(`DELETE FROM ${t} WHERE ${c} = $1`, [userId]);
      } else {
        // A record we must keep cannot be detached: refuse rather than lose it.
        const has = await client.query(`SELECT 1 FROM ${t} WHERE ${c} = $1 LIMIT 1`, [userId]);
        if (has.rows.length) {
          throw new Error(`This user has ${fk.table} that cannot be kept without them, so the account was not deleted. Freeze it instead.`);
        }
      }
    }

    await client.query("DELETE FROM users WHERE id = $1", [userId]);
    await client.query("COMMIT");
    return kept;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

// Update user profile (user themselves)
export async function updateProfile(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { userId } = req.params;
    const { firstName, lastName, phone, username, email, whatsappNumber } = req.body;

    // Ownership: you may edit your own profile; admins may edit anyone's.
    const { checkSelfOrAdmin } = await import("../utils/admin-auth");
    const self = await checkSelfOrAdmin(req, userId);
    if (self.ok === false) {
      return res.status(self.status).json({ success: false, error: self.error });
    }

    // Validate required fields (phone is optional for profile updates - we'll use existing phone)
    if (!firstName || !lastName) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: firstName, lastName",
      });
    }

    // Get current user data first
    const currentUserResult = await query(
      "SELECT phone, first_name, last_name FROM users WHERE id = $1",
      [userId]
    );

    if (currentUserResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }

    const currentUser = currentUserResult.rows[0];
    const phoneToUse = phone || currentUser.phone;

    // Only check phone uniqueness if it's being changed
    if (phone && phone !== currentUser.phone) {
      const phoneCheck = await query(
        "SELECT id FROM users WHERE phone = $1 AND id != $2",
        [phone, userId],
      );

      if (phoneCheck.rows.length > 0) {
        return res.status(400).json({
          success: false,
          error: "Phone number is already taken",
        });
      }
    }

    // Check if username column exists and validate username if provided (cached)
    let hasUsernameColumn = false;
    if (username !== undefined) {
      try {
        hasUsernameColumn = (await getTableColumns("users")).has("username");

        if (hasUsernameColumn && username) {
          // Check if username is already taken by another user
          const usernameCheck = await query(
            "SELECT id FROM users WHERE username = $1 AND id != $2",
            [username.toLowerCase(), userId],
          );

          if (usernameCheck.rows.length > 0) {
            return res.status(400).json({
              success: false,
              error: "Username already taken. Please choose another.",
            });
          }
        }
      } catch (error) {
        console.log("⚠️ Could not check for username column:", error);
      }
    }

    // Check if email column exists (cached)
    let hasEmailColumn = false;
    if (email !== undefined) {
      try {
        hasEmailColumn = (await getTableColumns("users")).has("email");
      } catch (error) {
        console.log("⚠️ Could not check for email column:", error);
      }
    }

    // Optional WhatsApp contact: "" clears it; otherwise a 10-digit Ghana number.
    let cleanWhatsapp: string | null | undefined = undefined;
    if (whatsappNumber !== undefined) {
      const digits = String(whatsappNumber ?? "").replace(/\D/g, "");
      const local = digits.startsWith("233") && digits.length === 12 ? `0${digits.slice(3)}` : digits;
      if (local && !/^0\d{9}$/.test(local)) {
        return res.status(400).json({
          success: false,
          error: "Enter a valid 10-digit WhatsApp number, or leave it empty.",
        });
      }
      cleanWhatsapp = local || null;
    }
    const hasWhatsappColumn =
      cleanWhatsapp !== undefined && (await getTableColumns("users")).has("whatsapp_number");

    // Build UPDATE query dynamically based on available columns
    let updateFields: string[] = [];
    let updateValues: any[] = [];
    let paramIndex = 1;

    updateFields.push(`first_name = $${paramIndex++}`);
    updateValues.push(firstName);
    
    updateFields.push(`last_name = $${paramIndex++}`);
    updateValues.push(lastName);
    
    // Always include phone in update (use existing if not provided/changed)
    updateFields.push(`phone = $${paramIndex++}`);
    updateValues.push(phoneToUse);

    if (hasUsernameColumn && username !== undefined) {
      updateFields.push(`username = $${paramIndex++}`);
      updateValues.push(username ? username.toLowerCase() : null);
    }

    if (hasEmailColumn && email !== undefined) {
      updateFields.push(`email = $${paramIndex++}`);
      updateValues.push(email || null);
    }

    if (hasWhatsappColumn) {
      updateFields.push(`whatsapp_number = $${paramIndex++}`);
      updateValues.push(cleanWhatsapp);
    }

    updateFields.push(`updated_at = CURRENT_TIMESTAMP`);

    // Build RETURNING clause
    let returningColumns = "id, phone, first_name, last_name, role, tier, wallet_balance, overdraft_limit, is_active";
    if (hasUsernameColumn) {
      returningColumns += ", username";
    }
    if (hasEmailColumn) {
      returningColumns += ", email";
    }
    if (hasWhatsappColumn) {
      returningColumns += ", whatsapp_number";
    }

    updateValues.push(userId);
    const updateQuery = `
      UPDATE users
      SET ${updateFields.join(", ")}
      WHERE id = $${paramIndex}
      RETURNING ${returningColumns}
    `;

    const result = await query(updateQuery, updateValues);

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }

    const updatedUser = result.rows[0];

    // Format response similar to login response
    const userData = {
      id: updatedUser.id,
      firstName: updatedUser.first_name,
      lastName: updatedUser.last_name,
      phone: updatedUser.phone,
      username: updatedUser.username || null,
      email: updatedUser.email || null,
      whatsappNumber: updatedUser.whatsapp_number || null,
      role: updatedUser.role || "customer",
      tier: updatedUser.tier || "regular",
      walletBalance: updatedUser.wallet_balance || 0,
      isActive: updatedUser.is_active !== undefined ? updatedUser.is_active : true,
    };

    res.json({
      success: true,
      data: userData,
      message: "Profile updated successfully",
    });
  } catch (error: any) {
    console.error("Error updating profile:", error);
    res.status(500).json({
      success: false,
      error: "We couldn't save your profile just now. Please try again.",
    });
  }
}

// Change password (user themselves)
export async function changePassword(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { userId } = req.params;
    const { currentPassword, newPassword } = req.body;

    // Ownership: password changes require the account owner's token
    // (admins use the separate admin-reset endpoint instead).
    const { checkSelfOrAdmin } = await import("../utils/admin-auth");
    const self = await checkSelfOrAdmin(req, userId);
    if (self.ok === false) {
      return res.status(self.status).json({ success: false, error: self.error });
    }
    // Note: admins acting on another account still must pass the
    // current-password check below, so this gate costs nothing.

    // Validate required fields
    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: currentPassword, newPassword",
      });
    }

    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({
        success: false,
        error: PASSWORD_LENGTH_ERROR,
      });
    }

    // Get current user
    const userResult = await query(
      "SELECT password_hash FROM users WHERE id = $1",
      [userId],
    );

    if (userResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }

    // Verify current password
    const isValidPassword = await bcrypt.compare(
      currentPassword,
      userResult.rows[0].password_hash,
    );

    if (!isValidPassword) {
      return res.status(400).json({
        success: false,
        error: "Current password is incorrect",
      });
    }

    // Hash new password
    const newPasswordHash = await bcrypt.hash(newPassword, 10);

    // Update password
    await query(
      "UPDATE users SET password_hash = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2",
      [newPasswordHash, userId],
    );

    // A password change ends every existing session: otherwise a stolen
    // refresh token keeps minting access tokens after the owner locks the
    // thief out. The caller re-authenticates on their next request.
    try {
      const { revokeAllRefreshTokens } = await import("../utils/refresh-tokens");
      await revokeAllRefreshTokens(userId);
    } catch (revokeError) {
      console.error("Failed to revoke sessions after password change:", revokeError);
    }

    res.json({
      success: true,
      message: "Password changed successfully",
    });
  } catch (error) {
    console.error("Error changing password:", error);
    res.status(500).json({
      success: false,
      error: "Failed to change password",
    });
  }
}

/**
 * Admin resets another user's password (requires admin JWT + admin's own password).
 * POST /api/users/:userId/password/admin-reset
 * Body: { newPassword, adminPassword }
 */
export async function adminResetUserPassword(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { userId: targetUserId } = req.params;
    const { newPassword, adminPassword } = req.body;

    const newPwd =
      typeof newPassword === "string" ? newPassword : "";
    const adminPwd =
      typeof adminPassword === "string" ? adminPassword.trim() : "";

    if (!newPwd || newPwd.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({
        success: false,
        error: PASSWORD_LENGTH_ERROR,
      });
    }

    if (!adminPwd) {
      return res.status(400).json({
        success: false,
        error: "Admin password is required",
      });
    }

    const authHeader = req.headers.authorization;
    const token = authHeader?.split(" ")[1];

    if (!token) {
      return res.status(401).json({
        success: false,
        error: "Authentication required",
      });
    }

    let decoded: any;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET!);
    } catch {
      return res.status(401).json({
        success: false,
        error: "Invalid token",
      });
    }

    const adminId = decoded.userId ?? decoded.id;
    if (!adminId) {
      return res.status(401).json({
        success: false,
        error: "Invalid token: missing user id",
      });
    }

    const adminResult = await query(
      "SELECT id, password_hash, role FROM users WHERE id = $1",
      [adminId],
    );

    if (adminResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Admin user not found",
      });
    }

    const adminRow = adminResult.rows[0];
    if (adminRow.role !== "admin") {
      return res.status(403).json({
        success: false,
        error: "Admin access required",
      });
    }

    if (!adminRow.password_hash) {
      return res.status(500).json({
        success: false,
        error: "Password verification not available for admin account",
      });
    }

    const adminPasswordOk = await bcrypt.compare(
      adminPwd,
      adminRow.password_hash,
    );
    if (!adminPasswordOk) {
      return res.status(401).json({
        success: false,
        error: "Incorrect admin password",
      });
    }

    const targetResult = await query("SELECT id FROM users WHERE id = $1", [
      targetUserId,
    ]);
    if (targetResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }

    const newPasswordHash = await bcrypt.hash(newPwd, 10);
    await query(
      "UPDATE users SET password_hash = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2",
      [newPasswordHash, targetUserId],
    );

    // An admin reset ends every existing session for that user.
    try {
      const { revokeAllRefreshTokens } = await import("../utils/refresh-tokens");
      await revokeAllRefreshTokens(targetUserId);
    } catch (revokeError) {
      console.error("Failed to revoke sessions after admin password reset:", revokeError);
    }

    res.json({
      success: true,
      message: "Password reset successfully",
    });
  } catch (error) {
    console.error("Error in admin password reset:", error);
    res.status(500).json({
      success: false,
      error: "Failed to reset password",
    });
  }
}


