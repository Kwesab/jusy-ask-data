/**
 * DataBossHub External API Integration Service (v1)
 * Handles communication with bbhubportal.com/api/v1 for MTN data orders
 *
 * Auth: X-API-KEY header
 * Base URL: https://bbhubportal.com/api/v1
 */

import { Agent, fetch } from "undici";
import { extractProviderOrderStatus, mapProviderStatus } from "./order-status";
import { getSecret } from "./provider-keys";

const isVerboseLogging = process.env.DEBUG_VERBOSE_LOGS === "true";

const databossDispatcher = new Agent({
  connectTimeout: 20_000,
});

// ── Interfaces ────────────────────────────────────────────────────────────────

interface DataBossBundle {
  bundle_network: string; // e.g. "Express(MTN)" (new API shape)
  data_plan: string;      // e.g. "1GB", "2GB"
  network?: string;       // legacy/alternate field name for bundle_network
  plan_name?: string;     // legacy/alternate field name for data_plan
  price?: number | string;
  available?: boolean;
  [key: string]: any;
}

interface DataBossBundlesResponse {
  status?: string;
  data?: DataBossBundle[] | { bundles?: DataBossBundle[]; [key: string]: any };
  bundles?: DataBossBundle[];
  [key: string]: any;
}

interface DataBossOrderResponse {
  status?: string;
  reference?: string;
  order_id?: string;
  message?: string;
  // Current API nests the payload under `data`
  data?: {
    reference?: string;
    purchase_id?: number | string;
    provider_order_id?: string;
    provider_reference?: string;
    status?: string;
    message?: string;
    [key: string]: any;
  };
  [key: string]: any;
}

interface DataBossOrderBody {
  network: string;
  data_plan: string;
  beneficiary: string;
  reference: string;
}

/** Transport-error retries for a single POST /order attempt. */
const MAX_ORDER_ATTEMPTS = 3;

interface DataBossOrderStatusResponse {
  status?: string;
  reference?: string;
  order_status?: string;
  network?: string;
  data_plan?: string;
  beneficiary?: string;
  // Current API nests the payload under `data`
  data?: {
    reference?: string;
    status?: string;
    network?: string;
    data_plan?: string;
    beneficiary?: string;
    [key: string]: any;
  };
  [key: string]: any;
}

interface DataBossBalanceResponse {
  status?: string;
  balance?: number | string;
  wallet_balance?: number | string;
  // Some API versions nest the payload under a `data` key
  data?: {
    balance?: number | string;
    wallet_balance?: number | string;
    [key: string]: any;
  };
  [key: string]: any;
}

// ── MTN network selection ─────────────────────────────────────────────────────
/**
 * DataBossHub exposes several MTN-family networks in the same /bundles payload:
 *   "MTN"            — standard route (preferred; same or cheaper than Express(MTN)
 *                      on every size: 1–4 GB, 9 GB, 10 GB and 100 GB are cheaper)
 *   "Express(MTN)"   — express route, used only as a fallback
 *   "MTN Unverified" — separate, pricier product that may need manual review
 *
 * The payload order is not contractual, so "first entry containing MTN" could
 * silently switch the product we fulfil with (and its cost) — e.g. 2 GB is
 * 8.04 under MTN but 8.05 under Express(MTN) and 8.40 under MTN Unverified.
 * The preference is therefore explicit and "Unverified" is never auto-selected.
 */
export const MTN_NETWORK_PRIORITY = ["MTN", "EXPRESS"];

/**
 * True when a network string is the separate "unverified" MTN product. It is
 * never auto-selected (see mtnNetworkRank) — it is only used as an explicit
 * fallback when the provider rejects a number as not MTN-verified.
 */
export function isMtnUnverifiedNetwork(network: unknown): boolean {
  const upper = String(network ?? "").toUpperCase().trim();
  return upper.includes("MTN") && upper.includes("UNVERIFIED");
}

/**
 * Detect the provider's "this number is not MTN-verified" rejection. Live text:
 *   "This number is not verified. Use MTN Unverified packages to place this order."
 *
 * The provider raises it before anything is delivered, so the same order can
 * safely be re-placed on the unverified product with the same reference. This is
 * a per-number condition, not a per-account one — it must never be cached.
 */
export function isMtnNumberNotVerifiedError(error: unknown): boolean {
  const message = String((error as any)?.message ?? error ?? "").toLowerCase();
  if (!message) return false;
  if (message.includes("not verified") || message.includes("isn't verified")) return true;
  return message.includes("unverified") && message.includes("package");
}

/**
 * Rank an MTN-family network for automatic fulfilment: lower wins, and -1 means
 * "never auto-fulfil with this network".
 *
 * The order of MTN_NETWORK_PRIORITY is the single source of truth — reordering
 * that list is all it takes to change which product auto-fulfilment buys.
 */
export function mtnNetworkRank(network: unknown): number {
  const upper = String(network ?? "").toUpperCase().trim();
  if (!upper.includes("MTN")) return -1;
  if (isMtnUnverifiedNetwork(upper)) return -1;

  for (let i = 0; i < MTN_NETWORK_PRIORITY.length; i++) {
    const token = MTN_NETWORK_PRIORITY[i];
    // The bare "MTN" token must match exactly so it never swallows "Express(MTN)".
    const matches = token === "MTN" ? upper === "MTN" : upper.includes(token);
    if (matches) return i;
  }

  return MTN_NETWORK_PRIORITY.length; // unrecognised MTN variant → last resort
}

// ── Service ───────────────────────────────────────────────────────────────────

/**
 * Non-MTN families this account sells, mapped to the provider's network names
 * (verified against the live /bundles catalogue). BIGTIME has no dedicated
 * product and fulfils as Airteltigo — see data-purchase.ts.
 */
export const DATABOSS_NON_MTN_FAMILIES = {
  telecel: ["Telecel"],
  airteltigo: ["Airteltigo"],
} as const;

export type DataBossNonMtnFamily = keyof typeof DATABOSS_NON_MTN_FAMILIES;

export function familyNetworksUpper(family: DataBossNonMtnFamily): string[] {
  return DATABOSS_NON_MTN_FAMILIES[family].map((n) => n.toUpperCase());
}

class DataBossHubService {
  private baseUrl = "https://bbhubportal.com/api/v1";
  /** Read on every call so a key replaced on the dashboard is used at once. */
  private get apiKey(): string {
    return getSecret("DATABOSSHUB_API_KEY");
  }

  // Bundle cache
  private cachedBundles: DataBossBundle[] | null = null;
  private cacheTimestamp = 0;
  private cacheTtlMs = 10 * 60 * 1000; // 10 minutes

  // Detected MTN network string (e.g. "Express(MTN)") — resolved on first use
  private mtnBundleNetwork: string | null = null;

  constructor() {
    if (!this.apiKey) {
      console.warn("⚠️ DATABOSSHUB_API_KEY not set in environment variables");
    }
  }

  private ensureConfigured() {
    if (!this.apiKey) {
      const error: any = new Error(
        "Server Configuration Error: Missing DataBossHub API Key (DATABOSSHUB_API_KEY)"
      );
      error.code = "DATABOSSHUB_CONFIG_MISSING";
      throw error;
    }
  }

  private buildHeaders() {
    return {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-API-KEY": this.apiKey,
    };
  }

  /**
   * Normalise a data volume string for comparison (e.g. "1 GB" → "1GB")
   */
  private normalizeVolume(vol: string): string {
    if (!vol) return "";
    const cleaned = vol.replace(/\s+/g, "").toUpperCase();
    const match = cleaned.match(/^(\d+(?:\.\d+)?)\s*(GB|MB|G|M)?$/);
    if (!match) return cleaned;
    const num = parseFloat(match[1]);
    const unit = match[2] || "GB";
    if (unit === "GB" || unit === "G") return `${num}GB`;
    if (unit === "MB" || unit === "M") {
      if (num === 1000 || num === 1024) return "1GB";
      if (num === 2000 || num === 2048) return "2GB";
      if (num === 3000 || num === 3072) return "3GB";
      if (num === 5000 || num === 5120) return "5GB";
      if (num === 10000 || num === 10240) return "10GB";
      return `${num}MB`;
    }
    return cleaned;
  }

  /**
   * fetch with a hard timeout so no provider call can hang past the gateway
   * (hangs previously surfaced as HTTP 504 with the order stuck in 'processing').
   */
  private async timedFetch(url: string, init: Record<string, any> = {}, timeoutMs = 25_000): Promise<any> {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e: any) {
      if (e?.name === "TimeoutError" || e?.name === "AbortError") {
        throw new Error(`DataBossHub request timed out after ${timeoutMs / 1000}s`);
      }
      throw e;
    }
  }

  /**
   * Flatten the current API envelope: payloads now arrive as
   * {status, data: {...}} while older versions put fields at the top level.
   * Returns a shallow merge with `data` spread on top so nested fields win.
   */
  private flattenEnvelope<T>(parsed: any): T {
    if (
      parsed &&
      typeof parsed === "object" &&
      parsed.data &&
      typeof parsed.data === "object" &&
      !Array.isArray(parsed.data)
    ) {
      // Never let a nested "status"/"message" shadow the envelope's own
      // top-level status unless the envelope lacks one.
      return {
        ...parsed,
        ...parsed.data,
        status: parsed.status ?? parsed.data.status,
      } as T;
    }
    return parsed as T;
  }

  /**
   * Parse API response, stripping any PHP-style warnings prefixed before the JSON.
   */
  private parseResponse<T>(text: string): T {
    try {
      return JSON.parse(text) as T;
    } catch {
      const jsonStart = text.indexOf("{");
      const jsonArrStart = text.indexOf("[");
      const start =
        jsonStart === -1
          ? jsonArrStart
          : jsonArrStart === -1
          ? jsonStart
          : Math.min(jsonStart, jsonArrStart);
      if (start > 0) {
        return JSON.parse(text.substring(start)) as T;
      }
      throw new Error("DataBossHub returned non-JSON response");
    }
  }

  /**
   * Normalise a bundle's field names: the current API returns `network`/`plan_name`,
   * older versions returned `bundle_network`/`data_plan`. Returns null for
   * unrecognised/invalid entries so they can be filtered out.
   */
  private normalizeBundle(b: any): DataBossBundle | null {
    if (!b || typeof b !== "object") return null;
    const bundle_network = String(
      b.bundle_network ?? b.network ?? ""
    ).trim();
    const data_plan = String(b.data_plan ?? b.plan_name ?? "").trim();
    if (!bundle_network || !data_plan) return null;
    return {
      ...b,
      bundle_network,
      data_plan,
    };
  }

  /**
   * Extract the bundle list from any known response shape:
   *   - { data: { bundles: [...] } }   (current API)
   *   - { data: [...] }                (older flat shape)
   *   - { bundles: [...] }
   *   - bare [...]
   */
  private extractRawBundleList(resData: any): any[] {
    return Array.isArray(resData?.data)
      ? resData.data
      : Array.isArray(resData?.data?.bundles)
      ? resData.data.bundles
      : Array.isArray(resData?.bundles)
      ? resData.bundles
      : Array.isArray(resData)
      ? resData
      : [];
  }

  private extractBundleList(resData: any): DataBossBundle[] {
    return this.extractRawBundleList(resData)
      .map((b) => this.normalizeBundle(b))
      .filter((b): b is DataBossBundle => b !== null);
  }

  /**
   * Fetch all available bundles from DataBossHub (cached 10 min)
   */
  async fetchBundles(forceRefresh = false): Promise<DataBossBundle[]> {
    this.ensureConfigured();

    const now = Date.now();
    if (
      !forceRefresh &&
      this.cachedBundles &&
      now - this.cacheTimestamp < this.cacheTtlMs
    ) {
      return this.cachedBundles;
    }

    if (isVerboseLogging) {
      console.log("📡 Fetching DataBossHub bundles list...");
    }

    const response = await this.timedFetch(`${this.baseUrl}/bundles`, {
      method: "GET",
      headers: this.buildHeaders(),
      dispatcher: databossDispatcher,
    });

    const text = await response.text();
    let resData: DataBossBundlesResponse;

    try {
      resData = this.parseResponse<DataBossBundlesResponse>(text);
    } catch (e) {
      console.error("❌ DataBossHub bundles API returned invalid JSON:", text.substring(0, 300));
      throw new Error("DataBossHub bundles returned invalid response format");
    }

    const rawList = this.extractRawBundleList(resData);
    const bundles = this.extractBundleList(resData);

    if (bundles.length === 0) {
      // An unreadable catalogue is a provider/adapter problem, NOT a missing
      // plan. Failing loudly here (instead of caching an empty list) is what
      // stops it being misreported downstream as "package size not found".
      const envelopeMessage =
        (resData as any)?.message ||
        (resData as any)?.error ||
        // Live error envelope nests the message: {status, data:{message,...}}
        (resData as any)?.data?.message ||
        (resData as any)?.data?.error ||
        "";
      const sampleKeys =
        rawList.length > 0 && rawList[0] && typeof rawList[0] === "object"
          ? Object.keys(rawList[0]).join(", ")
          : "(none)";
      const detail =
        rawList.length > 0
          ? `the response contained ${rawList.length} entries but none had a readable ` +
            `network/plan field (keys seen: ${sampleKeys}). The provider may have ` +
            `changed its field names, or this server is running an out-of-date build.`
          : `the response contained no bundle entries (HTTP ${response.status})` +
            (envelopeMessage ? `. Provider said: ${envelopeMessage}` : "");

      console.error(
        `❌ DataBossHub bundles response could not be used: ${detail} Raw head: ${text.substring(0, 300)}`
      );

      const error: any = new Error(
        `DataBossHub catalogue unavailable: ${detail} ` +
          `Check the API key/account, then GET /api/databosshub/products.`
      );
      error.code = "DATABOSSHUB_CATALOGUE_UNREADABLE";
      throw error;
    }

    this.cachedBundles = bundles;
    this.cacheTimestamp = now;

    // Auto-detect the MTN network we fulfil with. Priority-based so a
    // reordered payload cannot silently switch the product (see mtnNetworkRank).
    const preferredMtn = this.selectMtnBundles(bundles)[0];
    if (preferredMtn) {
      this.mtnBundleNetwork = preferredMtn.bundle_network;
    }

    if (isVerboseLogging) {
      console.log(`✅ Loaded ${bundles.length} bundles from DataBossHub. MTN network: ${this.mtnBundleNetwork}`);
    }

    return bundles;
  }

  /**
   * MTN bundles ordered by fulfilment priority, so a payload whose order
   * changes cannot silently switch the product we buy (see mtnNetworkRank).
   */
  private selectMtnBundles(bundles: DataBossBundle[]): DataBossBundle[] {
    return bundles
      .filter((b) => mtnNetworkRank(b.bundle_network) >= 0)
      .sort(
        (a, b) =>
          mtnNetworkRank(a.bundle_network) - mtnNetworkRank(b.bundle_network)
      );
  }

  /**
   * Resolve a package size string (e.g. "1GB") to the exact { bundle_network, data_plan }
   * values required by the POST /order endpoint.
   */
  async resolveBundlePlan(
    packageSize: string
  ): Promise<{ bundle_network: string; data_plan: string; price: number | null }> {
    const bundles = await this.fetchBundles();
    const target = this.normalizeVolume(packageSize);

    if (isVerboseLogging) {
      console.log(`🔍 Resolving DataBossHub bundle for "${target}" (raw: "${packageSize}")`);
    }

    // Only ever fulfil with plans the provider has flagged as available —
    // choosing an unavailable plan would fail AFTER the customer was charged.
    const normalizedPlan = (b: DataBossBundle) =>
      this.normalizeVolume(String(b.data_plan || ""));

    let catalogue = bundles;
    let mtnBundles = this.selectMtnBundles(catalogue);

    if (mtnBundles.length === 0) {
      // The cached catalogue may have come from a partial response — retry once
      catalogue = await this.fetchBundles(true);
      mtnBundles = this.selectMtnBundles(catalogue);
    }

    if (mtnBundles.length === 0) {
      const family = [
        ...new Set(
          catalogue
            .map((b) => String(b.bundle_network || ""))
            .filter((n) => n.toUpperCase().includes("MTN"))
        ),
      ];
      if (family.length > 0) {
        throw new Error(
          `DataBossHub returned only non-sellable MTN variants (${family.join(", ")}). ` +
            `Auto-fulfilment buys MTN networks in this order: ${MTN_NETWORK_PRIORITY.join(", ")}. ` +
            `Ask DataBossHub to enable the MTN/Express contract on this account.`
        );
      }

      const networks = [
        ...new Set(catalogue.map((b) => String(b.bundle_network || ""))),
      ]
        .filter(Boolean)
        .slice(0, 10)
        .join(", ");
      throw new Error(
        `DataBossHub returned ${catalogue.length} bundles but none for MTN ` +
          `(networks seen: [${networks}]). This account may not have the MTN/Express ` +
          `contract, or the /bundles field names changed. Check GET /api/databosshub/products.`
      );
    }

    let matched = this.matchPlanIn(mtnBundles, target);

    if (!matched) {
      // The exact plan exists but the provider flagged it unavailable — report
      // that, instead of the misleading "could not map package size".
      const unavailableHit = mtnBundles.find((b) => normalizedPlan(b) === target);
      if (unavailableHit) {
        throw new Error(
          `DataBossHub reports its MTN ${packageSize} plan as currently unavailable` +
            (unavailableHit.availability_message
              ? ` (${unavailableHit.availability_message})`
              : "") +
            `. Do not retry until the provider restocks it, or switch the MTN provider in System Config.`
        );
      }

      // Force refresh once and retry
      if (isVerboseLogging) {
        console.log("⚠️ Bundle not found in cache. Force refreshing...");
      }
      mtnBundles = this.selectMtnBundles(await this.fetchBundles(true));
      matched = this.matchPlanIn(mtnBundles, target);
    }

    // Last-known MTN list for the error message below
    const lastMtnSeen: DataBossBundle[] = mtnBundles;

    if (!matched) {
      const available = lastMtnSeen
        .map((b) => String(b.data_plan || ""))
        .filter(Boolean)
        .slice(0, 20);
      const networksSeen = [
        ...new Set(lastMtnSeen.map((b) => String(b.bundle_network || ""))),
      ].filter(Boolean);
      console.error(
        `❌ DataBossHub: no MTN bundle for "${packageSize}" (normalized: "${target}"). ` +
          `Networks: [${networksSeen.join(", ")}]. MTN bundles seen: ${lastMtnSeen.length}. ` +
          `Available plans: [${available.join(", ")}]`
      );
      throw new Error(
        `DataBossHub: Could not map package size "${packageSize}" to an available MTN bundle` +
          (networksSeen.length ? ` (networks tried: ${networksSeen.join(", ")})` : "") +
          `.` +
          (available.length ? ` Available MTN plans: [${available.join(", ")}].` : " No MTN bundles returned by provider.") +
          ` Use GET /api/databosshub/products for the full catalogue.`
      );
    }

    if (isVerboseLogging) {
      console.log(`✅ Resolved "${packageSize}" → network="${matched.bundle_network}" plan="${matched.data_plan}"`);
    }

    return {
      bundle_network: matched.bundle_network,
      data_plan: matched.data_plan,
      // Our price for this plan (what DataBossHub charges us), for profit.
      price: Number.isFinite(Number(matched.price)) ? Number(matched.price) : null,
    };
  }

  /**
   * Match a normalized package size against a network group. Only plans the
   * provider flagged as available are ever chosen — picking an unavailable plan
   * would fail AFTER the customer was charged. The partial fallback compares
   * normalized values on both sides, because the API returns plans like
   * "1 GB" / "7GB", so a raw includes() misses.
   */
  private matchPlanIn(list: DataBossBundle[], target: string): DataBossBundle | undefined {
    const normalizedPlan = (b: DataBossBundle) =>
      this.normalizeVolume(String(b.data_plan || ""));
    const ok = list.filter((b) => b.available !== false);
    return (
      ok.find((b) => normalizedPlan(b) === target) ||
      ok.find((b) => {
        const plan = normalizedPlan(b);
        return plan.includes(target) || target.includes(plan);
      })
    );
  }

  /**
   * Resolve a package size against a non-MTN family (Telecel / AirtelTigo).
   * Same refresh-and-report behaviour as the MTN resolver, without the
   * MTN-verified fallback (an MTN-only concept). Throws when the family has
   * no matching available plan — callers fall back to XrayGH.
   */
  /**
   * Today's list price for a size, whether or not the plan is available right
   * now. Only for profit estimates on older orders; never used to place one.
   * MTN prefers the plain MTN plan, like ordering does.
   */
  async listPriceFor(family: "mtn" | DataBossNonMtnFamily, packageSize: string): Promise<number | null> {
    const bundles = await this.fetchBundles();
    const target = this.normalizeVolume(packageSize);
    const candidates =
      family === "mtn"
        ? this.selectMtnBundles(bundles)
        : bundles.filter((b) => familyNetworksUpper(family).includes(String(b.bundle_network || "").toUpperCase()));
    const hit = candidates.find((b) => this.normalizeVolume(String(b.data_plan || "")) === target);
    const price = Number(hit?.price);
    return Number.isFinite(price) && price > 0 ? price : null;
  }

  async resolveBundlePlanForFamily(
    family: DataBossNonMtnFamily,
    packageSize: string
  ): Promise<{ bundle_network: string; data_plan: string; price: number | null }> {
    const wanted = familyNetworksUpper(family);
    const target = this.normalizeVolume(packageSize);

    let catalogue = await this.fetchBundles();
    let candidates = catalogue.filter((b) =>
      wanted.includes(String(b.bundle_network || "").toUpperCase())
    );
    if (candidates.length === 0) {
      catalogue = await this.fetchBundles(true);
      candidates = catalogue.filter((b) =>
        wanted.includes(String(b.bundle_network || "").toUpperCase())
      );
    }

    const label = family === "telecel" ? "Telecel" : "Airteltigo";
    if (candidates.length === 0) {
      const networksSeen = [...new Set(catalogue.map((b) => String(b.bundle_network || "")))]
        .filter(Boolean)
        .slice(0, 10)
        .join(", ");
      throw new Error(
        `DataBossHub has no ${label} bundles for this account (networks seen: [${networksSeen}]).`
      );
    }

    const matched = this.matchPlanIn(candidates, target);
    if (!matched) {
      const available = candidates
        .filter((b) => b.available !== false)
        .map((b) => String(b.data_plan || ""))
        .filter(Boolean)
        .slice(0, 20);
      throw new Error(
        `DataBossHub has no ${label} plan for "${packageSize}"` +
          (available.length ? ` (available ${label} plans: [${available.join(", ")}])` : " (no available plans)") +
          `.`
      );
    }

    return {
      bundle_network: matched.bundle_network,
      data_plan: matched.data_plan,
      // Our price for this plan (what DataBossHub charges us), for profit.
      price: Number.isFinite(Number(matched.price)) ? Number(matched.price) : null,
    };
  }
  private selectMtnUnverifiedBundles(bundles: DataBossBundle[]): DataBossBundle[] {
    return bundles.filter((b) => isMtnUnverifiedNetwork(b.bundle_network));
  }

  /**
   * Resolve a package size against the unverified MTN product. Used only when the
   * provider rejects a number as not MTN-verified and instructs us to place the
   * order on the unverified package instead.
   */
  async resolveUnverifiedBundlePlan(
    packageSize: string
  ): Promise<{ bundle_network: string; data_plan: string; price: number | null }> {
    const target = this.normalizeVolume(packageSize);

    let catalogue = await this.fetchBundles();
    let candidates = this.selectMtnUnverifiedBundles(catalogue);
    if (candidates.length === 0) {
      catalogue = await this.fetchBundles(true);
      candidates = this.selectMtnUnverifiedBundles(catalogue);
    }

    if (candidates.length === 0) {
      const networksSeen = [
        ...new Set(catalogue.map((b) => String(b.bundle_network || ""))),
      ]
        .filter(Boolean)
        .slice(0, 10)
        .join(", ");
      throw new Error(
        `DataBossHub rejected this number as not MTN-verified, and this account has no ` +
          `"MTN Unverified" bundles${networksSeen ? ` (networks seen: [${networksSeen}])` : ""}. ` +
          `Ask DataBossHub to enable unverified MTN packages, or fulfil this order manually.`
      );
    }

    const matched = this.matchPlanIn(candidates, target);
    if (!matched) {
      const available = candidates
        .filter((b) => b.available !== false)
        .map((b) => String(b.data_plan || ""))
        .filter(Boolean)
        .slice(0, 20);
      throw new Error(
        `DataBossHub rejected this number as not MTN-verified and has no "MTN Unverified" ` +
          `plan for "${packageSize}".` +
          (available.length ? ` Available unverified plans: [${available.join(", ")}].` : "")
      );
    }

    console.warn(
      `⚠️ DataBossHub: number is not MTN-verified — using "${matched.bundle_network}" ` +
        `(${matched.data_plan}) instead.`
    );

    return {
      bundle_network: matched.bundle_network,
      data_plan: matched.data_plan,
      // Our price for this plan (what DataBossHub charges us), for profit.
      price: Number.isFinite(Number(matched.price)) ? Number(matched.price) : null,
    };
  }

  /**
   * Check if an existing order already exists for a given reference
   * (idempotency guard before placing a new order)
   */
  async findExistingOrder(reference: string): Promise<DataBossOrderStatusResponse | null> {
    if (!reference) return null;
    try {
      const response = await this.timedFetch(
        `${this.baseUrl}/order-status?reference=${encodeURIComponent(reference)}`,
        {
          method: "GET",
          headers: this.buildHeaders(),
          dispatcher: databossDispatcher,
        }
      );

      if (response.status === 404) return null;

      const text = await response.text();
      let data: DataBossOrderStatusResponse;
      try {
        data = this.flattenEnvelope<DataBossOrderStatusResponse>(
          this.parseResponse<any>(text)
        );
      } catch {
        return null;
      }

      if (!data.reference && !data.order_id && !data.purchase_id) return null;

      // The envelope's "success" only means the lookup worked — read the
      // order's own status. A failed/cancelled order may be placed again.
      if (mapProviderStatus(extractProviderOrderStatus(data)) === "failed") return null;

      return data;
    } catch {
      return null;
    }
  }

  /**
   * Create a data order via POST /order.
   * family "mtn" keeps the MTN-verified/unverified flow; "telecel" and
   * "airteltigo" resolve directly against those catalogue families.
   */
  async createOrder(
    phoneNumber: string,
    packageSize: string,
    reference: string,
    family: "mtn" | DataBossNonMtnFamily = "mtn"
  ): Promise<DataBossOrderResponse> {
    this.ensureConfigured();

    // Idempotency guard
    const existing = await this.findExistingOrder(reference);
    if (existing) {
      console.log(
        `⚠️ DataBossHub idempotency: Order already exists for reference "${reference}" ` +
          `(status: ${existing.order_status || existing.status}). Returning existing.`
      );
      return {
        status: "success",
        reference: existing.reference || reference,
        order_id: existing.order_id,
        message: "Order already exists (idempotent)",
        ...existing,
      };
    }

    if (family !== "mtn") {
      const plan = await this.resolveBundlePlanForFamily(family, packageSize);
      const result = await this.placeOrder(
        {
          network: plan.bundle_network,
          data_plan: plan.data_plan,
          beneficiary: phoneNumber,
          reference,
        },
        MAX_ORDER_ATTEMPTS
      );
      console.log(
        `✅ DataBossHub order "${reference}" placed on "${plan.bundle_network}" for ${phoneNumber}`
      );
      return { ...result, fulfilment_network: plan.bundle_network, fulfilment_price: plan.price };
    }

    const primary = await this.resolveBundlePlan(packageSize);
    const primaryBody: DataBossOrderBody = {
      network: primary.bundle_network,
      data_plan: primary.data_plan,
      beneficiary: phoneNumber,
      reference,
    };

    let fulfilmentNetwork = primary.bundle_network;
    let fulfilmentPrice = primary.price;
    let result: DataBossOrderResponse;

    try {
      result = await this.placeOrder(primaryBody, MAX_ORDER_ATTEMPTS);
    } catch (error: any) {
      if (!isMtnNumberNotVerifiedError(error)) throw error;

      // The provider rejected the NUMBER, not the plan, and told us exactly how to
      // proceed: "Use MTN Unverified packages to place this order." Nothing was
      // delivered for the rejected attempt (it is a pre-fulfilment validation
      // error) and the reference is unchanged, so re-placing cannot double-deliver.
      // This is a per-number condition — never cached on the service instance.
      const fallback = await this.resolveUnverifiedBundlePlan(packageSize).catch(
        (resolveError: any) => {
          throw new Error(
            `DataBossHub rejected ${phoneNumber} as not MTN-verified, and no unverified ` +
              `replacement is available: ${resolveError?.message || "unknown error"}`
          );
        }
      );

      console.warn(
        `⚠️ DataBossHub: ${phoneNumber} is not MTN-verified — re-placing order "${reference}" ` +
          `on "${fallback.bundle_network}" (${fallback.data_plan}).`
      );

      try {
        result = await this.placeOrder(
          {
            network: fallback.bundle_network,
            data_plan: fallback.data_plan,
            beneficiary: phoneNumber,
            reference,
          },
          MAX_ORDER_ATTEMPTS
        );
      } catch (fallbackError: any) {
        throw new Error(
          `DataBossHub rejected ${phoneNumber} as not MTN-verified, and the fallback to ` +
            `"${fallback.bundle_network}" also failed: ${fallbackError?.message || "unknown error"}`
        );
      }

      fulfilmentNetwork = fallback.bundle_network;
      fulfilmentPrice = fallback.price;
      result = {
        ...result,
        message:
          `${result.message || "Order created"}. ${phoneNumber} is not MTN-verified, ` +
          `so this was placed on ${fallback.bundle_network} instead of ${primary.bundle_network}`,
        mtn_number_verified: false,
      };
    }

    console.log(
      `✅ DataBossHub order "${reference}" placed on "${fulfilmentNetwork}" for ${phoneNumber}`
    );

    return { ...result, fulfilment_network: fulfilmentNetwork, fulfilment_price: fulfilmentPrice };
  }

  /**
   * POST /order with retry/backoff for transport errors only. Provider *messages*
   * (validation rejections such as "number not verified") are surfaced immediately:
   * retrying a rejected order achieves nothing, and a retry loop must never risk
   * placing the same bundle twice.
   */
  private async placeOrder(
    body: DataBossOrderBody,
    maxAttempts: number
  ): Promise<DataBossOrderResponse> {
    const baseDelayMs = 2000;
    let lastError: any = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        if (isVerboseLogging) {
          console.log(`📡 Placing DataBossHub order (attempt ${attempt}/${maxAttempts}):`, body);
        }

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 20_000);

        try {
          const response = await fetch(`${this.baseUrl}/order`, {
            method: "POST",
            headers: this.buildHeaders(),
            body: JSON.stringify(body),
            signal: controller.signal,
            dispatcher: databossDispatcher,
          });

          const text = await response.text();
          let data: DataBossOrderResponse;

          try {
            // New API nests the order payload under `data`; flatten so
            // reference/order_id/status are readable at the top level.
            data = this.flattenEnvelope<DataBossOrderResponse>(
              this.parseResponse<any>(text)
            );
          } catch (parseErr) {
            // If body looks like it was placed but we can't parse, don't retry
            console.error(
              "❌ DataBossHub order API returned unrecoverable response. NOT retrying.",
              text.substring(0, 300)
            );
            throw new Error(
              "DataBossHub returned unrecoverable response. Order may have been placed. Check portal before retrying."
            );
          }

          if (isVerboseLogging) {
            console.log(`📡 DataBossHub API Response (status ${response.status}):`, data);
          }

          // Success: HTTP ok + (explicit success status, or a reference with
          // no explicit failure). A bare reference with a failed status must
          // NOT count — callers mark orders completed and pay commission on
          // this signal.
          const respStatus = String(data.status || "").toLowerCase();
          const explicitFailure = /fail|error|reject|cancel|declin/.test(respStatus);
          const hasOrderIdentity = Boolean(data.reference || data.order_id);
          const explicitSuccess = respStatus === "success" || respStatus === "successful";
          if (response.ok && !explicitFailure && (explicitSuccess || hasOrderIdentity)) {
            return data;
          }

          const providerMessage = data.message || "Order creation failed";
          console.error("❌ DataBossHub API error response:", { status: response.status, data });
          throw new Error(providerMessage);
        } finally {
          clearTimeout(timeoutId);
        }
      } catch (error: any) {
        lastError = error;

        const isTimeoutOrNetwork =
          error?.name === "AbortError" ||
          error?.code === "UND_ERR_CONNECT_TIMEOUT" ||
          error?.cause?.code === "UND_ERR_CONNECT_TIMEOUT" ||
          String(error?.message || "").toLowerCase().includes("fetch failed") ||
          String(error?.message || "").toLowerCase().includes("network");

        if (isTimeoutOrNetwork && attempt < maxAttempts) {
          const delay = baseDelayMs * attempt;
          console.warn(`⚠️ DataBossHub order attempt ${attempt} failed (network). Retrying in ${delay}ms...`);
          await new Promise((resolve) => setTimeout(resolve, delay));
          continue;
        }

        throw new Error(error.message || "Failed to create order with DataBossHub API");
      }
    }

    throw new Error(
      lastError?.message ||
        "External data provider (DataBossHub) is not responding. Please try again."
    );
  }

  /**
   * Get status of an existing order by reference
   */
  async getOrderStatus(reference: string): Promise<DataBossOrderStatusResponse> {
    this.ensureConfigured();

    if (isVerboseLogging) {
      console.log(`📡 Checking DataBossHub order status: ${reference}`);
    }

    const response = await this.timedFetch(
      `${this.baseUrl}/order-status?reference=${encodeURIComponent(reference)}`,
      {
        method: "GET",
        headers: this.buildHeaders(),
        dispatcher: databossDispatcher,
      }
    );

    const text = await response.text();
    let data: DataBossOrderStatusResponse;

    try {
      data = this.flattenEnvelope<DataBossOrderStatusResponse>(
        this.parseResponse<any>(text)
      );
    } catch {
      throw new Error("DataBossHub status API returned invalid format");
    }

    if (!response.ok) {
      throw new Error(data.message || `DataBossHub status API failed with status ${response.status}`);
    }

    return data;
  }

  /**
   * Get wallet balance
   */
  async getWalletBalance(): Promise<{ balance: number; raw: DataBossBalanceResponse }> {
    this.ensureConfigured();

    const response = await this.timedFetch(`${this.baseUrl}/balance`, {
      method: "GET",
      headers: this.buildHeaders(),
      dispatcher: databossDispatcher,
    });

    const text = await response.text();
    let data: DataBossBalanceResponse;

    try {
      data = this.parseResponse<DataBossBalanceResponse>(text);
    } catch {
      throw new Error("DataBossHub balance API returned invalid format");
    }

    if (!response.ok) {
      throw new Error(data.message || `DataBossHub balance API failed with status ${response.status}`);
    }

    // Log raw response to help diagnose field-name issues
    if (isVerboseLogging) {
      console.log("📡 DataBossHub balance raw response:", JSON.stringify(data));
    } else {
      // Always log a summary so we can confirm which field is used
      const rawBalance =
        data.balance ??
        data.wallet_balance ??
        data.data?.balance ??
        data.data?.wallet_balance ??
        0;
      console.log(
        `💰 DataBossHub balance resolved: ${Number(rawBalance)} | top-level keys: [${Object.keys(data).join(", ")}]`
      );
    }

    const rawBalance =
      data.balance ??
      data.wallet_balance ??
      data.data?.balance ??
      data.data?.wallet_balance ??
      0;
    return { balance: Number(rawBalance) || 0, raw: data };
  }

  /**
   * Ask DataBossHub whether MTN numbers can get normal (verified) bundles.
   * Free to call. A number that is not verified needs the MTN Unverified
   * product instead.
   */
  async verifyMtnNumbers(phoneNumbers: string[], timeoutMs = 25_000): Promise<{ phone: string; eligible: boolean; status: string }[]> {
    this.ensureConfigured();

    const response = await this.timedFetch(`${this.baseUrl}/checker/verify`, {
      method: "POST",
      headers: this.buildHeaders(),
      body: JSON.stringify({ phoneNumbers }),
      dispatcher: databossDispatcher,
    }, timeoutMs);

    const text = await response.text();
    let data: any;

    try {
      data = this.parseResponse<any>(text);
    } catch {
      throw new Error("DataBossHub verify API returned invalid format");
    }

    if (!response.ok) {
      throw new Error(data?.message || `DataBossHub verify API failed with status ${response.status}`);
    }

    const results = data?.data?.results ?? data?.results;
    if (!Array.isArray(results)) throw new Error("DataBossHub verify API returned no results");
    return results.map((r: any) => ({
      phone: String(r.phone_number ?? r.phone ?? ""),
      eligible: r.eligible === true,
      status: String(r.status ?? r.reason ?? ""),
    }));
  }

  /**
   * Fetch order list (for admin review / reconciliation)
   */
  async getOrders(limit = 50, offset = 0): Promise<any[]> {
    this.ensureConfigured();

    const response = await this.timedFetch(
      `${this.baseUrl}/orders?limit=${limit}&offset=${offset}`,
      {
        method: "GET",
        headers: this.buildHeaders(),
        dispatcher: databossDispatcher,
      }
    );

    const text = await response.text();
    let data: any;

    try {
      data = this.parseResponse<any>(text);
    } catch {
      throw new Error("DataBossHub orders API returned invalid format");
    }

    if (!response.ok) {
      throw new Error(data.message || `DataBossHub orders API failed with status ${response.status}`);
    }

    return Array.isArray(data.data) ? data.data : Array.isArray(data) ? data : [];
  }
}

export default new DataBossHubService();
