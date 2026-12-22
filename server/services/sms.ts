/**
 * Outgoing SMS — Moolre (default) or the legacy SMSNotifyGH gateway.
 *
 *   MOOLRE_SMS_VASKEY      Moolre SMS VAS key (Render secret). Selects Moolre.
 *   SMS_SENDER_ID          Approved sender ID, max 11 characters.
 *   SMS_PROVIDER           Optional override: "moolre" | "smsnotifygh".
 *   MOOLRE_PHONE_FORMAT    "233" (default, 233XXXXXXXXX) or "local" (0XXXXXXXXX).
 *   SMS_API_KEY / SMS_API_URL   legacy SMSNotifyGH settings.
 *
 * Customer texts only go out while platform_settings.sms_enabled is on (the
 * switch on the admin SMS page); admin test messages always go. Every attempt
 * is written to sms_log so delivery problems can be seen, not guessed. Sending
 * never throws — a text must never break an order, payment or approval.
 */
import axios from "axios";
import dotenv from "dotenv";
import { randomUUID } from "crypto";
import { query, isDatabaseAvailable } from "../database";
import { fitSms, smsText, type OrderSendStatus, type SmsEvent } from "./sms-messages";
import { getSecret } from "./provider-keys";

dotenv.config();

export type SmsProvider = "moolre" | "smsnotifygh";

interface SMSResponse {
  success: boolean;
  message: string;
  statusCode?: number | string;
  /** Raw provider reply, for the admin test screen. */
  raw?: unknown;
}

/** Overridable only so tests can point at a local stand-in. */
const MOOLRE_URL = process.env.MOOLRE_API_URL || "https://api.moolre.com/open/sms";
const SETTINGS_CACHE_MS = 30_000;

/** Legacy SMSNotifyGH reply codes. */
const SMSNOTIFY_CODES: Record<number, string> = {
  1000: "SMS sent successfully",
  1002: "SMS sending failed",
  1003: "Insufficient balance",
  1004: "Invalid API key",
  1005: "Invalid phone number",
  1006: "Invalid sender ID",
  1007: "Message scheduled for later delivery",
  1008: "Empty message",
};

class SMSService {
  private settings: { enabled: boolean; at: number } | null = null;

  provider(): SmsProvider | null {
    const forced = process.env.SMS_PROVIDER as SmsProvider | undefined;
    if (forced === "moolre" || forced === "smsnotifygh") return forced;
    if (getSecret("MOOLRE_SMS_VASKEY")) return "moolre";
    if (getSecret("SMS_API_KEY")) return "smsnotifygh";
    return null;
  }

  senderId(): string {
    return (process.env.SMS_SENDER_ID || "").trim();
  }

  private key(provider: SmsProvider): string {
    return provider === "moolre" ? getSecret("MOOLRE_SMS_VASKEY") : getSecret("SMS_API_KEY");
  }

  /** The admin on/off switch for customer texts (cached briefly). */
  async isEnabled(): Promise<boolean> {
    if (this.settings && Date.now() - this.settings.at < SETTINGS_CACHE_MS) return this.settings.enabled;
    let enabled = false;
    try {
      if (isDatabaseAvailable()) {
        const r = await query(`SELECT COALESCE(sms_enabled, false) AS on FROM platform_settings ORDER BY id LIMIT 1`);
        enabled = Boolean(r.rows[0]?.on);
      }
    } catch {
      // Column missing → off until the admin turns it on.
    }
    this.settings = { enabled, at: Date.now() };
    return enabled;
  }

  async setEnabled(enabled: boolean): Promise<void> {
    await query(
      `UPDATE platform_settings SET sms_enabled = $1::BOOLEAN, updated_at = CURRENT_TIMESTAMP
       WHERE id = (SELECT id FROM platform_settings ORDER BY id LIMIT 1)`,
      [enabled],
    );
    this.settings = { enabled, at: Date.now() };
  }

  /** 0241234567 / +233 24 123 4567 → 233241234567 (or 0241234567 for MOOLRE_PHONE_FORMAT=local). */
  formatPhone(phone: string, provider: SmsProvider | null = this.provider()): string {
    let digits = String(phone || "").replace(/\D/g, "");
    if (digits.startsWith("233")) digits = digits.slice(3);
    if (digits.startsWith("0")) digits = digits.slice(1);
    if (provider === "moolre" && process.env.MOOLRE_PHONE_FORMAT === "local") return "0" + digits;
    return "233" + digits;
  }

  /**
   * Send one text. `force` skips the on/off switch (admin tests).
   * Resolves with the outcome; never rejects.
   */
  async send(
    phone: string | null | undefined,
    event: SmsEvent,
    text: string,
    opts: { force?: boolean; redact?: string } = {},
  ): Promise<SMSResponse> {
    const message = fitSms(text);
    const provider = this.provider();
    const ref = randomUUID();
    let result: SMSResponse;

    try {
      if (!phone || String(phone).replace(/\D/g, "").length < 9) {
        result = { success: false, message: "No valid phone number" };
      } else if (!opts.force && !(await this.isEnabled())) {
        // Off: record it so the admin can see what would have gone out.
        await this.log({ phone, event, message, provider, status: "skipped", detail: "SMS switched off", ref });
        return { success: false, message: "SMS is switched off" };
      } else if (!provider || !this.key(provider)) {
        result = { success: false, message: "SMS provider not configured (set MOOLRE_SMS_VASKEY)" };
      } else if (!this.senderId()) {
        result = { success: false, message: "SMS sender ID not configured (set SMS_SENDER_ID)" };
      } else if (provider === "moolre") {
        result = await this.sendMoolre(this.formatPhone(phone, provider), message, ref);
      } else {
        result = await this.sendSmsNotify(this.formatPhone(phone, provider), message);
      }
    } catch (error: any) {
      result = { success: false, message: error?.message || "SMS error" };
    }

    await this.log({
      phone: phone || "",
      event,
      // One-time codes never go into the log admins can read.
      message: opts.redact ? message.split(opts.redact).join("••••••") : message,
      provider,
      status: result.success ? "sent" : "failed",
      detail: result.success ? null : result.message,
      ref,
    });
    if (!result.success) console.warn(`📵 SMS (${event}) to ${phone} not sent: ${result.message}`);
    return result;
  }

  /** Text the phone on a user's account. */
  async sendToUser(userId: string | null | undefined, event: SmsEvent, text: string): Promise<SMSResponse> {
    if (!userId) return { success: false, message: "No user" };
    try {
      const r = await query(`SELECT phone FROM users WHERE id = $1`, [userId]);
      return await this.send(r.rows[0]?.phone, event, text);
    } catch (error: any) {
      return { success: false, message: error?.message || "Couldn't look up the user's phone" };
    }
  }

  private async sendMoolre(recipient: string, message: string, ref: string): Promise<SMSResponse> {
    try {
      const response = await axios.post(
        `${MOOLRE_URL}/send`,
        { type: 1, senderid: this.senderId(), messages: [{ recipient, message, ref }] },
        {
          headers: { "X-API-VASKEY": this.key("moolre"), "Content-Type": "application/json" },
          timeout: 15_000,
        },
      );
      const body = response.data || {};
      if (Number(body.status) === 1) return { success: true, message: "SMS sent", statusCode: body.code, raw: body };
      return { success: false, message: moolreError(body), statusCode: body.code, raw: body };
    } catch (error: any) {
      const body = error?.response?.data;
      return {
        success: false,
        message: body ? moolreError(body) : error?.message || "Moolre unreachable",
        statusCode: body?.code ?? error?.response?.status,
        raw: body,
      };
    }
  }

  private async sendSmsNotify(to: string, msg: string): Promise<SMSResponse> {
    try {
      const response = await axios.post(
        process.env.SMS_API_URL || "https://sms.smsnotifygh.com/smsapi",
        { key: this.key("smsnotifygh"), to, msg, sender_id: this.senderId() },
        { headers: { "Content-Type": "application/json" }, timeout: 10_000 },
      );
      const code = Number(response.data);
      return {
        success: code === 1000,
        message: SMSNOTIFY_CODES[code] || `Unknown response code: ${response.data}`,
        statusCode: code,
        raw: response.data,
      };
    } catch (error: any) {
      return { success: false, message: error?.response?.data || error?.message || "SMS service error" };
    }
  }

  async checkBalance(): Promise<{ success: boolean; balance?: number; message: string }> {
    const provider = this.provider();
    if (!provider || !this.key(provider)) return { success: false, message: "SMS provider not configured" };
    try {
      if (provider === "moolre") {
        const response = await axios.post(
          `${MOOLRE_URL}/status`,
          { type: 2 },
          { headers: { "X-API-VASKEY": this.key("moolre"), "Content-Type": "application/json" }, timeout: 10_000 },
        );
        const balance = Number(response.data?.data?.balance);
        return Number.isFinite(balance)
          ? { success: true, balance, message: "Balance retrieved successfully" }
          : { success: false, message: moolreError(response.data) };
      }
      const response = await axios.post(
        "https://sms.smsnotifygh.com/smsapi/balance",
        { key: this.key("smsnotifygh") },
        { headers: { "Content-Type": "application/json" }, timeout: 10_000 },
      );
      const balance = parseFloat(response.data);
      return Number.isNaN(balance)
        ? { success: false, message: "Invalid balance response" }
        : { success: true, balance, message: "Balance retrieved successfully" };
    } catch (error: any) {
      const body = error?.response?.data;
      return { success: false, message: body ? moolreError(body) : "Failed to check SMS balance" };
    }
  }

  private async log(entry: {
    phone: string;
    event: SmsEvent;
    message: string;
    provider: SmsProvider | null;
    status: "sent" | "failed" | "skipped";
    detail: string | null;
    ref: string;
  }): Promise<void> {
    try {
      if (!isDatabaseAvailable()) return;
      const { ensureTable, SMS_LOG_DDL } = await import("../utils/ensure-table");
      await ensureTable("sms_log", SMS_LOG_DDL);
      await query(
        `INSERT INTO sms_log (phone, event, message, provider, status, detail, ref)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [entry.phone, entry.event, entry.message, entry.provider, entry.status, entry.detail?.slice(0, 500) ?? null, entry.ref],
      );
    } catch (error: any) {
      // Logging must never break sending — but say so, or delivery problems go unseen.
      console.warn(`⚠️ SMS log write failed: ${error?.message || error}`);
    }
  }

  // ── Existing call sites ─────────────────────────────────────────────────────
  async sendOrderConfirmation(
    phoneNumber: string,
    order: { network: string; package: string; amount: number; recipient: string; status?: OrderSendStatus },
  ): Promise<SMSResponse> {
    return this.send(
      phoneNumber,
      "order_placed",
      smsText.orderPlaced({ pkg: order.package, recipient: order.recipient, amount: order.amount, status: order.status }),
    );
  }

  async sendWalletTopUpConfirmation(phoneNumber: string, amount: number, newBalance: number): Promise<SMSResponse> {
    return this.send(phoneNumber, "wallet_topup", smsText.walletTopUp({ amount, balance: newBalance }));
  }
}

/** Moolre error codes → something an admin can act on. */
function moolreError(body: any): string {
  const code = body?.code;
  if (code === "AIN01") return "Moolre rejected the key (AIN01). Check MOOLRE_SMS_VASKEY.";
  if (code === "ASMS07") return "Sender ID not approved on Moolre (ASMS07). Check SMS_SENDER_ID.";
  return `${body?.message || "Moolre error"}${code ? ` (${code})` : ""}`;
}

export const smsService = new SMSService();
export default smsService;
