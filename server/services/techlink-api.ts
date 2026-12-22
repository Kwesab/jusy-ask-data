/**
 * Techlink GH API v1 — airtime.
 *
 * Auth is a single `x-api-key` header. A purchase sends the face value; Techlink
 * adds its service fee on its side and debits our provider wallet with the
 * total. `201 Created` means the order was accepted, not that the handset has
 * received the airtime yet, so every order is tracked with `GET /orders/{id}`
 * until it reaches a terminal state.
 *
 * Techlink does not document an idempotency key. A timeout or 5xx therefore
 * leaves the real-world outcome unknown: never retry those blindly, because a
 * second POST could send a second top-up.
 */
import { randomUUID } from "node:crypto";
import { getSecret } from "./provider-keys";

const BASE_URL = (
  process.env.TECHLINK_BASE_URL || "https://api.techlinkgh.com/api/v1"
).replace(/\/+$/, "");

const TIMEOUT_MS = Math.max(5_000, Number(process.env.TECHLINK_TIMEOUT_MS) || 25_000);

/** Override only if Techlink changes the order-status route. `{id}` is replaced. */
const STATUS_PATH = process.env.TECHLINK_STATUS_PATH || "/orders/{id}";

export type TechlinkNetwork = "MTN" | "TELECEL" | "AT";

export type TechlinkTerminal = "delivered" | "failed" | null;

export interface TechlinkOrder {
  orderId: string | null;
  status: string;
  terminal: TechlinkTerminal;
  recipient: string | null;
  reference: string | null;
  message: string | null;
  newBalance: number | null;
  raw: any;
}

export class TechlinkError extends Error {
  code: string;
  httpStatus: number;
  detail: string;
  /**
   * True when Techlink may have received the order (timeout, dropped
   * connection, 5xx, or an accepted request with no order id). The caller must
   * check the Techlink dashboard instead of retrying or refunding.
   */
  ambiguous: boolean;

  constructor(input: {
    code: string;
    httpStatus: number;
    detail?: string;
    ambiguous?: boolean;
  }) {
    super(input.detail || input.code);
    this.name = "TechlinkError";
    this.code = input.code;
    this.httpStatus = input.httpStatus;
    this.detail = input.detail || "";
    this.ambiguous = Boolean(input.ambiguous);
  }
}

/** Techlink uses TELECEL and AT; the rest of the app uses Telecel and AirtelTigo. */
export function mapTechlinkNetwork(network: string): TechlinkNetwork | null {
  const value = String(network ?? "").trim().toLowerCase();
  if (value === "mtn") return "MTN";
  if (value === "telecel") return "TELECEL";
  if (value === "airteltigo" || value === "airtel-tigo" || value === "at") return "AT";
  return null;
}

function asNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

function candidateObjects(payload: any): any[] {
  const list: any[] = [];
  const add = (value: any) => {
    if (value && typeof value === "object" && !Array.isArray(value)) list.push(value);
  };
  add(payload);
  add(payload?.data);
  add(payload?.order);
  add(payload?.data?.order);
  add(payload?.result);
  return list;
}

function terminalFor(status: string): TechlinkTerminal {
  const compact = status.toLowerCase().replace(/[\s_-]+/g, "");
  if (["delivered", "completed", "complete", "success", "successful"].includes(compact)) {
    return "delivered";
  }
  if (
    ["failed", "failure", "refunded", "cancelled", "canceled", "reversed", "declined"].includes(
      compact,
    )
  ) {
    return "failed";
  }
  return null;
}

/** Tolerant parser: Techlink may nest the order under `data` or `order`. */
export function parseTechlinkOrder(payload: any): TechlinkOrder {
  const objects = candidateObjects(payload);
  const read = (...keys: string[]): unknown => {
    for (const object of objects) {
      for (const key of keys) {
        if (object[key] !== undefined && object[key] !== null && object[key] !== "") {
          return object[key];
        }
      }
    }
    return undefined;
  };

  const orderId = firstString(
    read("orderId", "order_id", "id"),
    payload?.orderId,
    payload?.order_id,
  );
  const status = (firstString(read("status", "state", "orderStatus", "order_status")) || "").toLowerCase();
  const message = firstString(read("message", "reason", "description"), payload?.message);
  const recipient = firstString(
    read("phone", "recipient", "phoneNumber", "phone_number", "beneficiary"),
  );
  const reference = firstString(
    read("reference", "supplierReference", "supplier_reference", "providerReference", "transactionId", "transaction_id"),
  );
  const newBalance = asNumber(
    read("newBalance", "new_balance", "balance", "walletBalance", "wallet_balance"),
  );

  return {
    orderId,
    status,
    terminal: terminalFor(status),
    recipient,
    reference,
    message,
    newBalance,
    raw: payload,
  };
}

function pickCode(body: any, status: number): string {
  const raw =
    body?.error?.code ||
    body?.code ||
    (typeof body?.error === "string" ? body.error : null) ||
    `http_${status}`;
  return String(raw || `http_${status}`).slice(0, 80);
}

function pickDetail(body: any, fallback: string): string {
  const raw =
    body?.message ||
    body?.error?.message ||
    body?.detail ||
    (typeof body?.error === "string" ? body.error : null) ||
    fallback;
  return String(raw || "").slice(0, 500);
}

interface RequestOptions {
  method?: "GET" | "POST";
  body?: unknown;
  correlationId?: string;
}

async function request(
  path: string,
  options: RequestOptions = {},
): Promise<{ status: number; data: any; correlationId: string }> {
  const key = getSecret("TECHLINK_API_KEY");
  if (!key) {
    throw new TechlinkError({
      code: "missing_api_key",
      httpStatus: 503,
      detail: "Techlink GH is not configured on the server.",
    });
  }

  const correlationId = options.correlationId || randomUUID();
  const headers: Record<string, string> = {
    "x-api-key": key,
    Accept: "application/json",
    "X-Correlation-Id": correlationId,
  };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  let response: globalThis.Response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method: options.method || "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error: any) {
    throw new TechlinkError({
      code: error?.name === "TimeoutError" ? "timeout" : "network_error",
      httpStatus: 0,
      detail:
        error?.name === "TimeoutError"
          ? "Techlink GH did not answer in time."
          : "Could not reach Techlink GH.",
      ambiguous: true,
    });
  }

  const text = await response.text().catch(() => "");
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { message: text.slice(0, 500) };
  }

  if (!response.ok) {
    throw new TechlinkError({
      code: pickCode(data, response.status),
      httpStatus: response.status,
      detail: pickDetail(data, `Techlink GH returned ${response.status}.`),
      // 5xx and 409 mean the request may have been received.
      ambiguous: response.status >= 500 || response.status === 409,
    });
  }

  return { status: response.status, data, correlationId };
}

/**
 * Buy airtime. `amount` is the face value the recipient receives; Techlink
 * adds its own service fee to our wallet debit.
 */
export async function buyAirtime(input: {
  network: string;
  phone: string;
  amount: number;
  correlationId?: string;
}): Promise<{ data: TechlinkOrder; correlationId: string }> {
  const network = mapTechlinkNetwork(input.network);
  if (!network) {
    throw new TechlinkError({
      code: "invalid_network",
      httpStatus: 400,
      detail: "Techlink GH does not sell that network.",
    });
  }

  const result = await request("/airtime", {
    method: "POST",
    body: {
      network,
      phone: input.phone,
      amount: input.amount,
    },
    correlationId: input.correlationId,
  });

  const parsed = parseTechlinkOrder(result.data);
  if (result.data?.success === false && !parsed.orderId) {
    throw new TechlinkError({
      code: pickCode(result.data, result.status),
      httpStatus: result.status,
      detail: pickDetail(result.data, "Techlink GH rejected the top-up."),
    });
  }
  if (!parsed.orderId) {
    throw new TechlinkError({
      code: "missing_order_id",
      httpStatus: result.status,
      detail: "Techlink GH accepted the request but did not return an order id.",
      ambiguous: true,
    });
  }

  return {
    data: {
      ...parsed,
      // A `201` is only acceptance. Even if the response carries a
      // "success"/"delivered" status, do not mark the order delivered here:
      // the status route is the single source of truth for delivery.
      status: "processing",
      terminal: null,
    },
    correlationId: result.correlationId,
  };
}

/** Current state of an order. Poll until `terminal` is no longer null. */
export async function getOrderStatus(
  orderId: string,
): Promise<{ data: TechlinkOrder; correlationId: string }> {
  const path = STATUS_PATH.replace("{id}", encodeURIComponent(orderId));
  const result = await request(path);
  const parsed = parseTechlinkOrder(result.data);
  if (result.data?.success === false && !parsed.status) {
    throw new TechlinkError({
      code: pickCode(result.data, result.status),
      httpStatus: result.status,
      detail: pickDetail(result.data, "Techlink GH could not report this order."),
    });
  }
  return { data: parsed, correlationId: result.correlationId };
}

/** Ask Techlink something harmless to prove the saved key works. Never throws. */
export async function checkKey(): Promise<{ ok: boolean; message: string }> {
  try {
    await request("/orders?limit=1");
    return { ok: true, message: "Techlink GH answered." };
  } catch (error: any) {
    return { ok: false, message: String(error?.message || error).slice(0, 300) };
  }
}
