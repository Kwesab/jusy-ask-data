/**
 * Airtime: catalog, purchase, status. All money is computed here — the page
 * only displays what the server returns.
 *
 * Provider calls are made with a server-only key (DataSika or Techlink GH,
 * whichever the admin selected). The shape of a purchase is: debit the wallet
 * atomically, send with a stable Idempotency-Key where the provider supports
 * one, then either deliver, wait (202) or refund once.
 */
import { Request, Response, Router } from "express";
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { isDatabaseAvailable, query } from "../database";
import {
  airtimeFeeFor,
  airtimeOrderView,
  createAirtimeOrderWithDebit,
  ensureAirtimeOrdersTable,
  findAirtimeOrderByKey,
  findAirtimeOrderByPaymentReference,
  getAirtimeOrderById,
  listAirtimeOrdersForUser,
  markAirtimeForReview,
  refundAirtimeOrder,
  roundMoney,
  type AirtimeOrderRow,
  type ProviderNetwork,
} from "../services/airtime-orders";
import {
  refreshProviderOrder,
  sendAirtimeOrder,
} from "../services/airtime-processor";
import {
  airtimeProviderLabel,
  getAirtimeProvider,
  normalizeAirtimeProvider,
  type AirtimeProviderId,
} from "../services/airtime-providers";
import {
  completeAirtimeCardPayment,
} from "../services/airtime-paystack";
import {
  DataSikaError,
  getCatalog,
  parseAirtimeCatalog,
  type AirtimeCatalog,
} from "../services/datasika-api";
import { checkAdminAuth } from "../utils/admin-auth";
import { feeEnv, getAirtimeFeeSettings, saveAirtimeFeeSettings, validateFeeInput } from "../services/airtime-fees";
import { checkRateLimitDb } from "../utils/rate-limiter";
import { normalizeGhanaPhone, phoneNumberProblem } from "../../shared/phone";
import { detectNetworkFromPhone } from "../utils/phone-validation";

const router = Router();

/** Conservative rules used only when the provider catalog cannot be read. */
const FALLBACK_NETWORKS: AirtimeCatalog["networks"] = [
  { network: "MTN", min: 1, max: 1000, fixedAmounts: null, currency: "GHS" },
  { network: "Telecel", min: 1, max: 500, fixedAmounts: null, currency: "GHS" },
  { network: "AirtelTigo", min: 1, max: 500, fixedAmounts: null, currency: "GHS" },
];

const NETWORK_LABELS: Record<ProviderNetwork, string> = {
  MTN: "MTN",
  Telecel: "Telecel",
  AirtelTigo: "AirtelTigo",
};

function normalizeNetwork(input: unknown): ProviderNetwork | null {
  const value = String(input ?? "").trim().toLowerCase();
  if (value === "mtn") return "MTN";
  if (value === "telecel") return "Telecel";
  if (value === "at" || value === "airteltigo" || value === "airtel-tigo") return "AirtelTigo";
  return null;
}

function providerNetworkForDetected(
  detected: "mtn" | "telecel" | "at" | null,
): ProviderNetwork | null {
  if (detected === "mtn") return "MTN";
  if (detected === "telecel") return "Telecel";
  if (detected === "at") return "AirtelTigo";
  return null;
}

function catalogSlice(payload: any): AirtimeCatalog {
  return parseAirtimeCatalog(payload);
}

// ── Catalog cache ───────────────────────────────────────────────────────────
// One provider call every few minutes serves every page view. A failure keeps
// serving the last good copy; the amounts are re-checked by DataSika anyway.
let catalogCache: { at: number; catalog: AirtimeCatalog } | null = null;
const CATALOG_TTL_MS = 5 * 60_000;
const CATALOG_STALE_MS = 30 * 60_000;

async function loadCatalog(provider: AirtimeProviderId, force = false): Promise<{
  catalog: AirtimeCatalog;
  stale: boolean;
}> {
  // Techlink does not publish a catalog endpoint. Use the same conservative
  // rules; Techlink validates the amount again on its side.
  if (provider === "techlink") {
    return {
      catalog: {
        available: true,
        reason: null,
        pricing: "face_value",
        networks: FALLBACK_NETWORKS,
      },
      stale: false,
    };
  }
  if (!force && catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) {
    return { catalog: catalogCache.catalog, stale: false };
  }
  try {
    const { data } = await getCatalog();
    const catalog = catalogSlice(data);
    if (catalog.networks.length > 0) {
      catalogCache = { at: Date.now(), catalog };
      return { catalog, stale: false };
    }
    throw new DataSikaError({
      code: "empty_catalog",
      httpStatus: 502,
      detail: "The provider catalog has no airtime networks.",
    });
  } catch (error: any) {
    console.warn(
      `⚠️ Airtime catalog unavailable (${error?.code || error?.message || error}); using ${
        catalogCache ? "the last known rules" : "fallback rules"
      }.`,
    );
    if (catalogCache && Date.now() - catalogCache.at < CATALOG_STALE_MS) {
      return { catalog: catalogCache.catalog, stale: true };
    }
    return {
      catalog: {
        available: true,
        reason: null,
        pricing: "face_value",
        networks: FALLBACK_NETWORKS,
      },
      stale: true,
    };
  }
}

function amountRuleSpeaker(
  amount: number,
  rule: AirtimeCatalog["networks"][number],
  network: ProviderNetwork,
): string | null {
  const label = NETWORK_LABELS[network];
  if (rule.fixedAmounts && rule.fixedAmounts.length > 0) {
    if (rule.fixedAmounts.includes(amount)) return null;
    return `Choose ${rule.fixedAmounts.map((value) => `GHS ${value.toFixed(2)}`).join(", ")} for ${label}.`;
  }
  if (amount < rule.min || amount > rule.max) {
    return `Enter an amount between GHS ${rule.min.toFixed(2)} and GHS ${rule.max.toFixed(2)} for ${label}.`;
  }
  return null;
}

// ── Auth ────────────────────────────────────────────────────────────────────
type Caller =
  | { ok: true; userId: string; role: string }
  | { ok: false; status: number; error: string };

/** Fresh role/active read: a frozen account is locked out immediately. */
async function currentCaller(req: Request): Promise<Caller> {
  const auth = req.headers.authorization;
  const token = auth?.startsWith("Bearer ") ? auth.slice(7) : undefined;
  if (!token) return { ok: false, status: 401, error: "Authentication required" };
  if (!process.env.JWT_SECRET)
    return { ok: false, status: 500, error: "Server misconfiguration" };

  let userId: string | null = null;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET) as any;
    userId = (decoded.userId ?? decoded.id ?? null) as string | null;
  } catch {
    return { ok: false, status: 401, error: "Invalid or expired token" };
  }
  if (!userId) return { ok: false, status: 401, error: "Invalid token" };

  const result = await query(`SELECT id, role, is_active FROM users WHERE id = $1`, [
    userId,
  ]);
  if (result.rows.length === 0)
    return { ok: false, status: 401, error: "Account not found" };
  if (result.rows[0].is_active === false)
    return { ok: false, status: 403, error: "This account is frozen. Contact support." };
  return { ok: true, userId: String(userId), role: String(result.rows[0].role || "customer") };
}

async function walletBalanceFor(userId: string): Promise<number | null> {
  try {
    const result = await query(`SELECT wallet_balance FROM users WHERE id = $1`, [userId]);
    if (result.rows.length === 0) return null;
    return roundMoney(Number(result.rows[0].wallet_balance || 0));
  } catch {
    return null;
  }
}

function orderResponseData(order: AirtimeOrderRow, balance: number | null) {
  return {
    order: airtimeOrderView(order),
    walletBalance: balance,
  };
}

const RETRY_NOTICE =
  "We are confirming this top-up with the network. Check status in a moment — do not buy it again.";

// ── Routes ──────────────────────────────────────────────────────────────────
export async function getAirtimeCatalog(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Service temporarily unavailable" });
    }
    const caller = await currentCaller(req);
    if (caller.ok === false) {
      return res.status(caller.status).json({ success: false, error: caller.error });
    }

    const provider = await getAirtimeProvider();
    const [{ catalog, stale }, balance] = await Promise.all([
      loadCatalog(provider),
      walletBalanceFor(caller.userId),
    ]);

    return res.json({
      success: true,
      data: {
        available: catalog.available,
        reason: catalog.reason,
        pricing: catalog.pricing,
        stale,
        provider: { id: provider, label: airtimeProviderLabel(provider) },
        networks: catalog.networks.map((rule) => ({
          network: rule.network,
          label: NETWORK_LABELS[rule.network],
          min: rule.min,
          max: rule.max,
          fixedAmounts: rule.fixedAmounts,
          currency: rule.currency,
        })),
        fee: await getAirtimeFeeSettings().then((f) => ({ percent: f.airtimeFeePercent, flat: f.airtimeFeeFlat })),
        walletBalance: balance,
      },
    });
  } catch (error: any) {
    console.error("Airtime catalog failed:", error?.message || error);
    return res.status(500).json({ success: false, error: "Could not load airtime right now." });
  }
}
router.get("/catalog", getAirtimeCatalog);

export async function purchaseAirtime(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Service temporarily unavailable" });
    }
    await ensureAirtimeOrdersTable();

    const caller = await currentCaller(req);
    if (caller.ok === false) {
      return res.status(caller.status).json({ success: false, error: caller.error });
    }

    const body = req.body || {};
    if (
      body.paymentMethod !== undefined &&
      String(body.paymentMethod).trim().toLowerCase() !== "wallet"
    ) {
      return res.status(400).json({
        success: false,
        error: "Airtime purchases can only be paid using your wallet balance.",
        code: "WALLET_ONLY",
      });
    }
    const network = normalizeNetwork(body.network);
    if (!network) {
      return res
        .status(400)
        .json({ success: false, error: "Choose MTN, Telecel or AirtelTigo." });
    }

    const phoneProblem = phoneNumberProblem(body.phone ?? body.phoneNumber ?? "");
    if (phoneProblem) {
      return res.status(400).json({ success: false, error: phoneProblem });
    }
    const phoneNumber = normalizeGhanaPhone(body.phone ?? body.phoneNumber);
    const detected = providerNetworkForDetected(detectNetworkFromPhone(phoneNumber));
    if (detected !== network) {
      return res.status(400).json({
        success: false,
        error: detected
          ? `That is a ${NETWORK_LABELS[detected]} number. Choose ${NETWORK_LABELS[detected]} or use a ${NETWORK_LABELS[network]} number.`
          : "That number does not look like a Ghana mobile number.",
      });
    }

    const rawAmount = Number(body.amount);
    if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
      return res.status(400).json({ success: false, error: "Enter the amount to top up." });
    }
    if (Math.abs(rawAmount * 100 - Math.round(rawAmount * 100)) > 1e-6) {
      return res
        .status(400)
        .json({ success: false, error: "Use at most 2 decimal places." });
    }
    const faceValue = roundMoney(rawAmount);

    let idempotencyKey =
      typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
    if (!idempotencyKey) idempotencyKey = `airtime-${randomUUID()}`;
    if (!/^[A-Za-z0-9._:-]{8,200}$/.test(idempotencyKey)) {
      return res.status(400).json({
        success: false,
        error: "Invalid request key. Reload the page and try again.",
      });
    }

    // A retry of the same logical purchase must replay, not debit again.
    const existing = await findAirtimeOrderByKey(caller.userId, idempotencyKey);
    if (existing) {
      const balance = await walletBalanceFor(caller.userId);
      return res.status(existing.status === "processing" || existing.status === "pending" ? 202 : 200).json({
        success: true,
        data: {
          ...orderResponseData(existing, balance),
          replayed: true,
          retryable: existing.status === "pending" || existing.status === "processing",
          message:
            existing.status === "pending" || existing.status === "processing"
              ? RETRY_NOTICE
              : existing.status === "delivered"
                ? "Airtime delivered."
                : "This top-up was refunded.",
        },
      });
    }

    const provider = await getAirtimeProvider();
    const { catalog } = await loadCatalog(provider);
    if (!catalog.available) {
      return res.status(503).json({
        success: false,
        error: catalog.reason || "Airtime is switched off right now.",
      });
    }
    const rule = catalog.networks.find((item) => item.network === network);
    if (!rule) {
      return res.status(400).json({
        success: false,
        error: `${NETWORK_LABELS[network]} airtime is not available right now.`,
      });
    }
    const amountProblem = amountRuleSpeaker(faceValue, rule, network);
    if (amountProblem) {
      return res.status(400).json({ success: false, error: amountProblem });
    }

    const perUser = await checkRateLimitDb(`airtime_buy:${caller.userId}`, 6, 60_000);
    if (!perUser.allowed) {
      const seconds = Math.max(1, Math.ceil(perUser.retryAfterMs / 1000));
      res.setHeader("Retry-After", String(seconds));
      return res.status(429).json({
        success: false,
        error: `Too many top-ups. Try again in ${seconds} second${seconds === 1 ? "" : "s"}.`,
        retry_after: seconds,
      });
    }
    const globalLimit = await checkRateLimitDb("airtime_buy:global", 40, 60_000);
    if (!globalLimit.allowed) {
      const seconds = Math.max(1, Math.ceil(globalLimit.retryAfterMs / 1000));
      res.setHeader("Retry-After", String(seconds));
      return res.status(429).json({
        success: false,
        error: "Airtime is busy right now. Try again in a moment.",
        retry_after: seconds,
      });
    }

    const fee = airtimeFeeFor(faceValue, feeEnv(await getAirtimeFeeSettings()));
    const debit = await createAirtimeOrderWithDebit({
      userId: caller.userId,
      network,
      phoneNumber,
      faceValue,
      fee,
      idempotencyKey,
      provider,
    });

    if (debit.ok === false) {
      if (debit.reason === "duplicate") {
        const balance = await walletBalanceFor(caller.userId);
        return res.status(202).json({
          success: true,
          data: {
            ...orderResponseData(debit.order, balance),
            replayed: true,
            retryable: true,
            message: RETRY_NOTICE,
          },
        });
      }
      return res.status(402).json({
        success: false,
        error: `Not enough wallet balance. You need GHS ${roundMoney(faceValue + fee).toFixed(2)} and have GHS ${debit.balance.toFixed(2)}.`,
        code: "INSUFFICIENT_WALLET_BALANCE",
        data: { walletBalance: debit.balance },
      });
    }

    const outcome = await sendAirtimeOrder(debit.order);
    const balance = await walletBalanceFor(caller.userId);

    if (outcome.state === "refunded") {
      return res.status(outcome.httpStatus).json({
        success: false,
        error: outcome.message,
        code: outcome.errorCode,
        data: { ...orderResponseData(outcome.order, balance), retryable: false },
      });
    }
    if (outcome.state === "delivered") {
      return res.status(200).json({
        success: true,
        data: {
          ...orderResponseData(outcome.order, balance),
          replayed: false,
          retryable: false,
          message: "Airtime delivered.",
        },
      });
    }
    return res.status(202).json({
      success: true,
      data: {
        ...orderResponseData(outcome.order, balance),
        replayed: false,
        retryable: true,
        message: RETRY_NOTICE,
      },
    });
  } catch (error: any) {
    console.error("Airtime purchase failed:", error?.message || error);
    return res.status(500).json({
      success: false,
      error: "Could not complete the top-up. Check your order history before trying again.",
    });
  }
}
router.post("/purchase", purchaseAirtime);

/**
 * Direct card checkout for airtime is disabled: airtime purchases can only be
 * paid using wallet balance.
 */
export async function initializeAirtimeCard(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Service temporarily unavailable" });
    }
    const caller = await currentCaller(req);
    if (caller.ok === false) {
      return res.status(caller.status).json({ success: false, error: caller.error });
    }
    return res.status(403).json({
      success: false,
      error: "Airtime purchases can only be paid using your wallet balance.",
      code: "WALLET_ONLY",
    });
  } catch (error: any) {
    console.error("Airtime card initialize failed:", error?.message || error);
    return res.status(500).json({ success: false, error: "Service temporarily unavailable" });
  }
}
router.post("/paystack/initialize", initializeAirtimeCard);

/** Verify the card charge and send the top-up (the webhook calls the same service). */
export async function verifyAirtimeCard(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Service temporarily unavailable" });
    }
    const caller = await currentCaller(req);
    if (caller.ok === false) {
      return res.status(caller.status).json({ success: false, error: caller.error });
    }
    const reference = String(req.body?.reference || req.query?.reference || "").trim();
    if (!reference.startsWith("AIRTIME_")) {
      return res.status(400).json({ success: false, error: "That is not an airtime payment reference." });
    }
    await ensureAirtimeOrdersTable();
    const order = await findAirtimeOrderByPaymentReference(reference);
    if (!order) {
      return res.status(404).json({ success: false, error: "Payment not found." });
    }
    if (order.user_id !== caller.userId && caller.role !== "admin") {
      return res.status(403).json({ success: false, error: "This payment does not belong to you." });
    }

    const result = await completeAirtimeCardPayment(reference);
    const balance = await walletBalanceFor(order.user_id);
    const status = result.state === "delivered" ? 200 : result.state === "processing" ? 202 : 402;
    return res.status(status).json({
      success: result.ok || result.state === "processing",
      data: { order: result.order ? airtimeOrderView(result.order) : null, state: result.state, walletBalance: balance },
      message: result.message,
      ...(result.ok || result.state === "processing" ? {} : { error: result.message }),
    });
  } catch (error: any) {
    console.error("Airtime card verify failed:", error?.message || error);
    return res.status(500).json({ success: false, error: "Could not confirm the card payment." });
  }
}
router.post("/paystack/verify", verifyAirtimeCard);

export async function listMyAirtimeOrders(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Service temporarily unavailable" });
    }
    const caller = await currentCaller(req);
    if (caller.ok === false) {
      return res.status(caller.status).json({ success: false, error: caller.error });
    }
    await ensureAirtimeOrdersTable();
    const orders = await listAirtimeOrdersForUser(caller.userId);
    return res.json({
      success: true,
      data: { orders: orders.map(airtimeOrderView) },
    });
  } catch (error: any) {
    console.error("Airtime order list failed:", error?.message || error);
    return res.status(500).json({ success: false, error: "Could not load your airtime orders." });
  }
}
router.get("/orders", listMyAirtimeOrders);

export async function getAirtimeOrderStatus(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Service temporarily unavailable" });
    }
    const caller = await currentCaller(req);
    if (caller.ok === false) {
      return res.status(caller.status).json({ success: false, error: caller.error });
    }

    await ensureAirtimeOrdersTable();
    let order = await getAirtimeOrderById(req.params.orderId);
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found." });
    }
    if (order.user_id !== caller.userId && caller.role !== "admin") {
      return res.status(403).json({ success: false, error: "You cannot view this order." });
    }

    const balance = await walletBalanceFor(order.user_id);

    if (order.status === "pending" || order.status === "processing") {
      if (order.provider_order_id) {
        try {
          const outcome = await refreshProviderOrder(order);
          order = outcome.order;
        } catch (error: any) {
          // A status lookup failure changes nothing: the money is still
          // debited and the order is still open. The poller will retry.
          if (error instanceof DataSikaError && !error.ambiguous) {
            console.warn(
              `⚠️ Airtime status ${order.provider_order_id} lookup failed: ${error.code}`,
            );
          }
        }
      } else if (
        !order.needs_review &&
        (!order.last_attempt_at ||
          Date.now() - new Date(order.last_attempt_at).getTime() > 15_000)
      ) {
        const attempts = Number(order.attempts || 0);
        if (attempts >= 8) {
          order =
            (await markAirtimeForReview(
              order.id,
              "Could not confirm this top-up with the provider. Check the provider dashboard before refunding.",
            )) || order;
        } else {
          const outcome = await sendAirtimeOrder(order);
          order = outcome.order;
        }
      }
    }

    return res.json({ success: true, data: orderResponseData(order, balance) });
  } catch (error: any) {
    console.error("Airtime status failed:", error?.message || error);
    return res.status(500).json({ success: false, error: "Could not check that order." });
  }
}
router.get("/orders/:orderId", getAirtimeOrderStatus);

// ── Admin ───────────────────────────────────────────────────────────────────
export async function getAdminAirtimeOrders(req: Request, res: Response) {
  const admin = await checkAdminAuth(req, { fresh: true });
  if (admin.ok === false) {
    return res.status(admin.status).json({ success: false, error: admin.error });
  }
  try {
    await ensureAirtimeOrdersTable();
    const status = String(req.query.status || "").trim();
    const review = String(req.query.review || "") === "true";
    const allowed = ["pending", "processing", "delivered", "failed", "refunded"];
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);

    const params: any[] = [];
    const conditions: string[] = [];
    if (status && allowed.includes(status)) {
      params.push(status);
      conditions.push(`a.status = $${params.length}`);
    }
    if (review) conditions.push(`COALESCE(a.needs_review, false) = true`);
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const list = await query(
      `SELECT a.*, u.phone AS user_phone, u.first_name, u.last_name
         FROM airtime_orders a
         JOIN users u ON u.id = a.user_id
         ${where}
        ORDER BY a.created_at DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    );

    const summary = await query(
      `SELECT
         COUNT(*) FILTER (WHERE created_at >= CURRENT_DATE)::int AS today_count,
         COUNT(*) FILTER (WHERE created_at >= CURRENT_DATE AND status = 'delivered')::int AS today_delivered,
         COALESCE(SUM(face_value) FILTER (WHERE created_at >= CURRENT_DATE AND status = 'delivered'), 0) AS today_face_value,
         COALESCE(SUM(fee) FILTER (WHERE created_at >= CURRENT_DATE AND status = 'delivered'), 0) AS today_fees,
         COUNT(*) FILTER (WHERE created_at >= CURRENT_DATE AND status = 'refunded')::int AS today_refunded,
         COALESCE(SUM(face_value) FILTER (WHERE status = 'delivered'), 0) AS lifetime_face_value,
         COALESCE(SUM(fee) FILTER (WHERE status = 'delivered'), 0) AS lifetime_fees,
         COUNT(*) FILTER (WHERE COALESCE(needs_review, false))::int AS needs_review
       FROM airtime_orders`,
    );

    const activeProvider = await getAirtimeProvider();
    const { getAirtimeWalletBalances } = await import("../services/airtime-balances");
    const walletBalances = await getAirtimeWalletBalances();
    const activeWallet = walletBalances.find((w) => w.id === activeProvider);
    const providerBalance = activeWallet?.balance ?? null;
    const providerBalanceNote = activeWallet?.note ?? null;

    // Profit is the customer fee minus the provider's own fee. Techlink adds a
    // service fee to our wallet debit; DataSika charges face value only. The
    // flat part is per top-up, so count orders as well as summing face value.
    const profitRows = await query(
      `SELECT provider,
         COUNT(*) FILTER (WHERE created_at >= CURRENT_DATE AND status = 'delivered')::int AS today_count,
         COALESCE(SUM(face_value) FILTER (WHERE created_at >= CURRENT_DATE AND status = 'delivered'), 0) AS today_face,
         COUNT(*) FILTER (WHERE status = 'delivered')::int AS lifetime_count,
         COALESCE(SUM(face_value) FILTER (WHERE status = 'delivered'), 0) AS lifetime_face
       FROM airtime_orders
       GROUP BY provider`,
    );
    const fees = await getAirtimeFeeSettings();
    const techlinkFeePercent = fees.techlinkFeePercent;
    const techlinkFeeFlat = fees.techlinkFeeFlat;
    let todayProviderFees = 0;
    let lifetimeProviderFees = 0;
    for (const item of profitRows.rows) {
      if (String(item.provider || "datasika").toLowerCase() !== "techlink") continue;
      todayProviderFees += roundMoney(
        (Number(item.today_face || 0) * techlinkFeePercent) / 100 +
          techlinkFeeFlat * Number(item.today_count || 0),
      );
      lifetimeProviderFees += roundMoney(
        (Number(item.lifetime_face || 0) * techlinkFeePercent) / 100 +
          techlinkFeeFlat * Number(item.lifetime_count || 0),
      );
    }

    const row = summary.rows[0] || {};
    const todayFees = Number(row.today_fees || 0);
    const lifetimeFees = Number(row.lifetime_fees || 0);
    const customerFeePercent = fees.airtimeFeePercent;
    const customerFeeFlat = fees.airtimeFeeFlat;
    const providerFeePercent = activeProvider === "techlink" ? fees.techlinkFeePercent : 0;
    const providerFeeFlat = activeProvider === "techlink" ? fees.techlinkFeeFlat : 0;
    return res.json({
      success: true,
      data: {
        orders: list.rows.map((item: any) => ({
          ...airtimeOrderView(item as AirtimeOrderRow),
          user: {
            phone: item.user_phone,
            name: [item.first_name, item.last_name].filter(Boolean).join(" "),
          },
        })),
        total: list.rows.length,
        limit,
        offset,
        provider: { id: activeProvider, label: airtimeProviderLabel(activeProvider) },
        pricing: {
          customerFeePercent,
          customerFeeFlat,
          providerFeePercent,
          providerFeeFlat,
          // Techlink's own fee has to be entered before we can promise a
          // margin. A zero is only "known" for DataSika.
          providerFeeConfigured:
            activeProvider !== "techlink" || providerFeePercent > 0 || providerFeeFlat > 0,
        },
        summary: {
          todayCount: Number(row.today_count || 0),
          todayDelivered: Number(row.today_delivered || 0),
          todayFaceValue: Number(row.today_face_value || 0),
          todayFees,
          todayProviderFees: roundMoney(todayProviderFees),
          todayProfit: roundMoney(todayFees - todayProviderFees),
          todayRefunded: Number(row.today_refunded || 0),
          lifetimeFaceValue: Number(row.lifetime_face_value || 0),
          lifetimeFees,
          lifetimeProviderFees: roundMoney(lifetimeProviderFees),
          lifetimeProfit: roundMoney(lifetimeFees - lifetimeProviderFees),
          needsReview: Number(row.needs_review || 0),
        },
        providerBalance,
        providerBalanceNote,
        walletBalances,
      },
    });
  } catch (error: any) {
    console.error("Airtime admin list failed:", error?.message || error);
    return res.status(500).json({ success: false, error: "Could not load airtime orders." });
  }
}
router.get("/admin/orders", getAdminAirtimeOrders);

/**
 * GET /api/airtime/admin/provider — which provider new orders use.
 * POST /api/airtime/admin/provider { provider: "datasika" | "techlink" }
 * Existing orders keep the provider they were created with.
 */
export async function getAdminAirtimeProvider(req: Request, res: Response) {
  const admin = await checkAdminAuth(req, { fresh: true });
  if (admin.ok === false) {
    return res.status(admin.status).json({ success: false, error: admin.error });
  }
  const provider = await getAirtimeProvider();
  return res.json({
    success: true,
    data: {
      provider,
      label: airtimeProviderLabel(provider),
      options: (["datasika", "techlink"] as AirtimeProviderId[]).map((id) => ({
        id,
        label: airtimeProviderLabel(id),
      })),
    },
  });
}
router.get("/admin/provider", getAdminAirtimeProvider);

export async function setAdminAirtimeProvider(req: Request, res: Response) {
  const admin = await checkAdminAuth(req, { fresh: true });
  if (admin.ok === false) {
    return res.status(admin.status).json({ success: false, error: admin.error });
  }
  const provider = normalizeAirtimeProvider(req.body?.provider);
  if (!provider) {
    return res.status(400).json({ success: false, error: "Pick DataSika or Techlink GH." });
  }
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database not available" });
    }
    const updated = await query(
      `UPDATE platform_settings SET airtime_provider = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = (SELECT id FROM platform_settings ORDER BY id LIMIT 1)
       RETURNING id`,
      [provider],
    );
    // A brand-new database may not have the settings row yet.
    if (updated.rows.length === 0) {
      await query(`INSERT INTO platform_settings (airtime_provider) VALUES ($1)`, [provider]);
    }
    console.warn(`🔀 Airtime provider switched to ${airtimeProviderLabel(provider)}`);
    return res.json({
      success: true,
      data: { provider, label: airtimeProviderLabel(provider) },
      message: `${airtimeProviderLabel(provider)} now takes new airtime orders. Existing orders are unchanged.`,
    });
  } catch (error: any) {
    console.error("Error switching airtime provider:", error?.message || error);
    return res.status(500).json({ success: false, error: "Could not switch the airtime provider." });
  }
}
router.post("/admin/provider", setAdminAirtimeProvider);

/**
 * GET  /api/airtime/admin/fees — the four airtime fees and where each comes from.
 * POST /api/airtime/admin/fees { airtimeFeePercent?, airtimeFeeFlat?,
 *                               techlinkFeePercent?, techlinkFeeFlat? }
 *   A number sets it; null or "" clears it (the Render variable applies again).
 *   New orders use it at once; existing orders keep the fee they were charged.
 */
export async function getAdminAirtimeFees(req: Request, res: Response) {
  const admin = await checkAdminAuth(req, { fresh: true });
  if (admin.ok === false) {
    return res.status(admin.status).json({ success: false, error: admin.error });
  }
  return res.json({ success: true, data: await getAirtimeFeeSettings() });
}
router.get("/admin/fees", getAdminAirtimeFees);

export async function setAdminAirtimeFees(req: Request, res: Response) {
  const admin = await checkAdminAuth(req, { fresh: true });
  if (admin.ok === false) {
    return res.status(admin.status).json({ success: false, error: admin.error });
  }
  const checked = validateFeeInput(req.body);
  if (checked.ok === false) return res.status(400).json({ success: false, error: checked.error });
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database not available" });
    }
    await saveAirtimeFeeSettings(checked.values);
    const fees = await getAirtimeFeeSettings();
    console.warn(
      `💸 Airtime fees saved: you ${fees.airtimeFeePercent}% + GHS ${fees.airtimeFeeFlat}, ` +
        `Techlink ${fees.techlinkFeePercent}% + GHS ${fees.techlinkFeeFlat}`,
    );
    return res.json({ success: true, data: fees, message: "Airtime fees saved. New top-ups use them now." });
  } catch (error: any) {
    console.error("Error saving airtime fees:", error?.message || error);
    return res.status(500).json({ success: false, error: "Could not save the airtime fees." });
  }
}
router.post("/admin/fees", setAdminAirtimeFees);

/**
 * Refund an order whose provider outcome never arrived. Only for admin
 * review rows: a delivered top-up must not be refunded from here.
 */
export async function refundAirtimeOrderByAdmin(req: Request, res: Response) {
  const admin = await checkAdminAuth(req, { fresh: true });
  if (admin.ok === false) {
    return res.status(admin.status).json({ success: false, error: admin.error });
  }
  try {
    await ensureAirtimeOrdersTable();
    const order = await getAirtimeOrderById(req.params.orderId);
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found." });
    }
    if (order.status === "delivered") {
      return res.status(409).json({
        success: false,
        error: "This top-up was delivered. It cannot be refunded here.",
      });
    }
    if (order.is_refunded) {
      return res.json({
        success: true,
        data: { order: airtimeOrderView(order), alreadyRefunded: true },
      });
    }
    const refunded = await refundAirtimeOrder(
      order.id,
      `Refunded by admin ${admin.adminId} after review.`,
    );
    return res.json({
      success: true,
      data: { order: airtimeOrderView(refunded || order), alreadyRefunded: false },
    });
  } catch (error: any) {
    console.error("Airtime admin refund failed:", error?.message || error);
    return res.status(500).json({ success: false, error: "Could not refund that order." });
  }
}
router.post("/admin/orders/:orderId/refund", refundAirtimeOrderByAdmin);

export default router;
