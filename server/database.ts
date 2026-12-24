import pkg from "pg";
const { Pool } = pkg;
import dotenv from "dotenv";
import { createProductionSchema } from "./schema";

import type { PoolConfig } from "pg";

// Load environment variables
dotenv.config();

// Database configuration with environment variables and fallbacks
const getDatabaseConfig = (): PoolConfig => {
  // Try to get connection string from environment
  const connectionString = process.env.DATABASE_URL || process.env.NEON_DATABASE_URL;
  
  if (connectionString) {
    console.log("🔗 Using database connection string from environment");
    // Keep the pool small: one Render instance with a handful of concurrent
    // requests never needs more, and Neon free tiers cap total connections.
    // Override with PGPOOL_MAX if the database allows more. Under burst load
    // (e.g. 9 parallel dashboard aggregates + order traffic) a too-small pool
    // queues queries into the 30s timeout — 15 absorbs bursts on paid tiers.
    const poolMax = Math.max(
      1,
      parseInt(process.env.PGPOOL_MAX || "15", 10) || 15,
    );
    return {
      connectionString,
      // Neon needs SSL; a local dev Postgres usually has none — opt out with
      // `?sslmode=disable` on the URL or PGSSL=false.
      ssl:
        /[?&]sslmode=disable/.test(connectionString) || process.env.PGSSL === "false"
          ? false
          : { rejectUnauthorized: false },
      max: poolMax,
      idleTimeoutMillis: 30000, // 30 seconds - close idle connections faster
      connectionTimeoutMillis: 10000, // fail fast so callers retry instead of hanging a full minute
      statement_timeout: 30000, // 30 seconds query timeout
      query_timeout: 30000, // 30 seconds query timeout
    };
  }

  // Fallback to individual environment variables
  const host = process.env.DB_HOST;
  const port = parseInt(process.env.DB_PORT || "5432");
  const database = process.env.DB_NAME;
  const user = process.env.DB_USER;
  const password = process.env.DB_PASSWORD;
  
  if (!host || !database || !user || !password) {
    // Don't throw at import time — frontend-only builds (Netlify `vite build`)
    // import this module via the Vite config. Return a placeholder config so
    // the import succeeds; actual queries will fail gracefully via retry logic
    // and `isDatabaseAvailable()` checks until real config is provided.
    console.warn("⚠️ Database not configured (no DATABASE_URL or DB_* vars) — using placeholder. DB queries will fail until configured.");
    return {
      connectionString: "postgresql://placeholder:placeholder@localhost:5432/placeholder",
      ssl: {
        rejectUnauthorized: false,
      },
      max: 1,
      idleTimeoutMillis: 5000,
      connectionTimeoutMillis: 5000,
      statement_timeout: 5000,
      query_timeout: 5000,
    };
  }

  console.log("🔗 Using individual database configuration");
  const poolMax = Math.max(
    1,
    parseInt(process.env.PGPOOL_MAX || "15", 10) || 15,
  );
  return {
    host,
    port,
    database,
    user,
    password,
    ssl: {
      rejectUnauthorized: false,
    },
    max: poolMax,
    idleTimeoutMillis: 30000, // 30 seconds - close idle connections faster
    connectionTimeoutMillis: 10000, // fail fast so callers retry instead of hanging a full minute
    statement_timeout: 30000, // 30 seconds query timeout
    query_timeout: 30000, // 30 seconds query timeout
  };
};

const dbConfig = getDatabaseConfig();

console.log(`🔗 Database configuration loaded`);

// Create connection pool with better error handling
export const pool = new Pool(dbConfig);

// Database connection state
let isDatabaseConnected = false;

// Handle pool errors gracefully
pool.on("error", (err) => {
  console.error("Unexpected database error on idle client", err);
  // Mark database as disconnected on error
  isDatabaseConnected = false;
});

// Handle connection events (no per-connection logs to avoid terminal spam)
pool.on("connect", () => {
  isDatabaseConnected = true;
});

pool.on("remove", () => {
  // Connection returned to pool or closed (idle timeout); no log
});

// Database initialization with proper error handling
export async function initializeDatabase() {
  try {
    console.log("🔄 Attempting to connect to database...");

    // Test connection with a simple query
    const client = await pool.connect();
    const testResult = await client.query("SELECT NOW()");
    console.log(
      "✅ Connected to PostgreSQL database at",
      testResult.rows[0].now,
    );

    // Mark DB available immediately — HTTP requests can be served now.
    isDatabaseConnected = true;
    client.release();

    // Keep Neon awake: lightweight ping every 4 minutes prevents the
    // compute from suspending between user requests (free tier suspends
    // after ~5 min idle, causing a 3-5s cold-start on the next request).
    setInterval(async () => {
      try { await pool.query("SELECT 1"); } catch { /* reconnects automatically */ }
    }, 4 * 60 * 1000);

    // Run schema + migrations in the background — never block the event loop.
    (async () => {
      const bgClient = await pool.connect();
      try {
        // Schema version gate: skip 100+ ALTER/CREATE queries when the DB is
        // already up to date. First run sets the version; subsequent restarts
        // skip straight to "ready" and the server responds in <1s.
        const SCHEMA_VERSION = "jehucal-v2";
        let skipMigration = false;
        try {
          const vr = await bgClient.query(
            `SELECT version FROM _schema_version LIMIT 1`
          );
          if (vr.rows[0]?.version === SCHEMA_VERSION) {
            skipMigration = true;
            console.log(`✅ Schema at ${SCHEMA_VERSION} — startup migrations skipped`);
          }
        } catch { /* _schema_version may not exist yet — run full migration */ }

        if (!skipMigration) {
          console.log("🔧 Setting up production database schema...");
          await createProductionSchema(bgClient);
          await migrateNewColumns(bgClient);
          // Stamp the version so next restart skips all this work
          try {
            await bgClient.query(`
              CREATE TABLE IF NOT EXISTS _schema_version (version TEXT PRIMARY KEY, applied_at TIMESTAMP DEFAULT NOW())
            `);
            await bgClient.query(
              `INSERT INTO _schema_version (version) VALUES ($1) ON CONFLICT (version) DO NOTHING`,
              [SCHEMA_VERSION]
            );
          } catch { /* non-critical */ }
          console.log("✅ Production database setup completed");
        }
      } catch (tableError: any) {
        console.error("⚠️ Database setup failed:", tableError.message);
      } finally {
        bgClient.release();
      }
    })();

    return true;
  } catch (error: any) {
    console.error("❌ Database connection failed:", error.message);
    console.log("🔄 App will use fallback mode");
    isDatabaseConnected = false;
    return false;
  }
}

// Initialize database immediately - production mode
export async function initializeDatabaseAsync() {
  console.log("🚀 Production mode - connecting to database immediately...");
  const success = await initializeDatabase();
  if (success) {
    console.log("🔄 Running connection test...");
    await testDatabaseConnection();
  } else {
    console.error("❌ CRITICAL: Database connection failed");
    console.log("🔄 Database connection required - please check your database configuration");
    console.log("🔄 Application will not function without database conn-ection");
    // Don't retry indefinitely - just log and continue
    isDatabaseConnected = false;
  }
}

// Check if database is available
export function isDatabaseAvailable(): boolean {
  return isDatabaseConnected;
}

// Test database connection
export async function testDatabaseConnection(): Promise<boolean> {
  try {
    const client = await pool.connect();
    await client.query("SELECT 1");
    client.release();
    isDatabaseConnected = true;
    return true;
  } catch (error) {
    console.error("Database connection test failed:", error.message);
    isDatabaseConnected = false;
    return false;
  }
}
// Migration function to add new columns to existing tables
async function migrateNewColumns(client: any) {
  try {
    console.log("🔄 Running database migration for new columns...");

    // Check existing columns in users table
    const columns = await client.query(`
      SELECT column_name, data_type
      FROM information_schema.columns 
      WHERE table_name = 'users' AND table_schema = 'public'
    `);

    const columnNames = columns.rows.map((row: any) => row.column_name);
    
    // Detect if using UUID or integer IDs by checking the id column type
    let usesUUID = false;
    const idColumn = columns.rows.find((row: any) => row.column_name === 'id');
    if (idColumn && (idColumn.data_type === 'uuid')) {
      usesUUID = true;
    }

    // Add username column if missing
    if (!columnNames.includes("username")) {
      try {
        // Try with UNIQUE constraint first (PostgreSQL 9.5+)
        await client.query(`
          ALTER TABLE users ADD COLUMN username VARCHAR(50)
        `);
        console.log("✅ Added username column to users table");
        
        // Add unique constraint separately if needed (safer approach)
        try {
          await client.query(`
            CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique ON users(username) WHERE username IS NOT NULL;
          `);
          console.log("✅ Created unique index on username");
        } catch (idxError: any) {
          console.log("⚠️ Could not create unique index (may already exist):", idxError.message);
        }
        
        // Create regular index for lookups
        try {
          await client.query(`
            CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
          `);
          console.log("✅ Created username index");
        } catch (idxError: any) {
          console.log("⚠️ Could not create username index:", idxError.message);
        }
      } catch (error: any) {
        // If column already exists, that's fine
        if (error.message.includes("already exists") || error.code === '42701') {
          console.log("✅ Username column already exists");
        } else {
          console.log("⚠️ Could not add username column:", error.message);
        }
      }
    } else {
      console.log("✅ Username column already exists in users table");
    }

    // Trigram index for %q% username searches (admin lookup). Built here —
    // next to the column migration — because CREATE TABLE users has no
    // username column and schema.ts runs before this migration.
    try {
      await client.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
      await client.query(
        `CREATE INDEX IF NOT EXISTS idx_users_username_trgm ON users USING gin (username gin_trgm_ops)`
      );
    } catch (idxError: any) {
      console.log("⚠️ Could not create username trigram index:", idxError.message);
    }

    // Add referral_code column if missing
    if (!columnNames.includes("referral_code")) {
      try {
        await client.query(`
          ALTER TABLE users ADD COLUMN referral_code VARCHAR(20)
        `);
        console.log("✅ Added referral_code column to users table");
        
        // Create unique index for referral codes
        try {
          await client.query(`
            CREATE UNIQUE INDEX IF NOT EXISTS idx_users_referral_code_unique ON users(referral_code) WHERE referral_code IS NOT NULL;
          `);
          console.log("✅ Created unique index on referral_code");
        } catch (idxError: any) {
          console.log("⚠️ Could not create referral_code index:", idxError.message);
        }
        
        // Create regular index for lookups
        try {
          await client.query(`
            CREATE INDEX IF NOT EXISTS idx_users_referral_code ON users(referral_code);
          `);
          console.log("✅ Created referral_code lookup index");
        } catch (idxError: any) {
          console.log("⚠️ Could not create referral_code lookup index:", idxError.message);
        }
      } catch (error: any) {
        if (error.message.includes("already exists") || error.code === '42701') {
          console.log("✅ Referral_code column already exists");
        } else {
          console.log("⚠️ Could not add referral_code column:", error.message);
        }
      }
    } else {
      console.log("✅ Referral_code column already exists in users table");
    }

    // Add referrer_id column if missing
    if (!columnNames.includes("referrer_id")) {
      try {
        const referrerIdType = usesUUID ? 'UUID' : 'INTEGER';
        await client.query(`
          ALTER TABLE users ADD COLUMN referrer_id ${referrerIdType} REFERENCES users(id) ON DELETE SET NULL
        `);
        console.log("✅ Added referrer_id column to users table");
        
        // Create index for referrer lookups
        try {
          await client.query(`
            CREATE INDEX IF NOT EXISTS idx_users_referrer_id ON users(referrer_id);
          `);
          console.log("✅ Created referrer_id index");
        } catch (idxError: any) {
          console.log("⚠️ Could not create referrer_id index:", idxError.message);
        }
      } catch (error: any) {
        if (error.message.includes("already exists") || error.code === '42701') {
          console.log("✅ Referrer_id column already exists");
        } else {
          console.log("⚠️ Could not add referrer_id column:", error.message);
        }
      }
    } else {
      console.log("✅ Referrer_id column already exists in users table");
    }

    // Consolidate referred_by and referrer_id into single referrer_id column
    // CRITICAL: This must run to prevent queries from failing
    if (columnNames.includes("referred_by")) {
      console.log("🔄 Found referred_by column. Consolidating into referrer_id...");
      try {
        // Update referrer_id with values from referred_by where referrer_id is NULL
        const updateResult = await client.query(`
          UPDATE users 
          SET referrer_id = referred_by 
          WHERE referred_by IS NOT NULL 
          AND (referrer_id IS NULL OR referrer_id != referred_by)
        `);
        
        console.log(`   Migrated ${updateResult.rowCount || 0} records from referred_by to referrer_id`);
        
        // Check for conflicts
        const conflictCheck = await client.query(`
          SELECT COUNT(*) as count 
          FROM users 
          WHERE referred_by IS NOT NULL 
          AND referrer_id IS NOT NULL 
          AND referred_by != referrer_id
        `);
        
        const conflictCount = Number(conflictCheck.rows[0]?.count || 0);
        if (conflictCount > 0) {
          console.warn(`   ⚠️ Found ${conflictCount} records with conflicting values. Keeping referrer_id values.`);
        }
        
        // Drop the referred_by column - use CASCADE to remove any dependencies
        await client.query(`
          ALTER TABLE users 
          DROP COLUMN IF EXISTS referred_by CASCADE
        `);
        
        console.log("✅ Consolidated referred_by into referrer_id and dropped duplicate column");
        
        // Verify the column is actually dropped
        const verifyResult = await client.query(`
          SELECT column_name 
          FROM information_schema.columns 
          WHERE table_name = 'users' AND column_name = 'referred_by'
        `);
        
        if (verifyResult.rows.length > 0) {
          console.error("❌ ERROR: referred_by column still exists after drop attempt!");
          // Try again with explicit error handling
          try {
            await client.query(`ALTER TABLE users DROP COLUMN referred_by CASCADE`);
            console.log("✅ Successfully dropped referred_by column on retry");
          } catch (retryError: any) {
            console.error(`❌ Failed to drop referred_by column: ${retryError.message}`);
          }
        } else {
          console.log("✅ Verified: referred_by column successfully removed");
        }
      } catch (error: any) {
        console.error(`❌ CRITICAL: Could not consolidate referral columns: ${error.message}`);
        // Don't throw - but log as critical since this will cause query failures
      }
    } else {
      // Double-check that referred_by doesn't exist (in case of case sensitivity issues)
      const doubleCheck = await client.query(`
        SELECT column_name 
        FROM information_schema.columns 
        WHERE table_name = 'users' 
        AND LOWER(column_name) = 'referred_by'
      `);
      
      if (doubleCheck.rows.length > 0) {
        console.warn("⚠️ Found referred_by column with different case, attempting to drop...");
        try {
          await client.query(`ALTER TABLE users DROP COLUMN "${doubleCheck.rows[0].column_name}" CASCADE`);
          console.log("✅ Dropped referred_by column (case-insensitive match)");
        } catch (dropError: any) {
          console.error(`❌ Could not drop referred_by column: ${dropError.message}`);
        }
      }
    }

    // Add pricing_tier column if missing
    if (!columnNames.includes("pricing_tier")) {
      try {
        await client.query(`
          ALTER TABLE users ADD COLUMN pricing_tier VARCHAR(20) DEFAULT 'Tier 2' CHECK (pricing_tier IN ('Tier 1', 'Tier 2'))
        `);
        console.log("✅ Added pricing_tier column to users table");
      } catch (error: any) {
        if (error.message.includes("already exists") || error.code === '42701') {
          console.log("✅ Pricing_tier column already exists");
        } else {
          console.log("⚠️ Could not add pricing_tier column:", error.message);
        }
      }
    } else {
      console.log("✅ Pricing_tier column already exists in users table");
    }

    // Update role enum to include 'agent' and 'sub-agent' if needed
    // PostgreSQL doesn't support ALTER TYPE easily, so we need to drop and recreate the constraint
    try {
      // First, find the actual constraint name for the role column
      const constraintResult = await client.query(`
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'users'::regclass
        AND conname LIKE '%role%'
        AND contype = 'c';
      `);
      
      // Drop all role-related constraints
      if (constraintResult.rows.length > 0) {
        for (const row of constraintResult.rows) {
          try {
            // Use identifier quoting to safely drop constraint
            const constraintName = row.conname.replace(/"/g, '""'); // Escape quotes
            await client.query(`
              ALTER TABLE users DROP CONSTRAINT IF EXISTS "${constraintName}";
            `);
            console.log(`✅ Dropped constraint: ${row.conname}`);
          } catch (dropError: any) {
            console.log(`⚠️ Could not drop constraint ${row.conname}:`, dropError.message);
          }
        }
      } else {
        // Try common constraint names
        const commonNames = ['users_role_check', 'user_role_check', 'role_check'];
        for (const name of commonNames) {
          try {
            await client.query(`
              ALTER TABLE users DROP CONSTRAINT IF EXISTS "${name}";
            `);
            console.log(`✅ Dropped constraint: ${name}`);
            break;
          } catch (dropError: any) {
            // Continue to next name
          }
        }
      }
      
      // Add new constraint that includes 'agent' and 'sub-agent'
      await client.query(`
        ALTER TABLE users 
        ADD CONSTRAINT users_role_check 
        CHECK (role IN ('customer', 'admin', 'agent', 'sub-agent'));
      `);
      console.log("✅ Updated role constraint to include referral system roles");
      
      // Update existing users to valid roles
      await client.query(`
        UPDATE users 
        SET role = 'sub-agent' 
        WHERE role NOT IN ('admin', 'agent', 'sub-agent', 'customer')
      `);
      console.log("✅ Updated user roles to valid values");
    } catch (error: any) {
      console.log("⚠️ Could not update role constraint:", error.message);
      // Try alternative approach - update existing records first, then constraint
      try {
        await client.query(`
          UPDATE users 
          SET role = 'sub-agent' 
          WHERE role NOT IN ('admin', 'agent', 'sub-agent', 'customer')
        `);
        console.log("✅ Updated user roles (constraint update may have failed)");
      } catch (updateError: any) {
        console.log("⚠️ Could not update user roles:", updateError.message);
      }
    }

    // Add customer_requests table if it doesn't exist
    const tablesResult = await client.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables 
        WHERE table_name = 'customer_requests'
      );
    `);

    if (!tablesResult.rows[0].exists) {
      try {
        // Use appropriate ID types based on what the database uses
        const agentIdType = usesUUID ? 'UUID' : 'INTEGER';
        const packageIdType = usesUUID ? 'UUID' : 'INTEGER';
        const tableIdDefault = usesUUID ? 'uuid_generate_v4()' : 'SERIAL';
        const tableIdType = usesUUID ? 'UUID' : 'SERIAL';

        await client.query(`
          CREATE TABLE customer_requests (
            id ${tableIdType} PRIMARY KEY ${tableIdType === 'SERIAL' ? '' : `DEFAULT ${tableIdDefault}`},
            agent_id ${agentIdType} REFERENCES users(id) ON DELETE CASCADE,
            package_id ${packageIdType} REFERENCES data_packages(id),
            phone_number VARCHAR(15) NOT NULL,
            network VARCHAR(20) NOT NULL,
            package_name VARCHAR(100) NOT NULL,
            package_size VARCHAR(20) NOT NULL,
            amount DECIMAL(10,2) NOT NULL,
            status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'completed')),
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            approved_at TIMESTAMP,
            rejected_at TIMESTAMP,
            completed_at TIMESTAMP
          );
        `);
        
        // Create indexes
        await client.query(`
          CREATE INDEX IF NOT EXISTS idx_customer_requests_agent_id ON customer_requests(agent_id);
          CREATE INDEX IF NOT EXISTS idx_customer_requests_status ON customer_requests(status);
          CREATE INDEX IF NOT EXISTS idx_customer_requests_created_at ON customer_requests(created_at);
        `);
        
        console.log("✅ Created customer_requests table");
      } catch (error: any) {
        console.log("⚠️ Could not create customer_requests table:", error.message);
      }
    }

    // Add agent_package_prices table if it doesn't exist
    const agentPricesCheck = await client.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables 
        WHERE table_name = 'agent_package_prices'
      );
    `);

    if (!agentPricesCheck.rows[0].exists) {
      try {
        const agentPricesIdType = usesUUID ? 'UUID' : 'SERIAL';
        const agentPricesIdDefault = usesUUID ? 'uuid_generate_v4()' : 'SERIAL';
        const agentPricesAgentIdType = usesUUID ? 'UUID' : 'INTEGER';
        const agentPricesPackageIdType = usesUUID ? 'UUID' : 'INTEGER';

        await client.query(`
          CREATE TABLE agent_package_prices (
            id ${agentPricesIdType} PRIMARY KEY ${agentPricesIdType === 'SERIAL' ? '' : `DEFAULT ${agentPricesIdDefault}`},
            agent_id ${agentPricesAgentIdType} REFERENCES users(id) ON DELETE CASCADE,
            package_id ${agentPricesPackageIdType} REFERENCES data_packages(id) ON DELETE CASCADE,
            -- Legacy single price (kept for backward compatibility)
            price DECIMAL(10,2),
            -- New pricing model
            guest_price DECIMAL(10,2),
            sub_agent_price DECIMAL(10,2),
            is_active BOOLEAN DEFAULT true,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(agent_id, package_id)
          );
        `);
        
        await client.query(`
          CREATE INDEX IF NOT EXISTS idx_agent_package_prices_agent_id ON agent_package_prices(agent_id);
          CREATE INDEX IF NOT EXISTS idx_agent_package_prices_package_id ON agent_package_prices(package_id);
        `);
        
        console.log("✅ Created agent_package_prices table");
      } catch (error: any) {
        console.log("⚠️ Could not create agent_package_prices table:", error.message);
      }
    } else {
      // Table exists: add new columns if missing
      try {
        const priceCols = await client.query(`
          SELECT column_name
          FROM information_schema.columns
          WHERE table_name = 'agent_package_prices'
        `);
        const cols = priceCols.rows.map((r: any) => r.column_name);
        if (!cols.includes('guest_price')) {
          await client.query(`ALTER TABLE agent_package_prices ADD COLUMN guest_price DECIMAL(10,2)`);
          console.log("✅ Added guest_price to agent_package_prices");
        }
        if (!cols.includes('sub_agent_price')) {
          await client.query(`ALTER TABLE agent_package_prices ADD COLUMN sub_agent_price DECIMAL(10,2)`);
          console.log("✅ Added sub_agent_price to agent_package_prices");
        }
      } catch (alterErr: any) {
        console.log("⚠️ Could not alter agent_package_prices:", alterErr.message);
      }
    }

    // Add commission_balance column if missing
    if (!columnNames.includes("commission_balance")) {
      try {
        await client.query(`
          ALTER TABLE users ADD COLUMN commission_balance DECIMAL(10,2) DEFAULT 0.00
        `);
        console.log("✅ Added commission_balance column to users table");
      } catch (error: any) {
        if (error.message.includes("already exists") || error.code === '42701') {
          console.log("✅ Commission_balance column already exists");
        } else {
          console.log("⚠️ Could not add commission_balance column:", error.message);
        }
      }
    } else {
      console.log("✅ Commission_balance column already exists in users table");
    }

    // Add external_provider and external_reference columns to orders table if missing
    try {
      const ordersColumns = await client.query(`
        SELECT column_name
        FROM information_schema.columns
        WHERE table_name = 'orders' AND table_schema = 'public'
      `);
      const ordersColumnNames = ordersColumns.rows.map((row: any) => row.column_name);
      
      if (!ordersColumnNames.includes("external_provider")) {
        await client.query(`
          ALTER TABLE orders ADD COLUMN external_provider VARCHAR(50)
        `);
        console.log("✅ Added external_provider column to orders table");
      }
      
      if (!ordersColumnNames.includes("external_reference")) {
        await client.query(`
          ALTER TABLE orders ADD COLUMN external_reference VARCHAR(255)
        `);
        console.log("✅ Added external_reference column to orders table");
      }

      // Flags a failed provider call whose outcome we could not verify (ambiguous/
      // unparseable response, or a network error after the request was already sent) —
      // the provider may have already fulfilled the order. Such orders must not be
      // auto-refunded or auto-retried (both risk duplicate real deliveries / free data);
      // an admin has to check the provider dashboard and resolve it explicitly.
      if (!ordersColumnNames.includes("needs_manual_review")) {
        await client.query(`
          ALTER TABLE orders ADD COLUMN needs_manual_review BOOLEAN DEFAULT false
        `);
        console.log("✅ Added needs_manual_review column to orders table");
      }
      if (!ordersColumnNames.includes("review_reason")) {
        await client.query(`
          ALTER TABLE orders ADD COLUMN review_reason TEXT
        `);
        console.log("✅ Added review_reason column to orders table");
      }
      // Provider-confirmed failures used to be flagged for review (Retry
      // disabled); make them plain, retryable failures.
      await import("./routes/data-orders")
        .then(({ unlockProviderRefundedOrders }) => unlockProviderRefundedOrders())
        .catch((e: any) => console.warn("⚠️ Unlock of refunded orders failed:", e?.message || e));
      // Lets the status checker rotate through every open order instead of
      // re-checking the same oldest ones forever.
      if (!ordersColumnNames.includes("status_checked_at")) {
        await client.query(`ALTER TABLE orders ADD COLUMN status_checked_at TIMESTAMP`);
        console.log("✅ Added status_checked_at column to orders table");
      }
      // When the "delivered" text went out, so it is sent once. Orders already
      // completed are marked as sent, so nobody gets a text for an old order.
      // MTN orders: what the number check said before sending ('verified',
      // 'not_verified' or 'unchecked'). Not verified goes to AFA Portal.
      if (!ordersColumnNames.includes("mtn_number_check")) {
        await client.query(`ALTER TABLE orders ADD COLUMN mtn_number_check VARCHAR(20)`);
        console.log("✅ Added mtn_number_check column to orders table");
      }
      // A card-paid QR order waiting for the admin because order sending is
      // Manual. The interrupted-purchase recovery leaves these alone.
      if (!ordersColumnNames.includes("held_manual")) {
        await client.query(`ALTER TABLE orders ADD COLUMN held_manual BOOLEAN DEFAULT false`);
        console.log("✅ Added held_manual column to orders table");
      }
      // What the provider charged us for the order (profit report).
      if (!ordersColumnNames.includes("provider_cost")) {
        await client.query(
          `ALTER TABLE orders ADD COLUMN provider_cost DECIMAL(10,2), ADD COLUMN provider_cost_source VARCHAR(12)`,
        );
        console.log("✅ Added provider_cost/provider_cost_source columns to orders table");
      }
      // Last "Check on MTN" answer, shown under the button for customers and admins.
      if (!ordersColumnNames.includes("mtn_check_result")) {
        await client.query(
          `ALTER TABLE orders ADD COLUMN mtn_check_result VARCHAR(10), ADD COLUMN mtn_check_message TEXT, ADD COLUMN mtn_checked_at TIMESTAMP`,
        );
        console.log("✅ Added mtn_check_result/message/checked_at columns to orders table");
      }
      // When a provider reports an order failed, its reference is cleared so
      // Retry places a fresh order. The old one is kept here and re-checked for
      // a while, because some providers (AFA Portal) report "failed" and then
      // deliver anyway.
      if (!ordersColumnNames.includes("failed_reference")) {
        await client.query(
          `ALTER TABLE orders ADD COLUMN failed_provider VARCHAR(50), ADD COLUMN failed_reference VARCHAR(255), ADD COLUMN failed_at TIMESTAMP`,
        );
        // Recent provider failures already lost their reference; it is still in the note.
        await client.query(`
          UPDATE orders o SET failed_provider = m[1], failed_reference = m[2], failed_at = NOW()
          FROM (
            SELECT id, regexp_match(admin_notes, '(\\S+) reports ''[^'']*''[^(\\n]*\\(ref ([^)\\s]+)\\)') AS m
            FROM orders
            WHERE status = 'failed' AND external_reference IS NULL
              AND created_at > NOW() - INTERVAL '7 days'
          ) x
          WHERE o.id = x.id AND x.m IS NOT NULL`);
        console.log("✅ Added failed_provider/failed_reference/failed_at columns to orders table");
      }
      if (!ordersColumnNames.includes("delivered_sms_at")) {
        await client.query(`ALTER TABLE orders ADD COLUMN delivered_sms_at TIMESTAMP`);
        await client.query(
          `UPDATE orders SET delivered_sms_at = COALESCE(completed_at, NOW()) WHERE status = 'completed'`,
        );
        console.log("✅ Added delivered_sms_at column to orders table");
      }
      // Developer API: the caller's own reference. It never changes (the
      // provider's id lives in external_reference) and is unique per user, so
      // a retried request finds the first order instead of paying twice.
      // The bundle's base price and the sub-agent price at the moment the order
      // was placed. Commission is the gap between what was paid and what the
      // bundle cost then; using today's prices silently skipped commission
      // whenever an admin raised the base price after the sale.
      if (!ordersColumnNames.includes("base_price_at_purchase")) {
        await client.query(
          `ALTER TABLE orders ADD COLUMN base_price_at_purchase DECIMAL(10,2), ADD COLUMN sub_agent_price_at_purchase DECIMAL(10,2)`,
        );
        console.log("✅ Added base_price_at_purchase/sub_agent_price_at_purchase columns to orders table");
      }
      if (!ordersColumnNames.includes("client_reference")) {
        await client.query(`ALTER TABLE orders ADD COLUMN client_reference VARCHAR(64)`);
        console.log("✅ Added client_reference column to orders table");
        // API orders used to be stamped external_provider = 'developer-api'
        // with their DEV- reference in external_reference — which hid unsent
        // ones from admins and the sender. Move them onto the normal path.
        const moved = await client.query(`
          UPDATE orders
          SET client_reference = external_reference,
              external_provider = NULL, external_reference = NULL,
              payment_method = 'api'
          WHERE external_provider = 'developer-api'
          RETURNING id`);
        if (moved.rowCount) console.log(`✅ Moved ${moved.rowCount} unsent developer-API order(s) to the admin's list`);
        await client.query(
          `UPDATE orders SET payment_method = 'api'
           WHERE external_reference LIKE 'DEV-%' OR client_reference LIKE 'DEV-%'`,
        );
      }
      await client.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_user_client_reference
         ON orders (user_id, client_reference) WHERE client_reference IS NOT NULL`,
      );
      // Commission work is idempotent, but an order that will never owe a
      // commission (agent buying for themselves, invalid price, refund) must
      // not be re-examined by the replay on every pass. This marks the order
      // as fully settled once its commission is paid or ruled out.
      if (!ordersColumnNames.includes("commission_settled_at")) {
        await client.query(`ALTER TABLE orders ADD COLUMN commission_settled_at TIMESTAMP`);
        console.log("✅ Added commission_settled_at column to orders table");
      }
    } catch (error: any) {
      if (error.message.includes("already exists") || error.code === '42701') {
        console.log("✅ External provider/reference columns already exist in orders table");
      } else {
        console.log("⚠️ Could not add external columns to orders table:", error.message);
      }
    }

    // Enforce uniqueness on orders.external_reference: without this, two concurrent
    // callers processing the same provider/Paystack reference (e.g. a webhook firing
    // alongside a redirect-callback verify) can both insert an order row and both trigger
    // a real provider purchase for a single payment — delivering the bundle twice.
    // Only add the index if no duplicates already exist (from before this was enforced);
    // otherwise skip and log so those rows can be investigated manually first.
    try {
      const dupeCheck = await client.query(`
        SELECT external_reference, COUNT(*) AS c
        FROM orders
        WHERE external_reference IS NOT NULL
        GROUP BY external_reference
        HAVING COUNT(*) > 1
        LIMIT 5
      `);
      if (dupeCheck.rows.length > 0) {
        console.warn(
          `⚠️ Found ${dupeCheck.rows.length}+ duplicate orders.external_reference value(s) (e.g. ${dupeCheck.rows[0].external_reference}) — skipping unique index until these are reviewed/cleaned up`,
        );
      } else {
        await client.query(`
          CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_external_reference_unique
          ON orders(external_reference) WHERE external_reference IS NOT NULL
        `);
        console.log("✅ Unique index on orders.external_reference ensured");
      }
    } catch (error: any) {
      console.log("⚠️ Could not verify/create unique index on orders.external_reference:", error.message);
    }

    // Refresh-token store: rotation + revocation. Rows are created on login
    // by utils/refresh-tokens.ts; the migration only guarantees the table.
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS refresh_tokens (
          id UUID PRIMARY KEY,
          family_id UUID NOT NULL,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL UNIQUE,
          used_at TIMESTAMP,
          revoked_at TIMESTAMP,
          replaced_by UUID,
          expires_at TIMESTAMP NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id, created_at DESC)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON refresh_tokens(family_id)`);
      console.log("✅ Refresh-token table verified");
    } catch (rtError: any) {
      console.log("⚠️ Could not create refresh_tokens table:", rtError.message);
    }

    // Add is_setup_complete flag for agent onboarding block
    if (!columnNames.includes("is_setup_complete")) {      try {
        await client.query(`
          ALTER TABLE users ADD COLUMN is_setup_complete BOOLEAN DEFAULT false
        `);
        console.log("✅ Added is_setup_complete column to users table");
      } catch (error: any) {
        if (error.message.includes("already exists") || error.code === '42701') {
          console.log("✅ is_setup_complete column already exists");
        } else {
          console.log("⚠️ Could not add is_setup_complete column:", error.message);
        }
      }
    } else {
      console.log("✅ is_setup_complete column already exists in users table");
    }

    // Add username index if missing
    if (columnNames.includes("username")) {
      try {
        await client.query(`
          CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
        `);
        console.log("✅ Created username index");
      } catch (error: any) {
        console.log("⚠️ Could not create username index:", error.message);
      }
    }

    // Create withdrawal_requests table if it doesn't exist
    const withdrawalRequestsCheck = await client.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables 
        WHERE table_name = 'withdrawal_requests'
      );
    `);

    if (!withdrawalRequestsCheck.rows[0].exists) {
      try {
        const withdrawalIdType = usesUUID ? 'UUID' : 'SERIAL';
        const withdrawalIdDefault = usesUUID ? 'uuid_generate_v4()' : 'SERIAL';
        const withdrawalAgentIdType = usesUUID ? 'UUID' : 'INTEGER';
        const withdrawalAdminIdType = usesUUID ? 'UUID' : 'INTEGER';

        await client.query(`
          CREATE TABLE withdrawal_requests (
            id ${withdrawalIdType} PRIMARY KEY ${withdrawalIdType === 'SERIAL' ? '' : `DEFAULT ${withdrawalIdDefault}`},
            agent_id ${withdrawalAgentIdType} REFERENCES users(id) ON DELETE CASCADE,
            amount DECIMAL(10,2) NOT NULL,
            status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
            admin_note TEXT,
            processed_by_admin_id ${withdrawalAdminIdType} REFERENCES users(id) ON DELETE SET NULL,
            processed_at TIMESTAMP,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
          );
        `);
        
        // Create indexes for performance
        await client.query(`
          CREATE INDEX IF NOT EXISTS idx_withdrawal_requests_agent_id ON withdrawal_requests(agent_id);
          CREATE INDEX IF NOT EXISTS idx_withdrawal_requests_status ON withdrawal_requests(status);
          CREATE INDEX IF NOT EXISTS idx_withdrawal_requests_created_at ON withdrawal_requests(created_at);
        `);
        
        console.log("✅ Created withdrawal_requests table");
      } catch (error: any) {
        console.log("⚠️ Could not create withdrawal_requests table:", error.message);
      }
    } else {
      console.log("✅ Withdrawal_requests table already exists");
    }

    // Paystack Transfers: users payout fields
    try {
      const userCols = await client.query(`
        SELECT column_name FROM information_schema.columns
        WHERE table_name = 'users' AND table_schema = 'public'
      `);
      const userColumnNames = userCols.rows.map((r: any) => r.column_name);
      for (const col of ["paystack_recipient_code", "payout_bank_code", "payout_account_number", "payout_account_name"]) {
        if (!userColumnNames.includes(col)) {
          await client.query(`
            ALTER TABLE users ADD COLUMN ${col} VARCHAR(255)
          `);
          console.log(`✅ Added users.${col}`);
        }
      }
    } catch (e: any) {
      console.log("⚠️ Paystack payout columns (users):", e?.message || e);
    }

    // Profile email: the profile form has always sent it, but without this
    // column the server silently dropped it. Also used for Paystack receipts.
    try {
      await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(255)`);
    } catch (e: any) {
      console.log("⚠️ users.email:", e?.message || e);
    }

    // Signup: optional WhatsApp contact so an admin can reach a pending account
    try {
      await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS whatsapp_number VARCHAR(15)`);
    } catch (e: any) {
      console.log("⚠️ users.whatsapp_number:", e?.message || e);
    }

    // Paystack Transfers: withdrawal_requests transfer_reference and paystack_transfer_id
    try {
      const wrCols = await client.query(`
        SELECT column_name FROM information_schema.columns
        WHERE table_name = 'withdrawal_requests' AND table_schema = 'public'
      `);
      const wrNames = wrCols.rows.map((r: any) => r.column_name);
      if (!wrNames.includes("transfer_reference")) {
        await client.query(`
          ALTER TABLE withdrawal_requests ADD COLUMN transfer_reference VARCHAR(128) UNIQUE
        `);
        console.log("✅ Added withdrawal_requests.transfer_reference");
      }
      if (!wrNames.includes("paystack_transfer_id")) {
        await client.query(`
          ALTER TABLE withdrawal_requests ADD COLUMN paystack_transfer_id VARCHAR(64)
        `);
        console.log("✅ Added withdrawal_requests.paystack_transfer_id");
      }
      // Extend status to include processing, completed, failed (for Paystack webhook)
      const constraintResult = await client.query(`
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'withdrawal_requests'::regclass AND contype = 'c'
      `);
      if (constraintResult.rows.length > 0) {
        const conname = constraintResult.rows[0].conname;
        await client.query(`ALTER TABLE withdrawal_requests DROP CONSTRAINT IF EXISTS ${conname}`);
        await client.query(`
          ALTER TABLE withdrawal_requests ADD CONSTRAINT withdrawal_requests_status_check
          CHECK (status IN ('pending', 'approved', 'rejected', 'processing', 'completed', 'failed'))
        `);
        console.log("✅ Extended withdrawal_requests status for Paystack (processing, completed, failed)");
      }
      await client.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_withdrawal_requests_transfer_reference
        ON withdrawal_requests(transfer_reference) WHERE transfer_reference IS NOT NULL
      `);
    } catch (e: any) {
      console.log("⚠️ Paystack withdrawal_requests columns:", e?.message || e);
    }

    // Ensure wallet_transactions has proper indexes and metadata column for performance
    try {
      // Add metadata column if missing (for storing structured info like AFA registration data)
      await client.query(`
        ALTER TABLE wallet_transactions
        ADD COLUMN IF NOT EXISTS metadata JSONB
      `);

      // Composite index for user_id + created_at (used in wallet queries)
      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_wallet_transactions_user_created 
        ON wallet_transactions(user_id, created_at DESC)
      `);
      console.log("✅ Created/verified wallet_transactions user_id + created_at index");
      
      // Index on description for pattern matching (if needed)
      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_wallet_transactions_description 
        ON wallet_transactions(description) 
        WHERE description IS NOT NULL
      `);
      console.log("✅ Created/verified wallet_transactions description index");

      // Paystack failed top-ups use status = 'failed' — extend constraint if needed
      const wtStatusConstraints = await client.query(`
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'wallet_transactions'::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%status%'
      `);
      for (const row of wtStatusConstraints.rows) {
        await client.query(
          `ALTER TABLE wallet_transactions DROP CONSTRAINT IF EXISTS ${row.conname}`,
        );
      }
      await client.query(`
        ALTER TABLE wallet_transactions
        ADD COLUMN IF NOT EXISTS status VARCHAR(20) DEFAULT 'completed'
      `);
      await client.query(`
        ALTER TABLE wallet_transactions
        ADD CONSTRAINT wallet_transactions_status_check
        CHECK (status IN ('pending', 'completed', 'rejected', 'failed'))
      `);
      console.log("✅ Extended wallet_transactions status (pending, completed, rejected, failed)");
    } catch (idxError: any) {
      console.log("⚠️ Could not update wallet_transactions metadata/indexes:", idxError.message);
    }

    // Verification logs for Paystack "Check Status" attempts (rate limiting + audit)
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS verification_logs (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID REFERENCES users(id),
          reference VARCHAR(255) NOT NULL,
          paystack_response JSONB,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_verification_logs_user_ref_created
        ON verification_logs(user_id, reference, created_at DESC)
      `);
      console.log("✅ Created/verified verification_logs table");
    } catch (vlError: any) {
      console.log("⚠️ Could not create verification_logs:", vlError.message);
    }

    // Add guest_price column to data_packages if missing
    try {
      const packagesColumns = await client.query(`
        SELECT column_name
        FROM information_schema.columns
        WHERE table_name = 'data_packages' AND table_schema = 'public'
      `);
      const packagesColumnNames = packagesColumns.rows.map((row: any) => row.column_name);
      
      if (!packagesColumnNames.includes("guest_price")) {
        await client.query(`
          ALTER TABLE data_packages ADD COLUMN guest_price DECIMAL(10,2)
        `);
        console.log("✅ Added guest_price column to data_packages table");
        
        // Set default guest_price to base_price * 1.15 (15% markup) for existing packages
        await client.query(`
          UPDATE data_packages 
          SET guest_price = ROUND(base_price * 1.15, 2)
          WHERE guest_price IS NULL
        `);
        console.log("✅ Set default guest_price for existing packages (base_price * 1.15)");
      } else {
        console.log("✅ guest_price column already exists in data_packages table");
      }
    } catch (error: any) {
      if (error.message.includes("already exists") || error.code === '42701') {
        console.log("✅ guest_price column already exists");
      } else {
        console.log("⚠️ Could not add guest_price column:", error.message);
      }
    }

    // Add payment_method and payment_reference columns to customer_requests if missing
    try {
      const customerRequestsColumns = await client.query(`
        SELECT column_name
        FROM information_schema.columns
        WHERE table_name = 'customer_requests' AND table_schema = 'public'
      `);
      const customerRequestsColumnNames = customerRequestsColumns.rows.map((row: any) => row.column_name);
      
      if (!customerRequestsColumnNames.includes("payment_method")) {
        await client.query(`
          ALTER TABLE customer_requests ADD COLUMN payment_method VARCHAR(20) DEFAULT 'cash'
        `);
        console.log("✅ Added payment_method column to customer_requests table");
      } else {
        console.log("✅ payment_method column already exists in customer_requests table");
      }
      
      if (!customerRequestsColumnNames.includes("payment_reference")) {
        await client.query(`
          ALTER TABLE customer_requests ADD COLUMN payment_reference VARCHAR(255)
        `);
        console.log("✅ Added payment_reference column to customer_requests table");
      } else {
        console.log("✅ payment_reference column already exists in customer_requests table");
      }
    } catch (error: any) {
      if (error.message.includes("already exists") || error.code === '42701') {
        console.log("✅ payment_method/payment_reference columns already exist");
      } else {
        console.log("⚠️ Could not add payment columns to customer_requests:", error.message);
      }
    }

    // ── Admin audit + freeze columns ──
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS admin_audit_logs (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          admin_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          action VARCHAR(50) NOT NULL CHECK (action IN ('wallet_credit','wallet_debit','freeze','unfreeze','view_support')),
          target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
          amount DECIMAL(10,2),
          reason_code VARCHAR(50) CHECK (reason_code IN ('Fraud Recovery','Refund','System Error','Promotional Bonus','Support View','Account Freeze','Account Unfreeze')),
          note TEXT,
          ip_address VARCHAR(45),
          user_agent TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_admin_audit_admin ON admin_audit_logs(admin_id, created_at DESC)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_admin_audit_target ON admin_audit_logs(target_user_id, created_at DESC)`);
      await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS frozen_reason TEXT`).catch(()=>{});
      await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS frozen_at TIMESTAMP`).catch(()=>{});
      console.log("✅ Admin audit + freeze columns verified");
    } catch (auditErr: any) {
      console.log("⚠️ Admin audit migration:", auditErr.message);
    }

    // ── Maintenance mode (site-wide kill switch) ──
    try {
      await client.query(`ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS maintenance_mode BOOLEAN DEFAULT false`);
      await client.query(`ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS maintenance_message TEXT`);
      console.log("✅ Maintenance mode columns verified");
    } catch (maintErr: any) {
      console.log("⚠️ Maintenance mode migration:", maintErr.message);
    }

    // ── Notifications are now DB-backed (they used to vanish with the process) ──
    try {
      await client.query(
        `ALTER TABLE notifications ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`,
      );
      await client.query(
        `CREATE INDEX IF NOT EXISTS idx_notifications_active_created
           ON notifications(is_active, created_at DESC)`,
      );
      console.log("✅ Notifications table verified");
    } catch (notificationErr: any) {
      console.log("⚠️ Notifications migration:", notificationErr.message);
    }

    // Extend the audit log action CHECK to include maintenance toggles and all new actions
    try {
      await client.query(`ALTER TABLE admin_audit_logs DROP CONSTRAINT IF EXISTS admin_audit_logs_action_check`);
      await client.query(`
        ALTER TABLE admin_audit_logs ADD CONSTRAINT admin_audit_logs_action_check
        CHECK (action IN (
          'wallet_credit','wallet_debit','freeze','unfreeze',
          'view_support','maintenance_on','maintenance_off',
          'reconciliation','provider_key_change','provider_switch',
          'package_create','package_edit','package_delete',
          'user_create','user_edit','user_delete','user_activate','user_deactivate',
          'order_approve','order_reject','order_refund',
          'withdrawal_approve','withdrawal_reject',
          'sms_toggle','system_config_change','audit_log_export',
          'admin_login','backup_trigger'
        )) NOT VALID
      `);
      console.log("✅ Admin audit action constraint updated (all sensitive actions)");
    } catch (maintAuditErr: any) {
      console.log("⚠️ Admin audit action constraint migration:", maintAuditErr.message);
    }

    // ── SMS broadcasts ────────────────────────────────────────────────────────
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS sms_broadcasts (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          created_by UUID REFERENCES users(id) ON DELETE SET NULL,
          subject VARCHAR(200),
          message TEXT NOT NULL,
          audience VARCHAR(20) NOT NULL DEFAULT 'all',
          audience_value TEXT,
          total_recipients INTEGER DEFAULT 0,
          sent_count INTEGER DEFAULT 0,
          failed_count INTEGER DEFAULT 0,
          status VARCHAR(20) DEFAULT 'pending',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          completed_at TIMESTAMP
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS sms_broadcast_deliveries (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          broadcast_id UUID NOT NULL REFERENCES sms_broadcasts(id) ON DELETE CASCADE,
          user_id UUID REFERENCES users(id) ON DELETE SET NULL,
          phone VARCHAR(20) NOT NULL,
          first_name VARCHAR(100),
          last_name VARCHAR(100),
          status VARCHAR(10) DEFAULT 'sent',
          error TEXT,
          sent_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(broadcast_id, phone)
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_broadcast_deliveries ON sms_broadcast_deliveries(broadcast_id, status)`);
      console.log("✅ SMS broadcasts tables verified");
    } catch (bcErr: any) {
      console.log("⚠️ SMS broadcasts migration:", bcErr.message);
    }

    // ── Internal messaging ────────────────────────────────────────────────────
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS message_threads (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          participant_a UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          participant_b UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          subject VARCHAR(200) DEFAULT 'Message',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS message_items (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          thread_id UUID NOT NULL REFERENCES message_threads(id) ON DELETE CASCADE,
          sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          content TEXT NOT NULL,
          read_at TIMESTAMP,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_msg_threads_a ON message_threads(participant_a, updated_at DESC)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_msg_threads_b ON message_threads(participant_b, updated_at DESC)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_msg_items_thread ON message_items(thread_id, created_at ASC)`);
      console.log("✅ Internal messaging tables verified");
    } catch (msgErr: any) {
      console.log("⚠️ Messaging migration:", msgErr.message);
    }

    // ── Per-network payment numbers + contact details ────────────────────────
    try {
      const cols = [
        "mtn_momo_number VARCHAR(15)",
        "mtn_momo_name VARCHAR(100)",
        "telecel_momo_number VARCHAR(15)",
        "telecel_momo_name VARCHAR(100)",
        "at_momo_number VARCHAR(15)",
        "at_momo_name VARCHAR(100)",
        "whatsapp_number VARCHAR(20)",
        "support_email VARCHAR(100)",
      ];
      for (const col of cols) {
        const colName = col.split(" ")[0];
        await client.query(`ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS ${col}`);
      }
      console.log("✅ Per-network payment columns verified");
    } catch (netErr: any) {
      console.log("⚠️ Per-network payment columns:", netErr.message);
    }

    // ── Tier promotion tables ──────────────────────────────────────────────────
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS agent_tier_config (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          config JSONB NOT NULL,
          updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS agent_tier_history (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          old_tier VARCHAR(20),
          new_tier VARCHAR(20),
          monthly_orders INTEGER DEFAULT 0,
          reason VARCHAR(50) DEFAULT 'auto_promotion',
          changed_by VARCHAR(50) DEFAULT 'system',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_tier_history_user ON agent_tier_history(user_id, created_at DESC)`);
      console.log("✅ Tier promotion tables verified");
    } catch (tierErr: any) {
      console.log("⚠️ Tier promotion tables:", tierErr.message);
    }

    // ── Upgrade user_issues for JEHUCAL complaint categories ─────────────────
    try {
      await client.query(`ALTER TABLE user_issues ADD COLUMN IF NOT EXISTS related_order_id UUID REFERENCES orders(id) ON DELETE SET NULL`);
      await client.query(`ALTER TABLE user_issues ADD COLUMN IF NOT EXISTS related_transaction_id UUID`);
      await client.query(`ALTER TABLE user_issues ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES users(id) ON DELETE SET NULL`);
      await client.query(`ALTER TABLE user_issues ADD COLUMN IF NOT EXISTS assigned_to_name VARCHAR(100)`);
      await client.query(`ALTER TABLE user_issues ADD COLUMN IF NOT EXISTS messages JSONB DEFAULT '[]'`);
      await client.query(`ALTER TABLE user_issues ADD COLUMN IF NOT EXISTS escalated_at TIMESTAMP`);
      await client.query(`ALTER TABLE user_issues ADD COLUMN IF NOT EXISTS escalation_reason TEXT`);
      await client.query(`ALTER TABLE user_issues ADD COLUMN IF NOT EXISTS replied_by UUID REFERENCES users(id) ON DELETE SET NULL`);
      // Widen category constraint
      await client.query(`ALTER TABLE user_issues DROP CONSTRAINT IF EXISTS user_issues_category_check`);
      await client.query(`
        ALTER TABLE user_issues ADD CONSTRAINT user_issues_category_check
        CHECK (category IN ('failed_order','delivered_not_received','wallet_funding','cashout','refund','account','technical','other')) NOT VALID
      `);
      // Widen status constraint
      await client.query(`ALTER TABLE user_issues DROP CONSTRAINT IF EXISTS user_issues_status_check`);
      await client.query(`
        ALTER TABLE user_issues ADD CONSTRAINT user_issues_status_check
        CHECK (status IN ('open','in_progress','resolved','closed','escalated')) NOT VALID
      `);
      console.log("✅ user_issues complaint columns verified");
    } catch (issueErr: any) {
      console.log("⚠️ user_issues migration:", issueErr.message);
    }

    // ── Blocked phones + commission payout tables ─────────────────────────────
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS blocked_phones (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          phone VARCHAR(20) UNIQUE NOT NULL,
          reason TEXT,
          is_blocked BOOLEAN DEFAULT true,
          blocked_by UUID REFERENCES users(id) ON DELETE SET NULL,
          blocked_by_name VARCHAR(100),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_blocked_phones_phone ON blocked_phones(phone) WHERE is_blocked = true`);
      await client.query(`
        CREATE TABLE IF NOT EXISTS commission_payout_requests (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          agent_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          amount DECIMAL(10,2) NOT NULL,
          network VARCHAR(10) NOT NULL,
          phone_number VARCHAR(20) NOT NULL,
          note TEXT,
          status VARCHAR(20) DEFAULT 'pending',
          rejection_reason TEXT,
          admin_note TEXT,
          processed_by UUID REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          resolved_at TIMESTAMP
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_commission_payout_agent ON commission_payout_requests(agent_id, created_at DESC)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_commission_payout_status ON commission_payout_requests(status, created_at DESC)`);
      console.log("✅ Blocked phones + commission payout tables verified");
    } catch (bpErr: any) {
      console.log("⚠️ Blocked phones/payout tables:", bpErr.message);
    }

    // ── Storefront configs + referral fee columns ────────────────────────────
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS storefront_configs (
          user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          display_name VARCHAR(80),
          tagline VARCHAR(120),
          accent_color VARCHAR(10) DEFAULT '#f59e0b',
          welcome_message TEXT,
          show_whatsapp BOOLEAN DEFAULT false,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_storefront_user ON storefront_configs(user_id)`);
      await client.query(`ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS referral_fee DECIMAL(10,2) DEFAULT 50.00`);
      await client.query(`ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS referral_referrer_share DECIMAL(5,4) DEFAULT 0.6000`);
      console.log('✅ Storefront configs + referral fee columns verified');
    } catch (sfErr: any) {
      console.log('⚠️ Storefront/referral migration:', sfErr.message);
    }


    // ── Reconciliation runs table (owner financial monitoring) ───────────────
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS momo_funding_requests (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          amount DECIMAL(10,2) NOT NULL,
          network VARCHAR(10) NOT NULL,
          transaction_id VARCHAR(100) NOT NULL,
          sender_phone VARCHAR(20),
          note TEXT,
          status VARCHAR(20) DEFAULT 'pending',
          approved_amount DECIMAL(10,2),
          rejection_reason TEXT,
          finance_note TEXT,
          resolved_by UUID REFERENCES users(id) ON DELETE SET NULL,
          resolved_at TIMESTAMP,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_momo_req_txid ON momo_funding_requests(transaction_id)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_momo_req_user ON momo_funding_requests(user_id, created_at DESC)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_momo_req_status ON momo_funding_requests(status, created_at DESC)`);
      console.log("✅ MoMo funding requests table verified");
    } catch (momoErr: any) {
      console.log("⚠️ MoMo funding requests migration:", momoErr.message);
    }

    // ── Widen users.role to include new JEHUCAL roles ─────────────────────────
    try {
      await client.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conrelid = 'users'::regclass AND contype = 'c'
              AND pg_get_constraintdef(oid) ILIKE '%super-admin%'
          ) THEN
            ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
            ALTER TABLE users ADD CONSTRAINT users_role_check
              CHECK (role IN ('customer','admin','super-admin','finance','support','agent','sub-agent')) NOT VALID;
          END IF;
        END $$;
      `);
      console.log("✅ Users role constraint includes all JEHUCAL roles");
    } catch (roleErr: any) {
      console.log("⚠️ Role constraint migration:", roleErr.message);
    }

    // ── Reconciliation runs table (owner financial monitoring) ───────────────
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS reconciliation_runs (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          run_id VARCHAR(50) UNIQUE NOT NULL,
          triggered_by UUID REFERENCES users(id) ON DELETE SET NULL,
          note TEXT,
          users_checked INTEGER NOT NULL DEFAULT 0,
          discrepancies_found INTEGER NOT NULL DEFAULT 0,
          total_discrepancy_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
          details JSONB,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_recon_runs_created ON reconciliation_runs(created_at DESC)`);
      console.log("✅ Reconciliation runs table verified");
    } catch (reconErr: any) {
      console.log("⚠️ Reconciliation runs table migration:", reconErr.message);
    }

    // Add payment_method column to orders table if missing
    try {
      const ordersColumns = await client.query(`
        SELECT column_name
        FROM information_schema.columns
        WHERE table_name = 'orders' AND table_schema = 'public'
      `);
      const ordersColumnNames = ordersColumns.rows.map((row: any) => row.column_name);
      
      if (!ordersColumnNames.includes("payment_method")) {
        await client.query(`
          ALTER TABLE orders ADD COLUMN payment_method VARCHAR(20) DEFAULT 'wallet'
        `);
        console.log("✅ Added payment_method column to orders table");
      } else {
        console.log("✅ payment_method column already exists in orders table");
      }
    } catch (error: any) {
      if (error.message.includes("already exists") || error.code === '42701') {
        console.log("✅ payment_method column already exists in orders table");
      } else {
        console.log("⚠️ Could not add payment_method column to orders:", error.message);
      }
    }

    // Partial unique index on wallet top-up transaction_id: guarantees a single
    // ledger row per manual top-up reference even under concurrent submits
    // (backstop for the advisory lock in submitTopUpRequest).
    try {
      await client.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS wallet_transactions_topup_txid_unique
        ON wallet_transactions (transaction_id)
        WHERE transaction_id IS NOT NULL
      `);
      console.log("✅ Unique index on wallet_transactions.transaction_id ensured");
    } catch (error: any) {
      console.log("⚠️ Could not create unique index on wallet_transactions.transaction_id:", error.message);
    }



    // ── Manual result checker stock (WASSCE/BECE) ──
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS checker_products (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          type VARCHAR(20) UNIQUE NOT NULL CHECK (type IN ('WASSCE','BECE')),
          name VARCHAR(100) NOT NULL,
          price DECIMAL(10,2) NOT NULL DEFAULT 0,
          is_active BOOLEAN DEFAULT true,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS checker_pins (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          type VARCHAR(20) NOT NULL CHECK (type IN ('WASSCE','BECE')),
          serial VARCHAR(100) NOT NULL,
          pin VARCHAR(100) NOT NULL,
          status VARCHAR(20) DEFAULT 'available' CHECK (status IN ('available','sold')),
          price_sold DECIMAL(10,2),
          sold_to_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
          sold_at TIMESTAMP,
          created_by_admin_id UUID REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(serial, pin)
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS checker_sales (
          id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
          user_id UUID REFERENCES users(id) ON DELETE SET NULL,
          pin_id UUID REFERENCES checker_pins(id) ON DELETE SET NULL,
          type VARCHAR(20) NOT NULL,
          serial VARCHAR(100) NOT NULL,
          pin VARCHAR(100) NOT NULL,
          price DECIMAL(10,2) NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_checker_pins_type_status ON checker_pins(type, status)`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_checker_sales_user ON checker_sales(user_id, created_at DESC)`);
      await client.query(`
        INSERT INTO checker_products (type, name, price, is_active)
        VALUES ('WASSCE','WASSCE Result Checker',0,true), ('BECE','BECE Result Checker',0,true)
        ON CONFLICT (type) DO NOTHING
      `);
      console.log("✅ Checker tables verified");
    } catch (checkerErr: any) {
      console.log("⚠️ Checker migration:", checkerErr.message);
    }

    console.log("✅ Database migration completed");
  } catch (error: any) {
    console.log("⚠️ Migration skipped:", error.message);
    // Don't throw - migration errors shouldn't break the app
  }
}

// Query helper function with availability check and retry logic
export async function query(text: string, params?: any[], retries = 2): Promise<any> {
  if (!isDatabaseConnected) {
    // Try to reconnect if disconnected
    try {
      const testClient = await pool.connect();
      testClient.release();
      isDatabaseConnected = true;
    } catch (reconnectError) {
      throw new Error("Database is not available");
    }
  }

  let lastError: any;
  
  for (let attempt = 0; attempt <= retries; attempt++) {
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    try {
      // Add timeout to queries (increased to 30 seconds for complex queries).
      // The timer is always cleared: an unreleased setTimeout per query is a
      // slow memory leak under sustained traffic. Note the losing side of the
      // race is NOT cancelled (pg has no per-query cancel here) — it resolves
      // in the background and its slot frees on completion.
      const queryTimeout = new Promise((_, reject) => {
        timeoutHandle = setTimeout(() => reject(new Error("Query timeout")), 30000);
      });

      const queryPromise = pool.query(text, params);
      const result = await Promise.race([queryPromise, queryTimeout]);
      if (timeoutHandle) clearTimeout(timeoutHandle);

      // If successful, mark as connected
      isDatabaseConnected = true;
      return result;
    } catch (error: any) {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      lastError = error;
      
      // Handle authentication timeout specifically
      if (error.code === "08P01" || error.message?.includes("Authentication timed out")) {
        console.warn(`⚠️ Authentication timeout (attempt ${attempt + 1}/${retries + 1}), retrying...`);
        isDatabaseConnected = false;
        
        // Wait before retry (exponential backoff)
        if (attempt < retries) {
          await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
          continue;
        }
      }
      
      // Handle connection/DNS errors (incl. EAI_AGAIN for transient DNS)
      if (
        error.code === "ECONNRESET" ||
        error.code === "ENOTFOUND" ||
        error.code === "EAI_AGAIN" ||
        error.code === "ECONNREFUSED" ||
        error.code === "ETIMEDOUT" ||
        String(error.message || "").includes("EAI_AGAIN") ||
        String(error.message || "").includes("ENOTFOUND")
      ) {
        console.warn(`⚠️ Connection error (attempt ${attempt + 1}/${retries + 1}):`, error.code);
        isDatabaseConnected = false;
        
        // Wait before retry
        if (attempt < retries) {
          await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
          continue;
        }
      }
      
      // For other errors, log and throw immediately
      console.error("Database query error:", error);
      throw error;
    }
  }
  
  // If all retries failed
  console.error("Database query failed after retries:", lastError);
  isDatabaseConnected = false;
  throw lastError;
}
