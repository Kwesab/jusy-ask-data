// Production database schema for Just Ask Data

export async function createProductionSchema(client: any) {
  console.log("🏗️ Creating production database schema...");

  // Create UUID extension if not exists
  await client.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');

  // Create users table with referral system
  await client.query(`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      phone VARCHAR(15) UNIQUE NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      first_name VARCHAR(100) NOT NULL,
      last_name VARCHAR(100) NOT NULL,
      role VARCHAR(20) DEFAULT 'sub-agent' CHECK (role IN ('customer', 'admin', 'super-admin', 'finance', 'support', 'agent', 'sub-agent')),
      tier VARCHAR(20) DEFAULT 'regular' CHECK (tier IN ('regular', 'vip', 'premium')),
      wallet_balance DECIMAL(10,2) DEFAULT 0.00,
      overdraft_limit DECIMAL(10,2) DEFAULT 0.00,
      referral_code VARCHAR(20) UNIQUE,
      referrer_id UUID REFERENCES users(id) ON DELETE SET NULL,
      pricing_tier VARCHAR(20) DEFAULT 'Tier 2' CHECK (pricing_tier IN ('Tier 1', 'Tier 2')),
      is_active BOOLEAN DEFAULT true,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Create data packages table
  await client.query(`
    CREATE TABLE IF NOT EXISTS data_packages (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      name VARCHAR(100) NOT NULL,
      size VARCHAR(20) NOT NULL,
      network VARCHAR(30) NOT NULL CHECK (network IN ('mtn', 'mtn-express', 'telecel', 'at-ishare', 'at-bigtime')),
      base_price DECIMAL(10,2) NOT NULL,
      guest_price DECIMAL(10,2),
      tier_prices JSONB DEFAULT '{}',
      sunday_price DECIMAL(10,2),
      expiry_days INTEGER DEFAULT 30,
      is_expiry BOOLEAN DEFAULT true,
      is_active BOOLEAN DEFAULT true,
      is_visible BOOLEAN DEFAULT true,
      total_orders INTEGER DEFAULT 0,
      revenue DECIMAL(10,2) DEFAULT 0.00,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Existing databases were created before MTN Express: widen the network rule
  // once. Old network CHECKs are dropped whatever they were named; NOT VALID
  // leaves existing rows alone so an odd old value can't stop the server booting.
  try {
    await client.query(`
      DO $$
      DECLARE c record;
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conrelid = 'data_packages'::regclass AND contype = 'c'
            AND pg_get_constraintdef(oid) ILIKE '%mtn-express%'
        ) THEN
          FOR c IN
            SELECT conname FROM pg_constraint
            WHERE conrelid = 'data_packages'::regclass AND contype = 'c'
              AND pg_get_constraintdef(oid) ILIKE '%network%'
          LOOP
            EXECUTE format('ALTER TABLE data_packages DROP CONSTRAINT %I', c.conname);
          END LOOP;
          ALTER TABLE data_packages ADD CONSTRAINT data_packages_network_check
            CHECK (network IN ('mtn', 'mtn-express', 'telecel', 'at-ishare', 'at-bigtime')) NOT VALID;
        END IF;
      END $$;
    `);
  } catch (error: any) {
    console.error("⚠️ Could not widen data_packages network rule for MTN Express:", error?.message || error);
  }

  // Create orders table with advanced features
  await client.query(`
    CREATE TABLE IF NOT EXISTS orders (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      user_id UUID REFERENCES users(id) ON DELETE CASCADE,
      package_id UUID REFERENCES data_packages(id),
      phone_number VARCHAR(15) NOT NULL,
      network VARCHAR(20) NOT NULL,
      package_name VARCHAR(100) NOT NULL,
      package_size VARCHAR(20) NOT NULL,
      amount DECIMAL(10,2) NOT NULL,
      status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'rejected')),
      is_refunded BOOLEAN DEFAULT false,
      held_manual BOOLEAN DEFAULT false,
      copied_at TIMESTAMP,
      copied_by_admin_id UUID REFERENCES users(id),
      delivery_time_seconds INTEGER DEFAULT 3600,
      auto_complete_at TIMESTAMP,
      admin_notes TEXT,
      external_provider VARCHAR(50),
      external_reference VARCHAR(255),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      completed_at TIMESTAMP
    )
  `);

  // Create wallet transactions table
  await client.query(`
    CREATE TABLE IF NOT EXISTS wallet_transactions (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      user_id UUID REFERENCES users(id) ON DELETE CASCADE,
      type VARCHAR(10) NOT NULL CHECK (type IN ('credit', 'debit')),
      amount DECIMAL(10,2) NOT NULL,
      description TEXT NOT NULL,
      order_id UUID REFERENCES orders(id),
      transaction_id VARCHAR(100),
      status VARCHAR(20) DEFAULT 'completed' CHECK (status IN ('pending', 'completed', 'rejected', 'failed')),
      approved_by_admin_id UUID REFERENCES users(id),
      metadata JSONB,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      approved_at TIMESTAMP
    )
  `);

  // Airtime top-ups (DataSika, face value). Kept apart from `orders` so data
  // bundle profit and commission figures never include a zero-margin sale.
  await client.query(`
    CREATE TABLE IF NOT EXISTS airtime_orders (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      idempotency_key VARCHAR(200) NOT NULL UNIQUE,
      network VARCHAR(20) NOT NULL,
      phone_number VARCHAR(15) NOT NULL,
      recipient_e164 VARCHAR(20),
      face_value DECIMAL(10,2) NOT NULL,
      fee DECIMAL(10,2) NOT NULL DEFAULT 0.00,
      amount_charged DECIMAL(10,2) NOT NULL,
      status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'delivered', 'failed', 'refunded')),
      provider VARCHAR(50) DEFAULT 'datasika',
      payment_method VARCHAR(20) DEFAULT 'wallet',
      payment_reference VARCHAR(120),
      paid_amount DECIMAL(10,2),
      paid_at TIMESTAMP,
      provider_order_id VARCHAR(100),
      provider_status VARCHAR(40),
      provider_reference VARCHAR(255),
      supplier_reference VARCHAR(255),
      correlation_id VARCHAR(100),
      is_refunded BOOLEAN DEFAULT false,
      refunded_at TIMESTAMP,
      failure_reason TEXT,
      attempts INTEGER DEFAULT 0,
      last_attempt_at TIMESTAMP,
      needs_review BOOLEAN DEFAULT false,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      completed_at TIMESTAMP
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_airtime_orders_user ON airtime_orders(user_id, created_at DESC)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_airtime_orders_status ON airtime_orders(status, created_at DESC)`);

  // Create AFA bundles table
  await client.query(`
    CREATE TABLE IF NOT EXISTS afa_bundles (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      name VARCHAR(100) NOT NULL,
      minutes INTEGER NOT NULL,
      price DECIMAL(10,2) NOT NULL,
      is_active BOOLEAN DEFAULT true,
      is_visible BOOLEAN DEFAULT true,
      total_orders INTEGER DEFAULT 0,
      revenue DECIMAL(10,2) DEFAULT 0.00,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Create AFA orders table
  await client.query(`
    CREATE TABLE IF NOT EXISTS afa_orders (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      user_id UUID REFERENCES users(id) ON DELETE CASCADE,
      bundle_id UUID REFERENCES afa_bundles(id),
      phone_number VARCHAR(15) NOT NULL,
      bundle_name VARCHAR(100) NOT NULL,
      minutes INTEGER NOT NULL,
      amount DECIMAL(10,2) NOT NULL,
      status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed')),
      registration_data JSONB,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Create platform settings table
  await client.query(`
    CREATE TABLE IF NOT EXISTS platform_settings (
      id SERIAL PRIMARY KEY,
      site_name VARCHAR(100) DEFAULT 'Just Ask Data',
      company_name VARCHAR(100) DEFAULT 'Just Ask Data',
      admin_phone VARCHAR(15),
      admin_email VARCHAR(100),
      admin_momo_number VARCHAR(15),
      admin_momo_name VARCHAR(100),
      -- Per-network payment receiving numbers
      mtn_momo_number VARCHAR(15),
      mtn_momo_name VARCHAR(100),
      telecel_momo_number VARCHAR(15),
      telecel_momo_name VARCHAR(100),
      at_momo_number VARCHAR(15),
      at_momo_name VARCHAR(100),
      -- Contact details
      whatsapp_number VARCHAR(20),
      support_email VARCHAR(100),
      sms_api_key VARCHAR(255),
      sms_sender_id VARCHAR(20) DEFAULT 'Just Ask Data',
      sms_balance DECIMAL(10,2) DEFAULT 0.00,
      sms_enabled BOOLEAN DEFAULT false,
      sunday_pricing_enabled BOOLEAN DEFAULT true,
      sunday_discount_percentage INTEGER DEFAULT 15,
      sunday_start_time VARCHAR(5) DEFAULT '00:00',
      sunday_end_time VARCHAR(5) DEFAULT '23:59',
      order_cooldown_minutes INTEGER DEFAULT 5,
      auto_complete_hours INTEGER DEFAULT 1,
      auto_completion_enabled BOOLEAN DEFAULT true,
      default_delivery_time INTEGER DEFAULT 60,
      max_login_attempts INTEGER DEFAULT 5,
      session_timeout INTEGER DEFAULT 24,
      password_min_length INTEGER DEFAULT 6,
      auto_backup_enabled BOOLEAN DEFAULT true,
      backup_frequency VARCHAR(20) DEFAULT 'daily',
      email_notifications BOOLEAN DEFAULT true,
      sms_notifications BOOLEAN DEFAULT true,
      admin_alerts BOOLEAN DEFAULT true,
      maintenance_mode BOOLEAN DEFAULT false,
      maintenance_message TEXT,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Add new columns to platform_settings if they don't exist (migration for existing databases)
  const platformSettingsColumns = [
    { name: 'company_name', definition: "VARCHAR(100) DEFAULT 'Just Ask Data'" },
    { name: 'admin_phone', definition: 'VARCHAR(15)' },
    { name: 'admin_email', definition: 'VARCHAR(100)' },
    { name: 'admin_momo_name', definition: 'VARCHAR(100)' },
    { name: 'sms_sender_id', definition: "VARCHAR(20) DEFAULT 'Just Ask Data'" },
    { name: 'sms_enabled', definition: 'BOOLEAN DEFAULT false' },
    { name: 'sunday_discount_percentage', definition: 'INTEGER DEFAULT 15' },
    { name: 'sunday_start_time', definition: "VARCHAR(5) DEFAULT '00:00'" },
    { name: 'sunday_end_time', definition: "VARCHAR(5) DEFAULT '23:59'" },
    { name: 'auto_completion_enabled', definition: 'BOOLEAN DEFAULT true' },
    { name: 'default_delivery_time', definition: 'INTEGER DEFAULT 60' },
    { name: 'max_login_attempts', definition: 'INTEGER DEFAULT 5' },
    { name: 'session_timeout', definition: 'INTEGER DEFAULT 24' },
    { name: 'password_min_length', definition: 'INTEGER DEFAULT 6' },
    { name: 'auto_backup_enabled', definition: 'BOOLEAN DEFAULT true' },
    { name: 'backup_frequency', definition: "VARCHAR(20) DEFAULT 'daily'" },
    { name: 'email_notifications', definition: 'BOOLEAN DEFAULT true' },
    { name: 'sms_notifications', definition: 'BOOLEAN DEFAULT true' },
    { name: 'admin_alerts', definition: 'BOOLEAN DEFAULT true' },
    { name: 'auto_send_orders', definition: 'BOOLEAN DEFAULT true' },
    { name: 'mtn_provider', definition: "VARCHAR(30) DEFAULT 'bisdel-gh' CHECK (mtn_provider IN ('bisdel-gh', 'databosshub'))" },
    { name: 'maintenance_mode', definition: 'BOOLEAN DEFAULT false' },
    { name: 'maintenance_message', definition: 'TEXT' },
    { name: 'birth_certificate_fee', definition: 'DECIMAL(10,2) DEFAULT 0' },
    { name: 'business_certificate_fee', definition: 'DECIMAL(10,2) DEFAULT 0' },
    { name: 'passport_fee', definition: 'DECIMAL(10,2) DEFAULT 0' },
    { name: 'afa_customer_price', definition: 'DECIMAL(10,2) DEFAULT 20' },
    { name: 'afa_agent_price', definition: 'DECIMAL(10,2) DEFAULT 15' },
    // Which data provider takes orders first: 'afaportal' (main) or 'databosshub'.
    { name: 'main_data_provider', definition: "VARCHAR(20) DEFAULT 'afaportal'" },
    // Which airtime provider takes new orders: 'datasika' or 'techlink'.
    { name: 'airtime_provider', definition: "VARCHAR(20) DEFAULT 'datasika'" },
    // Airtime fees set on Admin > Airtime. NULL = use the Render variable
    // (AIRTIME_FEE_* / TECHLINK_FEE_*), so nothing changes until an admin saves.
    { name: 'airtime_fee_percent', definition: 'DECIMAL(6,3)' },
    { name: 'airtime_fee_flat', definition: 'DECIMAL(10,2)' },
    { name: 'techlink_fee_percent', definition: 'DECIMAL(6,3)' },
    { name: 'techlink_fee_flat', definition: 'DECIMAL(10,2)' },
    // Last wallet balance Techlink reported with an order (it has no balance endpoint).
    { name: 'techlink_balance', definition: 'DECIMAL(12,2)' },
    { name: 'techlink_balance_at', definition: 'TIMESTAMP' },
    // What guests (no account) pay by card. 0 = same as the normal fee.
    { name: 'birth_certificate_guest_fee', definition: 'DECIMAL(10,2) DEFAULT 0' },
    { name: 'business_certificate_guest_fee', definition: 'DECIMAL(10,2) DEFAULT 0' },
    { name: 'passport_guest_fee', definition: 'DECIMAL(10,2) DEFAULT 0' },
  ];

  for (const column of platformSettingsColumns) {
    try {
      await client.query(`
        ALTER TABLE platform_settings 
        ADD COLUMN IF NOT EXISTS ${column.name} ${column.definition}
      `);
    } catch (error: any) {
      // Column might already exist or ALTER TABLE IF NOT EXISTS not supported
      if (!error.message?.includes('already exists')) {
        console.log(`Note: Could not add column ${column.name}: ${error.message}`);
      }
    }
  }

  // Create user issues table
  await client.query(`
    CREATE TABLE IF NOT EXISTS user_issues (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      user_id UUID REFERENCES users(id) ON DELETE CASCADE,
      subject VARCHAR(150) NOT NULL,
      category VARCHAR(40) NOT NULL DEFAULT 'other'
        CHECK (category IN ('order','payment','account','technical','other')),
      description TEXT NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'open'
        CHECK (status IN ('open','in_progress','resolved','closed')),
      priority VARCHAR(10) NOT NULL DEFAULT 'normal'
        CHECK (priority IN ('low','normal','high','urgent')),
      admin_reply TEXT,
      replied_by UUID REFERENCES users(id) ON DELETE SET NULL,
      replied_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Create indexes for performance
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_user_issues_user_id ON user_issues(user_id);
    CREATE INDEX IF NOT EXISTS idx_user_issues_status  ON user_issues(status);
  `);

  // Create notifications table
  await client.query(`
    CREATE TABLE IF NOT EXISTS notifications (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      title VARCHAR(100) NOT NULL,
      message TEXT NOT NULL,
      type VARCHAR(20) DEFAULT 'info' CHECK (type IN ('info', 'warning', 'success', 'error')),
      is_active BOOLEAN DEFAULT true,
      dismissible BOOLEAN DEFAULT true,
      audience VARCHAR(30) DEFAULT 'all',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await client.query(`ALTER TABLE notifications ADD COLUMN IF NOT EXISTS audience VARCHAR(30) DEFAULT 'all'`);
  await client.query(`ALTER TABLE notifications ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`);
  // Optional in-app page the notice opens (e.g. /services).
  await client.query(`ALTER TABLE notifications ADD COLUMN IF NOT EXISTS link VARCHAR(200)`);

  // ── Other services (admin-run, shown to everyone) ─────────────────────────
  // Groups of services with an optional price; agents deal with the admin on
  // WhatsApp, so there is no order table (see routes/agent-services.ts).
  await client.query(`
    CREATE TABLE IF NOT EXISTS agent_service_groups (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      name VARCHAR(120) NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS agent_services (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      group_id UUID NOT NULL REFERENCES agent_service_groups(id) ON DELETE CASCADE,
      name VARCHAR(120) NOT NULL,
      price DECIMAL(10,2),
      note TEXT,
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_agent_services_group ON agent_services(group_id)`);
  // First version stored one combined value; split it so group matching works.
  await client.query(`UPDATE notifications SET audience = 'agents,subagents' WHERE audience = 'agents_subagents'`).catch(() => {});

  // Create developer API keys table
  await client.query(`
    CREATE TABLE IF NOT EXISTS developer_api_keys (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      name VARCHAR(100) NOT NULL,
      key_hash VARCHAR(255) NOT NULL UNIQUE,
      key_prefix VARCHAR(12) NOT NULL,
      owner_email VARCHAR(150),
      owner_name VARCHAR(100),
      is_active BOOLEAN DEFAULT true,
      allowed_networks TEXT[] DEFAULT ARRAY['mtn','telecel','at-ishare','at-bigtime'],
      daily_limit INTEGER DEFAULT 500,
      monthly_limit INTEGER DEFAULT 5000,
      requests_today INTEGER DEFAULT 0,
      requests_month INTEGER DEFAULT 0,
      last_used_at TIMESTAMP,
      last_reset_date DATE DEFAULT CURRENT_DATE,
      notes TEXT,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      created_by UUID REFERENCES users(id),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      revoked_at TIMESTAMP
    )
  `);

  // Create indexes for performance
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);
    CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
    CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
    CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);
    CREATE INDEX IF NOT EXISTS idx_wallet_transactions_user_id ON wallet_transactions(user_id);
    CREATE INDEX IF NOT EXISTS idx_wallet_transactions_type ON wallet_transactions(type);
    CREATE INDEX IF NOT EXISTS idx_data_packages_network ON data_packages(network);
    CREATE INDEX IF NOT EXISTS idx_data_packages_is_active ON data_packages(is_active);
    CREATE INDEX IF NOT EXISTS idx_developer_api_keys_prefix ON developer_api_keys(key_prefix);
    CREATE INDEX IF NOT EXISTS idx_developer_api_keys_active ON developer_api_keys(is_active);
  `);

  // ── admin audit log (immutable, append-only) ───────────────────────────────
  await client.query(`
    CREATE TABLE IF NOT EXISTS admin_audit_logs (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      admin_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      action VARCHAR(50) NOT NULL CHECK (action IN ('wallet_credit','wallet_debit','freeze','unfreeze','view_support','maintenance_on','maintenance_off')),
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
  // Revoke UPDATE/DELETE for least-privilege (even admin role can't mutate history) — owner still can, but app never issues them
  await client.query(`REVOKE UPDATE, DELETE ON admin_audit_logs FROM PUBLIC`).catch(() => {});
  await client.query(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS frozen_reason TEXT
  `).catch(() => {});
  await client.query(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS frozen_at TIMESTAMP
  `).catch(() => {});

  // ── developer_api_keys migrations (safe for existing DBs) ──────────────────
  await client.query(`
    ALTER TABLE developer_api_keys ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE SET NULL
  `).catch(() => {});

  // ── Manual result checker stock (WASSCE/BECE, admin-loaded, instant delivery) ──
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
  // ── Bulk pricing tiers (admin-set) ──────────────────────────────────────
  // A tier says "from this quantity upward, this checker costs X each". The
  // buyer submits one order for N checkers, pays the tier price, and receives
  // N serial+PIN pairs — same flow, better unit price.
  await client.query(`
    CREATE TABLE IF NOT EXISTS checker_bulk_offers (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      type VARCHAR(20) NOT NULL CHECK (type IN ('WASSCE','BECE')),
      min_quantity INTEGER NOT NULL CHECK (min_quantity >= 2),
      unit_price DECIMAL(10,2) NOT NULL CHECK (unit_price >= 0),
      is_active BOOLEAN DEFAULT true,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_checker_bulk_offers_type ON checker_bulk_offers(type, min_quantity) WHERE is_active = true`);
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
  await client.query(`CREATE INDEX IF NOT EXISTS idx_checker_pins_pin ON checker_pins(pin)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_checker_sales_user ON checker_sales(user_id, created_at DESC)`);

  // ── Password reset codes (forgot password by SMS) ───────────────────────────
  await client.query(`
    CREATE TABLE IF NOT EXISTS password_reset_codes (
      id BIGSERIAL PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash VARCHAR(64) NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TIMESTAMP NOT NULL,
      used_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_password_reset_codes_user ON password_reset_codes(user_id, created_at DESC)`);

  // ── SMS log: every text attempted (sent / failed / skipped while off) ──────
  await client.query(`
    CREATE TABLE IF NOT EXISTS sms_log (
      id BIGSERIAL PRIMARY KEY,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      phone VARCHAR(20),
      event VARCHAR(40),
      message TEXT,
      provider VARCHAR(20),
      status VARCHAR(10),
      detail TEXT,
      ref VARCHAR(64)
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_sms_log_created ON sms_log(created_at DESC)`);

  // ── Guest checker orders (buy without an account) ─────────────────────────
  // Holds the validated purchase until Paystack confirms, then the delivered
  // serial+PINs so the buyer can retrieve them on any device with just the
  // payment reference. Mirrors the document_payments pattern.
  await client.query(`
    CREATE TABLE IF NOT EXISTS guest_checker_orders (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      reference VARCHAR(100) UNIQUE NOT NULL,
      type VARCHAR(20) NOT NULL CHECK (type IN ('WASSCE','BECE')),
      quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 10),
      phone_number VARCHAR(15) NOT NULL,
      email VARCHAR(150) NOT NULL,
      amount DECIMAL(10,2) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','failed')),
      pins JSONB,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      completed_at TIMESTAMP
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_guest_checker_orders_status ON guest_checker_orders(status, created_at DESC)`);

  // ── Commission held until the data is delivered ───────────────────────────
  // A QR/link sale's commission is known when the customer pays, but it is
  // only paid once the order completes (see utils/pending-commissions.ts).
  await client.query(`
    CREATE TABLE IF NOT EXISTS pending_commissions (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      amount DECIMAL(10,2) NOT NULL,
      description TEXT NOT NULL,
      transaction_id VARCHAR(100) UNIQUE NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS pending_commissions_order_idx ON pending_commissions (order_id)`);

  // ── Guest MTN AFA registrations (register without an account) ────────────
  // Holds the form until Paystack confirms; the registration itself is then a
  // wallet_transactions debit with no user (see routes/afa-guest.ts).
  await client.query(`
    CREATE TABLE IF NOT EXISTS afa_guest_payments (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      reference VARCHAR(100) UNIQUE NOT NULL,
      full_name VARCHAR(120) NOT NULL,
      phone_number VARCHAR(15) NOT NULL,
      town VARCHAR(80) NOT NULL,
      occupation VARCHAR(80) NOT NULL,
      id_type VARCHAR(30) NOT NULL,
      id_number VARCHAR(40) NOT NULL,
      email VARCHAR(150) NOT NULL,
      amount DECIMAL(10,2) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','failed')),
      registration_id UUID,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      completed_at TIMESTAMP
    )
  `);
  // Seed default products (price 0 = admin must set price before selling)
  await client.query(`
    INSERT INTO checker_products (type, name, price, is_active)
    VALUES ('WASSCE','WASSCE Result Checker',0,true), ('BECE','BECE Result Checker',0,true)
    ON CONFLICT (type) DO NOTHING
  `);

  // ── Certificate applications (Business Certificate + Birth Certificate intake) ──
  await client.query(`
    CREATE TABLE IF NOT EXISTS certificate_applications (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      reference VARCHAR(40) UNIQUE NOT NULL,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      type VARCHAR(20) NOT NULL CHECK (type IN ('business','birth')),
      applicant_name VARCHAR(200) NOT NULL,
      contact_phone VARCHAR(20),
      contact_email VARCHAR(150),
      ghana_card VARCHAR(30),
      form_data JSONB NOT NULL DEFAULT '{}',
      attachments JSONB NOT NULL DEFAULT '{}',
      status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','processing','ready','completed','rejected')),
      admin_note TEXT,
      amount_charged DECIMAL(10,2) DEFAULT 0,
      submitted_for VARCHAR(10) DEFAULT 'self',
      reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_cert_apps_user ON certificate_applications(user_id, created_at DESC)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_cert_apps_status ON certificate_applications(status, created_at DESC)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_cert_apps_type ON certificate_applications(type)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_cert_apps_reference ON certificate_applications(reference)`);
  await client.query(`ALTER TABLE certificate_applications ADD COLUMN IF NOT EXISTS amount_charged DECIMAL(10,2) DEFAULT 0`);
  await client.query(`ALTER TABLE certificate_applications ADD COLUMN IF NOT EXISTS submitted_for VARCHAR(10) DEFAULT 'self'`);

  // ── Passport applications (passport intake, mirrors certificates + wallet fee) ──
  await client.query(`
    CREATE TABLE IF NOT EXISTS passport_applications (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      reference VARCHAR(40) UNIQUE NOT NULL,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      applicant_name VARCHAR(200) NOT NULL,
      contact_phone VARCHAR(20),
      contact_email VARCHAR(150),
      ghana_card VARCHAR(30),
      form_data JSONB NOT NULL DEFAULT '{}',
      attachments JSONB NOT NULL DEFAULT '{}',
      status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','processing','ready','completed','rejected')),
      admin_note TEXT,
      amount_charged DECIMAL(10,2) DEFAULT 0,
      submitted_for VARCHAR(10) DEFAULT 'self',
      reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_passport_apps_user ON passport_applications(user_id, created_at DESC)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_passport_apps_status ON passport_applications(status, created_at DESC)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_passport_apps_reference ON passport_applications(reference)`);

  // ── Hot-path composite indexes (each fixes a full-table scan) ──
  await client.query(`CREATE INDEX IF NOT EXISTS idx_wt_order_type ON wallet_transactions(order_id, type)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_wt_type_status ON wallet_transactions(type, status)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_wt_type_created ON wallet_transactions(type, created_at DESC)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_orders_user_status ON orders(user_id, status)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_orders_status_completed ON orders(status, completed_at)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_orders_status_network ON orders(status, network)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_orders_cooldown ON orders(user_id, package_id, phone_number, created_at DESC)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_users_created ON users(created_at DESC)`);

  // ── Fuzzy-search indexes (admin lookup + users search use %q% ILIKE) ──
  // pg_trgm GIN indexes turn leading-wildcard searches from seq scans into
  // index scans. NOTE: the username trigram lives in database.ts next to the
  // username-column migration — CREATE TABLE users has no username column,
  // so building it here would abort fresh boots before migrations run.
  await client.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_users_phone_trgm ON users USING gin (phone gin_trgm_ops)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_users_first_name_trgm ON users USING gin (first_name gin_trgm_ops)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_users_last_name_trgm ON users USING gin (last_name gin_trgm_ops)`);
  // AFA duplicate check scans for registrant phone/ID across all transactions —
  // the partial index narrows it to AFA rows only.
  await client.query(`CREATE INDEX IF NOT EXISTS idx_wt_afa_registrations ON wallet_transactions (created_at DESC) WHERE description LIKE '%AFA registration%'`);
  await client.query(`ALTER TABLE passport_applications ADD COLUMN IF NOT EXISTS submitted_for VARCHAR(10) DEFAULT 'self'`);

  // ── Document payments (card payments for certificate/passport fees) ──────────
  // Holds a validated application until Paystack confirms the charge; the
  // application row is created only once payment succeeds
  // (see routes/document-payments.ts).
  await client.query(`
    CREATE TABLE IF NOT EXISTS document_payments (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      reference VARCHAR(100) UNIQUE NOT NULL,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      kind VARCHAR(20) NOT NULL CHECK (kind IN ('certificate','passport')),
      doc_type VARCHAR(20),
      applicant_name VARCHAR(200),
      contact_phone VARCHAR(20),
      contact_email VARCHAR(150),
      ghana_card VARCHAR(30),
      form_data JSONB NOT NULL DEFAULT '{}',
      attachments JSONB NOT NULL DEFAULT '{}',
      amount DECIMAL(10,2) NOT NULL DEFAULT 0,
      status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','failed')),
      submitted_for VARCHAR(10) DEFAULT 'self',
      application_id UUID,
      application_reference VARCHAR(40),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_doc_payments_ref ON document_payments(reference)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_doc_payments_user ON document_payments(user_id, created_at DESC)`);
  await client.query(`ALTER TABLE document_payments ADD COLUMN IF NOT EXISTS submitted_for VARCHAR(10) DEFAULT 'self'`);

  // ── DB-backed rate limiting (survives restarts, shared across instances) ──
  await client.query(`
    CREATE TABLE IF NOT EXISTS rate_limit_hits (
      key TEXT NOT NULL,
      hit_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_rate_limit_hits_key_time ON rate_limit_hits(key, hit_at)`);
  // Drop yesterday's hits on every boot so abandoned keys never accumulate.
  await client.query(`DELETE FROM rate_limit_hits WHERE hit_at < NOW() - INTERVAL '1 day'`).catch(() => {});

  // ── Blocked phones ────────────────────────────────────────────────────────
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

  // ── Commission payout requests ─────────────────────────────────────────────
  await client.query(`
    CREATE TABLE IF NOT EXISTS commission_payout_requests (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      agent_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      amount DECIMAL(10,2) NOT NULL,
      network VARCHAR(10) NOT NULL,
      phone_number VARCHAR(20) NOT NULL,
      note TEXT,
      status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
      rejection_reason TEXT,
      admin_note TEXT,
      processed_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      resolved_at TIMESTAMP
    )
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_commission_payout_agent ON commission_payout_requests(agent_id, created_at DESC)`);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_commission_payout_status ON commission_payout_requests(status, created_at DESC)`);

  // ── Storefront configs ─────────────────────────────────────────────────────
  // Each agent can customise how their /buy/:username page looks.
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

  // ── MoMo funding requests ──────────────────────────────────────────────────  // Agents submit direct Mobile Money deposit requests.
  // Finance Officers verify and approve/reject them.
  await client.query(`
    CREATE TABLE IF NOT EXISTS momo_funding_requests (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      amount DECIMAL(10,2) NOT NULL,
      network VARCHAR(10) NOT NULL CHECK (network IN ('mtn','telecel','at')),
      transaction_id VARCHAR(100) NOT NULL,
      sender_phone VARCHAR(20),
      note TEXT,
      status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired','unmatched')),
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

  // ── Reconciliation runs (owner financial monitoring) ──────────────────────  // Stores the result of every wallet reconciliation run so the owner can
  // review the history without depending on the developer.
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

  // ── Widen admin_audit_logs.action to include all sensitive operations ─────
  // The original CHECK only covered a small set of actions. We drop and
  // re-create as NOT VALID so existing rows with old values aren't touched.
  try {
    await client.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conrelid = 'admin_audit_logs'::regclass AND contype = 'c'
            AND pg_get_constraintdef(oid) ILIKE '%reconciliation%'
        ) THEN
          ALTER TABLE admin_audit_logs DROP CONSTRAINT IF EXISTS admin_audit_logs_action_check;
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
            )) NOT VALID;
        END IF;
      END $$;
    `);
  } catch (err: any) {
    console.warn("⚠️ Could not widen admin_audit_logs.action CHECK:", err?.message);
  }

  console.log("✅ Production schema created successfully");
}

