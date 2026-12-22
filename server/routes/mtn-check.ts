import { RequestHandler } from "express";
import type { MtnCheckResponse } from "@shared/api";
import { normalizeGhanaPhone, phoneNumberProblem } from "../../shared/phone";
import { detectNetworkFromPhone } from "../utils/phone-validation";
import { checkRateLimit } from "../utils/rate-limiter";
import databossHubService from "../services/databosshub-api";

/** Most numbers one check can take. */
export const MTN_CHECK_MAX = 10;

/**
 * Split what the person typed into numbers, and say what is wrong with any
 * that cannot be checked. Accepts one per line or separated by commas.
 */
export function parseMtnCheckInput(input: unknown): { phones: string[]; problem: string | null } {
  const parts = (Array.isArray(input) ? input : String(input ?? "").split(/[\n,;]+/))
    .map((p) => String(p).trim())
    .filter(Boolean);
  if (parts.length === 0) return { phones: [], problem: "Enter at least one MTN number." };

  const phones: string[] = [];
  for (const part of parts) {
    const problem = phoneNumberProblem(part);
    if (problem) return { phones: [], problem: `${part}: ${problem}` };
    const phone = normalizeGhanaPhone(part);
    if (detectNetworkFromPhone(phone) !== "mtn") return { phones: [], problem: `${phone} is not an MTN number.` };
    if (!phones.includes(phone)) phones.push(phone);
  }
  if (phones.length > MTN_CHECK_MAX) return { phones: [], problem: `Check up to ${MTN_CHECK_MAX} numbers at a time.` };
  return { phones, problem: null };
}

/**
 * POST /api/mtn-check { phones: string[] | string }
 * Public. Tells people whether an MTN number can get normal data bundles
 * before they pay.
 */
export const handleMtnCheck: RequestHandler = async (req, res) => {
  const limit = checkRateLimit(`mtn_check:${req.ip}`, 60, 10 * 60_000);
  if (!limit.allowed) {
    return res.status(429).json({ success: false, message: "Too many checks. Try again in a few minutes." });
  }

  const { phones, problem } = parseMtnCheckInput(req.body?.phones);
  if (problem) return res.status(400).json({ success: false, message: problem });

  try {
    const results = await databossHubService.verifyMtnNumbers(phones);
    const byPhone = new Map(results.map((r) => [normalizeGhanaPhone(r.phone), r]));
    const response: MtnCheckResponse = {
      success: true,
      data: phones.map((phone) => {
        const r = byPhone.get(phone);
        return { phone, verified: r ? r.eligible : null };
      }),
    };
    res.json(response);
  } catch (error: any) {
    console.error("❌ MTN number check failed:", error?.message || error);
    res.status(502).json({ success: false, message: "We couldn't check right now. Try again in a minute." });
  }
};
