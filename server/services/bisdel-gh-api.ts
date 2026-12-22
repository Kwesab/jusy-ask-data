/**
 * Bisdel GH External API Integration Service
 * Handles communication with bisdelgh.com API for MTN data orders
 */

import { Agent, fetch } from "undici";
import { getSecret } from "./provider-keys";

const isVerboseLogging = process.env.DEBUG_VERBOSE_LOGS === "true";

// Node's fetch connect timeout override
const bisdelDispatcher = new Agent({
  connectTimeout: 20_000,
});

interface BisdelProduct {
  product_id: number;
  name: string;
  data_volume: string;
  validity_days: number;
  network: string;
  category?: string;
  api_price: number;
  has_custom_price?: boolean;
}

interface BisdelProductsResponse {
  success: boolean;
  code: number;
  data: {
    products: BisdelProduct[];
    [key: string]: any;
  };
  error?: string;
  timestamp: string;
}

interface BisdelOrderResponse {
  success: boolean;
  code: number;
  data: {
    success: boolean;
    order_id: number;
    order_reference: string;
    main_order_id: number;
    product: string;
    phone: string;
    quantity: number;
    unit_price: number;
    total_amount: number;
    status: string;
    balance_after: number;
  };
  error?: string;
  timestamp: string;
}

interface BisdelStatusResponse {
  success: boolean;
  code: number;
  data: {
    order_id: number;
    order_reference: string;
    external_order_id?: string | null;
    product_name: string;
    data_volume: string;
    customer_phone: string;
    quantity: number;
    unit_price: number;
    total_amount: number;
    status: string; // e.g., "pending", "completed", "failed", "processing"
    created_at: string;
    updated_at: string;
  };
  error?: string;
  timestamp: string;
}

interface BisdelBalanceResponse {
  success: boolean;
  code: number;
  data: {
    wallet_balance: number;
    total_spent: number;
    total_orders: number;
    currency: string;
    [key: string]: any;
  };
  error?: string;
  timestamp: string;
}

class BisdelGhService {
  // Base URL per official API docs (verified live 2026-09-08: balance GHS 1023.23).
  // Overridable via BISDEL_GH_BASE_URL without a code change (trailing slash stripped).
  private baseUrl = (process.env.BISDEL_GH_BASE_URL || "https://bisdelgh.com/api-user/api/xx1").replace(/\/+$/, "");
  /** Read on every call so a key replaced on the dashboard is used at once. */
  private get apiKey(): string {
    return getSecret("BISDEL_GH_API_KEY");
  }
  private get apiSecret(): string {
    return getSecret("BISDEL_GH_API_SECRET");
  }
  
  // Cache products in memory to avoid fetching for every single order
  private cachedProducts: BisdelProduct[] | null = null;
  private cacheTimestamp = 0;
  private cacheTtlMs = 10 * 60 * 1000; // 10 minutes

  constructor() {

    if (!this.apiKey) {
      console.warn("⚠️ BISDEL_GH_API_KEY not set in environment variables");
    }
    if (!this.apiSecret) {
      console.warn("⚠️ BISDEL_GH_API_SECRET not set in environment variables");
    }
  }

  private ensureConfigured() {
    if (!this.apiKey || !this.apiSecret) {
      const error: any = new Error(
        "Server Configuration Error: Missing Bisdel GH API Credentials (BISDEL_GH_API_KEY/SECRET)"
      );
      error.code = "BISDEL_GH_CONFIG_MISSING";
      throw error;
    }
  }

  private buildHeaders() {
    return {
      "Content-Type": "application/json",
      "X-API-Key": this.apiKey,
      "X-API-Secret": this.apiSecret,
    };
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
        throw new Error(`Bisdel GH request timed out after ${timeoutMs / 1000}s`);
      }
      throw e;
    }
  }

  /**
   * Helper to normalize data volumes for strict comparison (e.g. "1 GB" -> "1GB", "1000MB" -> "1GB")
   */
  private normalizeVolume(vol: string): string {
    if (!vol) return "";
    const cleaned = vol.replace(/\s+/g, "").toUpperCase();
    const match = cleaned.match(/^(\d+(?:\.\d+)?)\s*(GB|MB|G|M)?$/);
    if (!match) return cleaned;
    
    const num = parseFloat(match[1]);
    const unit = match[2] || "GB";
    
    if (unit === "GB" || unit === "G") {
      return `${num}GB`;
    }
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
   * Fetch all products from Bisdel GH
   */
  async fetchProducts(forceRefresh = false): Promise<BisdelProduct[]> {
    this.ensureConfigured();

    const now = Date.now();
    if (!forceRefresh && this.cachedProducts && now - this.cacheTimestamp < this.cacheTtlMs) {
      return this.cachedProducts;
    }

    try {
      if (isVerboseLogging) {
        console.log("📡 Fetching Bisdel GH products list...");
      }

      const response = await this.timedFetch(`${this.baseUrl}/products.php`, {
        method: "GET",
        headers: this.buildHeaders(),
        dispatcher: bisdelDispatcher,
      });

      const text = await response.text();
      let resData: BisdelProductsResponse;

      try {
        resData = JSON.parse(text);
      } catch (parseError) {
        console.error("❌ Bisdel GH products API returned invalid JSON:", text.substring(0, 200));
        throw new Error("Bisdel GH products returned invalid response format");
      }

      if (!response.ok || !resData.success) {
        console.error("❌ Bisdel GH products fetch failed:", resData);
        throw new Error(resData.error || `Products API failed with status ${response.status}`);
      }

      const products = resData.data?.products || [];
      this.cachedProducts = products;
      this.cacheTimestamp = now;

      if (isVerboseLogging) {
        console.log(`✅ Loaded ${products.length} products from Bisdel GH`);
      }

      return products;
    } catch (error: any) {
      console.error("❌ Failed to load Bisdel GH products:", error);
      throw error;
    }
  }

  /**
   * Resolve a package size (like "1GB" or "MTN 10GB") to a Bisdel GH product ID
   */
  async resolveProductId(packageSize: string): Promise<number> {
    const products = await this.fetchProducts();
    const targetVolume = this.normalizeVolume(packageSize);

    if (isVerboseLogging) {
      console.log(`🔍 Resolving product ID for volume: "${targetVolume}" (raw size: "${packageSize}")`);
    }

    // Try exact match on data_volume (MTN network only)
    let matched = products.find(
      (p) => p.network.toUpperCase() === "MTN" && this.normalizeVolume(p.data_volume) === targetVolume
    );

    // Fallback: search if size volume is inside the product name or data_volume
    if (!matched) {
      matched = products.find(
        (p) =>
          p.network.toUpperCase() === "MTN" &&
          (p.name.toUpperCase().includes(targetVolume) ||
            this.normalizeVolume(p.name).includes(targetVolume))
      );
    }

    if (!matched) {
      // Force refresh product catalog once and retry
      if (isVerboseLogging) {
        console.log("⚠️ Product not found in cache. Force refreshing catalog...");
      }
      const refreshedProducts = await this.fetchProducts(true);
      matched = refreshedProducts.find(
        (p) => p.network.toUpperCase() === "MTN" && this.normalizeVolume(p.data_volume) === targetVolume
      );
      if (!matched) {
        matched = refreshedProducts.find(
          (p) =>
            p.network.toUpperCase() === "MTN" &&
            (p.name.toUpperCase().includes(targetVolume) ||
              this.normalizeVolume(p.name).includes(targetVolume))
        );
      }
    }

    if (!matched) {
      throw new Error(`Bisdel GH: Could not map package size "${packageSize}" to an active MTN product.`);
    }

    if (isVerboseLogging) {
      console.log(`✅ Resolved MTN package "${packageSize}" to product ID ${matched.product_id} (${matched.name})`);
    }

    return matched.product_id;
  }

  /**
   * Idempotency check: verify an existing Bisdel order reference (XX1-...) is
   * still active before placing a new order. Returns the order data if found
   * and not failed/cancelled, null otherwise.
   *
   * NOTE: Bisdel's status endpoint only accepts their own order_reference
   * ("XX1-..."), not our external_order_id UUID. Call this only when you
   * already have a stored Bisdel reference from a previous attempt.
   */
  async findExistingOrder(bisdelReference: string): Promise<BisdelStatusResponse | null> {
    if (!bisdelReference || !bisdelReference.startsWith("XX1-")) return null;
    try {
      const response = await this.timedFetch(
        `${this.baseUrl}/status.php?order_reference=${encodeURIComponent(bisdelReference)}`,
        {
          method: "GET",
          headers: this.buildHeaders(),
          dispatcher: bisdelDispatcher,
        }
      );

      // 404 = reference not found on Bisdel — safe to place a new one
      if (response.status === 404) return null;

      const text = await response.text();
      let data: BisdelStatusResponse;
      try {
        data = JSON.parse(text);
      } catch {
        return null; // Can't parse → assume no existing order
      }

      if (!data.success || !data.data?.order_reference) return null;

      // Only treat as "already fulfilled" if not in a terminal failure state
      const existingStatus = (data.data.status || "").toLowerCase();
      if (existingStatus === "failed" || existingStatus === "cancelled") return null;

      return data;
    } catch {
      // Network error during idempotency check — proceed with placing order
      return null;
    }
  }

  /**
   * Create a data order
   */
  async createOrder(
    phoneNumber: string,
    packageSize: string,
    reference: string
  ): Promise<BisdelOrderResponse> {
    this.ensureConfigured();

    // ── Idempotency guard ──────────────────────────────────────────────────────
    // If the caller passes a known Bisdel reference (XX1-...) as the reference
    // arg, verify it with Bisdel before placing a new order. This handles the
    // case where a previous attempt got a parse error on our side but Bisdel
    // actually fulfilled the order.
    const existing = await this.findExistingOrder(reference);
    if (existing) {
      console.log(
        `⚠️ Idempotency: Bisdel already has order for reference "${reference}" ` +
        `(status: ${existing.data.status}). Returning existing order, skipping duplicate.`
      );
      const idempotentResponse: BisdelOrderResponse = {
        success: true,
        code: 200,
        data: {
          success: true,
          order_id: existing.data.order_id,
          order_reference: existing.data.order_reference,
          main_order_id: existing.data.order_id,
          product: existing.data.product_name,
          phone: existing.data.customer_phone,
          quantity: existing.data.quantity,
          unit_price: existing.data.unit_price,
          total_amount: existing.data.total_amount,
          status: existing.data.status,
          balance_after: 0,
        },
        timestamp: existing.timestamp,
      };
      return idempotentResponse;
    }
    // ──────────────────────────────────────────────────────────────────────────

    let productId = await this.resolveProductId(packageSize);

    const buildRequestBody = (pid: number) => ({
      product_id: pid,
      phone: phoneNumber,
      quantity: 1,
      external_order_id: reference,
    });

    const maxAttempts = 3;
    const baseDelayMs = 2000;
    let lastError: any = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        if (isVerboseLogging) {
          console.log(`📡 Placing Bisdel GH order (attempt ${attempt}/${maxAttempts}):`, {
            productId,
            phoneNumber,
            reference,
          });
        }

        const controller = new AbortController();
        const timeoutMs = 20000;
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const response = await fetch(`${this.baseUrl}/order.php`, {
            method: "POST",
            headers: this.buildHeaders(),
            body: JSON.stringify(buildRequestBody(productId)),
            signal: controller.signal,
            dispatcher: bisdelDispatcher,
          });

          const text = await response.text();
          let data: BisdelOrderResponse;

          try {
            data = JSON.parse(text);
          } catch (parseError) {
            // Bisdel sometimes prepends PHP warning HTML to an otherwise valid JSON
            // response (e.g. "Warning: Undefined variable $product...{...}").
            // The order IS placed on their side — DO NOT retry blindly.
            // Try to strip the HTML prefix and parse just the JSON portion.
            const jsonStart = text.indexOf("{");
            if (jsonStart > 0) {
              try {
                data = JSON.parse(text.substring(jsonStart));
                console.warn(
                  "⚠️ Bisdel GH API prepended PHP warnings to response — stripped and parsed JSON successfully.",
                  text.substring(0, Math.min(jsonStart, 300))
                );
              } catch {
                // PHP warnings present but no parseable JSON after them.
                // The order status is UNKNOWN — do NOT retry to avoid duplicates.
                console.error(
                  "❌ Bisdel GH API returned PHP warnings with no parseable JSON. Order status unknown — NOT retrying to prevent duplicates.",
                  text.substring(0, 300)
                );
                const unknownError: any = new Error(
                  "Bisdel GH returned unrecoverable response. Order may have been placed. Check Bisdel dashboard before retrying."
                );
                unknownError.bisdelStatusUnknown = true;
                throw unknownError;
              }
            } else {
              // Completely non-JSON response with no JSON object at all.
              console.error(
                "❌ Bisdel GH API returned completely non-JSON response. NOT retrying.",
                text.substring(0, 300)
              );
              const unknownError: any = new Error(
                "Bisdel GH returned unrecoverable response. Order may have been placed. Check Bisdel dashboard before retrying."
              );
              unknownError.bisdelStatusUnknown = true;
              throw unknownError;
            }
          }

          if (isVerboseLogging) {
            console.log(`📡 Bisdel GH API Response (status ${response.status}):`, data);
          }

          if (response.ok && data.success && data.data?.order_reference) {
            return data;
          }

          const providerMessage = data.error || "Order creation failed";
          console.error("❌ Bisdel GH API error response:", {
            status: response.status,
            data,
          });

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
          await new Promise((resolve) => setTimeout(resolve, delay));
          continue;
        }

        // A network/timeout error means we never confirmed whether Bisdel received and
        // processed the request — it may have. Preserve `bisdelStatusUnknown` from an
        // inner throw (e.g. the unparseable-response cases above), or set it now for a
        // timeout/network failure on the final attempt, so callers know not to blindly
        // refund or retry. A genuine API-level rejection (e.g. "insufficient balance")
        // is NOT ambiguous and is intentionally left untagged.
        const rethrown: any = new Error(error.message || "Failed to create order with Bisdel GH API");
        if (error?.bisdelStatusUnknown || isTimeoutOrNetwork) {
          rethrown.bisdelStatusUnknown = true;
        }
        throw rethrown;
      }
    }

    const finalError: any = new Error(
      lastError?.message || "External data provider (Bisdel GH) is not responding. Please try again."
    );
    finalError.bisdelStatusUnknown = true;
    throw finalError;
  }

  /**
   * Get status of an existing order
   */
  async getOrderStatus(orderReference: string): Promise<BisdelStatusResponse> {
    this.ensureConfigured();

    try {
      if (isVerboseLogging) {
        console.log(`📡 Checking Bisdel GH order status: ${orderReference}`);
      }

      const response = await this.timedFetch(
        `${this.baseUrl}/status.php?order_reference=${encodeURIComponent(orderReference)}`,
        {
          method: "GET",
          headers: this.buildHeaders(),
          dispatcher: bisdelDispatcher,
        }
      );

      const text = await response.text();
      let data: BisdelStatusResponse;

      try {
        data = JSON.parse(text);
      } catch (parseError) {
        console.error("❌ Bisdel GH status API returned non-JSON:", text.substring(0, 200));
        throw new Error(`Status API returned invalid format`);
      }

      if (!response.ok || !data.success) {
        console.error("❌ Bisdel GH status API error:", data);
        throw new Error(data.error || `Status API failed with status ${response.status}`);
      }

      return data;
    } catch (error: any) {
      console.error("❌ Bisdel GH status check failed:", error);
      throw error;
    }
  }

  /**
   * Get wallet balance
   */
  async getWalletBalance(): Promise<BisdelBalanceResponse> {
    this.ensureConfigured();

    try {
      const response = await this.timedFetch(`${this.baseUrl}/balance.php`, {
        method: "GET",
        headers: this.buildHeaders(),
        dispatcher: bisdelDispatcher,
      });

      const text = await response.text();
      let data: BisdelBalanceResponse;

      try {
        data = JSON.parse(text);
      } catch (parseError) {
        console.error("❌ Bisdel GH balance API returned non-JSON:", text.substring(0, 200));
        throw new Error("Balance API returned invalid format");
      }

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Failed to fetch wallet balance");
      }

      return data;
    } catch (error: any) {
      console.error("❌ Bisdel GH balance check failed:", error);
      throw error;
    }
  }
}

export default new BisdelGhService();
