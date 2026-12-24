import { Request, Response } from "express";
import { query, pool, isDatabaseAvailable } from "../database";
import { getTableColumns } from "../utils/schema-cache";
import { deductWallet } from "./wallet";
import { validatePhoneNetworkMatch } from "../utils/phone-validation";
import { siteUrl } from "../utils/callback-url";
import { initializeTransaction, verifyTransaction, pesewasToGHS } from "../services/paystack";
import dataPurchaseService from "../services/data-purchase";
import { calculatePaymentAmount, roundCurrency } from "../utils/wallet";
import { checkRateLimitDb } from "../utils/rate-limiter";
import smsService from "../services/sms";
import { smsText } from "../services/sms-messages";
import { holdCommission, payCommission, type HeldCommission } from "../utils/pending-commissions";

/** Store what the MTN number check said before sending, for cross-checking. Never throws. */
async function saveMtnNumberCheck(orderId: string, check: string | undefined) {
  if (!check) return;
  await query(`UPDATE orders SET mtn_number_check = $2 WHERE id = $1`, [orderId, check]).catch((error: any) =>
    console.warn(`⚠️ Could not save the MTN number check for order ${orderId}: ${error?.message || error}`),
  );
}

// Submit a customer request (from QR code scan)
export async function createCustomerRequest(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { agentId, packageId, phoneNumber, network, packageName, packageSize, amount } = req.body;

    // Validate required fields
    if (!agentId || !packageId || !phoneNumber || !network || !packageName || !packageSize || !amount) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields",
      });
    }

    // Verify agent exists
    const agentResult = await query(
      "SELECT id, first_name, last_name FROM users WHERE id = $1 AND role != 'admin'",
      [agentId]
    );

    if (agentResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Agent not found",
      });
    }

    // Validate phone number matches package network
    const phoneValidation = validatePhoneNetworkMatch(phoneNumber, network);
    if (!phoneValidation.isValid) {
      return res.status(400).json({
        success: false,
        error: phoneValidation.error || "Phone number does not match package network",
      });
    }

    // Create the request — only if payment method is Paystack do we create
    // a pending row; for cash/manual it goes straight to pending approval.
    // Unpaid Paystack rows older than 30 minutes are auto-deleted by a cron.
    const result = await query(
      `INSERT INTO customer_requests
         (agent_id, package_id, phone_number, network, package_name, package_size, amount, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')
       RETURNING id, created_at`,
      [agentId, packageId, phoneNumber, network, packageName, packageSize, amount]
    );

    const request = result.rows[0];

    res.json({
      success: true,
      data: {
        requestId: request.id,
        createdAt: request.created_at,
      },
      message: "Request submitted successfully",
    });
  } catch (error) {
    console.error("Error creating customer request:", error);
    res.status(500).json({
      success: false,
      error: "Failed to submit request",
    });
  }
}

// Get pending requests for an agent
export async function getAgentPendingRequests(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { agentId } = req.params;

    // Ownership: agents see their own pending requests (admins exempt).
    {
      const { checkSelfOrAdmin } = await import("../utils/admin-auth");
      const self = await checkSelfOrAdmin(req, agentId);
      if (self.ok === false) {
        return res.status(self.status).json({ success: false, error: self.error });
      }
    }

    const result = await query(
      `SELECT cr.*, dp.base_price
       FROM customer_requests cr
       LEFT JOIN data_packages dp ON cr.package_id = dp.id
       WHERE cr.agent_id = $1 
         AND cr.status = 'pending'
         AND (cr.payment_method IS NULL OR cr.payment_method = 'cash')
       ORDER BY cr.created_at DESC`,
      [agentId]
    );

    res.json({
      success: true,
      data: result.rows,
      count: result.rows.length,
    });
  } catch (error) {
    console.error("Error fetching agent pending requests:", error);
    res.status(500).json({
      success: false,
      error: "Failed to fetch requests",
    });
  }
}

// Approve a customer request (agent clicks approve after receiving cash)
export async function approveCustomerRequest(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { requestId } = req.params;

    // Get the request
    const requestResult = await query(
      "SELECT * FROM customer_requests WHERE id = $1 AND status = 'pending'",
      [requestId]
    );

    if (requestResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Request not found or already processed",
      });
    }

    const request = requestResult.rows[0];

    // Ownership: only the link owner (whose wallet is debited) or an admin
    // may approve. An open endpoint here lets anyone spend any agent's balance.
    {
      const { checkSelfOrAdmin } = await import("../utils/admin-auth");
      const self = await checkSelfOrAdmin(req, request.agent_id);
      if (self.ok === false) {
        return res.status(self.status).json({ success: false, error: self.error });
      }
    }

    // Get link owner's role and referrer info
    const linkOwnerResult = await query(
      "SELECT id, role, referrer_id FROM users WHERE id = $1",
      [request.agent_id]
    );

    if (linkOwnerResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Link owner not found",
      });
    }

    const linkOwner = linkOwnerResult.rows[0];

    // Get package base_price
    const packageResult = await query(
      "SELECT base_price FROM data_packages WHERE id = $1",
      [request.package_id]
    );

    if (packageResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Package not found",
      });
    }

    const basePrice = Number(packageResult.rows[0].base_price || 0);
    // Never trust the stored request amount for money math: re-derive the
    // authoritative guest price from the link owner's configured pricing.
    // Otherwise a crafted request could mint commission out of thin air.
    const configuredPriceResult = await query(
      `SELECT guest_price FROM agent_package_prices
       WHERE agent_id = $1 AND package_id = $2 AND is_active = true`,
      [request.agent_id, request.package_id]
    );
    if (configuredPriceResult.rows.length === 0 || !configuredPriceResult.rows[0].guest_price) {
      return res.status(400).json({
        success: false,
        error: "No configured guest price for this package on this link",
      });
    }
    const guestPrice = Number(configuredPriceResult.rows[0].guest_price);
    
    // Calculate commissions based on link owner's role
    let amountToCharge = basePrice; // Default: agent pays base_price
    let profit = guestPrice - basePrice; // Default: agent's profit
    let referrerAgentId: string | null = null;
    let referrerCommissionAmount = 0;
    
    if (linkOwner.role === 'sub-agent' && linkOwner.referrer_id) {
      // Sub-agent QR link sale
      referrerAgentId = linkOwner.referrer_id;
      
      // Get referrer's sub_agent_price (what sub-agent pays)
      const referrerPriceResult = await query(
        `SELECT sub_agent_price FROM agent_package_prices 
         WHERE agent_id = $1 AND package_id = $2 AND is_active = true`,
        [linkOwner.referrer_id, request.package_id]
      );
      
      if (referrerPriceResult.rows.length === 0 || !referrerPriceResult.rows[0].sub_agent_price) {
        return res.status(400).json({
          success: false,
          error: "Sub-agent pricing not configured by referrer agent for this package",
        });
      }
      
      const referrerSubAgentPrice = Number(referrerPriceResult.rows[0].sub_agent_price);
      
      // CRITICAL VALIDATION: Ensure sub-agent's guest_price > referrer's sub_agent_price
      if (guestPrice <= referrerSubAgentPrice) {
        return res.status(400).json({
          success: false,
          error: `Invalid pricing: Sub-agent's guest price (GHS ${guestPrice.toFixed(2)}) must be greater than referrer's sub-agent price (GHS ${referrerSubAgentPrice.toFixed(2)})`,
        });
      }
      
      // CRITICAL VALIDATION: Ensure referrer's sub_agent_price >= base_price
      if (referrerSubAgentPrice < basePrice) {
        return res.status(400).json({
          success: false,
          error: `Invalid pricing: Referrer's sub-agent price (GHS ${referrerSubAgentPrice.toFixed(2)}) cannot be less than base price (GHS ${basePrice.toFixed(2)})`,
        });
      }
      
      amountToCharge = referrerSubAgentPrice; // Sub-agent pays referrer's sub_agent_price
      profit = guestPrice - referrerSubAgentPrice; // Sub-agent's profit
      referrerCommissionAmount = referrerSubAgentPrice - basePrice; // Referrer agent's profit
      
      // Final validation: Ensure commissions are positive
      if (profit <= 0) {
        return res.status(400).json({
          success: false,
          error: `Invalid commission calculation: Sub-agent profit would be GHS ${profit.toFixed(2)}`,
        });
      }
      
      if (referrerCommissionAmount <= 0) {
        return res.status(400).json({
          success: false,
          error: `Invalid commission calculation: Referrer agent profit would be GHS ${referrerCommissionAmount.toFixed(2)}`,
        });
      }
      
      console.log(`💰 Sub-agent cash payment commission breakdown:`);
      console.log(`   Customer paid: GHS ${guestPrice.toFixed(2)}`);
      console.log(`   Sub-agent (${linkOwner.id}) profit: GHS ${profit.toFixed(2)}`);
      console.log(`   Referrer agent (${referrerAgentId}) profit: GHS ${referrerCommissionAmount.toFixed(2)}`);
    } else {
      // Regular agent QR link sale
      // CRITICAL VALIDATION: Ensure agent's guest_price > base_price
      if (guestPrice <= basePrice) {
        return res.status(400).json({
          success: false,
          error: `Invalid pricing: Agent's guest price (GHS ${guestPrice.toFixed(2)}) must be greater than base price (GHS ${basePrice.toFixed(2)})`,
        });
      }
      
      // Final validation: Ensure commission is positive
      if (profit <= 0) {
        return res.status(400).json({
          success: false,
          error: `Invalid commission calculation: Agent profit would be GHS ${profit.toFixed(2)}`,
        });
      }
      
      console.log(`💰 Agent cash payment commission:`);
      console.log(`   Customer paid: GHS ${guestPrice.toFixed(2)}`);
      console.log(`   Agent (${linkOwner.id}) profit: GHS ${profit.toFixed(2)}`);
    }
    
    // Check if link owner has set their own pricing for this package (for validation)
    const agentPriceResult = await query(
      `SELECT guest_price, sub_agent_price, price as legacy_price
       FROM agent_package_prices 
       WHERE agent_id = $1 AND package_id = $2 AND is_active = true`,
      [request.agent_id, request.package_id]
    );
    
    let agentGuestPrice = null;
    if (agentPriceResult.rows.length > 0) {
      agentGuestPrice = agentPriceResult.rows[0].guest_price !== null 
        ? Number(agentPriceResult.rows[0].guest_price) 
        : null;
    }

    // Check if agent has sufficient wallet balance (only need base_price, not full amount)
    const agentResult = await query(
      "SELECT wallet_balance, commission_balance FROM users WHERE id = $1",
      [request.agent_id]
    );

    if (agentResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Agent not found",
      });
    }

    const agent = agentResult.rows[0];
    const availableBalance = Number(agent.wallet_balance);
    
    console.log("💰 Balance check:", {
      requestId,
      agentId: request.agent_id,
      walletBalance: agent.wallet_balance,
      availableBalance,
      guestPrice: guestPrice,
      agentGuestPrice: agentGuestPrice,
      basePrice: basePrice,
      amountToCharge: amountToCharge,
      profit: profit,
      packageName: request.package_name,
      network: request.network
    });
    
    // Warn if agent set guest_price lower than base_price (they'll lose money)
    if (agentGuestPrice !== null && agentGuestPrice < basePrice) {
      console.warn(`⚠️ Agent ${request.agent_id} set guest_price (${agentGuestPrice}) lower than base_price (${basePrice}). They will lose money on this transaction.`);
    }

    if (availableBalance < amountToCharge) {
      console.error("❌ Insufficient balance:", {
        availableBalance,
        amountToCharge,
        shortfall: amountToCharge - availableBalance
      });
      return res.status(400).json({
        success: false,
        error: `Insufficient wallet balance. Required: GHS ${amountToCharge.toFixed(2)} (base price)`,
      });
    }

    // Pinned client + row lock: the earlier reads above (request/linkOwner/package/pricing)
    // are unlocked, so two concurrent approve clicks (double-tap) on the same request could
    // both reach this point believing status is still 'pending'. Re-check under FOR UPDATE
    // before debiting/creating the order — otherwise the agent gets debited twice and two
    // orders get created for one cash sale, and if admin completes both, data goes out twice.
    const client = await pool.connect();
    let newBalance: number;

    try {
      await client.query("BEGIN");

      const lockedRequest = await client.query(
        "SELECT status FROM customer_requests WHERE id = $1 FOR UPDATE",
        [requestId]
      );
      if (lockedRequest.rows.length === 0 || lockedRequest.rows[0].status !== "pending") {
        await client.query("ROLLBACK");
        return res.status(404).json({
          success: false,
          error: "Request not found or already processed",
        });
      }

      // Debit agent's wallet by base_price (platform cost)
      // Agent pays base_price to platform, customer pays guest_price to agent
      // Profit (guest_price - base_price) will be credited as commission when admin completes the order
      // Atomic debit: re-verify balance under the user-row lock and debit
      // conditionally in one statement. The old code computed newBalance
      // from a pre-transaction read, so concurrent approves for the same
      // agent silently lost one debit (last-writer-wins).
      const lockedAgent = await client.query(
        "SELECT wallet_balance FROM users WHERE id = $1 FOR UPDATE",
        [request.agent_id]
      );
      if (lockedAgent.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ success: false, error: "Agent not found" });
      }
      const lockedBalance = Number(lockedAgent.rows[0].wallet_balance || 0);
      if (lockedBalance < amountToCharge) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error: `Insufficient wallet balance. Required: GHS ${amountToCharge.toFixed(2)} (base price)`,
        });
      }
      newBalance = lockedBalance - amountToCharge;

      // Update agent's wallet balance (debited by base_price)
      const debitResult = await client.query(
        "UPDATE users SET wallet_balance = wallet_balance - $1 WHERE id = $2 AND wallet_balance >= $1",
        [amountToCharge, request.agent_id]
      );
      if ((debitResult.rowCount ?? 0) === 0) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error: "Insufficient wallet balance (concurrent approval)",
        });
      }

      // Record wallet debit transaction (base_price)
      const transactionDescription = agentGuestPrice !== null && agentGuestPrice < basePrice
        ? `Customer request approved: ${request.package_name} for ${request.phone_number} (Charged GHS ${amountToCharge.toFixed(2)} - WARNING: guest_price ${agentGuestPrice.toFixed(2)} < base_price ${basePrice.toFixed(2)})`
        : `Customer request approved: ${request.package_name} for ${request.phone_number} (Charged GHS ${amountToCharge.toFixed(2)}, profit: GHS ${profit.toFixed(2)})`;

      await client.query(
        `INSERT INTO wallet_transactions (user_id, type, amount, description)
         VALUES ($1, 'debit', $2, $3)`,
        [
          request.agent_id,
          amountToCharge,
          transactionDescription
        ]
      );

      // Update request status
      await client.query(
        "UPDATE customer_requests SET status = 'approved', approved_at = NOW() WHERE id = $1",
        [requestId]
      );

      // Create an order in the orders table for tracking
      // NOTE: Commission will be credited when admin completes this order (status changes to 'completed')
      // Set payment_method = 'cash' to identify this as a QR link sale (not a direct purchase)
      const orderResult = await client.query(
        `INSERT INTO orders (user_id, package_id, phone_number, network, package_name, package_size, amount, status, payment_method, created_at, base_price_at_purchase)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', 'cash', NOW(), $8)
         RETURNING id`,
        [
          request.agent_id,
          request.package_id,
          request.phone_number,
          request.network,
          request.package_name,
          request.package_size,
          guestPrice, // Authoritative configured price, NOT the stored request amount
          basePrice,
        ]
      );

      // Update package statistics (use base_price for revenue tracking)
      try {
        await client.query(
          "UPDATE data_packages SET total_orders = total_orders + 1, revenue = revenue + $1 WHERE id = $2",
          [basePrice, request.package_id]
        );
      } catch (statsError: any) {
        console.warn("Package stats update failed (non-critical):", statsError.message);
        // Continue even if stats update fails
      }

      await client.query("COMMIT");

      // The agent has paid — send the data now rather than waiting for an admin.
      const newOrderId = orderResult.rows[0].id;
      void import("../services/order-status-poller").then(({ wakeOrderStatusPoller }) => wakeOrderStatusPoller());
      void smsService.send(
        request.phone_number,
        "qr_purchase",
        smsText.qrPurchase({ pkg: request.package_name, recipient: request.phone_number, amount: guestPrice }),
      );
      void import("./data-orders")
        .then(({ autoSendOrder }) => autoSendOrder(newOrderId))
        .catch((error) => console.error(`⚠️ Automatic send of order ${newOrderId} failed to start:`, error?.message || error));

      // CRITICAL: Verify balance from database after commit
      const verifyBalanceResult = await query(
        "SELECT wallet_balance FROM users WHERE id = $1",
        [request.agent_id]
      );

      const actualBalance = verifyBalanceResult.rows.length > 0
        ? Number(verifyBalanceResult.rows[0].wallet_balance || 0)
        : newBalance;

      console.log(`✅ Customer request approved - Order created and sent to the provider:`);
      console.log(`   Link owner: ${linkOwner.id} (role: ${linkOwner.role})`);
      console.log(`   Customer paid (guest_price): GHS ${guestPrice.toFixed(2)}`);
      console.log(`   Link owner charged: GHS ${amountToCharge.toFixed(2)}`);
      console.log(`   Wallet debited: GHS ${amountToCharge.toFixed(2)}`);
      console.log(`   New wallet balance: GHS ${actualBalance.toFixed(2)}`);
      if (linkOwner.role === 'sub-agent') {
        console.log(`   Sub-agent commission (will be credited on completion): GHS ${profit.toFixed(2)}`);
        if (referrerCommissionAmount > 0) {
          console.log(`   Referrer agent (${referrerAgentId}) commission (will be credited on completion): GHS ${referrerCommissionAmount.toFixed(2)}`);
        }
      } else {
        console.log(`   Agent commission (will be credited on completion): GHS ${profit.toFixed(2)}`);
      }
      if (agentGuestPrice !== null && agentGuestPrice < basePrice) {
        console.warn(`   ⚠️ WARNING: Link owner set guest_price (${agentGuestPrice.toFixed(2)}) lower than base_price (${basePrice.toFixed(2)}). They will lose GHS ${(basePrice - agentGuestPrice).toFixed(2)} on this transaction.`);
      }

      res.json({
        success: true,
        data: {
          newBalance: actualBalance, // Return ACTUAL database balance
          orderId: orderResult.rows[0].id,
          profitPending: profit, // Profit that will be credited on completion
        },
        message: "Request approved and order created. Commission will be credited when admin completes the order.",
      });
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("Error approving customer request:", error);
    res.status(500).json({
      success: false,
      error: "Failed to approve request",
    });
  }
}

// Reject a customer request
export async function rejectCustomerRequest(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { requestId } = req.params;

    // Ownership first: only the link owner or an admin may reject.
    {
      const ownerResult = await query(
        "SELECT agent_id FROM customer_requests WHERE id = $1",
        [requestId]
      );
      if (ownerResult.rows.length === 0) {
        return res.status(404).json({
          success: false,
          error: "Request not found or already processed",
        });
      }
      const { checkSelfOrAdmin } = await import("../utils/admin-auth");
      const self = await checkSelfOrAdmin(req, ownerResult.rows[0].agent_id);
      if (self.ok === false) {
        return res.status(self.status).json({ success: false, error: self.error });
      }
    }

    const result = await query(
      "UPDATE customer_requests SET status = 'rejected', rejected_at = NOW() WHERE id = $1 AND status = 'pending' RETURNING id",
      [requestId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Request not found or already processed",
      });
    }

    res.json({
      success: true,
      message: "Request rejected",
    });
  } catch (error) {
    console.error("Error rejecting customer request:", error);
    res.status(500).json({
      success: false,
      error: "Failed to reject request",
    });
  }
}

// Get agent by username
export async function getAgentByUsername(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { username } = req.params;

    // Check if username column exists (cached)
    let hasUsernameColumn = false;
    try {
      hasUsernameColumn = (await getTableColumns("users")).has("username");
    } catch (error: any) {
      // Handle DNS/connection errors gracefully
      if (error.code === 'ENOTFOUND' || error.code === 'ECONNREFUSED' || error.code === 'ETIMEDOUT') {
        console.error("⚠️ Database connection error (DNS/Network):", error.code);
        console.error("   Hostname:", error.hostname || "unknown");
        console.error("   This usually indicates a network connectivity issue or DNS resolution problem");
        return res.status(503).json({
          success: false,
          error: "Database connection unavailable. Please check your network connection and try again.",
        });
      }
      console.log("⚠️ Could not check for username column:", error.message || error);
    }

    if (!hasUsernameColumn) {
      return res.status(404).json({
        success: false,
        error: "Username feature not available yet. Please contact the admin.",
      });
    }

    // Build SELECT query with username only if column exists
    let selectColumns = "id, phone, first_name, last_name, role";
    if (hasUsernameColumn) {
      selectColumns += ", username";
    }

    let result;
    try {
      result = await query(
        `SELECT ${selectColumns} FROM users WHERE username = $1 AND role != 'admin' AND is_active = true`,
        [username]
      );
    } catch (queryError: any) {
      // Handle DNS/connection errors specifically
      if (queryError.code === 'ENOTFOUND' || queryError.code === 'ECONNREFUSED' || queryError.code === 'ETIMEDOUT') {
        console.error("⚠️ Database connection error:", queryError.code);
        console.error("   Hostname:", queryError.hostname || "unknown");
        return res.status(503).json({
          success: false,
          error: "Database connection unavailable. Please check your network connection and try again.",
        });
      }
      throw queryError; // Re-throw other errors
    }

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Agent not found or inactive. Please check the username is correct.",
      });
    }

    res.json({
      success: true,
      data: result.rows[0],
    });
  } catch (error: any) {
    console.error("Error fetching agent by username:", error);
    // Check for connection errors in the outer catch as well
    if (error.code === 'ENOTFOUND' || error.code === 'ECONNREFUSED' || error.code === 'ETIMEDOUT') {
      return res.status(503).json({
        success: false,
        error: "Database connection unavailable. Please check your network connection and try again.",
      });
    }
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch agent",
    });
  }
}

// Initialize Paystack payment for customer request
export async function initializePaystackCustomerRequest(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { agentId, packageId, phoneNumber, network, packageName, packageSize, amount } = req.body;

    // Rate limit: max 10 QR initializations per IP per minute to prevent Paystack quota burn
    const qrRl = await checkRateLimitDb(`qr_init:${req.ip}:${agentId}`, 10, 60_000);
    if (!qrRl.allowed) {
      return res.status(429).json({ success: false, error: "Too many QR payment attempts. Please wait a minute." });
    }

    // Validate required fields
    if (!agentId || !packageId || !phoneNumber || !network || !packageName || !packageSize || !amount) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: agentId, packageId, phoneNumber, network, packageName, packageSize, amount",
      });
    }

    // Use a unique email for each public guest payment to keep Paystack customers distinct
    const emailBase = process.env.GUEST_PAYMENT_EMAIL || "guest@jehucal.com";

    // Validate phone number matches package network
    const phoneValidation = validatePhoneNetworkMatch(phoneNumber, network);
    if (!phoneValidation.isValid) {
      return res.status(400).json({
        success: false,
        error: phoneValidation.error || "Phone number does not match package network",
      });
    }

    // Get agent/sub-agent info (including username for callback URL)
    const agentResult = await query(
      "SELECT id, role, referrer_id, first_name, last_name, username FROM users WHERE id = $1 AND role IN ('agent', 'sub-agent')",
      [agentId]
    );

    if (agentResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Agent or sub-agent not found",
      });
    }

    const linkOwner = agentResult.rows[0];
    const username = linkOwner.username || linkOwner.id; // Fallback to ID if no username
    let guestPrice = Number(amount);

    // Get package details
    const packageResult = await query(
      "SELECT id, base_price FROM data_packages WHERE id = $1",
      [packageId]
    );

    if (packageResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Package not found",
      });
    }

    const packageData = packageResult.rows[0];
    const basePrice = Number(packageData.base_price || 0);

    // Get pricing info for commission calculation
    let costToDeduct = basePrice; // Default for agents
    let commissionAmount = guestPrice - basePrice; // Default for agents (agent's profit)
    let referrerAgentId: string | null = null; // For sub-agent scenarios
    let referrerCommissionAmount = 0; // Referrer agent's commission (sub_agent_price - base_price)

    if (linkOwner.role === 'sub-agent') {
      // Sub-agent QR link sale: customer pays sub-agent's guest_price
      // Sub-agent gets: guest_price - referrer's sub_agent_price
      // Referrer agent gets: sub_agent_price - base_price
      if (!linkOwner.referrer_id) {
        return res.status(400).json({
          success: false,
          error: "Sub-agent has no referrer agent configured",
        });
      }

      referrerAgentId = linkOwner.referrer_id;

      // Get sub-agent's own guest_price (what customer pays)
      const subAgentPriceResult = await query(
        `SELECT guest_price FROM agent_package_prices 
         WHERE agent_id = $1 AND package_id = $2 AND is_active = true`,
        [linkOwner.id, packageId]
      );
      
      // Get referrer's sub_agent_price (what sub-agent pays)
      const referrerPriceResult = await query(
        `SELECT sub_agent_price FROM agent_package_prices 
         WHERE agent_id = $1 AND package_id = $2 AND is_active = true`,
        [linkOwner.referrer_id, packageId]
      );

      if (subAgentPriceResult.rows.length === 0 || !subAgentPriceResult.rows[0].guest_price) {
        return res.status(400).json({
          success: false,
          error: "Sub-agent has not set a guest price for this package",
        });
      }

      // The buy page only displays the configured guest price — the client
      // amount must match it exactly, otherwise a tampered page could
      // overcharge guests or skew commissions.
      const configuredGuestPrice = Number(subAgentPriceResult.rows[0].guest_price);
      if (Math.abs(guestPrice - configuredGuestPrice) > 0.01) {
        return res.status(400).json({
          success: false,
          error: `Price mismatch: this package costs GHS ${configuredGuestPrice.toFixed(2)}. Please reload the page and try again.`,
        });
      }
      guestPrice = configuredGuestPrice;
      if (referrerPriceResult.rows.length === 0 || !referrerPriceResult.rows[0].sub_agent_price) {
        return res.status(400).json({
          success: false,
          error: "Sub-agent pricing not configured by referrer agent for this package",
        });
      }
      
      // Sub-agent pays referrer's sub_agent_price when fulfilling order
      const referrerSubAgentPrice = Number(referrerPriceResult.rows[0].sub_agent_price);
      
      // CRITICAL VALIDATION: Ensure sub-agent's guest_price > referrer's sub_agent_price
      // Otherwise sub-agent would lose money or break even
      if (guestPrice <= referrerSubAgentPrice) {
        return res.status(400).json({
          success: false,
          error: `Invalid pricing: Sub-agent's guest price (GHS ${guestPrice.toFixed(2)}) must be greater than referrer's sub-agent price (GHS ${referrerSubAgentPrice.toFixed(2)})`,
        });
      }
      
      // CRITICAL VALIDATION: Ensure referrer's sub_agent_price >= base_price
      // Otherwise referrer agent would lose money
      if (referrerSubAgentPrice < basePrice) {
        return res.status(400).json({
          success: false,
          error: `Invalid pricing: Referrer's sub-agent price (GHS ${referrerSubAgentPrice.toFixed(2)}) cannot be less than base price (GHS ${basePrice.toFixed(2)})`,
        });
      }
      
      costToDeduct = referrerSubAgentPrice;
      
      // Calculate TWO commissions:
      // 1. Sub-agent's commission: guest_price - referrer's sub_agent_price
      commissionAmount = guestPrice - costToDeduct;
      
      // 2. Referrer agent's commission: referrer's sub_agent_price - base_price
      referrerCommissionAmount = referrerSubAgentPrice - basePrice;
      
      // Final validation: Ensure commissions are positive
      if (commissionAmount <= 0) {
        return res.status(400).json({
          success: false,
          error: `Invalid commission calculation: Sub-agent commission would be GHS ${commissionAmount.toFixed(2)}`,
        });
      }
      
      if (referrerCommissionAmount <= 0) {
        return res.status(400).json({
          success: false,
          error: `Invalid commission calculation: Referrer agent commission would be GHS ${referrerCommissionAmount.toFixed(2)}`,
        });
      }
      
      console.log(`💰 Sub-agent QR sale commission breakdown:`);
      console.log(`   Customer pays: GHS ${guestPrice.toFixed(2)}`);
      console.log(`   Sub-agent (${linkOwner.id}) commission: GHS ${commissionAmount.toFixed(2)} (${guestPrice.toFixed(2)} - ${costToDeduct.toFixed(2)})`);
      console.log(`   Referrer agent (${referrerAgentId}) commission: GHS ${referrerCommissionAmount.toFixed(2)} (${costToDeduct.toFixed(2)} - ${basePrice.toFixed(2)})`);
    } else {
      // Regular agent QR link sale — same tamper guard: the buy page only
      // shows the agent's configured guest_price, so enforce it here.
      const agentPriceResult = await query(
        `SELECT guest_price FROM agent_package_prices
         WHERE agent_id = $1 AND package_id = $2 AND is_active = true`,
        [agentId, packageId]
      );
      if (agentPriceResult.rows.length === 0 || !agentPriceResult.rows[0].guest_price) {
        return res.status(400).json({
          success: false,
          error: "This package is not available on this agent's link",
        });
      }
      const configuredGuestPrice = Number(agentPriceResult.rows[0].guest_price);
      if (Math.abs(guestPrice - configuredGuestPrice) > 0.01) {
        return res.status(400).json({
          success: false,
          error: `Price mismatch: this package costs GHS ${configuredGuestPrice.toFixed(2)}. Please reload the page and try again.`,
        });
      }
      guestPrice = configuredGuestPrice;

      // CRITICAL VALIDATION: Ensure agent's guest_price > base_price
      if (guestPrice <= basePrice) {
        return res.status(400).json({
          success: false,
          error: `Invalid pricing: Agent's guest price (GHS ${guestPrice.toFixed(2)}) must be greater than base price (GHS ${basePrice.toFixed(2)})`,
        });
      }
      
      // Final validation: Ensure commission is positive
      if (commissionAmount <= 0) {
        return res.status(400).json({
          success: false,
          error: `Invalid commission calculation: Agent commission would be GHS ${commissionAmount.toFixed(2)}`,
        });
      }
      
      console.log(`💰 Agent QR sale commission:`);
      console.log(`   Customer pays: GHS ${guestPrice.toFixed(2)}`);
      console.log(`   Agent (${agentId}) commission: GHS ${commissionAmount.toFixed(2)} (${guestPrice.toFixed(2)} - ${basePrice.toFixed(2)})`);
    }

    // Platform-funded flow: No agent balance check - platform pays for data from main API
    // Customer pays via Paystack → platform fulfills → agent gets commission

    // Calculate payment amount: guest_price + 2% Paystack fee
    const paymentAmount = roundCurrency(calculatePaymentAmount(guestPrice));
    const paystackFee = paymentAmount - guestPrice;

    // Generate unique reference (used also to make email unique per Paystack transaction)
    const reference = `CUST_REQ_${agentId}_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

    // Maintain the @jehucal.com domain but make the local-part unique using the reference
    const [localPart, domain] = emailBase.split("@");
    const uniqueTag = reference.slice(-8); // short unique suffix
    const email = domain
      ? `${localPart || "guest"}+${uniqueTag}@${domain}`
      : emailBase;

    // Prepare metadata
    const metadata = {
      type: "customer_request",
      agentId: agentId, // Link owner (agent or sub-agent)
      packageId: packageId,
      phoneNumber: phoneNumber,
      network: network,
      packageName: packageName,
      packageSize: packageSize,
      guestPrice: guestPrice, // Amount that will be credited (before fee)
      paymentAmount: paymentAmount, // Amount customer pays (includes 2% fee)
      paystackFee: paystackFee,
      costToDeduct: costToDeduct,
      commissionAmount: commissionAmount, // Link owner's commission (sub-agent's profit if sub-agent, agent's profit if agent)
      linkOwnerRole: linkOwner.role,
      referrerAgentId: referrerAgentId || null, // Only set for sub-agent scenarios
      referrerCommissionAmount: referrerCommissionAmount, // Referrer agent's commission (sub_agent_price - base_price)
    };

    // Initialize Paystack transaction
    // Customer pays guest_price + 2% Paystack fee
    // Use frontend URL for callback (not backend URL)
    const cleanFrontendUrl = siteUrl(`${req.protocol}://${req.get("host")}`);
    // Include package ID and phone in callback URL so frontend can restore state
    const callbackUrl = `${cleanFrontendUrl}/buy/${username}?payment=success&reference=${reference}&packageId=${packageId}&phone=${encodeURIComponent(phoneNumber)}`;
    
    console.log(`🔗 Paystack callback URL: ${callbackUrl}`);
    
    const paystackResponse = await initializeTransaction(
      email,
      paymentAmount, // Customer pays guest_price + 2% fee
      reference,
      callbackUrl,
      metadata
    );

    if (!paystackResponse.status) {
      return res.status(500).json({
        success: false,
        error: paystackResponse.message || "Failed to initialize payment",
      });
    }

    // Store pending customer request
    await query(
      `INSERT INTO customer_requests (agent_id, package_id, phone_number, network, package_name, package_size, amount, status, payment_method, payment_reference)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', 'paystack', $8)`,
      [agentId, packageId, phoneNumber, network, packageName, packageSize, guestPrice, reference]
    );

    res.json({
      success: true,
      data: {
        authorization_url: paystackResponse.data.authorization_url,
        access_code: paystackResponse.data.access_code,
        reference: paystackResponse.data.reference,
      },
    });
  } catch (error: any) {
    console.error("Error initializing Paystack customer request:", error);
    console.error("Error stack:", error.stack);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to initialize payment",
      details: process.env.NODE_ENV === 'development' ? error.stack : undefined,
    });
  }
}

/**
 * Process a Paystack customer request payment (QR data purchase).
 * Called by both the verify endpoint (redirect callback) and Paystack webhook.
 * Idempotent: skips if already processed.
 */
interface QrFinalizeInput {
  orderId: string;
  provider: string;
  externalId: string;
  providerReply: unknown;
  agentId: string;
  commissionAmount: number;
  packageName: string;
  phoneNumber: string;
  linkOwnerRole: string;
  referrerAgentId: string | null;
  referrerCommissionAmount: number;
}

/**
 * Record a provider-accepted QR order, atomically. Commission is only paid
 * once the data is delivered: if the provider already reports delivery it is
 * paid now, otherwise it is held and paid when the order completes. Locks the
 * order and does nothing if a provider is already recorded, and the
 * commission rows carry fixed transaction_ids (unique index), so it can never
 * finalize or pay twice.
 */
async function finalizeQrPurchase(i: QrFinalizeInput): Promise<"finalized" | "already-finalized"> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query(
      `SELECT external_provider, amount FROM orders WHERE id = $1 FOR UPDATE`,
      [i.orderId],
    );
    if (locked.rows[0]?.external_provider) {
      await client.query("ROLLBACK");
      return "already-finalized";
    }

    // Accepted by the provider is not delivered: stay "processing" unless the
    // provider already reports delivery; the status checker finishes it.
    const { statusAfterPlacement } = await import("../services/order-status");
    const placedStatus = statusAfterPlacement(i.providerReply);
    await client.query(
      `UPDATE orders
       SET status = $4::VARCHAR(20), external_provider = $1, external_reference = $2,
           completed_at = CASE WHEN $4::TEXT = 'completed' THEN NOW() ELSE completed_at END
       WHERE id = $3`,
      [i.provider, i.externalId, i.orderId, placedStatus],
    );

    const delivered = placedStatus === "completed";
    const settle = (c: HeldCommission) => (delivered ? payCommission(client, c) : holdCommission(client, c));

    if (i.commissionAmount > 0) {
      await settle({
        orderId: i.orderId,
        userId: i.agentId,
        amount: i.commissionAmount,
        description: `Commission (QR sale): ${i.packageName} for ${i.phoneNumber} - ${i.linkOwnerRole === "sub-agent" ? "Sub-agent profit" : "Agent profit"}`,
        transactionId: `COMM_${i.orderId}_LINKOWNER`,
      });
      console.log(`✅ Commission ${delivered ? "credited" : "held until delivery"} for link owner (${i.agentId}): GHS ${i.commissionAmount.toFixed(2)}`);
    }

    if (i.referrerAgentId && i.referrerCommissionAmount > 0) {
      const referrer = await client.query("SELECT id FROM users WHERE id = $1", [i.referrerAgentId]);
      if (referrer.rows.length > 0) {
        await settle({
          orderId: i.orderId,
          userId: i.referrerAgentId,
          amount: i.referrerCommissionAmount,
          description: `Commission (Sub-agent QR sale): ${i.packageName} for ${i.phoneNumber} - Referrer agent profit from sub-agent sale`,
          transactionId: `COMM_${i.orderId}_REFERRER`,
        });
        console.log(`✅ Commission ${delivered ? "credited" : "held until delivery"} for referrer agent (${i.referrerAgentId}): GHS ${i.referrerCommissionAmount.toFixed(2)}`);
      } else {
        console.error(`❌ Referrer agent ${i.referrerAgentId} not found - commission not credited!`);
      }
    }

    await client.query("COMMIT");
    if (delivered) {
      // Already delivered: the buyer gets the "delivered" text instead.
      void import("./data-orders")
        .then(({ afterOrderDelivered }) => afterOrderDelivered(i.orderId))
        .catch((error) => console.warn(`⚠️ Delivered text for ${i.orderId} failed:`, error?.message || error));
    } else {
      void smsService.send(
        i.phoneNumber,
        "qr_purchase",
        smsText.qrPurchase({ pkg: i.packageName, recipient: i.phoneNumber, amount: Number(locked.rows[0]?.amount || 0) }),
      );
    }
    return "finalized";
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Order sending is Manual: keep a paid QR order for the admin instead of
 * sending it. The commission is held with its exact amounts (paid when the
 * order is delivered, like every QR sale), the buyer gets the usual "order
 * received" text, and held_manual keeps the recovery sweep away from it.
 */
async function holdQrPurchaseForAdmin(
  i: Omit<QrFinalizeInput, "provider" | "externalId" | "providerReply">,
): Promise<"held" | "already-handled"> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query(
      `SELECT external_provider, held_manual, amount FROM orders WHERE id = $1 FOR UPDATE`,
      [i.orderId],
    );
    const row = locked.rows[0];
    if (!row || row.external_provider || row.held_manual) {
      await client.query("ROLLBACK");
      return "already-handled";
    }
    const note = "Paid by card. Order sending is Manual: send it from the Orders page.";
    await client.query(
      `UPDATE orders SET held_manual = true,
              admin_notes = CASE WHEN admin_notes IS NULL OR admin_notes = '' THEN $2::TEXT ELSE admin_notes || E'\n' || $2::TEXT END
       WHERE id = $1`,
      [i.orderId, note],
    );
    if (i.commissionAmount > 0) {
      await holdCommission(client, {
        orderId: i.orderId,
        userId: i.agentId,
        amount: i.commissionAmount,
        description: `Commission (QR sale): ${i.packageName} for ${i.phoneNumber} - ${i.linkOwnerRole === "sub-agent" ? "Sub-agent profit" : "Agent profit"}`,
        transactionId: `COMM_${i.orderId}_LINKOWNER`,
      });
    }
    if (i.referrerAgentId && i.referrerCommissionAmount > 0) {
      const referrer = await client.query("SELECT id FROM users WHERE id = $1", [i.referrerAgentId]);
      if (referrer.rows.length > 0) {
        await holdCommission(client, {
          orderId: i.orderId,
          userId: i.referrerAgentId,
          amount: i.referrerCommissionAmount,
          description: `Commission (Sub-agent QR sale): ${i.packageName} for ${i.phoneNumber} - Referrer agent profit from sub-agent sale`,
          transactionId: `COMM_${i.orderId}_REFERRER`,
        });
      }
    }
    await client.query("COMMIT");
    void smsService.send(
      i.phoneNumber,
      "qr_purchase",
      smsText.qrPurchase({ pkg: i.packageName, recipient: i.phoneNumber, amount: Number(row.amount || 0) }),
    );
    return "held";
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

/**
 * A paid QR purchase whose order was reserved but never finished (e.g. the save
 * after provider placement failed). Ask the provider whether the order exists —
 * never place a new one. Found: finish recording it and pay the commissions.
 * Not found: flag it for an admin to place or refund.
 */
async function recoverInterruptedQrPurchase(
  reference: string,
  orderId: string,
): Promise<{ success: boolean; error?: string; data?: any }> {
  const verification = await verifyTransaction(reference);
  if (!verification.status || verification.data?.status !== "success") {
    return { success: false, error: "Payment could not be confirmed with Paystack.", data: { retryable: true } };
  }
  const m: any = (verification.data as any).metadata || {};

  const dataBossHub = (await import("../services/databosshub-api")).default;
  const existing: any = await dataBossHub.findExistingOrder(orderId).catch(() => null);
  if (!existing) {
    await query(
      `UPDATE orders SET needs_manual_review = true,
              review_reason = 'Customer paid (Paystack ${reference}) but no provider order was found. Place it or refund.'
       WHERE id = $1`,
      [orderId],
    );
    console.error(`⚠️ QR purchase ${reference}: paid, no provider order found — flagged for review`);
    return { success: true, data: { orderId, needsReview: true } };
  }

  const outcome = await finalizeQrPurchase({
    orderId,
    provider: "databosshub",
    externalId: String(existing.reference || existing.data?.reference || orderId),
    providerReply: existing,
    agentId: m.agentId,
    commissionAmount: Number(m.commissionAmount || 0),
    packageName: m.packageName,
    phoneNumber: m.phoneNumber,
    linkOwnerRole: m.linkOwnerRole,
    referrerAgentId: m.referrerAgentId || null,
    referrerCommissionAmount: Number(m.referrerCommissionAmount || 0),
  });
  console.log(`🩹 Recovered interrupted QR purchase ${reference} → order ${orderId} (${outcome})`);
  return { success: true, data: { orderId, recovered: outcome === "finalized" } };
}

export async function processCustomerRequestPayment(
  reference: string
): Promise<{ success: boolean; error?: string; data?: any }> {
  // Idempotency: skip if already processed (handles both redirect + webhook firing)
  const existingOrder = await query(
    `SELECT id, status, external_provider, COALESCE(held_manual, false) AS held_manual,
            (created_at < NOW() - INTERVAL '3 minutes') AS stale
     FROM orders WHERE external_reference = $1 LIMIT 1`,
    [reference]
  );
  // Held for the admin (order sending is Manual): nothing to recover.
  if (existingOrder.rows[0]?.held_manual && existingOrder.rows[0].status === "pending") {
    return { success: true, data: { orderId: existingOrder.rows[0].id, status: "pending", waitingForAdmin: true } };
  }
  // An order reserved for this payment but never finished (placed with the
  // provider, then the save failed) would otherwise be "already processed"
  // forever. Recover it — never by placing a second provider order.
  const reserved = existingOrder.rows[0];
  if (reserved && reserved.status === "pending" && !reserved.external_provider && reserved.stale) {
    return await recoverInterruptedQrPurchase(reference, reserved.id);
  }
  if (existingOrder.rows.length > 0) {
    console.log(`✅ Customer request ${reference} already processed (order exists) - skipping`);
    return {
      success: true,
      data: { orderId: existingOrder.rows[0].id, status: existingOrder.rows[0].status, alreadyProcessed: true },
    };
  }

  const existingApproved = await query(
    `SELECT id FROM customer_requests WHERE payment_reference = $1 AND status = 'approved' LIMIT 1`,
    [reference]
  );
  if (existingApproved.rows.length > 0) {
    console.log(`✅ Customer request ${reference} already approved - skipping`);
    return { success: true, data: { alreadyProcessed: true } };
  }

  // Verify with Paystack API
  console.log(`🔍 Verifying Paystack customer request with reference: ${reference}`);
  const verification = await verifyTransaction(reference);

  if (!verification.status) {
    console.error(`❌ Paystack verification failed for ${reference}:`, verification.message);
    return {
      success: false,
      error: verification.message || "Transaction verification failed",
    };
  }

  const transactionData = verification.data;

  // Check if transaction was successful
  if (transactionData.status !== "success") {
    const paystackStatus = transactionData.status || "unknown";
    const gatewayResponse = transactionData.gateway_response || "";
    console.warn(
      `⚠️ QR purchase ${reference} Paystack status: ${paystackStatus} — ${gatewayResponse}`,
    );

    const stillProcessing = ["pending", "ongoing", "processing", "open"].includes(
      paystackStatus.toLowerCase(),
    );
    if (stillProcessing) {
      return {
        success: false,
        error:
          "Payment is still being processed by Paystack. Please wait a moment and try again.",
        data: { retryable: true, paystackStatus },
      };
    }

    await query(
      `UPDATE customer_requests 
       SET status = 'rejected', payment_reference = $1 
       WHERE payment_reference = $1`,
      [reference],
    );
    return {
      success: false,
      error: `Payment ${paystackStatus}: ${gatewayResponse}`,
      data: { paystackStatus },
    };
  }

  const metadata: any = (transactionData as any).metadata || {};
  const agentId = metadata.agentId; // Link owner (agent or sub-agent)
  const packageId = metadata.packageId;
  const phoneNumber = metadata.phoneNumber;
  const network = metadata.network;

  const packageName = metadata.packageName;
  const packageSize = metadata.packageSize;
  const guestPrice = Number(metadata.guestPrice || 0); // Amount credited (before fee)
  const costToDeduct = Number(metadata.costToDeduct || 0);
  const commissionAmount = Number(metadata.commissionAmount || 0); // Link owner's commission
  const linkOwnerRole = metadata.linkOwnerRole;
  const referrerAgentId = metadata.referrerAgentId || null;
  const referrerCommissionAmount = Number(metadata.referrerCommissionAmount || 0);

  // Extra safety: verify the paid amount matches what we expected (guestPrice + 2% fee)
  try {
    const paymentAmountReceived = pesewasToGHS(transactionData.amount);
    const expectedPaymentAmount =
      typeof metadata.paymentAmount === "number" && metadata.paymentAmount > 0
        ? roundCurrency(Number(metadata.paymentAmount))
        : roundCurrency(calculatePaymentAmount(guestPrice));

    if (Math.abs(paymentAmountReceived - expectedPaymentAmount) > 0.1) {
      console.error(
        `❌ Payment amount mismatch for QR purchase ${reference}: expected GHS ${expectedPaymentAmount.toFixed(
          2,
        )}, received GHS ${paymentAmountReceived.toFixed(2)}`,
      );

      await query(
        `UPDATE customer_requests 
         SET status = 'rejected', payment_reference = $1 
         WHERE payment_reference = $1`,
        [reference],
      );

      return {
        success: false,
        error: `Payment amount mismatch. Expected GHS ${expectedPaymentAmount.toFixed(
          2,
        )}, received GHS ${paymentAmountReceived.toFixed(2)}. Please contact support with your reference: ${reference}.`,
      };
    }
  } catch (amountCheckError: any) {
    console.warn(
      `⚠️ Could not perform amount verification for QR purchase ${reference}:`,
      amountCheckError.message,
    );
    // Continue – amount check is defensive; don't block if it fails
  }

  console.log(`📊 Commission breakdown from metadata:`);
  console.log(`   Link owner (${agentId}, role: ${linkOwnerRole}): GHS ${commissionAmount.toFixed(2)}`);
  if (referrerAgentId && referrerCommissionAmount > 0) {
    console.log(`   Referrer agent (${referrerAgentId}): GHS ${referrerCommissionAmount.toFixed(2)}`);
  }

  // Verify link owner exists (agent/sub-agent whose QR was used)
  const linkOwnerCheck = await query(
    "SELECT id FROM users WHERE id = $1 AND role IN ('agent', 'sub-agent')",
    [agentId]
  );
  if (linkOwnerCheck.rows.length === 0) {
    return { success: false, error: "Link owner not found" };
  }

  // Platform-funded flow: Do NOT deduct from agent's wallet
  // Customer paid via Paystack → platform fulfills from main API → agent gets commission
  //
  // Reserve the reference atomically before touching the provider. This function is invoked
  // by BOTH the Paystack webhook and the frontend redirect callback for the same reference,
  // often within milliseconds of each other. An advisory lock + re-check-then-insert inside
  // one transaction ensures only one caller can ever create the order — otherwise both callers
  // can pass the earlier (unlocked) idempotency check, both place the order with the provider,
  // and the customer receives the data bundle twice for a single Paystack payment.
  const reserveClient = await pool.connect();
  let orderId: string;
  try {
    await reserveClient.query("BEGIN");
    await reserveClient.query(
      "SELECT pg_advisory_xact_lock(hashtext($1)::bigint)",
      [reference]
    );

    const raceCheck = await reserveClient.query(
      "SELECT id FROM orders WHERE external_reference = $1 LIMIT 1",
      [reference]
    );
    if (raceCheck.rows.length > 0) {
      await reserveClient.query("COMMIT");
      console.log(`✅ Customer request ${reference} already processed (race) - skipping`);
      return {
        success: true,
        data: { orderId: raceCheck.rows[0].id, status: "completed", alreadyProcessed: true },
      };
    }

    const approvedRaceCheck = await reserveClient.query(
      `SELECT id FROM customer_requests WHERE payment_reference = $1 AND status = 'approved' LIMIT 1`,
      [reference]
    );
    if (approvedRaceCheck.rows.length > 0) {
      await reserveClient.query("COMMIT");
      return { success: true, data: { alreadyProcessed: true } };
    }

    const orderResult = await reserveClient.query(
      `INSERT INTO orders (user_id, package_id, phone_number, network, package_name, package_size, amount, status, payment_method, external_reference, base_price_at_purchase)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', 'paystack', $8, $9)
       RETURNING id`,
      [
        agentId,
        packageId,
        phoneNumber,
        network,
        packageName,
        packageSize,
        guestPrice,
        reference,
        // Reconstruct the base that was live at sale time from the commission
        // split stored in the payment metadata.
        Math.max(0, guestPrice - commissionAmount - referrerCommissionAmount),
      ]
    );

    if (!orderResult.rows || orderResult.rows.length === 0 || !orderResult.rows[0]?.id) {
      await reserveClient.query("ROLLBACK");
      console.error(`❌ Failed to create order for customer request ${reference} - no order ID returned`);
      return {
        success: false,
        error: "Failed to create order - database error",
      };
    }

    orderId = orderResult.rows[0].id;

    await reserveClient.query(
      `UPDATE customer_requests
       SET status = 'approved', payment_reference = $1
       WHERE payment_reference = $1`,
      [reference]
    );

    await reserveClient.query("COMMIT");
    void import("../services/order-status-poller").then(({ wakeOrderStatusPoller }) => wakeOrderStatusPoller());
  } catch (error: any) {
    try {
      await reserveClient.query("ROLLBACK");
    } catch {
      // ignore rollback errors
    }
    throw error;
  } finally {
    reserveClient.release();
  }

  // Order sending is Manual: the admin sends it (same as wallet orders).
  const { isAutoSendEnabled } = await import("../services/fulfilment-mode");
  if (!(await isAutoSendEnabled())) {
    await holdQrPurchaseForAdmin({
      orderId,
      agentId,
      commissionAmount,
      packageName,
      phoneNumber,
      linkOwnerRole,
      referrerAgentId,
      referrerCommissionAmount,
    });
    console.log(`✋ QR purchase ${reference}: order ${orderId} held for the admin (order sending is Manual)`);
    return {
      success: true,
      data: { orderId, status: "pending", waitingForAdmin: true, commissionAmount, referrerCommissionAmount: referrerCommissionAmount || null },
    };
  }

  // Reference is now claimed (order row exists) — safe to call the external provider
  // without holding a DB transaction/lock open across the network call.
  try {
    const purchaseResult = await dataPurchaseService.purchaseData({
      network: network,
      phoneNumber: phoneNumber,
      packageSize: packageSize,
      reference: orderId,
    });
    await saveMtnNumberCheck(orderId, purchaseResult.numberCheck);

    if (purchaseResult.success) {
      await finalizeQrPurchase({
        orderId,
        provider: purchaseResult.provider,
        externalId: purchaseResult.externalId || orderId,
        providerReply: purchaseResult.data,
        agentId,
        commissionAmount,
        packageName,
        phoneNumber,
        linkOwnerRole,
        referrerAgentId,
        referrerCommissionAmount,
      });
      const { recordOrderCost } = await import("../services/order-costs");
      await recordOrderCost(orderId, purchaseResult);

      console.log(`✅ QR data purchase sent via ${process.env.NODE_ENV === 'development' ? 'verify endpoint' : 'webhook'}: order ${orderId}`);

      // Report where the order really stands: accepted by the provider is
      // "processing" until the network confirms delivery.
      const placed = await query(`SELECT status FROM orders WHERE id = $1`, [orderId]);
      return {
        success: true,
        data: {
          orderId,
          status: placed.rows[0]?.status || "processing",
          commissionAmount,
          referrerCommissionAmount: referrerCommissionAmount || null,
        },
      };
    } else {
      await query(`UPDATE orders SET status = 'failed' WHERE id = $1`, [orderId]);
      return {
        success: false,
        error: `Payment verified but data purchase failed: ${purchaseResult.message}`,
        data: { orderId, status: "failed" },
      };
    }
  } catch (error: any) {
    const isFkError = error?.message?.includes("violates foreign key constraint") &&
      error?.message?.includes("wallet_transactions_order_id_fkey");
    if (isFkError) {
      console.error(
        `❌ Order/wallet sync error for reference ${reference}:`,
        error.message
      );
      throw new Error(
        "Payment was received but we could not complete the order. Please contact support with your transaction reference."
      );
    }
    throw error;
  }
}

// Verify Paystack payment and process customer request (called by frontend redirect callback)
export async function verifyPaystackCustomerRequest(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { reference } = req.body;

    if (!reference) {
      return res.status(400).json({
        success: false,
        error: "Transaction reference is required",
      });
    }

    const result = await processCustomerRequestPayment(reference);

    if (result.success) {
      return res.json({
        success: true,
        data: result.data,
        message: "Payment verified",
      });
    } else {
      return res.status(400).json({
        success: false,
        error: result.error || "Failed to verify payment",
        data: result.data,
      });
    }
  } catch (error: any) {
    console.error("Error verifying Paystack customer request:", error);
    return res.status(500).json({
      success: false,
      error: error.message || "Failed to verify payment",
    });
  }
}

/**
 * Public order status for Paystack QR (guest) purchases — no auth required.
 * Buyers who paid outside the app (via an agent's QR link) don't have accounts,
 * so they track their order with the Paystack reference they received.
 *
 * GET /api/customer-requests/paystack/status/:reference
 *
 * Returns only non-sensitive fields (status, package, recipient phone, timing).
 * If Paystack shows the payment as successful but the order is still pending,
 * triggers the same verify/fulfil pipeline the callback uses (idempotent).
 */
export async function getPaystackRequestStatus(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { reference } = req.params;
    if (!reference || reference.length < 6 || reference.length > 100) {
      return res.status(400).json({
        success: false,
        error: "A valid payment reference is required",
      });
    }

    // This endpoint can trigger paid fulfilment (Paystack verify + provider
    // order) — throttle anonymous callers per reference.
    const statusRl = await checkRateLimitDb(`qr_status:${req.ip}:${reference}`, 10, 60_000);
    if (!statusRl.allowed) {
      return res.status(429).json({ success: false, error: "Too many status checks. Please wait a minute." });
    }

    // The order row is the source of truth (created under the reference advisory lock
    // in processCustomerRequestPayment, with external_reference = paystack reference).
    const orderResult = await query(
      `SELECT id, status, package_name, package_size, network, phone_number,
              amount, payment_method, external_reference, created_at, completed_at
       FROM orders
       WHERE external_reference = $1 AND payment_method = 'paystack'
       LIMIT 1`,
      [reference],
    );

    if (orderResult.rows.length === 0) {
      // Not a data order — it may be a guest checker purchase (GCK_xxx),
      // which has its own fulfilment + retrieval path.
      if (String(reference).startsWith("GCK_")) {
        try {
          const { fulfilGuestCheckerOrder, guestOrderPublicView } = await import("./checkers");
          const gck = await fulfilGuestCheckerOrder(reference);
          if (gck.success) {
            const created = await query(
              `SELECT reference, type, quantity, amount, status, pins, phone_number, created_at, completed_at
               FROM guest_checker_orders WHERE reference = $1`,
              [reference]
            );
            if (created.rows.length > 0) {
              return res.json({ success: true, data: guestOrderPublicView(created.rows[0]) });
            }
          }
          return res.status(400).json({
            success: false,
            error: gck.error || "This checker purchase could not be completed.",
          });
        } catch {
          // Fall through to "not found" — don't leak verification internals.
        }
      }

      // Maybe payment succeeded but the order row wasn't created yet (webhook delay).
      // Attempt verification — processCustomerRequestPayment is idempotent and
      // creates the order only if the Paystack payment is genuinely successful.
      try {
        const result = await processCustomerRequestPayment(reference);
        if (result.success && result.data?.orderId) {
          const created = await query(
            `SELECT id, status, package_name, package_size, network, phone_number,
                    amount, payment_method, external_reference, created_at, completed_at
             FROM orders WHERE id = $1`,
            [result.data.orderId],
          );
          if (created.rows.length > 0) {
            return res.json({ success: true, data: publicOrderView(created.rows[0]) });
          }
        }
      } catch {
        // Fall through to "not found" — don't leak verification internals.
      }
      return res.status(404).json({
        success: false,
        error: "No order found for this payment reference",
      });
    }

    const order = orderResult.rows[0];

    // Pending/processing order with a successful Paystack payment may be stuck
    // (missed webhook); give the fulfilment pipeline a kick (idempotent).
    if (order.status === "pending" || order.status === "processing") {
      try {
        await processCustomerRequestPayment(reference);
        const refreshed = await query(
          `SELECT id, status, package_name, package_size, network, phone_number,
                  amount, payment_method, external_reference, created_at, completed_at
           FROM orders WHERE id = $1`,
          [order.id],
        );
        if (refreshed.rows.length > 0) {
          return res.json({ success: true, data: publicOrderView(refreshed.rows[0]) });
        }
      } catch {
        // Non-fatal — return the current DB status below.
      }
    }

    return res.json({ success: true, data: publicOrderView(order) });
  } catch (error: any) {
    console.error("Error fetching Paystack request status:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to fetch order status",
    });
  }
}

/** Map an order row to the limited, buyer-safe status view. */
function publicOrderView(order: any) {
  const statusMessages: Record<string, string> = {
    pending: "Pending. Payment confirmed; your bundle goes out shortly.",
    processing: "Processing. It shows as delivered once it arrives.",
    completed: "Delivered. The data bundle arrived.",
    failed: "It did not go through yet. The office is checking it. Your purchase is valid and will be resolved.",
    rejected: "Under review. Contact support with your payment reference.",
  };
  return {
    reference: order.external_reference,
    orderId: order.id,
    status: order.status,
    statusMessage: statusMessages[order.status] || "Status unavailable",
    packageName: order.package_name,
    packageSize: order.package_size,
    network: order.network,
    recipientPhone: order.phone_number,
    amount: Number(order.amount || 0),
    createdAt: order.created_at,
    completedAt: order.completed_at,
    paidVia: "paystack",
    // Explicit buyer-facing note: QR purchases are never auto-refunded via Paystack;
    // failed orders are resolved by delivering the data.
    refundPolicy:
      "QR purchases are not refunded through Paystack. If delivery fails, the order is approved and fulfilled once the issue is resolved.",
  };
}


