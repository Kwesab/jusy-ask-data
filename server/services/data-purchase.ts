/**
 * Unified Data Purchase Service
 *
 * Two data providers. The admin picks the MAIN one on Site Settings >
 * Providers (`main_data_provider`); the other is the backup.
 *
 * Main = AFA Portal (default):
 *   - MTN, Telecel and AirtelTigo go to AFA Portal when it sells that bundle.
 *     MTN numbers that are not verified use AFA's "MTN Unverified" product.
 *   - A bundle AFA Portal does not sell (or BigTime) goes to DataBossHub.
 *     Nothing was placed at AFA Portal in that case, so this is safe.
 *   - If AFA Portal fails an order, it fails. There is no automatic retry at
 *     DataBossHub: the admin switches the main provider when AFA is down.
 * Main = DataBossHub:
 *   - Everything goes to DataBossHub as before. Unverified MTN numbers go to
 *     AFA Portal's "MTN Unverified" product.
 *
 * MTN Express ('mtn-express') always goes to AFA Portal.
 * Bisdel GH is no longer used for new orders; its code stays for status
 * checks on old orders. XrayGH is retired the same way.
 *
 * Every MTN order is checked first (DataBossHub's free number check); the
 * result is returned as numberCheck so callers store it on the order.
 */

import xrayghService from "./xraygh-api";
import bisdelGhService from "./bisdel-gh-api";
import dataBossHubService from "./databosshub-api";
import {
  AFA_PORTAL_EXPRESS_NETWORK,
  AFA_PORTAL_UNVERIFIED_NETWORK,
  afaPortalNetworkFor,
  getAfaPortalOrder,
  purchaseAfaPortalBundle,
  type AfaPortalPurchaseResult,
} from "./afa-portal-data";
import { normalizePhoneNumber } from "../utils/phone-validation";

export interface DataPurchaseRequest {
  network: string;
  phoneNumber: string;
  packageSize: string; // e.g., "1GB", "2GB", "1000MB"
  reference: string;   // Order ID or unique reference
}

export type DataProvider = "xraygh" | "bisdel-gh" | "databosshub" | "afaportal";

/** What the MTN number check said before sending. */
export type MtnNumberCheck = "verified" | "not_verified" | "unchecked";

export type MainDataProvider = "afaportal" | "databosshub";

/** The admin's main data provider. AFA Portal unless DataBossHub is chosen. */
export async function getMainDataProvider(): Promise<MainDataProvider> {
  try {
    const { query, isDatabaseAvailable } = await import("../database");
    if (!isDatabaseAvailable()) return "afaportal";
    const r = await query(`SELECT main_data_provider FROM platform_settings ORDER BY id LIMIT 1`);
    return r.rows[0]?.main_data_provider === "databosshub" ? "databosshub" : "afaportal";
  } catch {
    return "afaportal";
  }
}

/** Ask DataBossHub if MTN can deliver normal bundles to this number. Never throws. */
export async function checkMtnNumber(phone: string): Promise<MtnNumberCheck> {
  try {
    const [result] = await dataBossHubService.verifyMtnNumbers([phone], 8_000);
    if (!result) return "unchecked";
    return result.eligible ? "verified" : "not_verified";
  } catch (error: any) {
    console.warn(`⚠️ MTN number check failed for ${phone}, sending the normal way: ${error?.message || error}`);
    return "unchecked";
  }
}

export interface DataPurchaseResponse {
  success: boolean;
  provider: DataProvider;
  externalId?: string;
  message: string;
  // True when the provider call failed in a way that leaves the real-world outcome
  // unverified (ambiguous/unparseable response, or a network error after the request
  // was sent) — the provider may have already fulfilled the order. Callers must not
  // auto-refund or auto-retry when this is set; it needs a human to check the
  // provider dashboard and resolve it explicitly.
  statusUnknown?: boolean;
  /** MTN orders only: what the number check said, which decided the provider. */
  numberCheck?: MtnNumberCheck;
  /** What the provider charges us for this order (GHS), when known. */
  cost?: number;
  /** "provider" = the provider's own charge on the order; "price_list" = its bundle price when placed. */
  costSource?: "provider" | "price_list";
  data?: any;
}

/**
 * Read the active MTN provider from the DB platform_settings table.
 * Falls back to 'bisdel-gh' on any error so existing behaviour is preserved.
 */
async function getActiveMtnProvider(): Promise<"bisdel-gh" | "databosshub"> {
  try {
    const { query, isDatabaseAvailable } = await import("../database");
    if (!isDatabaseAvailable()) return "bisdel-gh";

    const result = await query(
      `SELECT COALESCE(mtn_provider, 'bisdel-gh') AS mtn_provider
       FROM platform_settings
       ORDER BY id
       LIMIT 1`
    );

    if (result.rows.length === 0) return "bisdel-gh";

    const provider = String(result.rows[0].mtn_provider || "bisdel-gh");
    return provider === "databosshub" ? "databosshub" : "bisdel-gh";
  } catch {
    // Column may not exist yet (pre-migration) — safe default
    return "bisdel-gh";
  }
}

/** DataBossHub's price for the plan it used (its bundle list price when placed). */
function dbhCost(result: any): { cost?: number; costSource?: "price_list" } {
  const price = Number(result?.fulfilment_price);
  return Number.isFinite(price) && price > 0 ? { cost: price, costSource: "price_list" } : {};
}

/** An AFA Portal purchase result as our response. */
function afaResponse(result: AfaPortalPurchaseResult, okMessage: string, failPrefix = ""): DataPurchaseResponse {
  if (result.ok) {
    const charged = Number(result.order?.amount);
    return {
      success: true,
      provider: "afaportal",
      externalId: result.reference,
      message: okMessage,
      data: result.order,
      ...(Number.isFinite(charged) && charged >= 0 ? { cost: charged, costSource: "provider" as const } : {}),
    };
  }
  return {
    success: false,
    provider: "afaportal",
    message: `${failPrefix}${result.error || "Failed to create order with AFA Portal"}`,
    statusUnknown: result.statusUnknown === true,
    data: result.order,
  };
}

class DataPurchaseService {
  /**
   * Purchase data bundle using the appropriate API based on network
   */
  async purchaseData(request: DataPurchaseRequest): Promise<DataPurchaseResponse> {
    // Providers want 0XXXXXXXXX — strip spaces, dashes and a 233 prefix.
    request = { ...request, phoneNumber: normalizePhoneNumber(request.phoneNumber) };
    const network = request.network.toLowerCase();

    // ── MTN Express (AFA Portal) ─────────────────────────────────────────────
    if (network === "mtn-express") {
      console.log(`🔄 [MTN Express] Routing to AFA Portal`);
      const result = await purchaseAfaPortalBundle({
        phone: request.phoneNumber,
        size: request.packageSize,
        reference: request.reference,
      });
      if (result.ok) {
        return {
          success: true,
          provider: "afaportal",
          externalId: result.reference,
          message: "Order created successfully",
          data: result.order,
        };
      }
      console.error(`❌ AFA Portal purchase failed: ${result.error}`);
      return {
        success: false,
        provider: "afaportal",
        message: result.error || "Failed to create order with AFA Portal",
        statusUnknown: result.statusUnknown === true,
        data: result.order,
      };
    }

    const main = await getMainDataProvider();
    const numberCheck = network === "mtn" ? await checkMtnNumber(request.phoneNumber) : undefined;
    const withCheck = (r: DataPurchaseResponse): DataPurchaseResponse => (numberCheck ? { numberCheck, ...r } : r);

    // ── Main: AFA Portal ───────────────────────────────────────────────────────
    if (main === "afaportal") {
      const afaNetwork = afaPortalNetworkFor(network, numberCheck);
      if (afaNetwork) {
        console.log(`🔄 [${request.network}] Routing to AFA Portal (${afaNetwork}, main provider)`);
        const result = await purchaseAfaPortalBundle({
          phone: request.phoneNumber,
          size: request.packageSize,
          reference: request.reference,
          network: afaNetwork,
        });
        // AFA Portal sells it: its answer is final (no automatic backup).
        if (!result.notSold) return withCheck(afaResponse(result, "Order created successfully"));
        console.log(`↪️ [${request.network}] ${result.error} Sending to DataBossHub.`);
      } else {
        console.log(`↪️ [${request.network}] AFA Portal does not sell this network. Sending to DataBossHub.`);
      }
      const backup =
        network === "mtn"
          ? await this.purchaseMtnDataBossHub(request)
          : await this.purchaseOtherNetwork(request, network);
      return withCheck(backup);
    }

    // ── Main: DataBossHub ──────────────────────────────────────────────────────
    if (network === "mtn") {
      return withCheck(await this.purchaseMtn(request, numberCheck!));
    }
    return this.purchaseOtherNetwork(request, network);
  }

  /** DataBossHub main, MTN: not verified → AFA Portal "MTN Unverified"; otherwise DataBossHub. */
  private async purchaseMtn(request: DataPurchaseRequest, numberCheck: MtnNumberCheck): Promise<DataPurchaseResponse> {
    if (numberCheck === "not_verified") {
      console.log(`🔄 [MTN] ${request.phoneNumber} is not verified, routing to AFA Portal`);
      return this.purchaseUnverifiedMtn(request);
    }
    const result = await this.purchaseMtnDataBossHub(request);
    // The number check was skipped or wrong, and DataBossHub refused the number
    // as not MTN-verified. It refuses before delivering anything, so the
    // unverified route is safe to try with the same reference.
    // Only when DataBossHub placed nothing: "no unverified replacement is
    // available". If its own unverified re-placement "also failed" (e.g. timed
    // out), that order may exist, so sending to AFA Portal could deliver twice.
    if (
      !result.success &&
      result.provider === "databosshub" &&
      /not MTN-verified|number is not verified/i.test(result.message) &&
      !/also failed/i.test(result.message)
    ) {
      console.log(`🔄 [MTN] DataBossHub says ${request.phoneNumber} is not verified, routing to AFA Portal`);
      return { ...(await this.purchaseUnverifiedMtn(request)), numberCheck: "not_verified" };
    }
    return result;
  }

  /** Unverified MTN numbers: AFA Portal. */
  private async purchaseUnverifiedMtn(request: DataPurchaseRequest): Promise<DataPurchaseResponse> {
    const result = await purchaseAfaPortalBundle({
      phone: request.phoneNumber,
      size: request.packageSize,
      reference: request.reference,
      network: AFA_PORTAL_UNVERIFIED_NETWORK,
    });
    if (!result.ok) console.error(`❌ AFA Portal purchase (unverified MTN) failed: ${result.error}`);
    return afaResponse(result, "Number not verified, sent to AFA Portal", "Number not verified, AFA Portal: ");
  }

  /** MTN at DataBossHub (the backup, or the main when the admin picks it). */
  private async purchaseMtnDataBossHub(request: DataPurchaseRequest): Promise<DataPurchaseResponse> {
    {
      try {
        console.log(`🔄 [MTN] Routing to DataBossHub`);
        const result = await dataBossHubService.createOrder(
          request.phoneNumber,
          request.packageSize,
          request.reference
        );

        const externalId =
          result.reference ||
          result.order_id ||
          request.reference;

        const respStatus = String(result.status || "").toLowerCase();
        if (
          respStatus === "success" ||
          respStatus === "successful" ||
          result.reference ||
          result.order_id
        ) {
          return {
            success: true,
            provider: "databosshub",
            externalId: String(externalId),
            message: result.message || "Order created successfully",
            data: result,
            ...dbhCost(result),
          };
        }

        throw new Error(result.message || "DataBossHub order failed");
      } catch (error: any) {
        console.error("❌ DataBossHub purchase failed:", error);
        return {
          success: false,
          provider: "databosshub",
          message: error.message || "Failed to create order with DataBossHub",
        };
      }
    }
  }

  /** Telecel and AirtelTigo: always DataBossHub. */
  private async purchaseOtherNetwork(request: DataPurchaseRequest, network: string): Promise<DataPurchaseResponse> {
    // ── Non-MTN (DataBossHub only — XrayGH retired) ──────────────────────
    // Telecel → Telecel family; iShare/BIGTIME → Airteltigo family (BIGTIME
    // has no dedicated product, so it fulfils as AirtelTigo data to the same
    // number — flagged in the logs per order). Anything DataBossHub cannot
    // map fails loudly; there is no fallback provider.
    const dbhFamily =
      network === "telecel"
        ? ("telecel" as const)
        : network === "at-ishare" ||
            network === "at-bigtime" ||
            network === "at" ||
            network === "airteltigo" ||
            network.includes("ishare") ||
            network.includes("bigtime")
          ? ("airteltigo" as const)
          : null;

    if (!dbhFamily) {
      return {
        success: false,
        provider: "databosshub",
        message: `Unsupported network: ${request.network}. Supported networks: MTN, Telecel, Airtel Tigo (ISHARE, BIGTIME)`,
      };
    }

    if (network === "at-bigtime" || network.includes("bigtime")) {
      console.warn(
        `⚠️ [BIGTIME] No dedicated product — fulfilling ${request.packageSize} for ${request.phoneNumber} as AirtelTigo via DataBossHub`
      );
    }

    try {
      console.log(`🔄 [${request.network}] Routing to DataBossHub`);
      const result = await dataBossHubService.createOrder(
        request.phoneNumber,
        request.packageSize,
        request.reference,
        dbhFamily,
      );
      const externalId = result.reference || result.order_id || request.reference;
      const respStatus = String(result.status || "").toLowerCase();
      if (
        respStatus === "success" ||
        respStatus === "successful" ||
        result.reference ||
        result.order_id
      ) {
        return {
          success: true,
          provider: "databosshub",
          externalId: String(externalId),
          message: result.message || "Order created successfully",
          data: result,
          ...dbhCost(result),
        };
      }
      throw new Error(result.message || "DataBossHub order failed");
    } catch (error: any) {
      console.error(`❌ DataBossHub [${request.network}] purchase failed:`, error);
      return {
        success: false,
        provider: "databosshub",
        message: error.message || "Failed to create order with DataBossHub",
      };
    }
  }

  /**
   * Get transaction status/history
   */
  async getTransactionStatus(
    network: string,
    reference: string,
    provider?: DataProvider
  ): Promise<any> {
    const networkLower = network.toLowerCase();

    if (!provider) {
      // No stored provider: MTN follows the admin switch, everything else
      // defaults to DataBossHub (XrayGH retired; legacy Xray rows carry the
      // stamp explicitly and still resolve below).
      provider = networkLower === "mtn"
        ? await getActiveMtnProvider()
        : networkLower === "mtn-express"
          ? "afaportal"
          : "databosshub";
    }

    if (provider === "afaportal") {
      return await getAfaPortalOrder(reference);
    }

    if (provider === "databosshub") {
      return await dataBossHubService.getOrderStatus(reference);
    }

    if (provider === "bisdel-gh") {
      return await bisdelGhService.getOrderStatus(reference);
    }

    // XrayGH
    const xrayghNetwork = xrayghService.mapNetworkToXrayGH(network);
    if (xrayghNetwork) {
      return await xrayghService.getTransactionHistory(xrayghNetwork, reference);
    }

    throw new Error(`Unable to get transaction status for network: ${network}`);
  }
}

// Export singleton instance
export default new DataPurchaseService();
