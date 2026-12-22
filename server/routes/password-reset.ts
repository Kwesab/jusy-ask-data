/**
 * Forgot password → reset by SMS code.
 *
 *   POST /api/auth/password-reset/request  { phone }
 *   POST /api/auth/password-reset/confirm  { phone, code, newPassword }
 *
 * Safety:
 * - The reply to /request is the same whether or not the number has an
 *   account, so the form can't be used to find out who is registered.
 * - Codes are 6 random digits, valid for 10 minutes, single use, stored only
 *   as an HMAC; a new request replaces the old code.
 * - 5 wrong guesses kill a code; requests and guesses are rate-limited per
 *   number and per IP.
 * - Admin accounts can't be reset by SMS (a SIM swap must not hand over the
 *   admin panel) — they get the same generic reply.
 * - A successful reset signs the account out everywhere and texts the owner.
 * - The code is sent even while customer texts are switched off (it is the
 *   only way to get it), and is masked in the SMS log.
 */
import { Request, Response } from "express";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { query, isDatabaseAvailable } from "../database";
import { checkRateLimitDb } from "../utils/rate-limiter";
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR } from "../../shared/password";
import { phoneNumberProblem } from "../../shared/phone";
import { getPhoneVariants, normalizePhoneInput } from "./auth";
import { PASSWORD_RESET_CODES_DDL, ensureTable } from "../utils/ensure-table";

export const RESET_CODE_MINUTES = 10;
const MAX_GUESSES = 5;
const GENERIC_SENT =
  "If that number has an account, we've sent it a 6-digit code. It can take a minute to arrive.";
const BAD_CODE = "That code is wrong or has expired. Check the text, or ask for a new code.";

function hashCode(userId: string, code: string): string {
  const secret = process.env.JWT_SECRET || "password-reset";
  return crypto.createHmac("sha256", secret).update(`${userId}:${code}`).digest("hex");
}

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

async function findAccount(phone: string) {
  const r = await query(
    `SELECT id, phone, role FROM users WHERE phone = ANY($1::text[]) LIMIT 1`,
    [getPhoneVariants(phone)],
  );
  return r.rows[0] ?? null;
}

export async function requestPasswordReset(req: Request, res: Response) {
  try {
    const problem = phoneNumberProblem(String(req.body?.phone ?? ""));
    if (problem) return res.status(400).json({ success: false, error: problem });
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Please try again in a moment." });
    }
    const phone = normalizePhoneInput(String(req.body.phone));

    const smsService = (await import("../services/sms")).default;
    if (!smsService.provider() || !smsService.senderId()) {
      return res.status(503).json({
        success: false,
        error: "Resetting by text isn't available right now. Please contact support on WhatsApp.",
      });
    }

    // Limits are checked before looking the number up, so they say nothing
    // about whether it is registered.
    const perMinute = await checkRateLimitDb(`pwreset_min:${phone}`, 1, 60_000);
    if (!perMinute.allowed) {
      return res.status(429).json({ success: false, error: "Please wait a minute before asking for another code." });
    }
    const perHour = await checkRateLimitDb(`pwreset:${phone}`, 4, 60 * 60_000);
    const perIp = await checkRateLimitDb(`pwreset_ip:${req.ip}`, 20, 60 * 60_000);
    if (!perHour.allowed || !perIp.allowed) {
      return res.status(429).json({ success: false, error: "Too many codes requested. Please try again in an hour." });
    }

    const user = await findAccount(phone);
    if (user && user.role !== "admin") {
      await ensureTable("password_reset_codes", PASSWORD_RESET_CODES_DDL);
      const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
      await query(`DELETE FROM password_reset_codes WHERE user_id = $1`, [user.id]);
      await query(
        `INSERT INTO password_reset_codes (user_id, code_hash, expires_at)
         VALUES ($1, $2, NOW() + ($3 || ' minutes')::interval)`,
        [user.id, hashCode(user.id, code), String(RESET_CODE_MINUTES)],
      );
      const { smsText } = await import("../services/sms-messages");
      const sent = await smsService.send(
        user.phone,
        "password_reset",
        smsText.passwordResetCode({ code, minutes: RESET_CODE_MINUTES }),
        { force: true, redact: code },
      );
      if (!sent.success) console.error(`⚠️ Password reset code for user ${user.id} not sent: ${sent.message}`);
    }

    return res.json({ success: true, message: GENERIC_SENT, expiresInMinutes: RESET_CODE_MINUTES });
  } catch (error) {
    console.error("Password reset request failed:", error);
    return res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  }
}

export async function confirmPasswordReset(req: Request, res: Response) {
  try {
    const { phone: rawPhone, code: rawCode, newPassword } = req.body ?? {};
    const phoneProblem = phoneNumberProblem(String(rawPhone ?? ""));
    if (phoneProblem) return res.status(400).json({ success: false, error: phoneProblem });
    const code = String(rawCode ?? "").replace(/\D/g, "");
    if (code.length !== 6) {
      return res.status(400).json({ success: false, error: "Enter the 6-digit code from the text." });
    }
    if (typeof newPassword !== "string" || newPassword.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({ success: false, error: PASSWORD_LENGTH_ERROR });
    }
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Please try again in a moment." });
    }
    const phone = normalizePhoneInput(String(rawPhone));

    const guesses = await checkRateLimitDb(`pwreset_confirm:${phone}`, 10, 60 * 60_000);
    if (!guesses.allowed) {
      return res.status(429).json({ success: false, error: "Too many tries. Please wait an hour and ask for a new code." });
    }

    const user = await findAccount(phone);
    if (!user || user.role === "admin") return res.status(400).json({ success: false, error: BAD_CODE });
    await ensureTable("password_reset_codes", PASSWORD_RESET_CODES_DDL);

    const row = (
      await query(
        `SELECT id, code_hash, attempts FROM password_reset_codes
         WHERE user_id = $1 AND used_at IS NULL AND expires_at > NOW()
         ORDER BY created_at DESC LIMIT 1`,
        [user.id],
      )
    ).rows[0];
    if (!row) return res.status(400).json({ success: false, error: BAD_CODE });

    if (!sameHash(row.code_hash, hashCode(user.id, code))) {
      const attempts = Number(row.attempts) + 1;
      if (attempts >= MAX_GUESSES) {
        await query(`DELETE FROM password_reset_codes WHERE id = $1`, [row.id]);
        return res.status(400).json({ success: false, error: "Too many wrong codes. Please ask for a new code." });
      }
      await query(`UPDATE password_reset_codes SET attempts = $2 WHERE id = $1`, [row.id, attempts]);
      return res.status(400).json({ success: false, error: BAD_CODE });
    }

    // Single use: only the request that marks it used goes on to change the password.
    const claimed = await query(
      `UPDATE password_reset_codes SET used_at = NOW() WHERE id = $1 AND used_at IS NULL RETURNING id`,
      [row.id],
    );
    if (claimed.rows.length === 0) return res.status(400).json({ success: false, error: BAD_CODE });

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await query(`UPDATE users SET password_hash = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`, [passwordHash, user.id]);
    await query(`DELETE FROM password_reset_codes WHERE user_id = $1`, [user.id]);

    const { revokeAllRefreshTokens } = await import("../utils/refresh-tokens");
    await revokeAllRefreshTokens(user.id).catch(() => {});

    const smsService = (await import("../services/sms")).default;
    const { smsText } = await import("../services/sms-messages");
    void smsService.send(user.phone, "password_changed", smsText.passwordChanged(), { force: true });

    console.log(`🔑 Password reset by SMS code for user ${user.id}`);
    return res.json({ success: true, message: "Password changed. Sign in with your new password." });
  } catch (error) {
    console.error("Password reset confirm failed:", error);
    return res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  }
}
