import pkg from "pg";
const { Pool } = pkg;
import dotenv from "dotenv";
import bcrypt from "bcryptjs";

// Load environment variables
dotenv.config();

// Database configuration
const getDatabaseConfig = () => {
  const connectionString = process.env.DATABASE_URL || process.env.NEON_DATABASE_URL;
  
  if (connectionString) {
    return {
      connectionString,
      ssl: { rejectUnauthorized: false },
    };
  }

  // Require all database credentials from environment
  const host = process.env.DB_HOST;
  const database = process.env.DB_NAME;
  const user = process.env.DB_USER;
  const password = process.env.DB_PASSWORD;
  const port = parseInt(process.env.DB_PORT || "5432");
  
  if (!host || !database || !user || !password) {
    throw new Error("Database configuration incomplete. Please set DB_HOST, DB_NAME, DB_USER, and DB_PASSWORD environment variables, or use DATABASE_URL.");
  }
  
  return {
    host,
    port,
    database,
    user,
    password,
    ssl: { rejectUnauthorized: false },
  };
};

async function createAdmin() {
  const pool = new Pool(getDatabaseConfig());
  const client = await pool.connect();

  try {
    console.log("🔐 Creating/updating admin account...\n");

    // All identity values must come from the operator. No defaults: a
    // hardcoded password here ends up in git history forever.
    const args = process.argv.slice(2);
    const phone = args[0];
    const password = args[1];
    const firstName = args[2] || "Admin";
    const lastName = args[3] || "User";

    if (!phone || !password) {
      console.error("Usage: npm run create-admin -- <phone> <password> [firstName] [lastName]");
      console.error("Example: npm run create-admin -- 0551234567 'a-strong-password'");
      process.exit(1);
    }

    console.log(`Phone: ${phone}`);
    console.log(`Password: (hidden)`);
    console.log(`Name: ${firstName} ${lastName}\n`);

    // Hash password
    const passwordHash = await bcrypt.hash(password, 10);

    // Check if user exists
    const checkResult = await client.query(
      "SELECT id, phone, role FROM users WHERE phone = $1",
      [phone]
    );

    if (checkResult.rows.length > 0) {
      // Update existing user to admin
      await client.query(
        `
        UPDATE users 
        SET 
          password_hash = $1,
          first_name = $2,
          last_name = $3,
          role = 'admin',
          is_active = true
        WHERE phone = $4
        `,
        [passwordHash, firstName, lastName, phone]
      );
      console.log("✅ Updated existing user to admin role");
    } else {
      // Create new admin user
      await client.query(
        `
        INSERT INTO users (phone, password_hash, first_name, last_name, role, is_active)
        VALUES ($1, $2, $3, $4, 'admin', true)
        `,
        [phone, passwordHash, firstName, lastName]
      );
      console.log("✅ Created new admin account");
    }

    console.log("\n🎉 Admin account ready!");
    console.log(`\nLogin with:`);
    console.log(`Phone: ${phone}`);
    console.log(`Password: the one you supplied`);
    console.log(`\nThen navigate to: /admin`);
  } catch (error: any) {
    console.error("❌ Error creating admin account:", error.message);
    console.error(error);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

createAdmin();

