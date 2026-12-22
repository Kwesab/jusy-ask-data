#!/usr/bin/env tsx
/**
 * JEHUCAL Pre-Launch Verification Script
 * Run: npx tsx scripts/prelaunch-check.ts
 *
 * Checks every required environment variable and connectivity
 * before you go live. Print green ✅ for pass, red ❌ for fail.
 */

import pkg from "pg";
const { Pool } = pkg;
import dotenv from "dotenv";
dotenv.config();

const OK    = "✅";
const FAIL  = "❌";
const WARN  = "⚠️ ";

let failures = 0;

function check(label: string, pass: boolean, detail = "") {
  if (pass) {
    console.log(`${OK}  ${label}${detail ? " — " + detail : ""}`);
  } else {
    console.log(`${FAIL}  ${label}${detail ? " — " + detail : ""}`);
    failures++;
  }
}

function warn(label: string, detail = "") {
  console.log(`${WARN} ${label}${detail ? " — " + detail : ""}`);
}

async function run() {
  console.log("\n🔍 JEHUCAL Pre-Launch Check\n" + "─".repeat(50));

  // ── 1. Required environment variables ─────────────────────────────────────
  console.log("\n📋 Environment variables\n");

  const required: Record<string, string> = {
    DATABASE_URL:          "Neon PostgreSQL connection string",
    JWT_SECRET:            "JWT signing secret (min 32 chars)",
    JWT_REFRESH_SECRET:    "JWT refresh secret (min 32 chars)",
    FRONTEND_URL:          "Frontend URL for CORS (e.g. https://jehucal.com)",
    PAYSTACK_SECRET_KEY:   "Paystack secret key (sk_live_...)",
    PAYSTACK_PUBLIC_KEY:   "Paystack public key (pk_live_...)",
  };

  for (const [key, description] of Object.entries(required)) {
    const val = process.env[key];
    check(`${key}`, Boolean(val && val.length > 5), val ? description : `MISSING — ${description}`);
  }

  // JWT secret strength
  const jwtSecret = process.env.JWT_SECRET || "";
  check("JWT_SECRET length ≥ 32 chars", jwtSecret.length >= 32, `current: ${jwtSecret.length} chars`);
  check("JWT_SECRET is not placeholder", !jwtSecret.includes("replace") && !jwtSecret.includes("change"),
    jwtSecret.includes("replace") ? "Still using placeholder value!" : "");

  // Paystack key type
  const psKey = process.env.PAYSTACK_SECRET_KEY || "";
  if (psKey) {
    check("Paystack key is LIVE (not test)", psKey.startsWith("sk_live_"),
      psKey.startsWith("sk_test_") ? "Using TEST key — switch to sk_live_ before launch" : "");
  }

  // Optional but recommended
  const optional: Record<string, string> = {
    SMS_API_KEY:        "SMS gateway key (Moolre or SMSNotifyGH)",
    MOOLRE_SMS_VASKEY:  "Moolre SMS key",
    AFA_PORTAL_API_KEY: "AFA Portal API key",
    DATABOSSHUB_API_KEY:"DataBossHub API key",
  };

  console.log("\n📋 Optional / external services\n");
  for (const [key, description] of Object.entries(optional)) {
    const val = process.env[key];
    if (val && val.length > 3) {
      console.log(`${OK}  ${key} — set`);
    } else {
      warn(`${key} — not set (${description})`);
    }
  }

  // ── 2. Database connectivity ───────────────────────────────────────────────
  console.log("\n🗄️  Database\n");

  if (process.env.DATABASE_URL) {
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 10000,
    });
    try {
      const client = await pool.connect();
      const timeResult = await client.query("SELECT NOW()");
      check("Database connection", true, `connected at ${timeResult.rows[0].now}`);

      // Check all required tables exist
      const tables = [
        "users", "orders", "data_packages", "wallet_transactions",
        "momo_funding_requests", "storefront_configs", "agent_tier_history",
        "sms_broadcasts", "message_threads", "message_items",
        "reconciliation_runs", "admin_audit_logs", "_schema_version",
        "developer_api_keys",
      ];
      const tableRes = await client.query(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
      );
      const existingTables = new Set(tableRes.rows.map((r: any) => r.table_name));
      for (const t of tables) {
        check(`Table: ${t}`, existingTables.has(t));
      }

      // Check admin account exists
      const adminRes = await client.query(
        `SELECT COUNT(*)::int AS cnt FROM users WHERE role IN ('admin','super-admin') AND is_active = true`
      );
      check("At least one active admin account", adminRes.rows[0].cnt > 0,
        adminRes.rows[0].cnt === 0 ? "Run: npm run create-admin -- <phone> <password>" : `${adminRes.rows[0].cnt} admin(s)`);

      // Check schema version
      const versionRes = await client.query(`SELECT version FROM _schema_version LIMIT 1`).catch(() => ({ rows: [] as any[] }));
      check("Schema version stamped", versionRes.rows.length > 0,
        versionRes.rows[0]?.version || "not stamped");

      client.release();
      await pool.end();
    } catch (err: any) {
      check("Database connection", false, err.message);
      await pool.end().catch(() => {});
    }
  } else {
    check("Database connection", false, "DATABASE_URL not set");
  }

  // ── 3. Security checks ─────────────────────────────────────────────────────
  console.log("\n🔒 Security\n");

  check("NODE_ENV is production",
    process.env.NODE_ENV === "production",
    process.env.NODE_ENV || "not set — set NODE_ENV=production on Render");

  check("FRONTEND_URL set for CORS",
    Boolean(process.env.FRONTEND_URL && !process.env.FRONTEND_URL.includes("localhost")),
    process.env.FRONTEND_URL?.includes("localhost") ? "Still pointing to localhost!" : process.env.FRONTEND_URL || "");

  check("JWT secrets are different",
    process.env.JWT_SECRET !== process.env.JWT_REFRESH_SECRET,
    "If they are the same, refresh tokens can be used as access tokens");

  check("No debug flags enabled",
    process.env.DEBUG_VERBOSE_LOGS !== "true",
    process.env.DEBUG_VERBOSE_LOGS === "true" ? "DEBUG_VERBOSE_LOGS exposes phone numbers in logs" : "");

  // ── 4. Summary ─────────────────────────────────────────────────────────────
  console.log("\n" + "─".repeat(50));
  if (failures === 0) {
    console.log(`\n✅ ALL CHECKS PASSED — platform is ready for production launch\n`);
  } else {
    console.log(`\n❌ ${failures} check${failures === 1 ? "" : "s"} FAILED — fix these before going live\n`);
    process.exit(1);
  }
}

run().catch(err => {
  console.error("Check script error:", err);
  process.exit(1);
});
