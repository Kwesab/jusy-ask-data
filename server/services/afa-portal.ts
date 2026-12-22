/**
 * AFA Portal External API Integration Service
 *
 * Pushes approved AFA registrations to the upstream provider (afaportal.com)
 * so they are processed without manual admin handling.
 *
 * Docs: Public API v1 — X-API-KEY header auth, wallet of the key owner is
 * billed per submission at the provider's own fee.
 *
 *   GET  /api/v1/afa/fee            → current fee for the key's tier
 *   POST /api/v1/afa/register       → submit a registration (201 + reference)
 *   GET  /api/v1/afa/registrations  → paginated history of submitted items
 *
 * Config (env):
 *   AFA_PORTAL_API_KEY      — provider key (required to submit; never logged)
 *   AFA_PORTAL_BASE_URL     — default https://afaportal.com
 *   AFA_PORTAL_TIMEOUT_MS   — default 30000
 */

import { Agent, fetch } from "undici";
import { getSecret } from "./provider-keys";

const dispatcher = new Agent({
  connectTimeout: 20_000,
});

export interface AfaPortalSubmission {
  fullName: string;
  phoneNumber: string;
  idNumber: string;
  town: string;
}

export interface AfaPortalResult {
  ok: boolean;
  /** Provider reference (e.g. AFA-42-123). Present on success and on 409-duplicate. */
  reference?: string;
  providerStatus?: string;
  feePaid?: number;
  /** Human-readable failure reason (safe to show admins; never contains the key). */
  error?: string;
  /** True when the provider already had this registrant (409) — treat as success. */
  duplicate?: boolean;
  /** True when the key is missing/invalid — configuration problem, not retryable blindly. */
  authFailed?: boolean;
}

function baseUrl(): string {
  return (process.env.AFA_PORTAL_BASE_URL || "https://afaportal.com").replace(/\/+$/, "");
}

function timeoutMs(): number {
  const raw = Number(process.env.AFA_PORTAL_TIMEOUT_MS || 30_000);
  return Number.isFinite(raw) && raw > 0 ? raw : 30_000;
}

export async function portalFetch(path: string, init: { method: string; body?: unknown }): Promise<{ status: number; json: any }> {
  const apiKey = getSecret("AFA_PORTAL_API_KEY");
  if (!apiKey) {
    throw new Error("AFA_PORTAL_API_KEY is not configured");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs());
  try {
    const res = await fetch(`${baseUrl()}${path}`, {
      method: init.method,
      headers: {
        "X-API-KEY": apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      dispatcher,
      signal: controller.signal,
    } as any);
    let json: any = null;
    try {
      json = await (res as any).json();
    } catch {
      json = null;
    }
    return { status: (res as any).status, json };
  } finally {
    clearTimeout(timer);
  }
}

export function extractError(status: number, json: any): string {
  const fromBody =
    json?.message || json?.error || json?.errors
      ? typeof (json.message || json.error) === "string"
        ? json.message || json.error
        : JSON.stringify(json.errors || json.error || json.message)
      : "";
  if (fromBody) return String(fromBody).slice(0, 300);
  if (status === 401) return "Provider rejected the API key (401). Check AFA_PORTAL_API_KEY.";
  if (status === 402) return "Provider wallet has insufficient balance (402). Top up the provider account.";
  if (status === 429) return "Provider rate limit hit (429). Wait a minute and retry.";
  return `Provider request failed with status ${status}.`;
}

/**
 * Submit one registration to the provider. Idempotent-by-registrant: a 409
 * (phone/ID already active on their side) is returned as ok+duplicate so a
 * retried approval still converges to approved.
 */
export async function submitAfaRegistration(input: AfaPortalSubmission): Promise<AfaPortalResult> {
  const phoneDigits = String(input.phoneNumber || "").replace(/\D/g, "");
  const payload = {
    full_name: String(input.fullName || "").trim(),
    phone: phoneDigits,
    id_card_number: String(input.idNumber || "").trim(),
    location: String(input.town || "").trim(),
  };
  if (!payload.full_name || !payload.phone || !payload.id_card_number || !payload.location) {
    return { ok: false, error: "Incomplete registrant details. Full name, phone, ID number and town are required." };
  }

  let status: number;
  let json: any;
  try {
    ({ status, json } = await portalFetch("/api/v1/afa/register", { method: "POST", body: payload }));
  } catch (e: any) {
    if (e?.message === "AFA_PORTAL_API_KEY is not configured") {
      return { ok: false, authFailed: true, error: e.message };
    }
    const aborted = e?.name === "AbortError" || e?.name === "TimeoutError";
    console.error(`[afa-portal] submit failed (${aborted ? "timeout" : e?.message || e})`);
    return { ok: false, error: aborted ? "Provider did not respond in time. Retry approval." : `Could not reach provider: ${e?.message || e}` };
  }

  if (status === 201 || status === 200) {
    const data = json?.data || {};
    return {
      ok: true,
      reference: json?.reference || data?.reference || String(data?.id || ""),
      providerStatus: data?.status || data?.status_label || "pending",
      feePaid: data?.fee_paid !== undefined ? Number(data.fee_paid) : undefined,
    };
  }

  if (status === 409) {
    const data = json?.data || {};
    return {
      ok: true,
      duplicate: true,
      reference: json?.reference || data?.reference || String(data?.id || ""),
      providerStatus: data?.status || data?.status_label,
      error: undefined,
    };
  }

  if (status === 401) {
    return { ok: false, authFailed: true, error: extractError(status, json) };
  }
  return { ok: false, error: extractError(status, json) };
}

export interface ProviderRegistrationItem {
  reference: string;
  status: string;
  statusLabel?: string;
  phone?: string;
  idNumber?: string;
  feePaid?: number;
}

/**
 * Provider status → our status. Returns null for pending/unknown values,
 * which the reconciler skips (never downgrade on an ambiguous signal).
 */
export function mapProviderStatus(status: unknown, statusLabel?: unknown): "approved" | "rejected" | null {
  const s = `${status || ""} ${statusLabel || ""}`.toLowerCase();
  if (/(reject|fail|cancel|decline)/.test(s)) return "rejected";
  if (/(approv|active|complet|success|verif|done)/.test(s)) return "approved";
  return null;
}

function parseProviderList(json: any): ProviderRegistrationItem[] {
  const root = json?.data ?? json;
  const arr = Array.isArray(root) ? root : root?.registrations || root?.items || root?.data || [];
  if (!Array.isArray(arr)) return [];
  return arr
    .map((it: any) => ({
      reference: String(it?.reference ?? it?.id ?? ""),
      status: String(it?.status ?? ""),
      statusLabel: it?.status_label ? String(it.status_label) : undefined,
      phone: it?.phone ? String(it.phone) : undefined,
      idNumber: it?.id_card_number ? String(it.id_card_number) : undefined,
      feePaid: it?.fee_paid !== undefined ? Number(it.fee_paid) : undefined,
    }))
    .filter((it: ProviderRegistrationItem) => it.reference.length > 0);
}

/** One page of the provider's registration history (their per_page capped client-side). */
export async function listProviderRegistrations(
  page = 1,
  perPage = 100,
): Promise<{ ok: boolean; items: ProviderRegistrationItem[]; error?: string }> {
  try {
    const { status, json } = await portalFetch(
      `/api/v1/afa/registrations?page=${page}&per_page=${Math.min(perPage, 100)}`,
      { method: "GET" },
    );
    if (status >= 200 && status < 300) return { ok: true, items: parseProviderList(json) };
    if (status === 401) return { ok: false, items: [], error: extractError(status, json) };
    return { ok: false, items: [], error: extractError(status, json) };
  } catch (e: any) {
    return { ok: false, items: [], error: e?.message || "Could not reach provider." };
  }
}

/** Current provider fee for the key's tier (for admin display/reconciliation). */
export async function getAfaPortalFee(): Promise<{ ok: boolean; fee?: number; tier?: string; error?: string }> {
  try {
    const { status, json } = await portalFetch("/api/v1/afa/fee", { method: "GET" });
    if (status >= 200 && status < 300) {
      const data = json?.data || json || {};
      const fee = data?.fee ?? data?.amount ?? data?.price;
      return { ok: true, fee: fee !== undefined ? Number(fee) : undefined, tier: data?.tier || data?.submitter_tier };
    }
    if (status === 401) return { ok: false, error: extractError(status, json) };
    return { ok: false, error: extractError(status, json) };
  } catch (e: any) {
    return { ok: false, error: e?.message || "Could not reach provider." };
  }
}
