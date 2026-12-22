/**
 * DataSika Developer API v2 — airtime.
 *
 * The API key is server-only (`DATASIKA_API_KEY`, or the value saved on the
 * admin dashboard through provider-keys). Every purchase carries a unique
 * `Idempotency-Key`: retrying the same key returns the original order instead
 * of charging twice, which is what makes a timeout safe.
 *
 * Airtime is synchronous: most calls return `delivered`, a slow supplier
 * returns `202` + `processing`, and the caller polls `/api-order-status` until
 * `terminal` is true. A clear rejection is `502 airtime_failed` with
 * `refunded: true` on DataSika's side; we mirror that refund to the customer.
 */
import { randomUUID } from "node:crypto";
import { getSecret } from "./provider-keys";

const BASE_URL = (
  process.env.DATASIKA_BASE_URL ||
  "https://nrsfvhztpzwkadwciizp.supabase.co/functions/v1"
).replace(/\/+$/, "");

const TIMEOUT_MS = Math.max(5_000, Number(process.env.DATASIKA_TIMEOUT_MS) || 25_000);

export type DataSikaNetwork = "MTN" | "Telecel" | "AirtelTigo";

export interface AirtimeNetworkRule {
  network: DataSikaNetwork;
  min: number;
  max: number;
  fixedAmounts: number[] | null;
  currency: string;
}

export interface AirtimeCatalog {
  available: boolean;
  reason: string | null;
  pricing: string;
  networks: AirtimeNetworkRule[];
}

export interface DataSikaOrder {
  order_id?: string;
  status?: string;
  network?: string;
  recipient?: string;
  amount_charged?: number;
  supplier_reference?: string;
  terminal?: boolean;
  refunded?: boolean;
  [key: string]: unknown;
}

export class DataSikaError extends Error {
  code: string;
  httpStatus: number;
  detail: string;
  refunded: boolean;
  retryAfterSec: number;
  /**
   * True when we cannot tell whether DataSika received the order: a timeout,
   * a dropped connection, or `request_in_progress`. Never refund on these —
   * poll/retry with the same idempotency key instead.
   */
  ambiguous: boolean;

  constructor(input: {
    code: string;
    httpStatus: number;
    detail?: string;
    refunded?: boolean;
    retryAfterSec?: number;
    ambiguous?: boolean;
  }) {
    super(input.detail || input.code);
    this.name = "DataSikaError";
    this.code = input.code;
    this.httpStatus = input.httpStatus;
    this.detail = input.detail || "";
    this.refunded = Boolean(input.refunded);
    this.retryAfterSec = Number(input.retryAfterSec) || 0;
    this.ambiguous = Boolean(input.ambiguous);
  }
}

function asNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function pickCode(body: any, status: number): string {
  const raw =
    (typeof body?.error === "string" && body.error) ||
    body?.error?.code ||
    body?.code ||
    `http_${status}`;
  return String(raw || `http_${status}`).slice(0, 80);
}

function pickDetail(body: any, fallback: string): string {
  const raw =
    body?.detail ||
    body?.message ||
    body?.error?.message ||
    (typeof body?.error === "string" ? body?.detail || body?.error : "") ||
    fallback;
  return String(raw || "").slice(0, 500);
}

/** Parse the airtime slice of `GET /api-catalog`. */
export function parseAirtimeCatalog(payload: any): AirtimeCatalog {
  const airtime = payload?.services?.airtime;
  if (!airtime || typeof airtime !== "object") {
    return {
      available: false,
      reason: "Airtime is not enabled for this account.",
      pricing: "face_value",
      networks: [],
    };
  }

  const rawNetworks = Array.isArray(airtime.networks) ? airtime.networks : [];
  const networks: AirtimeNetworkRule[] = [];
  for (const raw of rawNetworks) {
    const network = String(raw?.network || "").trim();
    if (network !== "MTN" && network !== "Telecel" && network !== "AirtelTigo") continue;
    const min = asNumber(raw?.min_amount);
    const max = asNumber(raw?.max_amount);
    if (min === null || max === null || min <= 0 || max < min) continue;
    const fixed = Array.isArray(raw?.fixed_amounts)
      ? raw.fixed_amounts.map(asNumber).filter((n): n is number => n !== null && n > 0)
      : [];
    networks.push({
      network,
      min,
      max,
      fixedAmounts: fixed.length > 0 ? fixed : null,
      currency: String(raw?.currency || "GHS"),
    });
  }

  return {
    available: airtime.available !== false,
    reason: airtime.reason ? String(airtime.reason) : null,
    pricing: String(airtime.pricing || "face_value"),
    networks,
  };
}

interface RequestOptions {
  method?: "GET" | "POST";
  body?: unknown;
  idempotencyKey?: string;
  correlationId?: string;
}

async function request(
  path: string,
  options: RequestOptions = {},
): Promise<{ status: number; data: any; correlationId: string }> {
  const key = getSecret("DATASIKA_API_KEY");
  if (!key) {
    throw new DataSikaError({
      code: "missing_api_key",
      httpStatus: 503,
      detail: "DataSika is not configured on the server.",
    });
  }

  const correlationId = options.correlationId || randomUUID();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    Accept: "application/json",
    "X-Correlation-Id": correlationId,
  };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;

  let response: globalThis.Response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method: options.method || "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error: any) {
    // No response: the order may or may not exist at DataSika. Treat as
    // ambiguous so the caller polls/retries with the same key.
    throw new DataSikaError({
      code: error?.name === "TimeoutError" ? "timeout" : "network_error",
      httpStatus: 0,
      detail:
        error?.name === "TimeoutError"
          ? "DataSika did not answer in time."
          : "Could not reach DataSika.",
      ambiguous: true,
    });
  }

  const text = await response.text().catch(() => "");
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { detail: text.slice(0, 500) };
  }

  if (!response.ok) {
    const code = pickCode(data, response.status);
    const retryHeader = Number(response.headers.get("retry-after") || 0);
    const retryAfterSec = Number(data?.retry_after ?? retryHeader) || 0;
    throw new DataSikaError({
      code,
      httpStatus: response.status,
      detail: pickDetail(data, `DataSika returned ${response.status}.`),
      refunded: Boolean(data?.refunded),
      retryAfterSec,
      // 409 request_in_progress means the same key is still being processed.
      ambiguous: code === "request_in_progress",
    });
  }

  return { status: response.status, data, correlationId };
}

/** The catalog, including the airtime amount rules for each network. */
export async function getCatalog(): Promise<{ data: any; correlationId: string }> {
  const result = await request("/api-catalog");
  return { data: result.data, correlationId: result.correlationId };
}

/** DataSika's prepaid wallet (our provider float). */
export async function getWallet(): Promise<{ balance: number; data: any }> {
  const { data } = await request("/api-wallet");
  const raw = data?.balance ?? data?.wallet?.balance ?? data?.data?.balance;
  return { balance: asNumber(raw) ?? 0, data };
}

/** Buy airtime. The caller must pass a stable idempotency key for retries. */
export async function buyAirtime(input: {
  network: DataSikaNetwork;
  phone: string;
  amount: number;
  idempotencyKey: string;
  correlationId?: string;
}): Promise<{ status: number; data: DataSikaOrder; correlationId: string }> {
  const result = await request("/api-buy-airtime", {
    method: "POST",
    body: {
      network: input.network,
      phone: input.phone,
      amount: input.amount,
    },
    idempotencyKey: input.idempotencyKey,
    correlationId: input.correlationId,
  });
  return { status: result.status, data: result.data as DataSikaOrder, correlationId: result.correlationId };
}

/** Current state of an airtime order. Poll until `terminal` is true. */
export async function getAirtimeStatus(
  orderId: string,
): Promise<{ data: DataSikaOrder; correlationId: string }> {
  const result = await request(`/api-order-status?order_id=${encodeURIComponent(orderId)}`);
  return { data: result.data as DataSikaOrder, correlationId: result.correlationId };
}
