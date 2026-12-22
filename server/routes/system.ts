import { RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { query, isDatabaseAvailable } from "../database";
import {
  getMaintenanceState,
  setMaintenanceCache,
  DEFAULT_MAINTENANCE_MESSAGE,
} from "../services/maintenance";
import { checkRateLimitDb } from "../utils/rate-limiter";

export const getSystemConfig: RequestHandler = async (req, res) => {
  const defaultConfig = {
    siteName: "Just Ask Data",
    companyName: "JEHUCAL E-Business Centre",
    adminPhone: "",
    adminEmail: "",
    adminMoMoNumber: "",
    adminMoMoName: "Just Ask Data",
    // Per-network payment numbers
    mtnMomoNumber: "",
    mtnMomoName: "",
    telecelMomoNumber: "",
    telecelMomoName: "",
    atMomoNumber: "",
    atMomoName: "",
    // Contact details
    whatsappNumber: "",
    supportEmail: "",
    sundayPricingEnabled: true,
    sundayDiscountPercentage: 15,
    sundayStartTime: "00:00",
    sundayEndTime: "23:59",
    defaultDeliveryTime: 60,
    orderCooldownPeriod: 5,
    autoCompletionEnabled: true,
    smsApiKey: "",
    smsApiKeySet: false,
    smsSenderId: "JEHUCAL",
    smsEnabled: false,
    smsBalance: 0,
    maxLoginAttempts: 5,
    sessionTimeout: 24,
    passwordMinLength: 6,
    autoBackupEnabled: true,
    backupFrequency: "daily",
    emailNotifications: true,
    smsNotifications: true,
    adminAlerts: true,
    mtnProvider: "bisdel-gh" as "bisdel-gh" | "databosshub",
    afaCustomerPrice: 20,
    afaAgentPrice: 15,
    lastUpdated: new Date().toISOString(),
  };

  try {
    // Try to get config from database
    if (isDatabaseAvailable()) {
      // First try with all columns, fall back to basic columns if new ones don't exist
      try {
        const result = await query(
          `SELECT 
            site_name as "siteName",
            COALESCE(company_name, site_name) as "companyName",
            COALESCE(admin_phone, admin_momo_number) as "adminPhone",
            admin_email as "adminEmail",
            COALESCE(admin_momo_number, '') as "adminMoMoNumber",
            COALESCE(admin_momo_name, 'Just Ask Data') as "adminMoMoName",
            COALESCE(mtn_momo_number, '') as "mtnMomoNumber",
            COALESCE(mtn_momo_name, '') as "mtnMomoName",
            COALESCE(telecel_momo_number, '') as "telecelMomoNumber",
            COALESCE(telecel_momo_name, '') as "telecelMomoName",
            COALESCE(at_momo_number, '') as "atMomoNumber",
            COALESCE(at_momo_name, '') as "atMomoName",
            COALESCE(whatsapp_number, '') as "whatsappNumber",
            COALESCE(support_email, '') as "supportEmail",
            sms_api_key as "smsApiKey",
            COALESCE(sms_sender_id, 'JEHUCAL') as "smsSenderId",
            sms_balance as "smsBalance",
            COALESCE(sms_enabled, false) as "smsEnabled",
            sunday_pricing_enabled as "sundayPricingEnabled",
            COALESCE(sunday_discount_percentage, 15) as "sundayDiscountPercentage",
            COALESCE(sunday_start_time, '00:00') as "sundayStartTime",
            COALESCE(sunday_end_time, '23:59') as "sundayEndTime",
            order_cooldown_minutes as "orderCooldownPeriod",
            auto_complete_hours as "autoCompleteHours",
            COALESCE(auto_completion_enabled, true) as "autoCompletionEnabled",
            COALESCE(default_delivery_time, 60) as "defaultDeliveryTime",
            COALESCE(max_login_attempts, 5) as "maxLoginAttempts",
            COALESCE(session_timeout, 24) as "sessionTimeout",
            COALESCE(password_min_length, 6) as "passwordMinLength",
            COALESCE(auto_backup_enabled, true) as "autoBackupEnabled",
            COALESCE(backup_frequency, 'daily') as "backupFrequency",
            COALESCE(email_notifications, true) as "emailNotifications",
            COALESCE(sms_notifications, true) as "smsNotifications",
            COALESCE(admin_alerts, true) as "adminAlerts",
            COALESCE(mtn_provider, 'bisdel-gh') as "mtnProvider",
            COALESCE(birth_certificate_fee, 0) as "birthCertificateFee",
            COALESCE(business_certificate_fee, 0) as "businessCertificateFee",
            COALESCE(passport_fee, 0) as "passportFee",
            COALESCE(afa_customer_price, 20) as "afaCustomerPrice",
            COALESCE(afa_agent_price, 15) as "afaAgentPrice",
            COALESCE(birth_certificate_guest_fee, 0) as "birthCertificateGuestFee",
            COALESCE(business_certificate_guest_fee, 0) as "businessCertificateGuestFee",
            COALESCE(passport_guest_fee, 0) as "passportGuestFee",
            updated_at as "lastUpdated"
          FROM platform_settings 
          ORDER BY id 
          LIMIT 1`
        );

        if (result.rows && result.rows.length > 0) {
          const config = result.rows[0];
          // Secret hygiene: the SMS key value NEVER leaves the server.
          // Clients get a boolean; rotation happens by submitting a new key
          // (empty/missing on PUT means "keep existing").
          const { smsApiKey: _secret, ...safeConfig } = config as any;
          // Convert numeric strings to numbers and merge with defaults
          const mergedConfig = {
            ...defaultConfig,
            ...safeConfig,
            smsApiKey: "",
            smsApiKeySet: Boolean((config as any).smsApiKey),
            sundayDiscountPercentage: Number(config.sundayDiscountPercentage) || 15,
            orderCooldownPeriod: Number(config.orderCooldownPeriod) || 5,
            autoCompleteHours: Number(config.autoCompleteHours) || 1,
            defaultDeliveryTime: Number(config.defaultDeliveryTime) || 60,
            maxLoginAttempts: Number(config.maxLoginAttempts) || 5,
            sessionTimeout: Number(config.sessionTimeout) || 24,
            passwordMinLength: Number(config.passwordMinLength) || 6,
            smsBalance: Number(config.smsBalance) || 0,
            birthCertificateFee: Number(config.birthCertificateFee) || 0,
            businessCertificateFee: Number(config.businessCertificateFee) || 0,
            passportFee: Number(config.passportFee) || 0,
            afaCustomerPrice: Number(config.afaCustomerPrice) || 20,
            afaAgentPrice: Number(config.afaAgentPrice) || 15,
            birthCertificateGuestFee: Number(config.birthCertificateGuestFee) || 0,
            businessCertificateGuestFee: Number(config.businessCertificateGuestFee) || 0,
            passportGuestFee: Number(config.passportGuestFee) || 0,
          };
          
          return res.json({
            success: true,
            data: mergedConfig,
            message: "System config retrieved successfully",
          });
        }
      } catch (dbError: any) {
        // If column doesn't exist, try with basic columns only
        if (dbError.code === '42703') { // Column does not exist error
          console.log("Some columns don't exist yet, trying basic query...");
          const basicResult = await query(
            `SELECT 
              site_name as "siteName",
              admin_momo_number as "adminMoMoNumber",
              sms_api_key as "smsApiKey",
              sms_balance as "smsBalance",
              sunday_pricing_enabled as "sundayPricingEnabled",
              order_cooldown_minutes as "orderCooldownPeriod",
              auto_complete_hours as "autoCompleteHours"
            FROM platform_settings 
            ORDER BY id 
            LIMIT 1`
          );

          if (basicResult.rows && basicResult.rows.length > 0) {
            const basicConfig = basicResult.rows[0];
            const mergedConfig = {
              ...defaultConfig,
              siteName: basicConfig.siteName || defaultConfig.siteName,
              adminMoMoNumber: basicConfig.adminMoMoNumber || defaultConfig.adminMoMoNumber,
              smsApiKey: "",
              smsApiKeySet: Boolean(basicConfig.smsApiKey),
              smsBalance: Number(basicConfig.smsBalance) || 0,
              sundayPricingEnabled: basicConfig.sundayPricingEnabled ?? true,
              orderCooldownPeriod: Number(basicConfig.orderCooldownPeriod) || 5,
              autoCompleteHours: Number(basicConfig.autoCompleteHours) || 1,
            };

            return res.json({
              success: true,
              data: mergedConfig,
              message: "System config retrieved (partial)",
            });
          }
        } else {
          throw dbError;
        }
      }
    }

    // Return default config if no database or no records
    res.json({
      success: true,
      data: defaultConfig,
      message: "System config retrieved (defaults)",
    });
  } catch (error) {
    console.error("Error getting system config:", error);
    // Return defaults even on error
    res.json({
      success: true,
      data: defaultConfig,
      message: "System config retrieved (defaults due to error)",
    });
  }
};

export const updateSystemConfig: RequestHandler = async (req, res) => {
  // Admin only: this writes site-wide settings including document fees.
  // (GET stays public — the wizards need the fees to show the exact charge.)
  const auth = req.headers.authorization;
  const token = auth?.startsWith("Bearer ") ? auth.slice(7) : undefined;
  if (!token) return res.status(401).json({ success: false, error: "Authentication required" });
  if (!process.env.JWT_SECRET) return res.status(500).json({ success: false, error: "Server misconfiguration" });
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;
    const adminId = decoded.userId ?? decoded.id;
    if (!adminId) return res.status(401).json({ success: false, error: "Invalid token" });
    const adminRow = await query("SELECT role, is_active FROM users WHERE id = $1", [adminId]);
    if (adminRow.rows.length === 0 || adminRow.rows[0].role !== "admin") {
      return res.status(403).json({ success: false, error: "Admin access required" });
    }
    if (adminRow.rows[0].is_active === false) {
      return res.status(403).json({ success: false, error: "Admin account frozen" });
    }
  } catch {
    return res.status(401).json({ success: false, error: "Invalid or expired token" });
  }

  try {
    const configData = req.body;
    console.log("📝 Updating system config:", JSON.stringify(configData, null, 2));
    // Secret hygiene: an empty/missing smsApiKey on PUT means "keep the
    // stored key" (the GET never returns the value, so round-trips are blank).
    // Only a non-empty value overwrites.
    // AFA prices must be above 0 (guests pay by card); anything else is ignored.
    const afaPrice = (value: unknown) => {
      const n = Number(value);
      return value !== undefined && value !== null && value !== "" && Number.isFinite(n) && n > 0 ? n : null;
    };
    // Guest fees: 0 or more (0 = guests pay the normal fee); anything else is ignored.
    const guestFee = (value: unknown) => {
      const n = Number(value);
      return value !== undefined && value !== null && value !== "" && Number.isFinite(n) && n >= 0 ? n : null;
    };
    const smsApiKeyUpdate =
      typeof configData?.smsApiKey === "string" && configData.smsApiKey.trim()
        ? configData.smsApiKey.trim()
        : null;

    if (isDatabaseAvailable()) {
      // Check if a settings row exists
      const existingResult = await query(
        "SELECT id FROM platform_settings ORDER BY id LIMIT 1"
      );

      if (existingResult.rows && existingResult.rows.length > 0) {
        const settingsId = existingResult.rows[0].id;
        
        // Try updating with all columns first
        try {
          await query(
            `UPDATE platform_settings SET
              site_name = COALESCE($1, site_name),
              company_name = COALESCE($2, company_name),
              admin_phone = COALESCE($3, admin_phone),
              admin_email = COALESCE($4, admin_email),
              admin_momo_number = COALESCE($5, admin_momo_number),
              admin_momo_name = COALESCE($6, admin_momo_name),
              mtn_momo_number = COALESCE($35, mtn_momo_number),
              mtn_momo_name = COALESCE($36, mtn_momo_name),
              telecel_momo_number = COALESCE($37, telecel_momo_number),
              telecel_momo_name = COALESCE($38, telecel_momo_name),
              at_momo_number = COALESCE($39, at_momo_number),
              at_momo_name = COALESCE($40, at_momo_name),
              whatsapp_number = COALESCE($41, whatsapp_number),
              support_email = COALESCE($42, support_email),
              sms_api_key = COALESCE($7, sms_api_key),
              sms_sender_id = COALESCE($8, sms_sender_id),
              sms_enabled = COALESCE($9, sms_enabled),
              sunday_pricing_enabled = COALESCE($10, sunday_pricing_enabled),
              sunday_discount_percentage = COALESCE($11, sunday_discount_percentage),
              sunday_start_time = COALESCE($12, sunday_start_time),
              sunday_end_time = COALESCE($13, sunday_end_time),
              order_cooldown_minutes = COALESCE($14, order_cooldown_minutes),
              auto_completion_enabled = COALESCE($15, auto_completion_enabled),
              default_delivery_time = COALESCE($16, default_delivery_time),
              max_login_attempts = COALESCE($17, max_login_attempts),
              session_timeout = COALESCE($18, session_timeout),
              password_min_length = COALESCE($19, password_min_length),
              auto_backup_enabled = COALESCE($20, auto_backup_enabled),
              backup_frequency = COALESCE($21, backup_frequency),
              email_notifications = COALESCE($22, email_notifications),
              sms_notifications = COALESCE($23, sms_notifications),
              admin_alerts = COALESCE($24, admin_alerts),
              mtn_provider = COALESCE($25, mtn_provider),
              birth_certificate_fee = COALESCE($26, birth_certificate_fee),
              business_certificate_fee = COALESCE($27, business_certificate_fee),
              passport_fee = COALESCE($28, passport_fee),
              afa_customer_price = COALESCE($29, afa_customer_price),
              afa_agent_price = COALESCE($30, afa_agent_price),
              birth_certificate_guest_fee = COALESCE($32, birth_certificate_guest_fee),
              business_certificate_guest_fee = COALESCE($33, business_certificate_guest_fee),
              passport_guest_fee = COALESCE($34, passport_guest_fee),
              updated_at = CURRENT_TIMESTAMP
            WHERE id = $31`,
            [
              configData.siteName,
              configData.companyName,
              configData.adminPhone,
              configData.adminEmail,
              configData.adminMoMoNumber,
              configData.adminMoMoName,
              smsApiKeyUpdate,
              configData.smsSenderId,
              configData.smsEnabled,
              configData.sundayPricingEnabled,
              configData.sundayDiscountPercentage,
              configData.sundayStartTime,
              configData.sundayEndTime,
              configData.orderCooldownPeriod,
              configData.autoCompletionEnabled,
              configData.defaultDeliveryTime,
              configData.maxLoginAttempts,
              configData.sessionTimeout,
              configData.passwordMinLength,
              configData.autoBackupEnabled,
              configData.backupFrequency,
              configData.emailNotifications,
              configData.smsNotifications,
              configData.adminAlerts,
              configData.mtnProvider,
              configData.birthCertificateFee,
              configData.businessCertificateFee,
              configData.passportFee,
              afaPrice(configData.afaCustomerPrice),
              afaPrice(configData.afaAgentPrice),
              settingsId,
              guestFee(configData.birthCertificateGuestFee),
              guestFee(configData.businessCertificateGuestFee),
              guestFee(configData.passportGuestFee),
            ]
          );
          console.log("✅ System config updated in database (all columns)");
        } catch (updateError: any) {
          // If some columns don't exist, update only basic columns
          if (updateError.code === '42703') {
            console.log("Some columns don't exist, updating basic columns only...");
            await query(
              `UPDATE platform_settings SET
                site_name = COALESCE($1, site_name),
                admin_momo_number = COALESCE($2, admin_momo_number),
                sms_api_key = COALESCE($3, sms_api_key),
                sunday_pricing_enabled = COALESCE($4, sunday_pricing_enabled),
                order_cooldown_minutes = COALESCE($5, order_cooldown_minutes),
                updated_at = CURRENT_TIMESTAMP
              WHERE id = $6`,
              [
                configData.siteName,
                configData.adminMoMoNumber,
                smsApiKeyUpdate,
                configData.sundayPricingEnabled,
                configData.orderCooldownPeriod,
                settingsId,
              ]
            );
            console.log("✅ System config updated in database (basic columns only)");
          } else {
            throw updateError;
          }
        }
      } else {
        // Insert new row - try with all columns first
        try {
          await query(
            `INSERT INTO platform_settings (
              site_name, company_name, admin_phone, admin_email,
              admin_momo_number, admin_momo_name, sms_api_key, sms_sender_id,
              sms_enabled, sunday_pricing_enabled, sunday_discount_percentage,
              sunday_start_time, sunday_end_time, order_cooldown_minutes,
              auto_completion_enabled, default_delivery_time, max_login_attempts,
              session_timeout, password_min_length, auto_backup_enabled,
              backup_frequency, email_notifications, sms_notifications, admin_alerts,
              birth_certificate_fee, business_certificate_fee, passport_fee
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27)`,
            [
              configData.siteName || "JEHUCAL E-Business Centre",
              configData.companyName || "JEHUCAL E-Business Centre",
              configData.adminPhone || "0200000000",
              configData.adminEmail || "admin@jehucal.com",
              configData.adminMoMoNumber || "0200000000",
              configData.adminMoMoName || "JEHUCAL E-Business Centre",
              smsApiKeyUpdate || "",
              configData.smsSenderId || "JEHUCAL",
              configData.smsEnabled || false,
              configData.sundayPricingEnabled ?? true,
              configData.sundayDiscountPercentage || 15,
              configData.sundayStartTime || "00:00",
              configData.sundayEndTime || "23:59",
              configData.orderCooldownPeriod || 5,
              configData.autoCompletionEnabled ?? true,
              configData.defaultDeliveryTime || 60,
              configData.maxLoginAttempts || 5,
              configData.sessionTimeout || 24,
              configData.passwordMinLength || 6,
              configData.autoBackupEnabled ?? true,
              configData.backupFrequency || "daily",
              configData.emailNotifications ?? true,
              configData.smsNotifications ?? true,
              configData.adminAlerts ?? true,
              configData.birthCertificateFee || 0,
              configData.businessCertificateFee || 0,
              configData.passportFee || 0,
            ]
          );
          console.log("✅ System config inserted into database");
        } catch (insertError: any) {
          // If some columns don't exist, insert basic columns only
          if (insertError.code === '42703') {
            console.log("Some columns don't exist, inserting basic columns only...");
            await query(
              `INSERT INTO platform_settings (
                site_name, admin_momo_number, sms_api_key, sunday_pricing_enabled, order_cooldown_minutes
              ) VALUES ($1, $2, $3, $4, $5)`,
              [
                configData.siteName || "JEHUCAL E-Business Centre",
                configData.adminMoMoNumber || "0200000000",
                configData.smsApiKey || "",
                configData.sundayPricingEnabled ?? true,
                configData.orderCooldownPeriod || 5,
              ]
            );
            console.log("✅ System config inserted into database (basic columns only)");
          } else {
            throw insertError;
          }
        }
      }
    }

    res.json({
      success: true,
      data: configData,
      message: "System config updated successfully",
    });
  } catch (error) {
    console.error("Error updating system config:", error);
    res.status(500).json({
      success: false,
      error: "Failed to update system config",
    });
  }
};

// Public endpoint for fetching payment settings (MoMo number/name for manual topup)
export const getPublicPaymentSettings: RequestHandler = async (req, res) => {
  const defaultSettings = {
    siteName: "Just Ask Data",
    companyName: "JEHUCAL E-Business Centre",
    adminMoMoNumber: "0200000000",
    adminMoMoName: "JEHUCAL E-Business Centre",
    platformFeePercentage: 0.02,
  };

  try {
    if (isDatabaseAvailable()) {
      try {
        // Try with all columns first
        const result = await query(
          `SELECT 
            site_name as "siteName",
            COALESCE(company_name, site_name) as "companyName",
            admin_momo_number as "adminMoMoNumber",
            admin_momo_name as "adminMoMoName"
          FROM platform_settings 
          ORDER BY id 
          LIMIT 1`
        );

        if (result.rows && result.rows.length > 0) {
          const settings = result.rows[0];
          const { PLATFORM_FEE_PERCENTAGE } = await import("../utils/wallet");
          return res.json({
            success: true,
            data: {
              siteName: settings.siteName || defaultSettings.siteName,
              companyName: settings.companyName || settings.siteName || defaultSettings.companyName,
              adminMoMoNumber: settings.adminMoMoNumber || defaultSettings.adminMoMoNumber,
              adminMoMoName: settings.adminMoMoName || settings.companyName || settings.siteName || defaultSettings.adminMoMoName,
              platformFeePercentage: PLATFORM_FEE_PERCENTAGE,
            },
            message: "Payment settings retrieved successfully",
          });
        }
      } catch (dbError: any) {
        // If some columns don't exist, try basic query
        if (dbError.code === '42703') {
          const basicResult = await query(
            `SELECT 
              site_name as "siteName",
              admin_momo_number as "adminMoMoNumber"
            FROM platform_settings 
            ORDER BY id 
            LIMIT 1`
          );

          if (basicResult.rows && basicResult.rows.length > 0) {
            const settings = basicResult.rows[0];
            const { PLATFORM_FEE_PERCENTAGE } = await import("../utils/wallet");
            return res.json({
              success: true,
              data: {
                siteName: settings.siteName || defaultSettings.siteName,
                companyName: settings.siteName || defaultSettings.companyName,
                adminMoMoNumber: settings.adminMoMoNumber || defaultSettings.adminMoMoNumber,
                adminMoMoName: settings.siteName || defaultSettings.adminMoMoName,
                platformFeePercentage: PLATFORM_FEE_PERCENTAGE,
              },
              message: "Payment settings retrieved (partial)",
            });
          }
        } else {
          throw dbError;
        }
      }
    }

    // Return default settings if no database or no records
    res.json({
      success: true,
      data: defaultSettings,
      message: "Payment settings retrieved (defaults)",
    });
  } catch (error) {
    console.error("Error getting payment settings:", error);
    // Return defaults even on error
    res.json({
      success: true,
      data: defaultSettings,
      message: "Payment settings retrieved (defaults due to error)",
    });
  }
};

// ── Maintenance Mode (site-wide kill switch) ────────────────────────────────
// GET /api/system/status — public: powers the maintenance screen in the SPA
export const getMaintenanceStatus: RequestHandler = async (_req, res) => {
  const state = await getMaintenanceState();
  res.json({
    success: true,
    data: { maintenance: state.enabled, message: state.message, updatedAt: state.updatedAt },
  });
};

const MaintenanceToggleSchema = z.object({
  enabled: z.boolean(),
  message: z.string().max(500).optional(),
  reason: z.string().min(10, "Reason must be at least 10 characters").max(500),
});

// POST /api/admin/maintenance-mode { enabled, message?, reason } — admin only
export const setMaintenanceMode: RequestHandler = async (req, res) => {
  // Admin auth (same pattern as index.ts requireAdminRoute)
  const auth = req.headers.authorization;
  const token = auth?.startsWith("Bearer ") ? auth.slice(7) : undefined;
  if (!token) return res.status(401).json({ success: false, error: "Authentication required" });
  if (!process.env.JWT_SECRET) return res.status(500).json({ success: false, error: "Server misconfiguration" });
  let adminId: string;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;
    adminId = decoded.userId ?? decoded.id;
    if (!adminId) throw new Error("missing subject");
  } catch {
    return res.status(401).json({ success: false, error: "Invalid or expired token" });
  }

  try {
    const adminRow = await query("SELECT role, is_active FROM users WHERE id = $1", [adminId]);
    if (adminRow.rows.length === 0 || adminRow.rows[0].role !== "admin") {
      return res.status(403).json({ success: false, error: "Admin access required" });
    }
    if (adminRow.rows[0].is_active === false) {
      return res.status(403).json({ success: false, error: "Admin account frozen" });
    }

    // Rate limit: 5 toggles/min per admin
    const rl = await checkRateLimitDb(`maintenance_toggle:${adminId}`, 5, 60_000);
    if (!rl.allowed) return res.status(429).json({ success: false, error: "Too many toggles, slow down" });

    const parsed = MaintenanceToggleSchema.safeParse(req.body);
    if (!parsed.success) {
      const msg = (parsed.error as any).errors?.[0]?.message || "Invalid input";
      return res.status(400).json({ success: false, error: msg });
    }

    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database not available" });
    }

    const { enabled } = parsed.data;
    const message = (parsed.data.message || DEFAULT_MAINTENANCE_MESSAGE).slice(0, 500);

    const existing = await query("SELECT id FROM platform_settings ORDER BY id LIMIT 1");
    if (existing.rows.length > 0) {
      await query(
        `UPDATE platform_settings
         SET maintenance_mode = $1, maintenance_message = $2, updated_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [enabled, message, existing.rows[0].id],
      );
    } else {
      await query(
        `INSERT INTO platform_settings (maintenance_mode, maintenance_message) VALUES ($1, $2)`,
        [enabled, message],
      );
    }
    // Instant effect on this instance (other instances catch up via the 5s TTL)
    setMaintenanceCache(enabled, message);

    // Audit trail
    try {
      const fwd = String(req.headers["x-forwarded-for"] || "");
      const ip = (fwd.split(",")[0].trim() || (req as any).ip || req.socket?.remoteAddress || "").slice(0, 45);
      await query(
        `INSERT INTO admin_audit_logs (admin_id, action, target_user_id, amount, reason_code, note, ip_address, user_agent)
         VALUES ($1, $2, NULL, NULL, NULL, $3, $4, $5)`,
        [
          adminId,
          enabled ? "maintenance_on" : "maintenance_off",
          `reason=${parsed.data.reason.slice(0, 200)} | message=${message.slice(0, 200)}`,
          ip || null,
          String(req.headers["user-agent"] || "").slice(0, 500),
        ],
      );
    } catch (auditErr: any) {
      console.log("⚠️ Maintenance audit write skipped:", auditErr.message);
    }

    console.log(enabled ? "🛑 Maintenance mode enabled" : "✅ Maintenance mode disabled");
    return res.json({
      success: true,
      data: { maintenance: enabled, message },
      message: enabled ? "Site is now in maintenance mode" : "Site is back online",
    });
  } catch (error: any) {
    console.error("Error setting maintenance mode:", error);
    return res.status(500).json({ success: false, error: "Failed to update maintenance mode" });
  }
};
