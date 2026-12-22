import { Request, Response } from "express";
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR } from "../../shared/password";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { query, isDatabaseAvailable } from "../database";
import { getTableColumns } from "../utils/schema-cache";
import { checkRateLimitDb } from "../utils/rate-limiter";
import {
  createRefreshFamily,
  rotateRefreshToken,
  revokeRefreshToken,
} from "../utils/refresh-tokens";

const ACCESS_TOKEN_SECRET = process.env.JWT_SECRET || "";
// Never fall back to the access secret: when JWT_REFRESH_SECRET is unset,
// sharing one secret makes every refresh token a valid access token for
// every endpoint. Deriving a domain-separated secret keeps the two token
// classes non-interchangeable even in a misconfigured deployment.
const REFRESH_TOKEN_SECRET =
  process.env.JWT_REFRESH_SECRET || (ACCESS_TOKEN_SECRET ? `${ACCESS_TOKEN_SECRET}:refresh` : "");
if (!process.env.JWT_SECRET) {
  console.warn("⚠️ JWT_SECRET not set – auth will reject all tokens until configured. Set JWT_SECRET in .env");
}
const ACCESS_TOKEN_EXPIRES_IN = process.env.JWT_ACCESS_EXPIRES_IN || "7d";
const REFRESH_TOKEN_EXPIRES_IN = process.env.JWT_REFRESH_EXPIRES_IN || "30d";

export function normalizePhoneInput(phone: string): string {
  const digitsOnly = String(phone || "").replace(/[^\d+]/g, "");
  if (!digitsOnly) return "";

  // Ghana normalization:
  // 0XXXXXXXXX <-> 233XXXXXXXXX
  const raw = digitsOnly.replace(/^\+/, "");
  if (raw.startsWith("233") && raw.length === 12) {
    return `0${raw.slice(3)}`;
  }
  if (raw.startsWith("0") && raw.length === 10) {
    return raw;
  }
  return raw;
}

export function getPhoneVariants(phone: string): string[] {
  const normalized = normalizePhoneInput(phone);
  if (!normalized) return [];
  if (normalized.startsWith("0") && normalized.length === 10) {
    return Array.from(new Set([normalized, `233${normalized.slice(1)}`]));
  }
  if (normalized.startsWith("233") && normalized.length === 12) {
    return Array.from(new Set([`0${normalized.slice(3)}`, normalized]));
  }
  return [normalized];
}

function requireSecret(secret: string, name: string): string {
  if (!secret) {
    // Fail closed: signing or verifying with an empty secret would mint or
    // accept forged tokens. Handlers catch this as a 500.
    throw new Error(`${name} is not configured`);
  }
  return secret;
}

function signAccessToken(user: { id: string; phone: string; role: string }) {
  return jwt.sign(
    { userId: user.id, phone: user.phone, role: user.role },
    requireSecret(ACCESS_TOKEN_SECRET, "JWT_SECRET") as any,
    { expiresIn: ACCESS_TOKEN_EXPIRES_IN } as any,
  );
}

function signRefreshToken(user: { id: string; phone: string; role: string }, jti: string) {
  return jwt.sign(
    { userId: user.id, phone: user.phone, role: user.role, type: "refresh", jti },
    requireSecret(REFRESH_TOKEN_SECRET, "JWT_REFRESH_SECRET") as any,
    { expiresIn: REFRESH_TOKEN_EXPIRES_IN } as any,
  );
}

export async function handleLogin(req: Request, res: Response) {
  try {
    const { phone, password } = req.body;

    if (!phone || !password) {
      return res.status(400).json({
        success: false,
        error: "Phone and password are required",
      });
    }

    // Normalize phone and search by known variants to avoid account split
    const cleanPhone = normalizePhoneInput(phone);
    const phoneVariants = getPhoneVariants(cleanPhone);

    // Brute-force guard. The per-account limit is the real defence; the
    // per-IP one is loose because many mobile users share carrier NAT IPs.
    const accountRl = await checkRateLimitDb(`login:${cleanPhone}`, 10, 15 * 60_000);
    const ipRl = await checkRateLimitDb(`login_ip:${req.ip}`, 100, 15 * 60_000);
    if (!accountRl.allowed || !ipRl.allowed) {
      return res.status(429).json({
        success: false,
        error: "Too many login attempts. Please wait 15 minutes and try again.",
      });
    }

    // Phone numbers are PII: only log them when explicitly debugging.
    if (process.env.DEBUG_VERBOSE_LOGS === "true") {
      console.log(`🔍 Login attempt for phone: ${cleanPhone}`);
    }

    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database connection failed. Please try again later.",
      });
    }

    // Check table structure first (cached — schema never changes at runtime)
    let columns: Set<string>;
    try {
      columns = await getTableColumns("users");
    } catch (error) {
      console.error("Database structure check failed:", error);
      return res.status(503).json({
        success: false,
        error: "Database error. Please try again later.",
      });
    }

    const hasFirstName = columns.has("first_name");
    const hasPasswordHash = columns.has("password_hash");

    // Build query based on available columns
    let selectColumns = "id, phone";
    if (hasFirstName) selectColumns += ", first_name, last_name";
    else if (columns.has("name")) selectColumns += ", name";
    if (hasPasswordHash) selectColumns += ", password_hash";
    if (columns.has("role")) selectColumns += ", role";
    if (columns.has("tier")) selectColumns += ", tier";
    if (columns.has("wallet_balance")) selectColumns += ", wallet_balance";
    if (columns.has("overdraft_limit"))
      selectColumns += ", overdraft_limit";
    if (columns.has("is_active")) selectColumns += ", is_active";

    // Find user by phone variants
    const userResult = await query(
      `SELECT ${selectColumns} FROM users WHERE phone = ANY($1::text[])`,
      [phoneVariants],
    );

    if (userResult.rows.length === 0) {
      return res.status(401).json({
        success: false,
        error: "Invalid phone number or password",
      });
    }

    // Guardrail: if multiple rows match variants, force explicit cleanup to prevent wrong-account login
    if (userResult.rows.length > 1) {
      return res.status(409).json({
        success: false,
        error:
          "Multiple accounts found for this phone format. Please contact support to merge accounts safely.",
      });
    }

    const user = userResult.rows[0];

    // Check if user is active (skip check for admin users or if column doesn't exist)
    if (
      user.is_active !== undefined &&
      !user.is_active &&
      user.role !== "admin"
    ) {
      return res.status(401).json({
        success: false,
        // Clear, user-friendly message for accounts that are not yet approved
        error:
          "Your account is not active yet. An admin must approve your account before you can log in. Please contact the admin or try again later.",
      });
    }

    // Verify password (password_hash is mandatory — accounts without one
    // cannot authenticate; the old demo-password fallback was a backdoor).
    if (!hasPasswordHash || !user.password_hash) {
      return res.status(503).json({
        success: false,
        error: "This account needs a security upgrade. Please contact support.",
      });
    }
    {
      const isValidPassword = await bcrypt.compare(
        password,
        user.password_hash,
      );
      if (!isValidPassword) {
        return res.status(401).json({
          success: false,
          error: "Invalid phone number or password",
        });
      }
    }

    // Generate JWT token
    const token = signAccessToken({
      id: user.id,
      phone: user.phone,
      role: user.role,
    });
    // Open a refresh-token family so this session can be rotated/revoked.
    const refreshToken = signRefreshToken(
      {
        id: user.id,
        phone: user.phone,
        role: user.role,
      },
      await createRefreshFamily({ userId: user.id, phone: user.phone, role: user.role }),
    );

    // Return user data (handle different column names)
    let firstName = "";
    let lastName = "";

    if (user.first_name) {
      firstName = user.first_name;
      lastName = user.last_name || "";
    } else if (user.name) {
      const nameParts = user.name.split(" ");
      firstName = nameParts[0] || "";
      lastName = nameParts.slice(1).join(" ") || "";
    }

    const userData = {
      id: user.id,
      firstName: firstName,
      lastName: lastName,
      phone: user.phone,
      role: user.role || "customer",
      tier: user.tier || "regular",
      walletBalance: user.wallet_balance || 0,
      isActive: user.is_active !== undefined ? user.is_active : true,
    };

    res.json({
      success: true,
      data: {
        token,
        refreshToken,
        user: userData,
      },
    });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({
      success: false,
      error: "Internal server error",
    });
  }
}

export async function handleLogout(req: Request, res: Response) {
  // Revoke the presenting session when a refresh token is supplied; the
  // access token in localStorage is short-lived and dies on its own.
  try {
    const { refreshToken } = req.body as { refreshToken?: string };
    if (refreshToken && isDatabaseAvailable()) {
      try {
        const decoded = jwt.verify(refreshToken, REFRESH_TOKEN_SECRET) as any;
        if (decoded?.type === "refresh" && decoded.jti) {
          await revokeRefreshToken(String(decoded.jti));
        }
      } catch {
        // An invalid token needs no revocation.
      }
    }
  } catch (error) {
    console.error("Logout revocation failed:", error);
  }
  res.json({ success: true, message: "Logged out successfully" });
}

export async function handleRefreshToken(req: Request, res: Response) {
  try {
    const { refreshToken } = req.body as { refreshToken?: string };
    if (!refreshToken) {
      return res.status(400).json({
        success: false,
        error: "refreshToken is required",
      });
    }

    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    let decoded: any;
    try {
      decoded = jwt.verify(refreshToken, REFRESH_TOKEN_SECRET);
    } catch (err: any) {
      return res.status(401).json({
        success: false,
        error: "Invalid or expired session. Please log in again.",
      });
    }

    if (!decoded || decoded.type !== "refresh" || !decoded.userId || !decoded.jti) {
      return res.status(401).json({
        success: false,
        error: "Invalid or expired session. Please log in again.",
      });
    }

    // Rotate against the token store BEFORE issuing anything new. A token
    // that was already used (or revoked) fails here; if our DB is missing
    // the row the request falls through to "log in again".
    const presentedId = String(decoded.jti);
    const rotation = await rotateRefreshToken(presentedId);
    if (rotation.ok === false) {
      const messages: Record<typeof rotation.reason, string> = {
        invalid: "Invalid or expired session. Please log in again.",
        expired: "Invalid or expired session. Please log in again.",
        reuse: "This session was ended for your security. Please log in again.",
      };
      return res.status(401).json({
        success: false,
        error: messages[rotation.reason],
        code: rotation.reason === "reuse" ? "SESSION_REVOKED" : "SESSION_INVALID",
      });
    }

    const userId = decoded.userId as string;

    // Fetch fresh user data (keeps response shape identical to login)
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

    let selectColumns =
      "id, phone, first_name, last_name, role, tier, wallet_balance, overdraft_limit, is_active";
    if (hasUsername) selectColumns += ", username";
    if (hasEmail) selectColumns += ", email";

    const userResult = await query(
      `SELECT ${selectColumns} FROM users WHERE id = $1`,
      [userId],
    );

    if (userResult.rows.length === 0) {
      return res.status(401).json({
        success: false,
        error: "User not found",
      });
    }

    const user = userResult.rows[0];
    if (!user.is_active) {
      return res.status(401).json({
        success: false,
        error: "Account is deactivated",
      });
    }

    const accessToken = signAccessToken({
      id: user.id,
      phone: user.phone,
      role: user.role,
    });
    // Rotated refresh token: the old one is spent server-side.
    const newRefreshToken = signRefreshToken(
      {
        id: user.id,
        phone: user.phone,
        role: user.role,
      },
      rotation.tokenId,
    );

    const userData = {
      id: user.id,
      firstName: user.first_name,
      lastName: user.last_name,
      phone: user.phone,
      role: user.role || "customer",
      tier: user.tier || "regular",
      walletBalance: user.wallet_balance || 0,
      isActive: user.is_active !== undefined ? user.is_active : true,
      ...(hasUsername ? { username: user.username || null } : null),
      ...(hasEmail ? { email: user.email || null } : null),
    };

    return res.json({
      success: true,
      data: {
        token: accessToken,
        refreshToken: newRefreshToken,
        user: userData,
      },
    });
  } catch (error: any) {
    console.error("Refresh token error:", error);
    return res.status(500).json({
      success: false,
      error: error.message || "Failed to refresh session",
    });
  }
}

export async function handleVerifyToken(req: Request, res: Response) {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.split(" ")[1];

    if (!token) {
      return res.status(401).json({
        success: false,
        error: "No token provided",
      });
    }

    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    // Verify JWT token
    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET!,
    ) as any;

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

    // Build query based on available columns
    let selectColumns = "id, phone, first_name, last_name, role, tier, wallet_balance, overdraft_limit, is_active";
    if (hasUsername) selectColumns += ", username";
    if (hasEmail) selectColumns += ", email";

    // Get fresh user data
    const userResult = await query(
      `SELECT ${selectColumns} FROM users WHERE id = $1`,
      [decoded.userId],
    );

    if (userResult.rows.length === 0) {
      return res.status(401).json({
        success: false,
        error: "User not found",
      });
    }

    const user = userResult.rows[0];

    if (!user.is_active) {
      return res.status(401).json({
        success: false,
        error: "Account is deactivated",
      });
    }

    res.json({
      success: true,
      user: {
        id: user.id,
        firstName: user.first_name,
        lastName: user.last_name,
        phone: user.phone,
        username: user.username || null,
        email: user.email || null,
        role: user.role,
        tier: user.tier,
        walletBalance: user.wallet_balance,
        isActive: user.is_active,
      },
    });
  } catch (error) {
    console.error("Token verification error:", error);
    res.status(401).json({
      success: false,
      error: "Invalid token",
    });
  }
}

// Public signup endpoint
export async function handleSignup(req: Request, res: Response) {
  try {
    const { phone, password, firstName, lastName, username, referralCode, whatsappNumber } = req.body;

    if (!phone || !password || !firstName || !lastName) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: phone, password, firstName, lastName",
      });
    }

    const signupRl = await checkRateLimitDb(`signup_ip:${req.ip}`, 20, 60 * 60_000);
    if (!signupRl.allowed) {
      return res.status(429).json({
        success: false,
        error: "Too many sign-ups from this network. Please try again later.",
      });
    }

    // Validate password length
    if (password.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({
        success: false,
        error: PASSWORD_LENGTH_ERROR,
      });
    }

    // Optional WhatsApp contact: lets an admin message a pending account
    // before approving it. Empty means "not given".
    let cleanWhatsapp: string | null = null;
    if (whatsappNumber !== undefined && whatsappNumber !== null && String(whatsappNumber).trim() !== "") {
      cleanWhatsapp = normalizePhoneInput(String(whatsappNumber));
      if (!/^0\d{9}$/.test(cleanWhatsapp)) {
        return res.status(400).json({
          success: false,
          error: "Enter a valid 10-digit WhatsApp number, or leave it empty.",
        });
      }
    }

    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Sign-up is briefly unavailable. Please try again in a minute.",
      });
    }

    // Normalize phone and block duplicates across known variants
    const cleanPhone = normalizePhoneInput(phone);
    const phoneVariants = getPhoneVariants(cleanPhone);

    // Check if user already exists by phone
    const existingUser = await query(
      "SELECT id FROM users WHERE phone = ANY($1::text[])",
      [phoneVariants],
    );

    if (existingUser.rows.length > 0) {
      return res.status(400).json({
        success: false,
        error: "User with this phone number already exists",
      });
    }

    // Check columns availability (cached)
    const columns = await getTableColumns("users");
    const hasUsernameColumn = columns.has("username");
    const hasReferralCodeColumn = columns.has("referral_code");
    const hasWhatsappColumn = columns.has("whatsapp_number");
    const hasReferrerIdColumn = columns.has("referrer_id");
    const hasPricingTierColumn = columns.has("pricing_tier");

    // Usernames become the customer's sales link (/buy/<username>), so keep
    // them URL-safe: 3–30 lowercase letters, numbers and hyphens.
    if (username && !/^[a-z0-9][a-z0-9-]{2,29}$/.test(String(username).toLowerCase())) {
      return res.status(400).json({
        success: false,
        error: "Usernames use 3 to 30 letters, numbers or hyphens (e.g. ama-data).",
      });
    }

    // Validate username if provided
    if (hasUsernameColumn && username) {
      const existingUsername = await query(
        "SELECT id FROM users WHERE username = $1",
        [username.toLowerCase()]
      );

      if (existingUsername.rows.length > 0) {
        return res.status(400).json({
          success: false,
          error: "Username already taken. Please choose another.",
        });
      }
    }

    // Handle referral code if provided
    let referrerId: string | null = null;
    let referredByAgent = false;
    if (hasReferrerIdColumn && referralCode) {
      const { findUserByReferralCode } = await import("../utils/referral");
      const referrer = await findUserByReferralCode(referralCode);
      if (referrer && referrer.role === "agent") {
        referrerId = referrer.id;
        referredByAgent = true;
      }
      // If referral is invalid or not from an agent, proceed as normal signup (no error)
    }
    // No (valid) agent referral: link the new account to the store's own agent.
    if (hasReferrerIdColumn && !referrerId) {
      const { STORE_AGENT_USERNAME } = await import("../../shared/store");
      const storeAgent = await query(
        `SELECT id FROM users WHERE LOWER(username) = $1 AND role = 'agent' AND is_active = true LIMIT 1`,
        [STORE_AGENT_USERNAME],
      ).catch(() => ({ rows: [] as any[] }));
      if (storeAgent.rows[0]) {
        referrerId = storeAgent.rows[0].id;
        referredByAgent = true;
      }
    }

    // Agents and sub-agents must have a unique username. Auto-generate if not provided.
    let finalUsername = username?.trim() || null;
    if (hasUsernameColumn && referredByAgent && !finalUsername) {
      const { generateUniqueUsername } = await import("../utils/username");
      finalUsername = await generateUniqueUsername(firstName, lastName);
    }

    // Generate referral code for new user (use finalUsername - user-provided or auto-generated)
    let userReferralCode: string | null = null;
    if (hasReferralCodeColumn) {
      const { generateReferralCode } = await import("../utils/referral");
      userReferralCode = await generateReferralCode(finalUsername, cleanPhone);
    }

    // Hash password
    const passwordHash = await bcrypt.hash(password, 10);

    // Build INSERT query with all available columns
    let insertFields: string[] = ["phone", "password_hash", "first_name", "last_name"];
    let queryParams: any[] = [cleanPhone, passwordHash, firstName, lastName];
    let paramIndex = queryParams.length + 1;

    // Determine role/tiers based on referral
    const defaultRole = referredByAgent ? 'sub-agent' : 'customer';
    const defaultPricingTier = 'Tier 2';
    // Sub-agents get vip tier, normal users get regular
    const defaultTier = referredByAgent ? 'vip' : 'regular';

    if (hasUsernameColumn && finalUsername) {
      insertFields.push("username");
      queryParams.push(finalUsername.toLowerCase());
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

    if (hasReferrerIdColumn && referrerId) {
      insertFields.push("referrer_id");
      queryParams.push(referrerId);
      paramIndex++;
    }

    insertFields.push("tier");
    queryParams.push(defaultTier);
    paramIndex++;

    if (hasWhatsappColumn && cleanWhatsapp) {
      insertFields.push("whatsapp_number");
      queryParams.push(cleanWhatsapp);
      paramIndex++;
    }

    // All public signups must be approved by admin before they can log in
    // So mark new accounts as inactive by default. Admin will toggle is_active in AdminUsers.
    insertFields.push("is_active");
    queryParams.push(false);
    paramIndex++;

    // Build parameterized VALUES string
    const placeholders = queryParams.map((_, index) => `$${index + 1}`).join(", ");

    // Build RETURNING clause
    let returningColumns = "id, phone, first_name, last_name, role, tier, wallet_balance, overdraft_limit, is_active";
    if (hasUsernameColumn) returningColumns += ", username";
    if (hasReferralCodeColumn) returningColumns += ", referral_code";
    if (hasReferrerIdColumn) returningColumns += ", referrer_id";
    if (hasPricingTierColumn) returningColumns += ", pricing_tier";

    const insertQuery = `
      INSERT INTO users (${insertFields.join(", ")})
      VALUES (${placeholders})
      RETURNING ${returningColumns}
    `;

    const result = await query(insertQuery, queryParams);
    const newUser = result.rows[0];

    // Generate access + refresh tokens
    // New accounts are created inactive (admin approval required) and the
    // client never auto-logs-in — so mint NO tokens here. Handing out valid
    // JWTs for unapproved accounts would let them operate pre-approval.
    const token = null;
    const refreshToken = null;

    const userData: any = {
      id: newUser.id,
      firstName: newUser.first_name,
      lastName: newUser.last_name,
      phone: newUser.phone,
      role: newUser.role || "sub-agent",
      tier: newUser.tier || "regular",
      walletBalance: newUser.wallet_balance || 0,
      isActive: newUser.is_active !== undefined ? newUser.is_active : true,
    };

    if (hasUsernameColumn && newUser.username) {
      userData.username = newUser.username;
    }
    if (hasReferralCodeColumn && newUser.referral_code) {
      userData.referralCode = newUser.referral_code;
    }
    if (hasPricingTierColumn && newUser.pricing_tier) {
      userData.pricingTier = newUser.pricing_tier;
    }
    if (hasReferrerIdColumn && newUser.referrer_id) {
      userData.referrer_id = newUser.referrer_id;
    }

    res.status(201).json({
      success: true,
      data: {
        token,
        refreshToken,
        user: userData,
      },
      message: "Account created. An admin must activate it before you can log in.",
    });
  } catch (error: any) {
    console.error("Signup error:", error);
    // Never send internals (SQL, stack messages) to the customer.
    res.status(500).json({
      success: false,
      error: "We couldn't create your account just now. Please try again.",
    });
  }
}

// Production authentication - database only


