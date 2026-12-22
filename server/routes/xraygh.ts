import { Request, Response } from "express";
import { checkAdminAuth } from "../utils/admin-auth";
import xrayghService from "../services/xraygh-api";
import dataPurchaseService from "../services/data-purchase";
import { query, isDatabaseAvailable } from "../database";

/**
 * These two endpoints place a REAL, paid order with the upstream provider
 * (real money leaves the platform's provider account balance) with no wallet
 * debit of any kind — they exist for internal/manual testing only and must
 * never be reachable without admin auth. The customer-facing purchase flows
 * (data-orders.ts, customer-requests.ts, developer-api.ts) call
 * dataPurchaseService directly and do their own wallet accounting; they do
 * not go through these HTTP routes.
 */
async function requireAdmin(req: Request): Promise<{ ok: boolean; error?: string }> {
  return checkAdminAuth(req, { fresh: true });
}

/**
 * Initiate a transaction via XrayGH API
 * POST /api/xraygh/initiate — RETIRED. All fulfilment runs on DataBossHub;
 * this endpoint exists only to fail loudly if anything still calls it.
 * History/status for legacy XrayGH orders remains available below.
 */
export async function initiateXrayGHTransaction(req: Request, res: Response) {
  return res.status(410).json({
    success: false,
    error: "XrayGH fulfilment is retired. All orders route through DataBossHub.",
    code: "XRAYGH_RETIRED",
  });
}

/**
 * Purchase data bundle (unified endpoint that routes to appropriate API)
 * POST /api/data-purchase
 */
export async function purchaseData(req: Request, res: Response) {
  try {
    const admin = await requireAdmin(req);
    if (!admin.ok) {
      return res.status(admin.error === "Admin access required" ? 403 : 401).json({
        success: false,
        error: admin.error || "Admin access required",
      });
    }

    const { network, phoneNumber, packageSize, orderId } = req.body;

    // Validate required fields
    if (!network || !phoneNumber || !packageSize) {
      return res.status(400).json({
        success: false,
        error: "Network, phoneNumber, and packageSize are required",
      });
    }

    // Generate reference if not provided
    const reference =
      orderId || `REF-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

    // Use unified data purchase service
    const result = await dataPurchaseService.purchaseData({
      network,
      phoneNumber,
      packageSize,
      reference,
    });

    // Store transaction in database if available
    if (isDatabaseAvailable() && orderId) {
      try {
        await query(
          `UPDATE orders 
             SET external_reference = $1, 
                 external_provider = $2
             WHERE id = $3`,
          [result.externalId || reference, result.provider, orderId],
        );
      } catch (dbError) {
        console.warn(
          "⚠️ Failed to update order with external reference:",
          dbError,
        );
        // Don't fail the request if DB update fails
      }
    }

    if (result.success) {
      res.json({
        success: true,
        data: result.data,
        message: result.message,
        provider: result.provider,
        externalId: result.externalId,
      });
    } else {
      const isConfigError =
        result.message?.includes(
          "Server Configuration Error: Missing Provider Keys",
        ) ||
        result.message?.includes(
          "Server Configuration Error: Missing Bisdel GH API Credentials",
        ) ||
        (result as any).code === "BISDEL_GH_CONFIG_MISSING";

      res.status(500).json({
        success: false,
        error: isConfigError
          ? "Server Configuration Error: Missing Provider Keys (BISDEL_GH_API_KEY / BISDEL_GH_API_SECRET)"
          : result.message,
        provider: result.provider,
        errorCode: isConfigError ? "BISDEL_GH_CONFIG_MISSING" : undefined,
      });
    }
  } catch (error: any) {
    console.error("Error purchasing data:", error);

    const isConfigError =
      error.code === "BISDEL_GH_CONFIG_MISSING" ||
      error.message?.includes(
        "Server Configuration Error: Missing Bisdel GH API Credentials",
      ) ||
      error.message?.includes(
        "Server Configuration Error: Missing Provider Keys",
      );

    res.status(500).json({
      success: false,
      error: isConfigError
        ? "Server Configuration Error: Missing Provider Keys (BISDEL_GH_API_KEY / BISDEL_GH_API_SECRET)"
        : error.message || "Failed to purchase data",
      errorCode: isConfigError ? "BISDEL_GH_CONFIG_MISSING" : undefined,
    });
  }
}

/**
 * Get transaction history from XrayGH API
 * GET /api/xraygh/history?network=ISHARE&reference=REF-123
 */
export async function getXrayGHHistory(req: Request, res: Response) {
  try {
    const { network, reference } = req.query;

    if (!network) {
      return res.status(400).json({
        success: false,
        error: "Network parameter is required",
      });
    }

    // Map network to XrayGH format (MTN not supported - use Bisdel GH)
    const xrayghNetwork = xrayghService.mapNetworkToXrayGH(network as string);
    if (!xrayghNetwork) {
      return res.status(400).json({
        success: false,
        error: `Unsupported network: ${network}. XrayGH supports: TELECEL, ISHARE (AT), BIGTIME. MTN uses Bisdel GH.`,
      });
    }

    // Get transaction history
    const result = await xrayghService.getTransactionHistory(
      xrayghNetwork,
      reference as string | undefined
    );

    res.json({
      success: result.code === 200,
      data: result.data,
      message: result.message,
    });
  } catch (error: any) {
    console.error("Error fetching XrayGH history:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch transaction history",
    });
  }
}
