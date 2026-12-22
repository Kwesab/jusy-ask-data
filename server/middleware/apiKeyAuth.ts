/**
 * Developer API Key Authentication Middleware
 *
 * Reads the `X-API-Key` header, looks up the hashed key in the
 * `developer_api_keys` table, enforces daily / monthly rate limits,
 * and attaches the key record to `req.apiKey` for downstream handlers.
 *
 * Usage:
 *   router.get("/some-endpoint", requireApiKey, handler);
 */

import { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import { query, isDatabaseAvailable } from "../database";

export interface ApiKeyRecord {
  id: string;
  name: string;
  key_prefix: string;
  user_id: string;
  allowed_networks: string[];
  daily_limit: number;
  monthly_limit: number;
  requests_today: number;
  requests_month: number;
}

// Extend Express Request so downstream handlers can access the resolved key
declare global {
  namespace Express {
    interface Request {
      apiKey?: ApiKeyRecord;
    }
  }
}

/** SHA-256 hash a raw key string (same algorithm used when storing) */
export function hashApiKey(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

/** Generate a new random API key: prefix_<32 random hex chars> */
export function generateApiKey(): { raw: string; prefix: string; hash: string } {
  const random = crypto.randomBytes(24).toString("hex"); // 48 chars
  const prefix = "btk_" + random.slice(0, 8);          // e.g. btk_a1b2c3d4
  const raw = prefix + "_" + random.slice(8);           // full key shown once
  const hash = hashApiKey(raw);
  return { raw, prefix, hash };
}

/** Reset daily / monthly counters if calendar date / month has rolled over */
async function maybeResetCounters(keyId: string, resetDate: string): Promise<void> {
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const currentMonth = today.slice(0, 7);              // YYYY-MM
  const storedMonth = resetDate.slice(0, 7);

  if (resetDate !== today) {
    const updates: string[] = ["requests_today = 0", "last_reset_date = CURRENT_DATE"];
    if (storedMonth !== currentMonth) {
      updates.push("requests_month = 0");
    }
    await query(
      `UPDATE developer_api_keys SET ${updates.join(", ")} WHERE id = $1`,
      [keyId]
    );
  }
}

/**
 * Express middleware that validates the X-API-Key header.
 * Responds with 401 / 403 / 429 on failure, otherwise calls next().
 */
export async function requireApiKey(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  // Header only: a key in the URL ends up in server, proxy and browser logs.
  const raw = req.headers["x-api-key"] as string | undefined;

  if (!raw) {
    if (req.query.api_key) {
      res.status(401).json({
        success: false,
        error: "Send the API key in the X-API-Key header. Keys in the URL are not accepted.",
      });
      return;
    }
    res.status(401).json({
      success: false,
      error: "API key required. Pass it as the X-API-Key header.",
    });
    return;
  }

  if (!isDatabaseAvailable()) {
    res.status(503).json({ success: false, error: "Service temporarily unavailable." });
    return;
  }

  const hash = hashApiKey(raw);

  let result;
  try {
    result = await query(
      `SELECT id, name, key_prefix, user_id,
              allowed_networks, daily_limit, monthly_limit,
              requests_today, requests_month,
              last_reset_date, is_active, revoked_at
       FROM developer_api_keys
       WHERE key_hash = $1
       LIMIT 1`,
      [hash]
    );
  } catch {
    res.status(500).json({ success: false, error: "Internal server error." });
    return;
  }

  if (result.rows.length === 0) {
    res.status(401).json({ success: false, error: "Invalid API key." });
    return;
  }

  const row = result.rows[0];

  if (!row.is_active || row.revoked_at) {
    res.status(403).json({ success: false, error: "This API key has been revoked." });
    return;
  }

  // Await the counter reset so the fresh read below sees the correct values
  await maybeResetCounters(
    row.id,
    row.last_reset_date?.toISOString?.()?.slice(0, 10) ?? ""
  ).catch(() => {});

  // Re-read counts (may have just been zeroed by the reset above)
  const fresh = await query(
    `SELECT requests_today, requests_month FROM developer_api_keys WHERE id = $1`,
    [row.id]
  );
  const todayCount = fresh.rows[0]?.requests_today ?? row.requests_today;
  const monthCount = fresh.rows[0]?.requests_month ?? row.requests_month;

  if (todayCount >= row.daily_limit) {
    res.status(429).json({
      success: false,
      error: `Daily request limit (${row.daily_limit}) reached. Resets at midnight UTC.`,
    });
    return;
  }

  if (monthCount >= row.monthly_limit) {
    res.status(429).json({
      success: false,
      error: `Monthly request limit (${row.monthly_limit}) reached. Resets on the 1st.`,
    });
    return;
  }

  // Increment usage counters and update last_used_at
  await query(
    `UPDATE developer_api_keys
     SET requests_today  = requests_today + 1,
         requests_month  = requests_month + 1,
         last_used_at    = NOW()
     WHERE id = $1`,
    [row.id]
  );

  req.apiKey = {
    id: row.id,
    name: row.name,
    key_prefix: row.key_prefix,
    user_id: row.user_id,
    allowed_networks: row.allowed_networks ?? ["mtn", "telecel", "at-ishare", "at-bigtime"],
    daily_limit: row.daily_limit,
    monthly_limit: row.monthly_limit,
    requests_today: todayCount + 1,
    requests_month: monthCount + 1,
  } as any;

  next();
}
