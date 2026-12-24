import { Request, Response } from "express";
import { randomUUID } from "crypto";
import jwt from "jsonwebtoken";
import { pool, query, isDatabaseAvailable } from "../database";
import { recordOrderCost } from "../services/order-costs";
import { checkAdminAuth } from "../utils/admin-auth";
import smsService from "../services/sms";
import { validatePhoneNetworkMatch } from "../utils/phone-validation";
import { smsText, type OrderSendStatus } from "../services/sms-messages";
import { releasePendingCommissions } from "../utils/pending-commissions";

/** Store what the MTN number check said before sending, for cross-checking. Never throws. */
async function saveMtnNumberCheck(orderId: string, check: string | undefined) {
  if (!check) return;
  await query(`UPDATE orders SET mtn_number_check = $2 WHERE id = $1`, [orderId, check]).catch((error: any) =>
    console.warn(`⚠️ Could not save the MTN number check for order ${orderId}: ${error?.message || error}`),
  );
}

/**
 * Mark an order's commission as final: paid, or ruled out because the order
 * can never owe one. The replay only looks at orders where this is null, so a
 * zero-commission order cannot be re-examined every few minutes forever.
 *
 * Never call this after a transient failure (a thrown query/timeout): the order
 * must stay eligible so the reconciliation retries it.
 */
async function settleCommission(orderId: string, reason: string): Promise<void> {
  try {
    await query(
      `UPDATE orders SET commission_settled_at = NOW()
       WHERE id = $1 AND commission_settled_at IS NULL`,
      [orderId],
    );
    console.log(`🏁 Commission settled for order ${orderId}: ${reason}`);
  } catch (error: any) {
    // Bookkeeping only — never let it disturb order completion. The order stays
    // eligible, so the replay tries again.
    console.warn(`⚠️ Could not mark commission settled for order ${orderId}:`, error?.message || error);
  }
}

/**
 * Process commission for an order when it's completed
 * This is called AFTER admin approves/completes the order
 */
export async function processCommissionForCompletedOrder(orderId: string): Promise<void> {
  try {
    // Commission is only paid for data that went through: the order must be
    // completed (delivered, confirmed by the provider or an admin) and not refunded.
    const statusCheck = await query(
      `SELECT status, is_refunded FROM orders WHERE id = $1`,
      [orderId],
    );
    const orderState = statusCheck.rows[0];
    if (!orderState) {
      console.log(`⚠️ Order ${orderId} not found for commission processing`);
      return;
    }
    if (orderState.status !== "completed") {
      console.log(`⏸️ Order ${orderId} is not delivered (status ${orderState.status}) - no commission yet`);
      return;
    }
    if (orderState.is_refunded) {
      await settleCommission(orderId, "order was refunded");
      return;
    }

    // Already settled and nothing held for this order: nothing left to do.
    // (A held commission can still exist if it was written after the marker.)
    const settledCheck = await query(
      `SELECT commission_settled_at FROM orders WHERE id = $1`,
      [orderId],
    );
    if (settledCheck.rows[0]?.commission_settled_at) {
      const heldCheck = await query(
        `SELECT 1 FROM pending_commissions WHERE order_id = $1 LIMIT 1`,
        [orderId],
      );
      if (heldCheck.rows.length === 0) return;
    }

    // A QR/link sale held its exact commission when the customer paid; pay that now.
    if (await releasePendingCommissions(orderId)) {
      await settleCommission(orderId, "held commission released");
      return;
    }

    // CRITICAL: Check if commissions have already been credited for this order
    // This prevents double-crediting when Paystack orders are completed in verifyPaystackCustomerRequest
    // and then later processed again through updateOrderStatus or completeOrder
    // Robust idempotency: check by order_id + credit, covering both description and metadata kinds (handles renames)
    const existingCommissionCheck = await query(
      `SELECT id FROM wallet_transactions 
       WHERE order_id = $1 
       AND type = 'credit' 
       AND (
         description ILIKE '%commission%' 
         OR description ILIKE '%QR sale%' 
         OR description ILIKE '%Referrer agent%' 
         OR COALESCE(metadata->>'kind','') ILIKE '%commission%'
         OR COALESCE(metadata->>'kind','') = 'commission'
       )
       LIMIT 1`,
      [orderId]
    );

    if (existingCommissionCheck.rows.length > 0) {
      console.log(`⚠️ Commissions already credited for order ${orderId} - skipping to prevent double-crediting`);
      await settleCommission(orderId, "commission already in the ledger");
      return;
    }

    // Get order details
    const orderResult = await query(
      `SELECT o.user_id, o.package_id, o.amount, o.package_name, o.phone_number,
              o.payment_method, o.external_reference,
              o.base_price_at_purchase, o.sub_agent_price_at_purchase,
              dp.base_price
       FROM orders o
       LEFT JOIN data_packages dp ON o.package_id = dp.id
       WHERE o.id = $1`,
      [orderId]
    );

    if (orderResult.rows.length === 0) {
      console.log(`⚠️ Order ${orderId} not found for commission processing`);
      return;
    }

    const order = orderResult.rows[0];
    const buyerId = order.user_id;
    const packageId = order.package_id;
    const amountPaid = Number(order.amount || 0);
    // Settle against the price that was live when the order was placed. Orders
    // from before this was recorded fall back to today's base price.
    const basePrice = Number(order.base_price_at_purchase ?? order.base_price ?? 0);
    const subAgentPriceAtPurchase =
      order.sub_agent_price_at_purchase === null || order.sub_agent_price_at_purchase === undefined
        ? null
        : Number(order.sub_agent_price_at_purchase);
    const paymentMethod = order.payment_method; // 'paystack', 'cash', or null

    // Validation: Ensure we have valid amounts
    if (amountPaid <= 0) {
      console.warn(`⚠️ Invalid amount paid (${amountPaid}) for order ${orderId} - no commission payable`);
      await settleCommission(orderId, `invalid amount paid (${amountPaid})`);
      return;
    }

    if (basePrice <= 0) {
      console.warn(`⚠️ Invalid base price (${basePrice}) for order ${orderId} - no commission payable`);
      await settleCommission(orderId, `invalid base price (${basePrice})`);
      return;
    }

    // Get buyer's role and referrer_id
    const buyerResult = await query(
      `SELECT role, referrer_id FROM users WHERE id = $1`,
      [buyerId]
    );

    if (buyerResult.rows.length === 0) {
      console.log(`⚠️ Buyer ${buyerId} not found for commission processing`);
      await settleCommission(orderId, "buyer no longer exists");
      return;
    }

    const buyer = buyerResult.rows[0];

    // Check if this is a QR link sale (customer request) vs direct purchase
    // QR link sales have payment_method set and amount = guest_price (higher than sub_agent_price)
    const isQRLinkSale = paymentMethod === 'paystack' || paymentMethod === 'cash';

    let linkOwnerCommission = 0;
    let referrerCommission = 0;
    let referrerAgentId: string | null = null;
    let referrerCommissionDescription = `Commission (Referrer agent): ${order.package_name} for ${order.phone_number} - Profit from sub-agent`;

    // Case 1: Buyer is a sub-agent
    if (buyer.role === 'sub-agent' && buyer.referrer_id) {
      referrerAgentId = buyer.referrer_id;

      // Get referrer's sub_agent_price to determine if this is a QR sale or direct purchase
      const referrerPriceResult = await query(
        `SELECT sub_agent_price FROM agent_package_prices 
         WHERE agent_id = $1 AND package_id = $2 AND is_active = true`,
        [referrerAgentId, packageId]
      );

      if (referrerPriceResult.rows.length > 0 && referrerPriceResult.rows[0].sub_agent_price) {
        const referrerSubAgentPrice =
          subAgentPriceAtPurchase !== null && subAgentPriceAtPurchase > 0
            ? subAgentPriceAtPurchase
            : Number(referrerPriceResult.rows[0].sub_agent_price);

        // Validation: Ensure referrer's sub_agent_price is valid. A price at or
        // below cost can never pay the referrer, and the stored at-purchase
        // value is immutable, so retrying can only repeat this warning forever.
        if (referrerSubAgentPrice <= 0 || referrerSubAgentPrice < basePrice) {
          console.warn(
            `⚠️ No referrer commission for order ${orderId}: the sub-agent price at purchase ` +
              `(GHS ${referrerSubAgentPrice.toFixed(2)}) is not above the bundle cost ` +
              `(GHS ${basePrice.toFixed(2)}). Settled with no commission; correct the ` +
              `sub-agent pricing row if this was set up wrong.`,
          );
          await settleCommission(orderId, "sub-agent price at or below bundle cost");
          return;
        }

        if (isQRLinkSale && amountPaid > referrerSubAgentPrice) {
          // QR link sale: Customer paid guest_price through sub-agent's QR link
          // Credit TWO commissions:
          // 1. Sub-agent gets: guest_price - referrer's sub_agent_price
          linkOwnerCommission = amountPaid - referrerSubAgentPrice;
          // 2. Referrer agent gets: referrer's sub_agent_price - base_price
          referrerCommission = referrerSubAgentPrice - basePrice;
          
          // Validation: Ensure commissions are positive
          if (linkOwnerCommission <= 0) {
            console.warn(`⚠️ Invalid sub-agent commission (${linkOwnerCommission}) - guest_price (${amountPaid}) must be > referrer's sub_agent_price (${referrerSubAgentPrice})`);
            await settleCommission(orderId, "sub-agent link-owner commission is not positive");
            return;
          }
          if (referrerCommission <= 0) {
            console.warn(`⚠️ Invalid referrer commission (${referrerCommission}) - referrer's sub_agent_price (${referrerSubAgentPrice}) must be > base_price (${basePrice})`);
            await settleCommission(orderId, "referrer commission is not positive");
            return;
          }
          
          console.log(`📊 Sub-agent QR sale commission breakdown:`);
          console.log(`   Customer paid (guest_price): GHS ${amountPaid.toFixed(2)}`);
          console.log(`   Referrer's sub_agent_price: GHS ${referrerSubAgentPrice.toFixed(2)}`);
          console.log(`   Base price: GHS ${basePrice.toFixed(2)}`);
          console.log(`   Sub-agent (${buyerId}) commission: GHS ${linkOwnerCommission.toFixed(2)}`);
          console.log(`   Referrer agent (${referrerAgentId}) commission: GHS ${referrerCommission.toFixed(2)}`);
        } else if (isQRLinkSale && amountPaid <= referrerSubAgentPrice) {
          // Edge case: Sub-agent set guest_price <= referrer's sub_agent_price (shouldn't happen, but handle gracefully)
          console.error(`❌ LOGIC ERROR: Sub-agent QR sale with guest_price (${amountPaid}) <= referrer's sub_agent_price (${referrerSubAgentPrice}). This should not be possible!`);
          console.error(`   Order ${orderId} - Sub-agent would lose money or break even. Skipping commission.`);
          await settleCommission(orderId, "QR guest price at or below sub-agent cost");
          return;
        } else {
          // Direct purchase: Sub-agent buying for themselves at referrer's sub_agent_price
          // Credit only referrer agent
          referrerCommission = amountPaid - basePrice;
          
          // Validation: Ensure commission is positive
          if (referrerCommission <= 0) {
            console.warn(`⚠️ Invalid referrer commission for direct purchase (${referrerCommission}) - amountPaid (${amountPaid}) must be > base_price (${basePrice})`);
            await settleCommission(orderId, "direct-purchase referrer commission is not positive");
            return;
          }
          
          console.log(`📊 Sub-agent direct purchase: Commission for referrer agent ${referrerAgentId}: GHS ${referrerCommission.toFixed(2)}`);
        }
      } else {
        // Fallback: if no referrer price found, assume direct purchase
        console.warn(`⚠️ No referrer sub_agent_price found for order ${orderId}, skipping commission`);
        await settleCommission(orderId, "no sub-agent price row for the referrer");
        return;
      }
    }
    // Case 2: Buyer is an agent (QR link sale or direct purchase)
    else if (buyer.role === 'agent') {
      if (isQRLinkSale) {
        // QR link sale: Customer paid guest_price through agent's QR link
        // Agent gets commission: guest_price - base_price
        linkOwnerCommission = amountPaid - basePrice;
        
        // Validation: Ensure commission is positive
        if (linkOwnerCommission <= 0) {
          console.warn(`⚠️ Invalid agent commission (${linkOwnerCommission}) - guest_price (${amountPaid}) must be > base_price (${basePrice})`);
          await settleCommission(orderId, "agent link-owner commission is not positive");
          return;
        }
        
        console.log(`📊 Agent QR sale commission breakdown:`);
        console.log(`   Customer paid (guest_price): GHS ${amountPaid.toFixed(2)}`);
        console.log(`   Base price: GHS ${basePrice.toFixed(2)}`);
        console.log(`   Agent (${buyerId}) commission: GHS ${linkOwnerCommission.toFixed(2)}`);
      } else {
        // Direct purchase: Agent buying at base_price (no commission)
        console.log(`ℹ️ Agent direct purchase at base_price (GHS ${amountPaid.toFixed(2)}) - no commission`);
        await settleCommission(orderId, "agent bought at cost (no commission)");
        return;
      }
    }
    // Case 3: Buyer is a customer with referrer agent (in-app purchase, agent gets referral commission)
    else if (buyer.role === 'customer' && buyer.referrer_id && amountPaid > basePrice) {
      // Customer referred by agent - agent gets commission: platformGuestPrice - base_price
      referrerAgentId = buyer.referrer_id;

      // Verify referrer is actually an agent
      const referrerCheck = await query(
        "SELECT id, role FROM users WHERE id = $1",
        [referrerAgentId]
      );

      if (referrerCheck.rows.length > 0 && referrerCheck.rows[0].role === 'agent') {
        referrerCommission = amountPaid - basePrice;
        referrerCommissionDescription = `Commission (Customer referral): ${order.package_name} for ${order.phone_number} - Referrer agent profit`;
        if (referrerCommission <= 0) {
          console.warn(`⚠️ Invalid customer referral commission (${referrerCommission}) - amountPaid (${amountPaid}) must be > base_price (${basePrice})`);
          await settleCommission(orderId, "customer referral commission is not positive");
          return;
        }
        console.log(`📊 Customer referral commission:`);
        console.log(`   Customer paid (platform guest_price): GHS ${amountPaid.toFixed(2)}`);
        console.log(`   Base price: GHS ${basePrice.toFixed(2)}`);
        console.log(`   Referrer agent (${referrerAgentId}) commission: GHS ${referrerCommission.toFixed(2)}`);
      } else {
        console.log(`ℹ️ Customer referrer ${referrerAgentId} is not an agent - no commission`);
        await settleCommission(orderId, "customer referrer is not an agent");
        return;
      }
    } else {
      // Regular customer (no referrer) or other role - no commission
      console.log(`ℹ️ Buyer role '${buyer.role}' - no commission processing`);
      await settleCommission(orderId, `buyer role '${buyer.role}' earns no commission`);
      return;
    }

    // Credit commissions. Pinned client + advisory lock keyed on orderId: this function
    // can be invoked concurrently for the same order (e.g. an admin double-clicking
    // Complete, or two completion paths racing), and `query()` checks out/releases a pool
    // connection per call so a bare BEGIN/COMMIT isn't really atomic — without a real lock,
    // two concurrent calls could both pass the idempotency check above and both credit
    // commission twice.
    const commissionClient = await pool.connect();
    try {
      await commissionClient.query("BEGIN");
      await commissionClient.query(
        "SELECT pg_advisory_xact_lock(hashtext($1)::bigint)",
        [`commission:${orderId}`]
      );

      // Re-check idempotency inside the lock — another call may have just committed.
      const raceCheck = await commissionClient.query(
        `SELECT id FROM wallet_transactions
         WHERE order_id = $1
         AND type = 'credit'
         AND (
           description ILIKE '%commission%'
           OR description ILIKE '%QR sale%'
           OR description ILIKE '%Referrer agent%'
           OR COALESCE(metadata->>'kind','') ILIKE '%commission%'
           OR COALESCE(metadata->>'kind','') = 'commission'
         )
         LIMIT 1`,
        [orderId]
      );
      if (raceCheck.rows.length > 0) {
        await commissionClient.query("COMMIT");
        console.log(`⚠️ Commissions already credited for order ${orderId} (race) - skipping`);
        return;
      }

      // Credit link owner's commission (sub-agent or agent)
      if (linkOwnerCommission > 0) {
        // Add to the balance in the database. Reading it and writing back a
        // total would wipe a withdrawal hold or another commission saved in between.
        const linkOwnerResult = await commissionClient.query(
          "UPDATE users SET commission_balance = COALESCE(commission_balance, 0) + $1 WHERE id = $2 RETURNING id",
          [linkOwnerCommission, buyerId]
        );

        if (linkOwnerResult.rows.length > 0) {

          await commissionClient.query(
            `INSERT INTO wallet_transactions (user_id, type, amount, description, order_id)
             VALUES ($1, 'credit', $2, $3, $4)`,
            [
              buyerId,
              linkOwnerCommission,
              `Commission (QR sale): ${order.package_name} for ${order.phone_number} - ${buyer.role === 'sub-agent' ? 'Sub-agent profit' : 'Agent profit'}`,
              orderId
            ]
          );

          console.log(`✅ Commission credited to link owner (${buyerId}): GHS ${linkOwnerCommission.toFixed(2)}`);
        }
      }

      // Credit referrer agent's commission (if sub-agent QR sale)
      if (referrerAgentId && referrerCommission > 0) {
        const referrerResult = await commissionClient.query(
          "UPDATE users SET commission_balance = COALESCE(commission_balance, 0) + $1 WHERE id = $2 RETURNING id",
          [referrerCommission, referrerAgentId]
        );

        if (referrerResult.rows.length > 0) {

          await commissionClient.query(
            `INSERT INTO wallet_transactions (user_id, type, amount, description, order_id)
             VALUES ($1, 'credit', $2, $3, $4)`,
            [
              referrerAgentId,
              referrerCommission,
              referrerCommissionDescription,
              orderId
            ]
          );

          console.log(`✅ Commission credited to referrer agent (${referrerAgentId}): GHS ${referrerCommission.toFixed(2)}`);
        } else {
          console.error(`❌ Referrer agent ${referrerAgentId} not found - commission not credited!`);
        }
      }

      await commissionClient.query("COMMIT");

      // Final summary log
      console.log(`✅ Commission processing complete for order ${orderId}:`);
      if (linkOwnerCommission > 0) {
        console.log(`   ✓ Link owner (${buyerId}, ${buyer.role}): GHS ${linkOwnerCommission.toFixed(2)}`);
      }
      if (referrerAgentId && referrerCommission > 0) {
        console.log(`   ✓ Referrer agent (${referrerAgentId}): GHS ${referrerCommission.toFixed(2)}`);
      }
      if (linkOwnerCommission === 0 && referrerCommission === 0) {
        console.log(`   ℹ️ No commissions to credit`);
      }
      await settleCommission(orderId, "commission credited");
    } catch (error) {
      try { await commissionClient.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      commissionClient.release();
    }
  } catch (error: any) {
    // Log error but don't fail order completion
    console.error(`❌ Error processing commission for order ${orderId}:`, error.message);
  }
}

/**
 * For QR link sales (payment_method = 'cash'), the order's `amount` is the guest_price
 * the CUSTOMER paid — but the link owner was only debited their cost (referrer's
 * sub_agent_price for sub-agents, base_price for agents) when the request was approved
 * (see customer-requests.ts approveCustomerRequest). Refunding `order.amount` on
 * rejection would therefore hand the link owner the guest_price margin ON TOP of a
 * full refund (wallet inflation). This helper computes the amount actually debited
 * from the link owner's wallet:
 *   - 'cash'      → the cost that was debited at approval (sub_agent_price / base_price)
 *   - 'paystack'  → 0: platform-funded flow. The CUSTOMER paid Paystack and the agent
 *                   was never debited, so nothing is refunded to the agent's wallet —
 *                   the customer's refund goes back through Paystack instead.
 * Returns null when the pricing can't be determined (caller falls back to order.amount
 * only for non-QR orders).
 */
async function getQRLinkSaleDebitedAmount(
  buyerId: string,
  packageId: string,
  paymentMethod?: string | null,
): Promise<number | null> {
  // Platform-funded Paystack QR sale: agent's wallet was never touched.
  if (paymentMethod === "paystack") return 0;
  try {
    const buyerResult = await query(
      "SELECT role, referrer_id FROM users WHERE id = $1",
      [buyerId],
    );
    if (buyerResult.rows.length === 0) return null;
    const buyer = buyerResult.rows[0];

    const packageResult = await query(
      "SELECT base_price FROM data_packages WHERE id = $1",
      [packageId],
    );
    if (packageResult.rows.length === 0) return null;
    const basePrice = Number(packageResult.rows[0].base_price || 0);

    if (buyer.role === "sub-agent" && buyer.referrer_id) {
      const priceResult = await query(
        `SELECT sub_agent_price, price as legacy_price FROM agent_package_prices
         WHERE agent_id = $1 AND package_id = $2 AND is_active = true`,
        [buyer.referrer_id, packageId],
      );
      if (priceResult.rows.length === 0) return null;
      const row = priceResult.rows[0];
      if (row.sub_agent_price !== null && row.sub_agent_price !== undefined) {
        return Number(row.sub_agent_price);
      }
      if (row.legacy_price !== null && row.legacy_price !== undefined) {
        return Number(row.legacy_price);
      }
      return null;
    }

    if (buyer.role === "agent") {
      return basePrice;
    }

    return null;
  } catch (e: any) {
    console.warn("⚠️ Could not compute QR link sale debited amount:", e?.message);
    return null;
  }
}

/**
 * Before refunding/rejecting an order that has a real Bisdel reference on file,
 * confirm with Bisdel that the order was NOT actually fulfilled. Without this, an
 * order Bisdel already delivered (real cost incurred) can still be refunded on our
 * side — free data plus a refund, out of one order.
 *
 * Returns:
 *   - { blocked: false } — safe to refund (no reference to check, or Bisdel confirms
 *     it's not live e.g. failed/cancelled/not found).
 *   - { blocked: true, status } — Bisdel shows this order as live/fulfilled; the
 *     caller must NOT refund and should flag the order for manual review instead.
 *   - { blocked: false, checkFailed: true } — we have a reference but couldn't reach
 *     Bisdel to verify; treat conservatively as "couldn't confirm" (caller decides).
 */
// Bisdel's documented status vocabulary (see BisdelStatusResponse in bisdel-gh-api.ts) is
// "pending", "processing", "completed", "failed" — only "completed" (or an obvious success
// synonym) is confirmed delivery. In practice, orders have been observed sitting at
// "pending" for weeks with no transition, so treating "not failed" as "delivered" (as an
// earlier version of this function did) would make every refund/reject look blocked
// forever. Only a genuinely confirmed-delivered status is fatal ("blocked"); "pending"/
// "processing" is reported as "unresolved" — informative, not a hard stop.
const BISDEL_CONFIRMED_DELIVERED = new Set(["completed", "success", "successful", "delivered"]);
const BISDEL_CONFIRMED_NOT_DELIVERED = new Set(["failed", "cancelled", "canceled"]);

async function checkBisdelBeforeRefund(
  externalReference: string | null | undefined,
): Promise<{ blocked: boolean; unresolved: boolean; status?: string; checkFailed?: boolean }> {
  if (!externalReference || !externalReference.startsWith("XX1-")) {
    return { blocked: false, unresolved: false };
  }
  try {
    const bisdelGhService = (await import("../services/bisdel-gh-api")).default;
    const result = await bisdelGhService.getOrderStatus(externalReference);
    const status = String(result?.data?.status || "").toLowerCase();
    if (BISDEL_CONFIRMED_DELIVERED.has(status)) {
      return { blocked: true, unresolved: false, status };
    }
    if (BISDEL_CONFIRMED_NOT_DELIVERED.has(status)) {
      return { blocked: false, unresolved: false, status };
    }
    // e.g. "pending"/"processing" (or empty/unrecognized) — Bisdel hasn't reached a
    // terminal state, so we genuinely don't know. Not a hard block, but worth recording.
    return { blocked: false, unresolved: true, status: status || undefined };
  } catch (e: any) {
    console.warn(`⚠️ Could not verify Bisdel status for ${externalReference} before refund:`, e?.message);
    return { blocked: false, unresolved: true, checkFailed: true };
  }
}

/** Order fields the refund helpers need (read under FOR UPDATE by the caller). */
interface RefundableOrder {
  id: string;
  amount: string | number;
  user_id: string;
  package_id: string;
  payment_method: string | null;
  is_refunded: boolean | null;
  package_name: string;
  phone_number: string;
}

/**
 * How much a failed/rejected order should give back, and whether it already did.
 * QR link sales refund only what the link owner was debited (their cost), never
 * the guest price; platform-funded Paystack QR sales refund 0 to any wallet.
 */
async function computeOrderRefund(
  client: any,
  order: RefundableOrder,
): Promise<{ amount: number; alreadyRefunded: boolean }> {
  let amount = Number(order.amount || 0);
  if ((order.payment_method === "cash" || order.payment_method === "paystack") && amount > 0) {
    const debited = await getQRLinkSaleDebitedAmount(order.user_id, order.package_id, order.payment_method);
    if (debited !== null && debited <= amount) amount = debited;
  }
  const existingRefundTx = await client.query(
    `SELECT id FROM wallet_transactions WHERE order_id = $1 AND type='credit' AND COALESCE(metadata->>'kind','') IN ('order_refund','auto_refund') LIMIT 1`,
    [order.id],
  );
  return { amount, alreadyRefunded: Boolean(order.is_refunded) || existingRefundTx.rows.length > 0 };
}

/** Credit the refund to the wallet once (caller has checked alreadyRefunded and amount > 0). */
async function creditOrderRefund(
  client: any,
  order: RefundableOrder,
  amount: number,
  status: string,
  via: string,
): Promise<number | null> {
  const walletUpdate = await client.query(
    `UPDATE users SET wallet_balance = wallet_balance + $1 WHERE id = $2 RETURNING wallet_balance`,
    [amount, order.user_id],
  );
  await client.query(
    `INSERT INTO wallet_transactions (user_id, type, amount, description, order_id, metadata)
     VALUES ($1,'credit',$2,$3,$4,$5)`,
    [
      order.user_id,
      amount,
      `Refund: Order ${status} - ${order.package_name} for ${order.phone_number}`,
      order.id,
      { kind: status === "rejected" ? "order_refund" : "auto_refund", order_id: order.id, via },
    ],
  );
  await client.query(`UPDATE orders SET is_refunded = true WHERE id = $1`, [order.id]);
  return walletUpdate.rows.length > 0 ? Number(walletUpdate.rows[0].wallet_balance || 0) : null;
}

// Create order for data package
/** How long a new order waits for the provider's first answer. */
const SEND_WAIT_MS = 12_000;

/**
 * Send the order and report where it stands, waiting at most `waitMs`.
 * Too slow means the provider is still working on it ("processing").
 */
async function sendStatusWithin(orderId: string, waitMs: number): Promise<OrderSendStatus> {
  const sending = autoSendOrder(orderId).catch((error) => {
    console.error(`⚠️ Automatic send of order ${orderId} failed to start:`, error?.message || error);
    return "review" as const;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<"slow">((resolve) => {
    timer = setTimeout(() => resolve("slow"), waitMs);
  });
  const outcome = await Promise.race([sending, slow]);
  if (timer) clearTimeout(timer);
  if (outcome === "slow") return "processing";
  return outcome === "skipped" ? "pending" : outcome;
}

export async function createDataOrder(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { userId: _bodyUserId, packageId, recipientPhone, expectedPrice } = req.body; // expectedPrice is optional, used for validation

    // The buyer is ALWAYS the token owner — the debit leaves THEIR wallet.
    // A body-supplied userId is ignored (it used to let anyone spend anyone's balance).
    let userId: string | null = null;
    try {
      const authHeader = (req as any).headers?.authorization;
      const token = typeof authHeader === "string" && authHeader.startsWith("Bearer ") ? authHeader.slice(7) : undefined;
      if (!token || !process.env.JWT_SECRET) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }
      const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;
      userId = (decoded.userId ?? decoded.id ?? null) as string | null;
      if (!userId) {
        return res.status(401).json({ success: false, error: "Invalid token" });
      }
    } catch {
      return res.status(401).json({ success: false, error: "Invalid or expired token" });
    }

    // Validate required fields
    if (!userId || !packageId || !recipientPhone) {
      console.warn(
        `[ORDER 400] missing_fields userId=${userId} packageId=${packageId} recipientPhone=${recipientPhone}`,
      );
      return res.status(400).json({
        success: false,
        error: "Missing required fields: userId, packageId, recipientPhone",
      });
    }

    // Get user data including role and referrer_id for agent-defined pricing
    const userResult = await query(
      `SELECT phone, first_name, last_name, tier, role, referrer_id,
       COALESCE(pricing_tier, 'Tier 2') as pricing_tier 
       FROM users WHERE id = $1 AND is_active = true`,
      [userId],
    );

    if (userResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found or inactive",
      });
    }

    const user = userResult.rows[0];

    // Get package data including guest_price
    const packageResult = await query(
      "SELECT * FROM data_packages WHERE id = $1 AND is_active = true",
      [packageId],
    );

    if (packageResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Package not found or inactive",
      });
    }

    const dataPackage = packageResult.rows[0];
    const basePrice = Number(dataPackage.base_price || 0);
    const platformGuestPrice = dataPackage.guest_price !== null && dataPackage.guest_price !== undefined 
      ? Number(dataPackage.guest_price) 
      : null;

    // Validate phone number matches package network
    const phoneValidation = validatePhoneNetworkMatch(recipientPhone, dataPackage.network);
    if (!phoneValidation.isValid) {
      console.warn(
        `[ORDER 400] phone_network_mismatch userId=${userId} packageId=${packageId} network=${dataPackage.network} recipientPhone=${recipientPhone} reason="${phoneValidation.error || ""}"`,
      );
      return res.status(400).json({
        success: false,
        error: phoneValidation.error || "Phone number does not match package network",
      });
    }

    // ── Phone blocking check ──────────────────────────────────────────────────
    try {
      const { isPhoneBlocked } = await import("../routes/phone-blocking");
      if (await isPhoneBlocked(recipientPhone)) {
        return res.status(400).json({
          success: false,
          error: `${recipientPhone} is blocked and cannot receive data orders. Contact support if you believe this is an error.`,
        });
      }
    } catch { /* non-critical — never block an order due to blocking-check failure */ }

    // Determine pricing based on user role and agent-defined pricing model
    let amount = basePrice; // Default to base_price
    let commissionAmount = 0; // Commission to credit to agent
    let agentIdForCommission = null; // Agent to credit commission to
    // Snapshot the prices this order was sold at. Commission is settled later
    // (on delivery); by then an admin may have changed the base price, and the
    // old calculation would wrongly pay nothing.
    let subAgentPriceAtPurchase: number | null = null;

    if (user.role === 'agent') {
      // Agents pay base_price only (no commission)
      amount = basePrice;
      commissionAmount = 0;
      console.log(`✅ Agent purchase: Charging base_price GHS ${basePrice.toFixed(2)}`);
    } else if (user.role === 'sub-agent' && user.referrer_id) {
      // Sub-agents pay their referrer agent's sub_agent_price
      // Get referrer agent's sub_agent_price for this package
      console.log(`🔍 Looking up sub_agent_price for sub-agent ${userId}, referrer agent ${user.referrer_id}, package ${packageId}`);
      const agentPriceResult = await query(
        `SELECT sub_agent_price, price as legacy_price, package_id, agent_id 
         FROM agent_package_prices 
         WHERE agent_id = $1 AND package_id = $2 AND is_active = true`,
        [user.referrer_id, packageId]
      );
      
      console.log(`   Query returned ${agentPriceResult.rows.length} row(s)`);
      if (agentPriceResult.rows.length > 0) {
        console.log(`   Found pricing record:`, {
          agent_id: agentPriceResult.rows[0].agent_id,
          package_id: agentPriceResult.rows[0].package_id,
          sub_agent_price: agentPriceResult.rows[0].sub_agent_price,
          legacy_price: agentPriceResult.rows[0].legacy_price,
        });
      } else {
        // No pricing record found at all - REJECT for sub-agents
        console.error(`❌ CRITICAL: Sub-agent ${userId} attempted to purchase package ${packageId} but their referrer agent ${user.referrer_id} has not set any price for this package.`);
        
        return res.status(400).json({
          success: false,
          error: `Your referrer agent has not set a price for this package. Sub-agents can only purchase packages where their agent has set prices. Please contact your agent or choose a different package.`,
        });
      }

      let subAgentPrice: number | null = null;

      if (agentPriceResult.rows.length > 0) {
        const row = agentPriceResult.rows[0];
        // Check sub_agent_price first, then fallback to legacy price
        if (row.sub_agent_price !== null && row.sub_agent_price !== undefined) {
          subAgentPrice = Number(row.sub_agent_price);
        } else if (row.legacy_price !== null && row.legacy_price !== undefined) {
          // Fallback to legacy price if sub_agent_price is not set
          subAgentPrice = Number(row.legacy_price);
        }
      }

      if (subAgentPrice !== null && subAgentPrice > 0) {
        amount = subAgentPrice;
        subAgentPriceAtPurchase = subAgentPrice;
        commissionAmount = subAgentPrice - basePrice; // Profit for the agent
        agentIdForCommission = user.referrer_id;
        console.log(`✅ Sub-agent purchase: Charging sub_agent_price GHS ${subAgentPrice.toFixed(2)} (base: GHS ${basePrice.toFixed(2)}), Agent profit: GHS ${commissionAmount.toFixed(2)}`);
      } else {
        // CRITICAL: Sub-agents MUST NOT use platform/base prices
        // If agent hasn't set a price, reject the order
        console.error(`❌ CRITICAL: Sub-agent ${userId} attempted to purchase package ${packageId} but their referrer agent ${user.referrer_id} has not set a sub_agent_price for this package.`);
        console.log(`   Query result: ${agentPriceResult.rows.length} rows found`);
        if (agentPriceResult.rows.length > 0) {
          console.log(`   Row data:`, agentPriceResult.rows[0]);
        }
        
        return res.status(400).json({
          success: false,
          error: `Your referrer agent has not set a price for this package. Sub-agents can only purchase packages where their agent has set prices. Please contact your agent or choose a different package.`,
        });
      }
    } else {
      // Regular users/customers MUST pay platform guest_price (higher than base_price)
      // They should NOT be able to buy at base_price - that's only for agents
      // Regular customers use platform-wide guest_price set by admin
      if (!platformGuestPrice || platformGuestPrice <= basePrice) {
        console.warn(
          `[ORDER 400] guest_price_not_configured userId=${userId} role=${user.role} packageId=${packageId} basePrice=${basePrice} guestPrice=${platformGuestPrice}`,
        );
        return res.status(400).json({
          success: false,
          error: `Guest price not configured for this package. Please contact support.`,
        });
      }
      
      amount = platformGuestPrice;
      console.log(`✅ Regular customer purchase: Charging platform guest_price GHS ${platformGuestPrice.toFixed(2)} (base: GHS ${basePrice.toFixed(2)})`);
      
      // If customer has a referrer agent, agent gets commission
      if (user.referrer_id) {
        commissionAmount = platformGuestPrice - basePrice; // Profit for the agent
        agentIdForCommission = user.referrer_id;
        console.log(`   Agent commission: GHS ${commissionAmount.toFixed(2)}`);
      }
    }

    // Validate expected price matches calculated price (if provided)
    // For sub-agents, we MUST use agent's price - no fallbacks to frontend or platform prices
    if (expectedPrice && user.role === 'sub-agent') {
      const expected = Number(expectedPrice);
      if (Math.abs(expected - amount) > 0.01) {
        console.error(`❌ CRITICAL PRICE MISMATCH DETECTED:`);
        console.error(`   User ID: ${userId}, Role: ${user.role}, Referrer: ${user.referrer_id}`);
        console.error(`   Package ID: ${packageId}, Base Price: GHS ${basePrice.toFixed(2)}`);
        console.error(`   Frontend Expected: GHS ${expected.toFixed(2)}`);
        console.error(`   Backend Calculated (agent's price): GHS ${amount.toFixed(2)}`);
        console.error(`   Difference: GHS ${Math.abs(expected - amount).toFixed(2)}`);
        console.error(`   ⚠️ Frontend is showing wrong price. This should not happen if packages are filtered correctly.`);
        
        return res.status(400).json({
          success: false,
          error: `Price mismatch: The displayed price (GHS ${expected.toFixed(2)}) does not match your agent's price (GHS ${amount.toFixed(2)}). Please refresh the page and try again.`,
        });
      }
    }

    // Check for order cooldown (prevent duplicate orders within 5 minutes)
    const cooldownCheck = await query(
      `SELECT id FROM orders
       WHERE user_id = $1 AND phone_number = $2 AND package_id = $3
       AND created_at > NOW() - INTERVAL '5 minutes'`,
      [userId, recipientPhone, packageId],
    );

    if (cooldownCheck.rows.length > 0) {
      console.warn(
        `[ORDER 400] cooldown_pre_tx userId=${userId} packageId=${packageId} recipientPhone=${recipientPhone}`,
      );
      return res.status(400).json({
        success: false,
        error: "Please wait 5 minutes before ordering the same package again",
      });
    }

    // Manual sending: the order is held for the admin the moment it is created.
    // `held_manual` is the site's "a person is handling this" marker — it keeps
    // the background sender from picking the order up (even if sending is later
    // switched back to automatic) and keeps the missed-send sweeper from
    // marking it failed behind the admin's back.
    const { isAutoSendEnabled } = await import("../services/fulfilment-mode");
    const sendAutomatically = await isAutoSendEnabled();

    // Begin transaction for wallet + order creation
    const orderId = randomUUID();
    let orderCreatedAt: any = null;
    let actualBalance = 0;

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      // Prevent duplicate orders caused by rapid double-taps or concurrent requests.
      // We lock (userId + recipientPhone + packageId) for the duration of this transaction,
      // then re-check the cooldown inside the transaction to avoid race conditions.
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext($1)::bigint)",
        [`${userId}:${recipientPhone}:${packageId}`],
      );

      // Lock user row for consistent wallet math
      const userWalletResult = await client.query(
        "SELECT wallet_balance FROM users WHERE id = $1 FOR UPDATE",
        [userId],
      );

      if (userWalletResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ success: false, error: "User not found" });
      }

      const walletBalance = Number(userWalletResult.rows[0].wallet_balance || 0);
      const availableBalance = walletBalance;

      // Re-check cooldown within the transaction (race-condition safe).
      // If a duplicate request slipped in, this prevents double debits and duplicate orders.
      const lockedCooldownCheck = await client.query(
        `SELECT id FROM orders
         WHERE user_id = $1 AND phone_number = $2 AND package_id = $3
           AND created_at > NOW() - INTERVAL '5 minutes'`,
        [userId, recipientPhone, packageId],
      );

      if (lockedCooldownCheck.rows.length > 0) {
        await client.query("ROLLBACK");
        console.warn(
          `[ORDER 400] cooldown_in_tx userId=${userId} packageId=${packageId} recipientPhone=${recipientPhone}`,
        );
        return res.status(400).json({
          success: false,
          error: "Please wait 5 minutes before ordering the same package again",
        });
      }

      if (availableBalance < amount) {
        await client.query("ROLLBACK");
        console.warn(
          `[ORDER 400] insufficient_balance userId=${userId} role=${user.role} packageId=${packageId} amount=${amount} walletBalance=${walletBalance} availableBalance=${availableBalance}`,
        );
        return res.status(400).json({ success: false, error: "Insufficient balance" });
      }

      const newBalance = walletBalance - amount;

      await client.query("UPDATE users SET wallet_balance = $1 WHERE id = $2", [
        newBalance,
        userId,
      ]);

      // Create order initially as pending (use our generated UUID so wallet tx can reference it)
      const orderResult = await client.query(
        `INSERT INTO orders (id, user_id, package_id, phone_number, network, package_name, package_size, amount, status, held_manual, base_price_at_purchase, sub_agent_price_at_purchase)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9, $10, $11)
         RETURNING id, created_at`,
        [
          orderId,
          userId,
          packageId,
          recipientPhone,
          dataPackage.network,
          dataPackage.name,
          dataPackage.size,
          amount,
          !sendAutomatically,
          basePrice,
          subAgentPriceAtPurchase,
        ],
      );

      orderCreatedAt = orderResult.rows[0].created_at;

      // Record wallet debit linked to this order
      await client.query(
        `INSERT INTO wallet_transactions (user_id, type, amount, description, order_id, metadata)
         VALUES ($1, 'debit', $2, $3, $4, $5)`,
        [
          userId,
          amount,
          `Data purchase: ${dataPackage.name} for ${recipientPhone}`,
          orderId,
          {
            kind: "order_purchase",
            order_id: orderId,
            package_id: packageId,
            recipient_phone: recipientPhone,
            network: dataPackage.network,
          },
        ],
      );

      // Update package statistics (use base price for revenue, not charge amount)
      await client.query(
        "UPDATE data_packages SET total_orders = total_orders + 1, revenue = revenue + $1 WHERE id = $2",
        [basePrice, packageId],
      );

      await client.query("COMMIT");
      actualBalance = newBalance;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // ignore rollback errors
      }
      throw error;
    } finally {
      client.release();
    }

    console.log(`✅ Order ${orderId} created - Wallet debited. New balance: GHS ${actualBalance.toFixed(2)}`);
    void import("../services/order-status-poller").then(({ wakeOrderStatusPoller }) => wakeOrderStatusPoller());
    // Send it to the provider in the background — the customer isn't kept
    // waiting on the network. If this process dies first, the status checker
    // picks the order up (it is still pending with no provider).
    // Wait a short while for the provider's answer so the message the buyer
    // sees matches it. A slow provider keeps going in the background.
    const sendStatus = await sendStatusWithin(orderId, SEND_WAIT_MS);

    // Delivered right away: the "delivered" text was already sent.
    if (sendStatus !== "completed") {
      void smsService.sendOrderConfirmation(user.phone, {
        network: dataPackage.network.toUpperCase(),
        package: dataPackage.name,
        amount: amount,
        recipient: recipientPhone,
        status: sendStatus,
      });
    }

    // Return response to client – order may already be completed or marked as failed
    res.json({
      success: true,
      data: {
        orderId,
        amount: amount,
        basePrice: basePrice,
        newBalance: actualBalance, // Return ACTUAL database balance
        orderTime: orderCreatedAt,
        // completed | processing | failed | review | pending: what the provider said.
        status: sendStatus,
      },
      message: "Order created successfully and is being processed automatically",
    });
  } catch (error) {
    console.error("Error creating data order:", error);
    res.status(500).json({
      success: false,
      error: "Failed to create order",
    });
  }
}

// Get user orders
export async function getUserOrders(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { userId } = req.params;
    const { status, limit = 20 } = req.query;

    // Ownership: order history belongs to the token owner (admins exempt).
    const { checkSelfOrAdmin } = await import("../utils/admin-auth");
    const self = await checkSelfOrAdmin(req as any, userId);
    if (self.ok === false) {
      return res.status(self.status).json({ success: false, error: self.error });
    }

    let queryText = `
      -- The order's own network (what it was sent as). The package's network
      -- can differ if the package was edited later.
      SELECT o.*, COALESCE(o.network, dp.network) AS network, dp.size as package_size
      FROM orders o
      LEFT JOIN data_packages dp ON o.package_id = dp.id
      WHERE o.user_id = $1
    `;
    const queryParams: any[] = [userId];

    if (status) {
      // Express query params can be string | string[] | ParsedQs
      queryParams.push(String(Array.isArray(status) ? status[0] : status));
      queryText += ` AND o.status = $${queryParams.length}`;
    }

    queryText += ` ORDER BY o.created_at DESC LIMIT $${queryParams.length + 1}`;
    queryParams.push(Number(Array.isArray(limit) ? limit[0] : limit) || 20);

    const result = await query(queryText, queryParams);

    res.json({
      success: true,
      data: result.rows,
    });
  } catch (error) {
    console.error("Error fetching user orders:", error);
    res.status(500).json({
      success: false,
      error: "Failed to fetch orders",
    });
  }
}

/**
 * GET /api/data-orders/:orderId/receipt — one order for its owner (admins can
 * open any). The receipt also needs the wallet transaction reference, which
 * lives in wallet_transactions rather than on the order.
 */
export async function getOrderForReceipt(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const result = await query(
      `SELECT o.*, COALESCE(o.network, dp.network) AS network, dp.size AS package_size
         FROM orders o
         LEFT JOIN data_packages dp ON o.package_id = dp.id
        WHERE o.id = $1
        LIMIT 1`,
      [req.params.orderId],
    );
    const order = result.rows[0];
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }

    const { checkSelfOrAdmin } = await import("../utils/admin-auth");
    const self = await checkSelfOrAdmin(req as any, order.user_id);
    if (self.ok === false) {
      return res.status(self.status).json({ success: false, error: self.error });
    }

    const txn = await query(
      `SELECT transaction_id
         FROM wallet_transactions
        WHERE order_id = $1 AND type = 'debit'
        ORDER BY created_at ASC
        LIMIT 1`,
      [order.id],
    ).catch(() => ({ rows: [] as any[] }));

    return res.json({
      success: true,
      data: {
        order: {
          ...order,
          transaction_id: txn.rows[0]?.transaction_id || null,
        },
      },
    });
  } catch (error: any) {
    console.error("Error fetching order receipt:", error?.message || error);
    return res.status(500).json({
      success: false,
      error: "Could not load that receipt",
    });
  }
}

// Get all orders (admin only)
export async function getAllOrders(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { status, network, limit = 50 } = req.query;

    let queryText = `
      SELECT
        o.*,
        u.phone as user_phone,
        u.first_name,
        u.last_name,
        dp.network,
        dp.size as package_size
      FROM orders o
      LEFT JOIN users u ON o.user_id = u.id
      LEFT JOIN data_packages dp ON o.package_id = dp.id
      WHERE 1=1
    `;
    const queryParams: any[] = [];

    if (status) {
      queryParams.push(status);
      queryText += ` AND o.status = $${queryParams.length}`;
    }

    if (network && network !== "all") {
      queryParams.push(network);
      queryText += ` AND o.network = $${queryParams.length}`;
    }

    queryText += ` ORDER BY o.created_at DESC LIMIT $${queryParams.length + 1}`;
    queryParams.push(limit);

    const result = await query(queryText, queryParams);

    res.json({
      success: true,
      data: result.rows,
    });
  } catch (error) {
    console.error("Error fetching all orders:", error);
    res.status(500).json({
      success: false,
      error: "Failed to fetch orders",
    });
  }
}

// Update order status (admin only)
export async function updateOrderStatus(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { orderId } = req.params;
    const { status } = req.body;

    if (!["pending", "completed", "failed", "rejected"].includes(status)) {
      return res.status(400).json({
        success: false,
        error: "Invalid status",
      });
    }

    // Use a pooled client for proper tx handling + refund robustness
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Lock order row
      const orderCheck = await client.query(
        `SELECT id, status, amount, user_id, package_id, payment_method, is_refunded, package_name, phone_number, external_reference FROM orders WHERE id = $1 FOR UPDATE`,
        [orderId],
      );
      if (orderCheck.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ success: false, error: "Order not found" });
      }
      const existing = orderCheck.rows[0];
      if (existing.status === "completed" && status === "rejected") {
        await client.query("ROLLBACK");
        return res.status(400).json({ success: false, error: "Completed orders cannot be rejected. Use a separate refund flow." });
      }
      if (existing.status === status) {
        await client.query("ROLLBACK");
        return res.json({ success: true, data: existing, message: `Order already ${status}` });
      }

      // Handle rejection / failure with idempotent refund
      if (status === "rejected" || status === "failed") {
        // Paystack QR sales: customer paid Paystack directly, link owner's wallet was
        // never debited — never refund via Paystack, never credit any wallet. The only
        // resolution is approving/completing the order. Explicit admin "rejected" is
        // refused; automatic "failed" transitions are allowed but refund nothing.
        if (status === "rejected" && existing.payment_method === "paystack") {
          await client.query("ROLLBACK");
          return res.status(400).json({
            success: false,
            error:
              "This order was paid by the customer via Paystack (QR purchase). It cannot be rejected or refunded from the admin panel. The only resolution is to approve/complete the order so the data is delivered.",
            code: "PAYSTACK_QR_NOT_REJECTABLE",
          });
        }

        const { amount, alreadyRefunded: isAlreadyRefunded } = await computeOrderRefund(client, existing);

        // Before refunding, confirm Bisdel doesn't already show this order as live —
        // otherwise we'd hand out a refund on top of data Bisdel already delivered.
        // Uses the original order amount (not the wallet-refund amount, which is 0
        // for platform-funded Paystack QR sales) so the guard still applies there.
        if (!isAlreadyRefunded && Number(existing.amount || 0) > 0) {
          const bisdelCheck = await checkBisdelBeforeRefund(existing.external_reference);
          if (bisdelCheck.blocked) {
            await client.query(
              `UPDATE orders SET needs_manual_review = true, review_reason = $2 WHERE id = $1`,
              [orderId, `Bisdel shows this order as '${bisdelCheck.status}'. Refusing to ${status}/refund.`],
            );
            await client.query("COMMIT");
            return res.status(409).json({
              success: false,
              error: `Bisdel shows this order as '${bisdelCheck.status}'. Refusing to ${status} and refund. The customer may have already received the data. Check the Bisdel dashboard and use Confirm Fulfilled if delivered.`,
              code: "NEEDS_MANUAL_REVIEW",
            });
          }
        }

        await client.query(
          `UPDATE orders SET status = $1::VARCHAR(20), completed_at = CASE WHEN $1::TEXT = 'completed' THEN NOW() ELSE completed_at END, needs_manual_review = false WHERE id = $2::UUID`,
          [status, orderId],
        );

        let newWalletBalance: number | null = null;
        if (!isAlreadyRefunded && amount > 0) {
          newWalletBalance = await creditOrderRefund(client, existing, amount, status, "updateOrderStatus");
        }

        await client.query("COMMIT");
        const updated = await query(`SELECT * FROM orders WHERE id = $1`, [orderId]);
        return res.json({
          success: true,
          data: updated.rows[0] || { ...existing, status },
          message: isAlreadyRefunded
            ? `Order ${status} (refund already processed)`
            : amount > 0
              ? `Order ${status} and wallet refunded`
              : `Order ${status}. No wallet refund due (customer payment was not made from this account's wallet).`,
          newWalletBalance,
        });
      }

      // Normal status update (e.g., completed)
      const result = await client.query(
        `UPDATE orders SET status = $1::VARCHAR(20), completed_at = CASE WHEN $1::TEXT = 'completed' THEN NOW() ELSE completed_at END WHERE id = $2::UUID RETURNING *`,
        [status, orderId],
      );
      await client.query("COMMIT");
      // After COMMIT: the commission and text steps read the order on other
      // connections and must see it completed.
      if (status === 'completed') {
        await afterOrderDelivered(orderId);
      }
      res.json({ success: true, data: result.rows[0], message: `Order ${status} successfully` });
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("Error updating order status:", error);
    res.status(500).json({
      success: false,
      error: "Failed to update order status",
    });
  }
}

// Mark order as copied/processing (admin only)
export async function copyOrder(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { orderId } = req.params;
    const { deliveryTime, copyFormat } = req.body;

    // Update order status to processing (copied)
    const result = await query(
      "UPDATE orders SET status = 'processing', copied_at = NOW(), delivery_time_seconds = $2 WHERE id = $1 RETURNING *",
      [orderId, (deliveryTime || 60) * 60], // Convert minutes to seconds
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Order not found",
      });
    }

    res.json({
      success: true,
      message: "Order marked as copied and processing",
      data: result.rows[0],
    });
  } catch (error) {
    console.error("Error copying order:", error);
    res.status(500).json({
      success: false,
      error: "Failed to copy order",
    });
  }
}

// Complete order (admin only)
export async function completeOrder(req: Request, res: Response) {
  try {
    console.log("🔄 Starting order completion process...");

    if (!isDatabaseAvailable()) {
      console.log("❌ Database not available");
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { orderId } = req.params;
    console.log(`📝 Attempting to complete order: ${orderId}`);

    // First, check if order exists and current status
    const checkResult = await query(
      "SELECT id, status, amount FROM orders WHERE id = $1",
      [orderId],
    );

    if (checkResult.rows.length === 0) {
      console.log(`❌ Order not found: ${orderId}`);
      return res.status(404).json({
        success: false,
        error: "Order not found",
      });
    }

    const currentOrder = checkResult.rows[0];
    console.log(
      `📊 Current order status: ${currentOrder.status}, amount: ${currentOrder.amount}`,
    );

    if (currentOrder.status === "completed") {
      console.log(`ℹ️ Order ${orderId} already completed - skipping`);
      return res.json({
        success: true,
        message: "Order already completed",
        data: currentOrder,
      });
    }

    // Update order status to completed. Pinned client — `query()` checks out/releases a
    // pool connection per call, so a BEGIN/COMMIT built from sequential `query()` calls
    // is not really atomic under concurrent load.
    console.log("🔄 Executing UPDATE query...");
    const client = await pool.connect();

    try {
      await client.query("BEGIN");
      const result = await client.query(
        "UPDATE orders SET status = 'completed', completed_at = NOW() WHERE id = $1 AND status != 'completed' RETURNING *",
        [orderId],
      );

      console.log(`✅ UPDATE query result: ${result.rows.length} rows affected`);

      if (result.rows.length === 0) {
        await client.query("ROLLBACK");
        console.log(`❌ No rows updated for order: ${orderId} (already completed or not found)`);
        return res.status(404).json({
          success: false,
          error: "Order not found or update failed",
        });
      }

      const updatedOrder = result.rows[0];
      console.log(
        `✅ Order successfully updated. New status: ${updatedOrder.status}`,
      );

      await client.query("COMMIT");

      // Process commission AFTER order is committed as completed (has its own locking/idempotency)
      await afterOrderDelivered(orderId);

      // Verify the update by checking again
      const verifyResult = await query(
        "SELECT id, status, completed_at FROM orders WHERE id = $1",
        [orderId],
      );

      if (verifyResult.rows.length > 0) {
        console.log(
          `🔍 Verification check - Status: ${verifyResult.rows[0].status}, Completed at: ${verifyResult.rows[0].completed_at}`,
        );
      }

      res.json({
        success: true,
        message: "Order completed successfully",
        data: updatedOrder,
      });
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("❌ Error completing order:", error);
    res.status(500).json({
      success: false,
      error: "Failed to complete order",
    });
  }
}

// Reject order (admin only)
export async function rejectDataOrder(req: Request, res: Response) {
  try {
    console.log("🔄 Starting order rejection process...");

    if (!isDatabaseAvailable()) {
      console.log("❌ Database not available");
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { orderId } = req.params;
    const { rejectionReason } = req.body || {};
    console.log(`📝 Attempting to reject order: ${orderId}`);

    // Refund on reject: credit wallet back + record wallet transaction + mark order is_refunded
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const orderResult = await client.query(
        `SELECT id, status, amount, user_id, package_id, payment_method, is_refunded, package_name, phone_number, external_reference,
                (failed_reference IS NOT NULL AND failed_at > NOW() - INTERVAL '2 days') AS may_still_deliver
         FROM orders
         WHERE id = $1
         FOR UPDATE`,
        [orderId],
      );

      if (orderResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ success: false, error: "Order not found" });
      }

      const order = orderResult.rows[0];
      let amount = Number(order.amount || 0);
      // QR link sales: refund only the link owner's cost (what was actually debited),
      // not the guest_price the customer paid — otherwise the profit margin gets
      // refunded on top of the cost (wallet inflation). For platform-funded Paystack
      // QR sales the agent was never debited, so amount becomes 0 (no wallet credit;
      // customer refunds go back through Paystack instead).
      if (
        (order.payment_method === "cash" || order.payment_method === "paystack") &&
        amount > 0
      ) {
        const debited = await getQRLinkSaleDebitedAmount(
          order.user_id,
          order.package_id,
          order.payment_method,
        );
        if (debited !== null && debited <= amount) {
          amount = debited;
        }
      }

      if (order.status === "completed") {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error: "Completed orders cannot be rejected. Use a separate refund flow.",
        });
      }

      // Refunding now could mean a refund plus a delivery.
      if (order.may_still_deliver) {
        await client.query("ROLLBACK");
        return res.status(409).json({ success: false, error: "The provider reported this order failed but has not refunded it, so it may still deliver. It is checked automatically for 2 days. Wait, or use Confirm Fulfilled if it arrived.", code: "MAY_STILL_DELIVER" });
      }

      // Paystack QR sales are customer-paid, platform-funded: the link owner's wallet
      // was never debited and the customer's money went to Paystack, not to any
      // account wallet. Rejection (and any refund) is therefore not possible here —
      // the only resolution is approving/completing the order so the data goes out.
      if (order.payment_method === "paystack") {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error:
            "This order was paid by the customer via Paystack (QR purchase). It cannot be rejected or refunded from the admin panel. The only resolution is to approve/complete the order so the data is delivered.",
          code: "PAYSTACK_QR_NOT_REJECTABLE",
        });
      }

      // Idempotency: if already refunded, don't double-credit
      const existingRefundTx = await client.query(
        `SELECT id FROM wallet_transactions
         WHERE order_id = $1
           AND type = 'credit'
           AND COALESCE(metadata->>'kind', '') = 'order_refund'
         LIMIT 1`,
        [orderId],
      );

      const alreadyRefunded =
        Boolean(order.is_refunded) || existingRefundTx.rows.length > 0;

      // Before refunding, confirm Bisdel doesn't already show this order as live —
      // otherwise rejecting here would hand out a refund on top of data Bisdel
      // already delivered. Uses the original order amount (not the wallet-refund
      // amount, which is 0 for platform-funded Paystack QR sales).
      if (!alreadyRefunded && Number(order.amount || 0) > 0) {
        const bisdelCheck = await checkBisdelBeforeRefund(order.external_reference);
        if (bisdelCheck.blocked) {
          await client.query(
            `UPDATE orders SET needs_manual_review = true, review_reason = $2 WHERE id = $1`,
            [orderId, `Bisdel shows this order as '${bisdelCheck.status}'. Refusing to reject/refund.`],
          );
          await client.query("COMMIT");
          return res.status(409).json({
            success: false,
            error: `Bisdel shows this order as '${bisdelCheck.status}'. Refusing to reject and refund. The customer may have already received the data. Check the Bisdel dashboard and use Confirm Fulfilled if delivered.`,
            code: "NEEDS_MANUAL_REVIEW",
          });
        }
      }

      // Always mark as rejected (even if already rejected). Clears any prior
      // needs_manual_review flag — reaching here means the Bisdel check above either
      // passed or found nothing to check, so this rejection is the resolution.
      await client.query(
        `UPDATE orders
         SET status = 'rejected',
             completed_at = NOW(),
             needs_manual_review = false,
             admin_notes = CASE
               WHEN $2::text IS NULL OR $2::text = '' THEN admin_notes
               WHEN admin_notes IS NULL OR admin_notes = '' THEN $2
               ELSE admin_notes || E'\\n' || $2
             END
         WHERE id = $1`,
        [
          orderId,
          rejectionReason ? `Rejected: ${String(rejectionReason)}` : null,
        ],
      );

      let newWalletBalance: number | null = null;

      if (!alreadyRefunded && amount > 0) {
        // Credit back to wallet. QR sales funded via Paystack resolve to amount = 0
        // (the agent was never debited) and skip this block entirely — no zero-amount
        // ledger noise, and no refund of money the agent never paid.
        const walletUpdate = await client.query(
          `UPDATE users
           SET wallet_balance = wallet_balance + $1
           WHERE id = $2
           RETURNING wallet_balance`,
          [amount, order.user_id],
        );

        newWalletBalance =
          walletUpdate.rows.length > 0
            ? Number(walletUpdate.rows[0].wallet_balance || 0)
            : null;

        await client.query(
          `INSERT INTO wallet_transactions (user_id, type, amount, description, order_id, metadata)
           VALUES ($1, 'credit', $2, $3, $4, $5)`,
          [
            order.user_id,
            amount,
            `Refund: Order rejected - ${order.package_name} for ${order.phone_number}${
              rejectionReason ? ` (${String(rejectionReason)})` : ""
            }`,
            orderId,
            {
              kind: "order_refund",
              order_id: orderId,
              reason: rejectionReason || null,
            },
          ],
        );

        await client.query(
          "UPDATE orders SET is_refunded = true WHERE id = $1",
          [orderId],
        );
      }

      await client.query("COMMIT");

      if (!alreadyRefunded && amount > 0) {
        void smsService.sendToUser(
          order.user_id,
          "order_refunded",
          smsText.orderRefunded({ pkg: order.package_name, recipient: order.phone_number, amount }),
        );
      }

      return res.json({
        success: true,
        message: alreadyRefunded
          ? "Order rejected. Refund was already processed previously."
          : amount > 0
            ? "Order rejected and wallet refunded successfully."
            : "Order rejected. No wallet refund due (customer payment was not made from this account's wallet).",
        data: {
          orderId,
          refunded: !alreadyRefunded && amount > 0,
          newWalletBalance,
        },
      });
    } catch (innerError: any) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // ignore rollback errors
      }
      throw innerError;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("❌ Error rejecting order:", error);
    res.status(500).json({
      success: false,
      error: "Failed to reject order",
    });
  }
}

// Get order statistics
export async function getOrderStats(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const statsResult = await query(`
      SELECT
        COUNT(*) as total_orders,
        COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending_orders,
        COUNT(CASE WHEN status = 'completed' THEN 1 END) as completed_orders,
        COUNT(CASE WHEN status = 'failed' THEN 1 END) as failed_orders,
        COALESCE(SUM(CASE WHEN status = 'completed' THEN amount ELSE 0 END), 0) as total_revenue
      FROM orders
    `);

    const networkStatsResult = await query(`
      SELECT
        network,
        COUNT(*) as total_orders,
        COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending_orders
      FROM orders
      GROUP BY network
    `);

    res.json({
      success: true,
      data: {
        overview: statsResult.rows[0] || {
          total_orders: 0,
          pending_orders: 0,
          completed_orders: 0,
          failed_orders: 0,
          total_revenue: 0,
        },
        by_network: networkStatsResult.rows,
      },
    });
  } catch (error) {
    console.error("Error fetching order stats:", error);
    res.status(500).json({
      success: false,
      error: "Failed to fetch order statistics",
    });
  }
}

// Get admin dashboard stats
// Basic data orders endpoint for API status
export async function getDataOrders(req: Request, res: Response) {
  try {
    res.json({
      success: true,
      message: "Data orders API is online",
      endpoints: [
        "GET /api/data-orders/admin/all",
        "GET /api/data-orders/admin/processing",
        "POST /api/data-orders/admin/copy/:id",
        "POST /api/data-orders/admin/complete/:id",
      ],
    });
  } catch (error) {
    console.error("Error in basic data-orders endpoint:", error);
    res.status(500).json({
      success: false,
      error: "Data orders API error",
    });
  }
}

// Get all orders for admin
/**
 * Provider-confirmed failures ("databosshub reports 'refunded'. Not
 * delivered.") used to be flagged for review, which disabled Retry and kept
 * the failed provider link. Turn any such order into a plain, retryable
 * failure. Idempotent and cheap; runs on the admin orders list and in the
 * status checker so it never depends on startup migrations running.
 */
export async function unlockProviderRefundedOrders(): Promise<number> {
  const r = await query(`
    UPDATE orders
    SET needs_manual_review = false,
        admin_notes = CASE WHEN admin_notes IS NULL OR admin_notes = '' THEN '' ELSE admin_notes || E'\\n' END
          || regexp_replace(review_reason, '\\s*Retry, or Reject to refund\\.?\\s*$', '')
          || ' (ref ' || COALESCE(external_reference, '?') || ') Safe to retry.',
        review_reason = NULL, external_provider = NULL, external_reference = NULL
    WHERE status = 'failed' AND needs_manual_review = true
      AND review_reason ~ 'reports ''[^'']*''[^a-zA-Z]{0,4}[Nn]ot delivered'
    RETURNING id`);
  if (r.rows.length) console.log(`✅ Unlocked ${r.rows.length} provider-refunded order(s) for retry`);
  return r.rows.length;
}

/**
 * Open orders used to be flagged for review when the provider was still
 * processing them 6+ hours later. Slow is not failed, so those flags are
 * cleared and the orders stay with the provider.
 */
export async function clearSlowDeliveryFlags(): Promise<number> {
  const r = await query(`
    UPDATE orders SET needs_manual_review = false, review_reason = NULL
    WHERE status IN ('pending', 'processing') AND needs_manual_review = true
      AND review_reason ~ 'still says ''[^'']*'' [0-9]+[+] hours after it was sent'
    RETURNING id`);
  if (r.rows.length) console.log(`✅ Cleared the slow-delivery review flag on ${r.rows.length} order(s)`);
  return r.rows.length;
}

export async function getAllOrdersForAdmin(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.json({
        success: true,
        data: [],
        message: "Database not available - showing empty orders",
      });
    }
    await unlockProviderRefundedOrders().catch((e) => console.warn("⚠️ Unlock of refunded orders failed:", e?.message || e));

    const ordersQuery = `
      SELECT
        o.*,
        u.first_name,
        u.last_name,
        u.phone as user_phone,
        u.tier
      FROM orders o
      LEFT JOIN users u ON o.user_id = u.id
      -- Latest orders, plus every failed one however old: those are the
      -- orders an admin has to act on.
      WHERE o.id IN (SELECT id FROM orders ORDER BY created_at DESC LIMIT 1000)
         OR o.status = 'failed'
      ORDER BY o.created_at DESC
    `;

    const result = await query(ordersQuery);

    res.json({
      success: true,
      data: result.rows,
      message: "Orders retrieved successfully",
    });
  } catch (error) {
    console.error("Error getting admin orders:", error);
    res.json({
      success: true,
      data: [],
      message: "Error fetching orders - showing empty list",
    });
  }
}

// Get order processing data
export async function getOrderProcessingData(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.json({
        success: true,
        data: [],
        message: "Database not available",
      });
    }

    const processingQuery = `
      SELECT
        o.*,
        u.first_name,
        u.last_name,
        u.phone as user_phone,
        u.tier
      FROM orders o
      LEFT JOIN users u ON o.user_id = u.id
      WHERE o.status IN ('pending', 'processing')
      ORDER BY o.created_at ASC
      LIMIT 500
    `;

    const result = await query(processingQuery);

    res.json({
      success: true,
      data: result.rows,
      message: "Processing orders retrieved successfully",
    });
  } catch (error) {
    console.error("Error getting processing orders:", error);
    res.json({
      success: true,
      data: [],
      message: "Error fetching processing orders",
    });
  }
}

// Copy order for processing
export async function copyOrderForProcessing(req: Request, res: Response) {
  try {
    const { orderId } = req.params;

    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    // deliveryTime is optional (minutes). When the admin is just copying the
    // details, the order keeps its existing promised delivery time.
    const rawDeliveryTime = req.body?.deliveryTime;
    const hasDeliveryTime = rawDeliveryTime !== undefined && rawDeliveryTime !== null && rawDeliveryTime !== "";
    const deliveryMinutes = Number(rawDeliveryTime);
    if (hasDeliveryTime && (!Number.isFinite(deliveryMinutes) || deliveryMinutes <= 0)) {
      return res.status(400).json({
        success: false,
        error: "deliveryTime must be a positive number of minutes",
      });
    }

    // Only an open order can be marked as being sent by hand. A completed or
    // rejected order is closed, and a failed one has to go through Retry or
    // Confirm Fulfilled — flipping it to "processing" here would quietly erase
    // the failure and could let it be sent twice.
    const current = await query(`SELECT status FROM orders WHERE id = $1`, [orderId]);
    if (current.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }
    const status = String(current.rows[0].status || "");
    if (status === "completed" || status === "rejected") {
      return res.status(409).json({
        success: false,
        error: `This order is already ${status === "completed" ? "delivered" : "rejected"}; there is nothing left to send.`,
      });
    }
    if (status === "failed") {
      return res.status(409).json({
        success: false,
        error: "This order failed. Use Retry Delivery to place it again, or Confirm Fulfilled if you already sent it.",
      });
    }

    // Copy operation is just for copying order details to clipboard, but it
    // also parks the order as "processing" so the automatic sender cannot pick
    // it up while the admin sends it by hand.
    const updateQuery = `
      UPDATE orders
      SET
        status = 'processing',
        copied_at = CURRENT_TIMESTAMP,
        delivery_time_seconds = COALESCE($1, delivery_time_seconds)
      WHERE id = $2 AND status IN ('pending', 'processing')
    `;

    const updated = await query(updateQuery, [
      hasDeliveryTime ? Math.round(deliveryMinutes * 60) : null,
      orderId,
    ]);
    if ((updated.rowCount ?? 0) === 0) {
      return res.status(409).json({
        success: false,
        error: "This order changed while it was being copied. Refresh the page and try again.",
      });
    }

    res.json({
      success: true,
      message: "Order copied for processing",
    });
  } catch (error: any) {
    console.error("Error copying order:", error);
    res.status(500).json({
      success: false,
      error: error?.message || "Failed to copy order",
    });
  }
}

// Complete order for admin processing
export async function completeOrderForProcessing(req: Request, res: Response) {
  try {
    const { orderId } = req.params;

    if (!isDatabaseAvailable()) {
      return res.json({
        success: true,
        message: "Order completed (demo mode)",
      });
    }

    // Get order details before processing (include wallet fields for retry re-charge)
    const orderResult = await query(
      `SELECT id, user_id, amount, package_name, phone_number, network, package_size, status, external_provider, external_reference, is_refunded, needs_manual_review, review_reason,
              (failed_reference IS NOT NULL AND failed_at > NOW() - INTERVAL '2 days') AS may_still_deliver
       FROM orders WHERE id = $1`,
      [orderId]
    );

    if (orderResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Order not found",
      });
    }

    const order = orderResult.rows[0];

    // Bisdel's outcome for this order was ambiguous on a previous attempt (or Bisdel
    // confirmed it as already live) — retrying would risk placing/paying for it again.
    // An admin has to check the Bisdel dashboard and resolve this explicitly (Confirm
    // Fulfilled if delivered, or Reject after confirming nothing was placed).
    if (order.needs_manual_review) {
      return res.status(409).json({
        success: false,
        error: `This order needs manual verification before it can be retried: ${order.review_reason || "outcome with the provider is unconfirmed"}. Check the Bisdel dashboard, then use Confirm Fulfilled or Reject.`,
        code: "NEEDS_MANUAL_REVIEW",
      });
    }

    // Retrying now sends a second order while the first may still deliver.
    if (order.may_still_deliver) {
      return res.status(409).json({ success: false, error: "The provider reported this order failed but has not refunded it, so it may still deliver. It is checked automatically for 2 days. Wait, or use Confirm Fulfilled if it arrived.", code: "MAY_STILL_DELIVER" });
    }

    // If order was already auto-completed, no need for admin approval
    if (order.status === 'completed') {
      return res.json({
        success: true,
        message: "Order already completed automatically",
      });
    }

    // Already placed with a provider and waiting for the network: sending it
    // again would deliver (and pay for) the bundle twice.
    if (order.external_provider && order.status === 'pending') {
      return res.status(409).json({
        success: false,
        error: `Already sent to ${order.external_provider}. Waiting for the network. Use Sync Status to check it.`,
        code: "ALREADY_SENT",
      });
    }

    // Concurrency lock: if already being processed, reject immediately to prevent duplicates
    if (order.status === 'processing') {
      return res.status(409).json({
        success: false,
        error: "Order is already being processed. Please wait before retrying.",
      });
    }

    // This endpoint is now primarily for recovering failed orders where auto-processing did not work
    if (order.status !== 'failed' && !order.external_provider) {
      console.warn(
        `⚠️ completeOrderForProcessing called for order ${orderId} with unexpected status ${order.status}`,
      );
    }

    // Lock the order as 'processing' BEFORE calling the external API.
    // The conditional update is the atomic guard: two concurrent retries
    // both read 'failed', but only one wins the transition — the loser gets
    // zero rows back and stops instead of re-charging and re-ordering.
    const lockResult = await query(
      `UPDATE orders SET status = 'processing' WHERE id = $1 AND status != 'processing' RETURNING id`,
      [orderId],
    );
    if (lockResult.rows.length === 0) {
      return res.status(409).json({
        success: false,
        error: "Order is already being processed. Please wait before retrying.",
      });
    }

    // Retry must re-charge wallet if order was previously auto-refunded — otherwise admin would give free data
    let didRecharge = false;
    const wasRefunded = Boolean((order as any).is_refunded);
    const rechargeAmount = Number((order as any).amount || 0);
    const rechargeUserId = (order as any).user_id as string;

    if (wasRefunded && rechargeAmount > 0 && rechargeUserId) {
      const rechargeClient = await pool.connect();
      try {
        await rechargeClient.query("BEGIN");
        // Lock user and re-validate (order is already processing, so concurrent retry is blocked)
        const userRes = await rechargeClient.query(`SELECT wallet_balance FROM users WHERE id = $1 FOR UPDATE`, [rechargeUserId]);
        if (userRes.rows.length === 0) {
          await rechargeClient.query("ROLLBACK");
          await query(`UPDATE orders SET status = 'failed' WHERE id = $1`, [orderId]);
          return res.status(404).json({ success: false, error: "Customer not found. Cannot re-charge wallet for retry" });
        }
        const bal = Number(userRes.rows[0].wallet_balance || 0);
        if (bal < rechargeAmount) {
          await rechargeClient.query("ROLLBACK");
          await query(`UPDATE orders SET status = 'failed' WHERE id = $1`, [orderId]);
          return res.status(402).json({
            success: false,
            error: `Retry blocked: customer wallet insufficient for re-charge. Required GHS ${rechargeAmount.toFixed(2)}, available GHS ${bal.toFixed(2)}. Ask customer to top up, or use Confirm Fulfilled if you already sent it by hand.`,
            code: "INSUFFICIENT_BALANCE_FOR_RETRY",
          });
        }
        const upd = await rechargeClient.query(`UPDATE users SET wallet_balance = wallet_balance - $1 WHERE id = $2 AND wallet_balance >= $1 RETURNING wallet_balance`, [rechargeAmount, rechargeUserId]);
        if (upd.rows.length === 0) {
          await rechargeClient.query("ROLLBACK");
          await query(`UPDATE orders SET status = 'failed' WHERE id = $1`, [orderId]);
          return res.status(402).json({ success: false, error: "Insufficient balance for retry (concurrent)" });
        }
        await rechargeClient.query(
          `INSERT INTO wallet_transactions (user_id, type, amount, description, order_id, metadata)
           VALUES ($1,'debit',$2,$3,$4,$5)`,
          [rechargeUserId, rechargeAmount, `Retry charge: ${order.package_name} for ${order.phone_number} (retry of failed order)`, orderId, { kind: "retry_charge", order_id: orderId }]
        );
        await rechargeClient.query(`UPDATE orders SET is_refunded = false WHERE id = $1`, [orderId]);
        await rechargeClient.query("COMMIT");
        didRecharge = true;
        console.log(`💰 Retry re-charged GHS ${rechargeAmount.toFixed(2)} for order ${orderId} (was refunded)`);
      } catch (rechargeErr: any) {
        try { await rechargeClient.query("ROLLBACK"); } catch {}
        await query(`UPDATE orders SET status = 'failed' WHERE id = $1`, [orderId]);
        throw rechargeErr;
      } finally {
        rechargeClient.release();
      }
    }

    try {
      // Process order via external API when completing (if not already processed)
      // This is the right time to call the API - when admin confirms order is ready
      // CRITICAL: Order cannot be completed without successful API call
      const needsExternalCall = !order.external_provider;
      // An admin completing an order already with a provider is vouching for it.
      let finalStatus: "completed" | "processing" = "completed";
      if (needsExternalCall) {
        const dataPurchaseService = (await import("../services/data-purchase")).default;

        // If we have a stored Bisdel reference (XX1-...) from a prior attempt,
        // use it as the reference so createOrder's idempotency guard can verify
        // whether Bisdel already fulfilled this order before placing a new one.
        const isBisdelRef = typeof order.external_reference === "string" &&
          order.external_reference.startsWith("XX1-");
        const retryReference = isBisdelRef
          ? order.external_reference
          : order.status === "failed"
            ? `${String(order.id).replace(/-/g, "").slice(0, 20)}R${Date.now().toString(36)}`
            : order.id;

        console.log(`🔄 Processing order ${orderId} via external API (status: ${order.status}, ref: ${retryReference})...`);
        const purchaseResult = await dataPurchaseService.purchaseData({
          network: order.network,
          phoneNumber: order.phone_number,
          packageSize: order.package_size,
          reference: retryReference,
        });
        await saveMtnNumberCheck(orderId, purchaseResult.numberCheck);

        if (!purchaseResult.success) {
          // Before treating this as a clean failure, make sure Bisdel didn't actually
          // fulfill it (either this attempt or a prior one whose reference we already
          // hold) and that this attempt's own failure wasn't itself ambiguous. Either
          // way means "may have been delivered" — refunding here would be free data
          // plus a refund on top, which is exactly what caused the real GHS loss this
          // guard exists to prevent.
          const bisdelCheck = await checkBisdelBeforeRefund(order.external_reference);
          // Unlike the admin-facing reject/updateOrderStatus paths (which only hard-block
          // on a *confirmed* delivery), this is the automatic post-retry-failure refund —
          // exactly the path that caused the real loss. A prior stored reference still
          // sitting "unresolved" (pending/processing) at Bisdel is reason enough to pause
          // an *automatic* refund here, even though it doesn't justify hard-blocking a
          // human admin's deliberate reject decision elsewhere.
          const isAmbiguous = bisdelCheck.blocked || bisdelCheck.unresolved || purchaseResult.statusUnknown === true;

          if (isAmbiguous) {
            const reviewReason = bisdelCheck.blocked
              ? `Bisdel shows this order as '${bisdelCheck.status}'. Do not refund or retry.`
              : bisdelCheck.unresolved
                ? `Order has a prior Bisdel reference still showing '${bisdelCheck.status || "unknown"}' (not yet resolved). Do not auto-refund or retry.`
                : `Provider response was ambiguous (${purchaseResult.message}). The outcome is unconfirmed, so do not refund or retry.`;
            await query(
              `UPDATE orders SET status = 'failed', needs_manual_review = true, review_reason = $2 WHERE id = $1`,
              [orderId, reviewReason],
            );
            console.error(`⚠️ Order ${orderId} flagged for manual review instead of auto-refund: ${reviewReason}`);
            return res.status(409).json({
              success: false,
              error: `${reviewReason} Check the Bisdel dashboard, then use Confirm Fulfilled or Reject. Wallet was NOT refunded.`,
              code: "NEEDS_MANUAL_REVIEW",
              provider: purchaseResult.provider,
            });
          }

          // Confirmed clean failure (Bisdel explicitly rejected, or no reference exists
          // to check). Policy: no automatic refunds — an admin must explicitly Reject
          // the order (or Confirm Fulfilled, if it turns out it was delivered) to move
          // any money. If a recharge happened for this retry attempt, that charge stays
          // in place until an admin acts; is_refunded stays false either way.
          await query(`UPDATE orders SET status = 'failed' WHERE id = $1`, [orderId]);
          console.error(`❌ Failed to process order ${orderId} via external API:`, purchaseResult.message);
          return res.status(500).json({
            success: false,
            error: didRecharge
              ? `Retry failed: ${purchaseResult.message}. The customer WAS re-charged for this attempt and has NOT been auto-refunded. Use Reject to refund, or Confirm Fulfilled if the data actually went through.`
              : `Failed to purchase data from external provider: ${purchaseResult.message}. Order cannot be completed until the API call succeeds.`,
            provider: purchaseResult.provider,
            refunded: false,
          });
        }

        // API call succeeded — store provider info
        await query(
          `UPDATE orders SET external_provider = $1, external_reference = $2, held_manual = false WHERE id = $3`,
          [purchaseResult.provider, purchaseResult.externalId || order.id, orderId]
        );
        await recordOrderCost(orderId, purchaseResult);
        console.log(`✅ Order ${orderId} processed via ${purchaseResult.provider}: ${purchaseResult.externalId}`);
        // The provider ACCEPTED the order ("Awaiting delivery updates") — that is not
        // delivery. Stay "processing" until it reports delivered; the status checker
        // then completes it and credits commission.
        const { statusAfterPlacement } = await import("../services/order-status");
        finalStatus = statusAfterPlacement(purchaseResult.data);
      }

      if (finalStatus === "processing") {
        await query(`UPDATE orders SET status = 'processing' WHERE id = $1`, [orderId]);
        void import("../services/order-status-poller").then(({ wakeOrderStatusPoller }) => wakeOrderStatusPoller());
        return res.json({
          success: true,
          status: "processing",
          message: "Processing. It will show as delivered once it arrives.",
        });
      }

      // Delivered (or admin-vouched): mark completed, then credit commission.
      // processCommissionForCompletedOrder runs its own transaction and is idempotent.
      await query(
        `UPDATE orders SET status = 'completed', completed_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [orderId]
      );
      await afterOrderDelivered(orderId);

      res.json({
        success: true,
        status: "completed",
        message: "Order completed successfully",
      });
    } catch (error) {
      // Unexpected error after optional re-charge. Policy: no automatic refunds, ever —
      // just mark the order failed (flagging it for review when the outcome is
      // unconfirmed) and leave any money movement to an explicit admin action.
      const unexpectedIsAmbiguous = (error as any)?.bisdelStatusUnknown === true;
      try {
        if (unexpectedIsAmbiguous) {
          await query(
            `UPDATE orders SET status = 'failed', needs_manual_review = true, review_reason = $2 WHERE id = $1`,
            [orderId, `Unexpected error with unconfirmed provider outcome: ${String((error as any)?.message || "unexpected").slice(0, 300)}`],
          );
        } else {
          await query(`UPDATE orders SET status = 'failed' WHERE id = $1`, [orderId]);
        }
      } catch { /* ignore */ }
      throw error;
    }
  } catch (error) {
    console.error("Error completing order:", error);
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Order completion failed",
    });
  }
}


export type AutoSendOutcome = "processing" | "completed" | "failed" | "review" | "skipped";

/**
 * The order is delivered: pay its commission and tell the buyer, once.
 * The text goes to the account holder for wallet orders, and to the number
 * that got the data for QR / link sales (that is who paid).
 */
export async function afterOrderDelivered(orderId: string): Promise<void> {
  await processCommissionForCompletedOrder(orderId);
  await notifyOrderDelivered(orderId).catch((error) =>
    console.warn(`⚠️ Delivered text for order ${orderId} failed:`, error?.message || error),
  );
}

async function notifyOrderDelivered(orderId: string): Promise<void> {
  const claimed = await query(
    `UPDATE orders o SET delivered_sms_at = NOW()
     FROM users u
     WHERE o.id = $1 AND o.status = 'completed' AND o.delivered_sms_at IS NULL AND u.id = o.user_id
     RETURNING o.package_name, o.phone_number, o.payment_method, u.phone AS owner_phone`,
    [orderId],
  );
  const row = claimed.rows[0];
  if (!row) return; // not delivered, or already texted
  const isLinkSale = row.payment_method === "paystack" || row.payment_method === "cash";
  const to = isLinkSale ? row.phone_number : row.owner_phone;
  if (!to) return;
  void smsService.send(to, "order_delivered", smsText.orderDelivered({ pkg: row.package_name, recipient: row.phone_number }));
}

/**
 * Send a paid wallet order to the provider without waiting for an admin.
 * Only an untouched order is sent (pending, no provider yet) and the
 * pending → processing update is the lock, so a racing admin Complete or a
 * second checker pass can never place it twice. A failure leaves it "failed"
 * for an admin (Retry, Confirm Fulfilled or Reject) — never an automatic
 * refund. An unclear provider reply is flagged for review instead.
 *
 * Admins switch this on/off (see services/fulfilment-mode.ts); when off,
 * orders stay pending for manual fulfilment.
 */
export async function autoSendOrder(orderId: string): Promise<AutoSendOutcome> {
  const { isAutoSendEnabled } = await import("../services/fulfilment-mode");
  if (!(await isAutoSendEnabled())) {
    // Manual sending: park the order as the admin's to send. This is the
    // single gate every automatic-send path goes through (new orders, QR
    // purchases, developer API, the background sweeper).
    await query(
      `UPDATE orders SET held_manual = true
       WHERE id = $1 AND status = 'pending' AND external_provider IS NULL`,
      [orderId],
    ).catch((error) => {
      console.warn(`⚠️ Could not mark order ${orderId} as held for manual sending:`, error?.message || error);
    });
    return "skipped";
  }

  // Never auto-send an order the admin has already picked up: copied for
  // sending by hand (`copied_at`) or held because order sending was Manual
  // (`held_manual`). Those are the site's explicit "a person is handling this"
  // markers — sending them too would deliver (and charge for) the data twice.
  const locked = await query(
    `UPDATE orders SET status = 'processing'
     WHERE id = $1 AND status = 'pending' AND external_provider IS NULL
       AND copied_at IS NULL
       AND COALESCE(held_manual, false) = false
     RETURNING id, network, phone_number, package_size`,
    [orderId],
  );
  if (locked.rows.length === 0) return "skipped";
  const order = locked.rows[0];

  const flag = async (status: "failed", review: boolean, note: string) => {
    await query(
      `UPDATE orders SET status = $2::VARCHAR(20),
              needs_manual_review = $3::BOOLEAN, review_reason = CASE WHEN $3::BOOLEAN THEN $4::TEXT ELSE review_reason END,
              admin_notes = CASE WHEN admin_notes IS NULL OR admin_notes = '' THEN $4::TEXT ELSE admin_notes || E'\\n' || $4::TEXT END
       WHERE id = $1`,
      [orderId, status, review, note.slice(0, 500)],
    );
  };

  try {
    const { refreshProviderKeysIfStale } = await import("../services/provider-keys");
    await refreshProviderKeysIfStale().catch(() => {});
    const dataPurchaseService = (await import("../services/data-purchase")).default;
    const purchase = await dataPurchaseService.purchaseData({
      network: order.network,
      phoneNumber: order.phone_number,
      packageSize: order.package_size,
      reference: order.id,
    });
    await saveMtnNumberCheck(orderId, purchase.numberCheck);

    if (!purchase.success) {
      if (purchase.statusUnknown) {
        await flag("failed", true, `Automatic send: ${purchase.provider} gave an unclear reply (${purchase.message}). Check its dashboard before retrying or refunding.`);
        console.error(`⚠️ Order ${orderId}: unclear reply from ${purchase.provider} — flagged for review`);
        return "review";
      }
      await flag("failed", false, `Automatic send failed (${purchase.provider}): ${purchase.message}`);
      console.error(`❌ Order ${orderId}: automatic send failed — ${purchase.message}`);
      return "failed";
    }

    const { statusAfterPlacement } = await import("../services/order-status");
    const placed = statusAfterPlacement(purchase.data);
    await query(
      `UPDATE orders
       SET status = $4::VARCHAR(20), external_provider = $1, external_reference = $2, held_manual = false,
           completed_at = CASE WHEN $4::TEXT = 'completed' THEN NOW() ELSE completed_at END
       WHERE id = $3`,
      [purchase.provider, purchase.externalId || order.id, orderId, placed],
    );
    await recordOrderCost(orderId, purchase);
    if (placed === "completed") await afterOrderDelivered(orderId);
    else void import("../services/order-status-poller").then(({ wakeOrderStatusPoller }) => wakeOrderStatusPoller());
    console.log(`🚀 Order ${orderId} sent to ${purchase.provider} automatically (${placed})`);
    return placed;
  } catch (error: any) {
    // The provider may or may not have the order — don't let anyone resend blind.
    await flag("failed", true, `Automatic send was interrupted (${String(error?.message || error).slice(0, 200)}). Check the provider before retrying or refunding.`).catch(() => {});
    console.error(`⚠️ Order ${orderId}: automatic send interrupted — flagged for review`, error?.message || error);
    return "review";
  }
}

/**
 * Fix the recipient number on an order that hasn't gone out (admin only).
 * POST /api/data-orders/admin/:orderId/recipient  { phone }
 * For typos like "0591212-17": the provider refuses them, and the customer
 * has already paid. Only failed or pending orders not with a provider; the
 * number must pass the same rules as the order forms.
 */
export async function changeOrderRecipient(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database is not available" });
    const { orderId } = req.params;
    const phone = String(req.body?.phone ?? "");
    const order = (await query(`SELECT id, status, network, phone_number, external_provider FROM orders WHERE id = $1`, [orderId])).rows[0];
    if (!order) return res.status(404).json({ success: false, error: "Order not found" });
    if (!["failed", "pending"].includes(order.status) || order.external_provider) {
      return res.status(409).json({ success: false, error: "Only orders that haven't been sent to a provider can have their number changed." });
    }
    const check = validatePhoneNetworkMatch(phone, order.network);
    if (!check.isValid) return res.status(400).json({ success: false, error: check.error });
    const { normalizeGhanaPhone } = await import("../../shared/phone");
    const next = normalizeGhanaPhone(phone);
    if (next === order.phone_number) return res.json({ success: true, data: { phoneNumber: next } });
    await query(
      `UPDATE orders
       SET phone_number = $2,
           admin_notes = CASE WHEN admin_notes IS NULL OR admin_notes = '' THEN $3::TEXT ELSE admin_notes || E'\n' || $3::TEXT END
       WHERE id = $1`,
      [orderId, next, `Number changed from ${order.phone_number} to ${next} by an admin.`],
    );
    console.log(`📱 Order ${orderId}: recipient changed from ${order.phone_number} to ${next}`);
    return res.json({ success: true, data: { phoneNumber: next } });
  } catch (error) {
    console.error("Error changing order recipient:", error);
    return res.status(500).json({ success: false, error: "Couldn't change the number" });
  }
}

// Confirm manual fulfilment (admin only)
// For orders the admin fulfilled OUTSIDE the system (copied details and sent
// via provider dashboard/USSD while the API was down). Marks the order
// completed WITHOUT calling any external API, and credits commission once.
export async function confirmManualFulfilment(req: Request, res: Response) {
  try {
    const { orderId } = req.params;
    if (!orderId) {
      return res.status(400).json({ success: false, error: "Order ID is required" });
    }
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database is not available" });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const orderRes = await client.query(
        `SELECT id, status, package_name, phone_number, amount, user_id, is_refunded FROM orders WHERE id = $1 FOR UPDATE`,
        [orderId]
      );
      if (orderRes.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ success: false, error: "Order not found" });
      }
      const order = orderRes.rows[0];
      if (order.status === "completed") {
        await client.query("ROLLBACK");
        return res.json({ success: true, message: "Order already completed", data: order });
      }
      if (!["pending", "processing", "failed"].includes(order.status)) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error: `Cannot confirm order with status '${order.status}'. Only pending, processing or failed orders can be confirmed.`,
        });
      }

      // Manual confirm must never give free data: if order was auto-refunded, re-charge wallet first (same as Retry)
      if (Boolean(order.is_refunded)) {
        const rechargeAmount = Number(order.amount || 0);
        const rechargeUserId = order.user_id as string;
        if (!rechargeUserId || rechargeAmount <= 0) {
          await client.query("ROLLBACK");
          return res.status(400).json({ success: false, error: "Cannot re-charge: order missing amount or owner" });
        }
        const userRes = await client.query(`SELECT wallet_balance FROM users WHERE id = $1 FOR UPDATE`, [rechargeUserId]);
        if (userRes.rows.length === 0) {
          await client.query("ROLLBACK");
          return res.status(404).json({ success: false, error: "Customer not found. Cannot re-charge for confirm" });
        }
        const bal = Number(userRes.rows[0].wallet_balance || 0);
        if (bal < rechargeAmount) {
          await client.query("ROLLBACK");
          return res.status(402).json({
            success: false,
            error: `Confirm blocked: customer wallet insufficient for re-charge. Required GHS ${rechargeAmount.toFixed(2)}, available GHS ${bal.toFixed(2)}. Ask customer to top up or use Retry (auto-refunds on fail) instead.`,
            code: "INSUFFICIENT_BALANCE_FOR_CONFIRM",
          });
        }
        const upd = await client.query(`UPDATE users SET wallet_balance = wallet_balance - $1 WHERE id = $2 AND wallet_balance >= $1 RETURNING wallet_balance`, [rechargeAmount, rechargeUserId]);
        if (upd.rows.length === 0) {
          await client.query("ROLLBACK");
          return res.status(402).json({ success: false, error: "Insufficient balance for confirm (concurrent)" });
        }
        await client.query(
          `INSERT INTO wallet_transactions (user_id, type, amount, description, order_id, metadata)
           VALUES ($1,'debit',$2,$3,$4,$5)`,
          [rechargeUserId, rechargeAmount, `Confirm charge: ${order.package_name} for ${order.phone_number} (manual fulfilment of refunded order)`, orderId, { kind: "confirm_charge", order_id: orderId }]
        );
        await client.query(`UPDATE orders SET is_refunded = false WHERE id = $1`, [orderId]);
        console.log(`💰 Confirm re-charged GHS ${rechargeAmount.toFixed(2)} for refunded order ${orderId}`);
      }

      const updated = await client.query(
        `UPDATE orders
         SET status = 'completed',
             completed_at = CURRENT_TIMESTAMP,
             needs_manual_review = false,
             admin_notes = CASE
               WHEN admin_notes IS NULL OR admin_notes = '' THEN 'Manually fulfilled by admin (confirmed without external API call)'
               ELSE admin_notes || E'\nManually fulfilled by admin (confirmed without external API call)'
             END
         WHERE id = $1
         RETURNING *`,
        [orderId]
      );

      await client.query("COMMIT");

      // After COMMIT, so the commission and text steps see the order completed.
      // Credit commission once (idempotent: skips if already credited).
      await afterOrderDelivered(orderId);
      console.log(`✅ Order ${orderId} confirmed as manually fulfilled (${order.package_name} → ${order.phone_number})`);
      return res.json({
        success: true,
        message: "Order confirmed as manually fulfilled",
        data: updated.rows[0],
      });
    } catch (e) {
      try { await client.query("ROLLBACK"); } catch {}
      throw e;
    } finally {
      client.release();
    }
  } catch (error: any) {
    console.error("Error confirming manual fulfilment:", error);
    return res.status(500).json({
      success: false,
      error: error.message || "Failed to confirm order",
    });
  }
}

// Reconcile missing commissions for recently completed orders.
// Commission crediting runs inline at completion time and can fail — e.g. a
// pool/query timeout under burst — leaving the referrer silently unpaid with
// no retry path. Both the admin button and the background status checker replay
// exactly those orders; the idempotency guard inside
// processCommissionForCompletedOrder makes re-runs safe (already-paid orders are
// skipped, zero-commission orders no-op).
export interface CommissionReconcileResult {
  checked: number;
  credited: string[];
  stillMissing: string[];
}

export async function reconcileMissingCommissions(
  days = 7,
  limit = 200,
): Promise<CommissionReconcileResult> {
  if (!isDatabaseAvailable()) return { checked: 0, credited: [], stillMissing: [] };

  const candidates = await query(
    `SELECT o.id FROM orders o
     WHERE o.status = 'completed'
       AND o.completed_at >= NOW() - ($1 || ' days')::interval
       -- Only orders that could owe a commission: a link/card sale, a buyer
       -- with a referrer, or one already holding a commission. An agent buying
       -- data for themselves earns nothing by design and should not clog the
       -- retry queue.
       AND (
         o.payment_method IN ('paystack', 'cash')
         OR EXISTS (
           SELECT 1 FROM users u
           WHERE u.id = o.user_id
             AND u.referrer_id IS NOT NULL
             AND u.role IN ('sub-agent', 'customer')
         )
         OR EXISTS (SELECT 1 FROM pending_commissions pc WHERE pc.order_id = o.id)
       )
       -- A settled order has already been paid or ruled out; never scan it again.
       AND o.commission_settled_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM wallet_transactions wt
         WHERE wt.order_id = o.id
           AND wt.type = 'credit'
           AND (
             wt.description ILIKE '%commission%'
             OR wt.description ILIKE '%QR sale%'
             OR wt.description ILIKE '%Referrer agent%'
             OR COALESCE(wt.metadata->>'kind','') ILIKE '%commission%'
             OR COALESCE(wt.metadata->>'kind','') = 'commission'
           )
       )
     ORDER BY o.completed_at DESC
     LIMIT $2`,
    [String(days), limit],
  );

  const credited: string[] = [];
  const stillMissing: string[] = [];
  // Sequential on purpose: each replay opens its own advisory-locked
  // transaction, and bursting them would re-create the pool pressure that
  // caused the original timeouts.
  for (const row of candidates.rows) {
    await processCommissionForCompletedOrder(row.id);
    const check = await query(
      `SELECT 1 FROM wallet_transactions /* reconcile_verify */
       WHERE order_id = $1 AND type = 'credit'
         AND (
           description ILIKE '%commission%'
           OR description ILIKE '%QR sale%'
           OR description ILIKE '%Referrer agent%'
           OR COALESCE(metadata->>'kind','') ILIKE '%commission%'
           OR COALESCE(metadata->>'kind','') = 'commission'
         )
       LIMIT 1`,
      [row.id],
    );
    if (check.rows.length > 0) {
      credited.push(row.id);
      continue;
    }
    // No ledger row can be the correct, final answer when the order owes no
    // commission (agent buying at cost, invalid price, no referrer). Only a
    // still-unsettled order is genuinely missing its credit.
    const settled = await query(
      `SELECT commission_settled_at FROM orders WHERE id = $1`,
      [row.id],
    );
    if (!settled.rows[0]?.commission_settled_at) stillMissing.push(row.id);
  }

  return { checked: candidates.rows.length, credited, stillMissing };
}

// POST /api/data-orders/admin/reconcile-commissions { days?, limit? }
export async function reconcileCommissions(req: Request, res: Response) {
  try {
    const admin = await checkAdminAuth(req);
    if (!admin.ok) {
      return res.status((admin as any).status).json({ success: false, error: (admin as any).error });
    }
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database is not available" });
    }

    const days = Math.min(90, Math.max(1, Number(req.body?.days ?? req.query?.days ?? 7) || 7));
    const limit = Math.min(500, Math.max(1, Number(req.body?.limit ?? req.query?.limit ?? 200) || 200));

    const result = await reconcileMissingCommissions(days, limit);

    return res.json({
      success: true,
      data: {
        checked: result.checked,
        credited: result.credited.length,
        creditedOrderIds: result.credited,
        stillMissingIds: result.stillMissing,
      },
      message:
        result.credited.length > 0
          ? `Recovered commissions for ${result.credited.length} order(s). ${result.stillMissing.length} checked order(s) owed nothing or still need review.`
          : `Checked ${result.checked} order(s) with no commission rows. None owed payment.`,
    });
  } catch (error: any) {
    console.error("Error reconciling commissions:", error);
    return res.status(500).json({
      success: false,
      error: error.message || "Failed to reconcile commissions",
    });
  }
}


// Extend order delivery time
export async function extendOrderDeliveryTime(req: Request, res: Response) {
  try {
    const { orderId } = req.params;
    const { additionalMinutes } = req.body;

    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const minutes = Number(additionalMinutes);
    if (!Number.isFinite(minutes) || minutes <= 0) {
      return res.status(400).json({
        success: false,
        error: "additionalMinutes must be a positive number",
      });
    }

    const updateQuery = `
      UPDATE orders
      SET delivery_time_seconds = delivery_time_seconds + $1
      WHERE id = $2
    `;

    const updated = await query(updateQuery, [Math.round(minutes * 60), orderId]);
    if ((updated.rowCount ?? 0) === 0) {
      return res.status(404).json({
        success: false,
        error: "Order not found",
      });
    }

    res.json({
      success: true,
      message: "Delivery time extended successfully",
    });
  } catch (error: any) {
    console.error("Error extending delivery time:", error);
    res.status(500).json({
      success: false,
      error: error?.message || "Failed to extend delivery time",
    });
  }
}

/** Which provider holds this order (stamped provider, else the routing default). */
async function resolveOrderProvider(order: { network: string; external_provider: string | null }) {
  let raw: string | null = order.external_provider || null;
  if (!raw) {
    if (String(order.network).toLowerCase() === "mtn-express") {
      raw = "afaportal";
    } else if (String(order.network).toLowerCase() === "mtn") {
      // Follows admin provider switches (e.g. Bisdel down → DataBossHub).
      try {
        const p = await query(
          `SELECT COALESCE(mtn_provider, 'bisdel-gh') AS mtn_provider FROM platform_settings ORDER BY id LIMIT 1`,
        );
        raw = p.rows[0]?.mtn_provider || "bisdel-gh";
      } catch {
        raw = "bisdel-gh";
      }
    } else {
      raw = "databosshub"; // XrayGH is retired for fulfilment
    }
  }
  return (raw === "bless-data-hub" ? "bisdel-gh" : raw) as "xraygh" | "bisdel-gh" | "databosshub" | "afaportal";
}

/** The provider's reason for a failed order (e.g. AFA Portal's failure_reason), as ": reason", or "". */
function failureReason(external: any): string {
  const order = external?.data && typeof external.data === "object" && !Array.isArray(external.data) ? external.data : external;
  const reason = order?.failure_reason ?? order?.failureReason ?? order?.reason ?? order?.status_message;
  return reason && typeof reason !== "object" ? `: ${String(reason).trim().slice(0, 200)}` : "";
}

/** Whether the provider says it refunded the order (AFA Portal's `refunded`), or undefined if it doesn't say. */
function providerRefunded(external: any): boolean | undefined {
  const order = external?.data && typeof external.data === "object" && !Array.isArray(external.data) ? external.data : external;
  const v = order?.refunded ?? order?.is_refunded;
  return typeof v === "boolean" ? v : undefined;
}

export type FailedRecheckOutcome = "delivered" | "reopened" | "flagged" | "final" | "unchanged";

/**
 * Re-check an order the provider reported failed, using its old reference.
 * Providers sometimes deliver after saying "failed", and the order would sit
 * in the failed list marked safe to retry. The status checker calls this for
 * 2 days after the failure (see order-status-poller).
 *  - delivered, and the order is still an un-retried, un-refunded failure here → completed;
 *  - delivered, but the order was retried or refunded here → flagged for an admin;
 *  - processing again at the provider, nothing done here yet → back to processing, off the failed list;
 *  - failed and refunded by the provider → final, stop checking, note says safe to retry.
 */
export async function recheckFailedOrder(orderId: string): Promise<FailedRecheckOutcome> {
  const { extractProviderOrderStatus, mapProviderStatus } = await import("../services/order-status");
  const row = (
    await query(`SELECT id, network, failed_provider, failed_reference FROM orders WHERE id = $1`, [orderId])
  ).rows[0];
  if (!row?.failed_reference) return "unchanged";
  await query(`UPDATE orders SET status_checked_at = NOW() WHERE id = $1`, [orderId]).catch(() => {});

  const dataPurchaseService = (await import("../services/data-purchase")).default;
  const external = await dataPurchaseService.getTransactionStatus(row.network, row.failed_reference, row.failed_provider || undefined);
  const raw = extractProviderOrderStatus(external);
  const mapped = mapProviderStatus(raw);
  const ref = `${row.failed_provider} ref ${row.failed_reference}`;

  if (mapped === "failed") {
    if (providerRefunded(external) !== true) return "unchanged";
    const note = `${row.failed_provider} has now refunded it (ref ${row.failed_reference}). Not delivered, safe to retry.`;
    await query(
      `UPDATE orders SET failed_reference = NULL,
              admin_notes = CASE WHEN admin_notes IS NULL OR admin_notes = '' THEN $3::TEXT ELSE admin_notes || E'\\n' || $3::TEXT END
       WHERE id = $1 AND failed_reference = $2`,
      [orderId, row.failed_reference, note],
    );
    return "final";
  }
  if (mapped === "pending" || mapped === "processing") {
    // The provider is working on it again (AFA Portal has gone failed → processing).
    // Put it back with the provider, off the failed list, if nothing was done here yet.
    const note = `${row.failed_provider} is working on it again (ref ${row.failed_reference}). Moved back to processing.`;
    const back = await query(
      `UPDATE orders
       SET status = 'processing', needs_manual_review = false, review_reason = NULL,
           external_provider = failed_provider, external_reference = failed_reference, failed_reference = NULL,
           admin_notes = CASE WHEN admin_notes IS NULL OR admin_notes = '' THEN $3::TEXT ELSE admin_notes || E'\\n' || $3::TEXT END
       WHERE id = $1 AND failed_reference = $2 AND status = 'failed'
         AND external_reference IS NULL AND COALESCE(is_refunded, false) = false
       RETURNING id`,
      [orderId, row.failed_reference, note],
    );
    return back.rows.length ? "reopened" : "unchanged";
  }
  if (mapped !== "completed") return "unchanged";

  let outcome: FailedRecheckOutcome = "unchanged";
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const cur = (
      await client.query(
        `SELECT status, is_refunded, external_reference, failed_reference FROM orders WHERE id = $1 FOR UPDATE`,
        [orderId],
      )
    ).rows[0];
    if (!cur || cur.failed_reference !== row.failed_reference) {
      // Someone else handled it in the meantime.
    } else if (cur.status === "failed" && !cur.external_reference && !cur.is_refunded) {
      const note = `${row.failed_provider} delivered it after reporting failed (ref ${row.failed_reference}). Marked completed.`;
      await client.query(
        `UPDATE orders
         SET status = 'completed', completed_at = NOW(), needs_manual_review = false, review_reason = NULL,
             external_provider = failed_provider, external_reference = failed_reference, failed_reference = NULL,
             admin_notes = CASE WHEN admin_notes IS NULL OR admin_notes = '' THEN $2::TEXT ELSE admin_notes || E'\\n' || $2::TEXT END
         WHERE id = $1`,
        [orderId, note],
      );
      outcome = "delivered";
    } else if (cur.status === "completed" && !cur.external_reference) {
      // Already confirmed by hand. Nothing to fix.
      await client.query(`UPDATE orders SET failed_reference = NULL WHERE id = $1`, [orderId]);
    } else {
      const reason = cur.external_reference
        ? `The first order (${ref}) was delivered after all, and this order was sent again (ref ${cur.external_reference}). The customer may have received it twice. Check with the provider.`
        : `The first order (${ref}) was delivered after all, but this order is ${cur.is_refunded ? "refunded" : cur.status} here. Check before changing anything.`;
      await client.query(
        `UPDATE orders SET needs_manual_review = true, review_reason = $2, failed_reference = NULL WHERE id = $1`,
        [orderId, reason],
      );
      outcome = "flagged";
    }
    await client.query("COMMIT");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }

  if (outcome === "delivered") await afterOrderDelivered(orderId);
  return outcome;
}

export interface ProviderStatusResult {
  orderId: string;
  provider: string;
  externalReference: string;
  previousStatus: string;
  status: string;
  /** The provider's own wording, for display/audit. */
  providerStatus: string | null;
  changed: boolean;
  refunded: number;
  flaggedForReview: boolean;
  external?: unknown;
}

/**
 * Ask the provider for an order's real status and apply it safely:
 *  - open orders move forward; "completed" credits commission; "failed" is
 *    flagged for an admin (no automatic refunds — they decide Reject or retry);
 *  - finished orders never move backwards, and a contradiction (refunded here,
 *    delivered there) is flagged for review instead of silently flipped.
 * Used by the "Verify status" button and the background status checker.
 */
export async function applyProviderStatus(orderId: string): Promise<ProviderStatusResult> {
  const { extractProviderOrderStatus, mapProviderStatus, decideTransition } = await import("../services/order-status");

  const orderResult = await query(
    `SELECT id, user_id, network, status, external_provider, external_reference
     FROM orders WHERE id = $1`,
    [orderId],
  );
  if (orderResult.rows.length === 0) throw Object.assign(new Error("Order not found"), { status: 404 });
  const order = orderResult.rows[0];
  // Even a failed lookup counts as a check, so the checker moves on to others.
  await query(`UPDATE orders SET status_checked_at = NOW() WHERE id = $1`, [orderId]).catch(() => {});
  if (!order.external_reference) {
    throw Object.assign(new Error("This order has not been sent to a provider yet, so there is no status to check."), { status: 400 });
  }

  const provider = await resolveOrderProvider(order);
  const dataPurchaseService = (await import("../services/data-purchase")).default;
  // Network call happens before any lock is taken.
  const external = await dataPurchaseService.getTransactionStatus(order.network, order.external_reference, provider);
  const providerStatus = extractProviderOrderStatus(external);
  const mapped = mapProviderStatus(providerStatus);

  const result: ProviderStatusResult = {
    orderId,
    provider,
    externalReference: order.external_reference,
    previousStatus: order.status,
    status: order.status,
    providerStatus,
    changed: false,
    refunded: 0,
    flaggedForReview: false,
    external,
  };
  if (!mapped) {
    if (providerStatus) console.warn(`⚠️ Unrecognised ${provider} status '${providerStatus}' for order ${orderId}`);
    else console.warn(`⚠️ ${provider} gave no order status for ${order.external_reference}: ${JSON.stringify(external).slice(0, 300)}`);
  }
  // Still with the provider: nothing for an admin to do. Slow orders are
  // not flagged; only failures reach the admin's list.
  if (!mapped) return result;

  let creditCommission = false;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query(
      `SELECT id, status, amount, user_id, package_id, payment_method, is_refunded, package_name, phone_number, review_reason
       FROM orders WHERE id = $1 FOR UPDATE`,
      [orderId],
    );
    const current = locked.rows[0];
    result.previousStatus = current.status;
    result.status = current.status;
    const decision = decideTransition(current.status, mapped, providerStatus);

    switch (decision.action) {
      case "update":
        await client.query(`UPDATE orders SET status = $1 WHERE id = $2`, [decision.to, orderId]);
        result.status = decision.to;
        result.changed = true;
        break;
      case "complete":
        await client.query(
          `UPDATE orders SET status = 'completed', completed_at = NOW(), needs_manual_review = false WHERE id = $1`,
          [orderId],
        );
        result.status = "completed";
        result.changed = true;
        creditCommission = true;
        break;
      case "fail":
        // The provider confirms it did NOT deliver (failed / refunded /
        // cancelled), so a retry is safe. Policy: no automatic refunds: an
        // admin retries or rejects. The provider link is cleared so Retry
        // places a fresh order instead of trusting the failed one; the old
        // provider reference is kept in the notes.
        // The old reference is kept (failed_reference) and re-checked for a
        // while: AFA Portal has reported "failed" and then delivered anyway.
        await client.query(
          `UPDATE orders
           SET status = 'failed', needs_manual_review = false, review_reason = NULL,
               external_provider = NULL, external_reference = NULL,
               failed_provider = $3, failed_reference = $4, failed_at = NOW(),
               admin_notes = CASE WHEN admin_notes IS NULL OR admin_notes = '' THEN $2::TEXT ELSE admin_notes || E'\\n' || $2::TEXT END
           WHERE id = $1`,
          [
            orderId,
            `${provider} reports '${providerStatus}'${failureReason(external)} (ref ${order.external_reference}). ` +
              (providerRefunded(external) === false
                ? "The provider has not refunded it yet, so it may still deliver. Wait before retrying."
                : "Not delivered, safe to retry."),
            provider,
            order.external_reference,
          ],
        );
        result.status = "failed";
        result.changed = true;
        break;
      case "review":
        if (current.review_reason !== decision.reason) {
          await client.query(
            `UPDATE orders SET needs_manual_review = true, review_reason = $2 WHERE id = $1`,
            [orderId, decision.reason],
          );
        }
        result.flaggedForReview = true;
        break;
      default:
        break;
    }
    await client.query("COMMIT");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }

  // Commission runs on its own connection and is idempotent per order.
  if (creditCommission) await afterOrderDelivered(orderId);
  return result;
}

// ── "Check on MTN" (AFA Portal asks MTN what it delivered) ───────────────────
// AFA Portal allows 30 checks an hour for the whole account, so customers get
// one check per order every 2 minutes and 20 an hour between them; admins are
// not limited here (AFA Portal still answers 429 when the account is out).
const MTN_CHECK_ORDER_COOLDOWN_MS = 2 * 60 * 1000;
const MTN_CHECK_CUSTOMER_PER_HOUR = 20;
const mtnCheckLastByOrder = new Map<string, number>();
let mtnCheckCustomerTimes: number[] = [];

/** Room for one more customer check right now? Records it when there is. Pure apart from the two stores. */
export function takeCustomerMtnCheck(orderId: string, now = Date.now()): { ok: true } | { ok: false; error: string } {
  const last = mtnCheckLastByOrder.get(orderId);
  if (last && now - last < MTN_CHECK_ORDER_COOLDOWN_MS) {
    return { ok: false, error: "This order was just checked. Try again in 2 minutes." };
  }
  mtnCheckCustomerTimes = mtnCheckCustomerTimes.filter((t) => now - t < 60 * 60 * 1000);
  if (mtnCheckCustomerTimes.length >= MTN_CHECK_CUSTOMER_PER_HOUR) {
    return { ok: false, error: "Too many MTN checks right now. We keep checking automatically; try again later." };
  }
  mtnCheckLastByOrder.set(orderId, now);
  mtnCheckCustomerTimes.push(now);
  return { ok: true };
}

export async function checkOrderOnMtn(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database is not available" });
    }
    const { orderId } = req.params;
    const found = await query(
      `SELECT id, user_id, network, package_name, status, external_provider, external_reference, failed_provider, failed_reference
       FROM orders WHERE id = $1`,
      [orderId],
    );
    const order = found.rows[0];
    if (!order) return res.status(404).json({ success: false, error: "Order not found" });

    const { checkSelfOrAdmin } = await import("../utils/admin-auth");
    const self = await checkSelfOrAdmin(req as any, order.user_id);
    if (self.ok === false) return res.status(self.status).json({ success: false, error: self.error });

    const network = String(order.network || "").toLowerCase();
    const reference =
      order.external_provider === "afaportal" ? order.external_reference
      : order.failed_provider === "afaportal" ? order.failed_reference
      : null;
    const otherNetworkBundle = /telecel|vodafone|airtel|tigo|ishare|bigtime/i.test(String(order.package_name || ""));
    if (!reference || (network !== "mtn" && network !== "mtn-express") || otherNetworkBundle) {
      return res.status(400).json({ success: false, error: "Check on MTN works for MTN orders sent to AFA Portal." });
    }

    if (!self.isAdmin) {
      const room = takeCustomerMtnCheck(orderId);
      if (room.ok === false) return res.status(429).json({ success: false, error: room.error });
    }

    const { mtnCheckAfaPortalOrder } = await import("../services/afa-portal-data");
    const check = await mtnCheckAfaPortalOrder(reference);
    if (!check.ok) {
      return res.status(check.code === "MTN_CHECK_RATE_LIMITED" ? 429 : 502).json({ success: false, error: check.message, code: check.code });
    }

    // MTN confirms it: bring our order in line (commission and the delivered
    // text follow the normal delivered path). Safe to run either way.
    if (check.result === "found" || check.statusUpdated) {
      try {
        if (order.external_provider === "afaportal") await applyProviderStatus(orderId);
        else await recheckFailedOrder(orderId);
      } catch (error: any) {
        console.warn(`⚠️ MTN check: could not update order ${orderId}: ${error?.message || error}`);
      }
    }
    // Keep the answer so it shows under the button after a reload, for the
    // customer and the admin alike.
    await query(
      `UPDATE orders SET mtn_check_result = $2, mtn_check_message = $3, mtn_checked_at = NOW() WHERE id = $1`,
      [orderId, check.result ?? null, check.message],
    ).catch((error: any) => console.warn(`⚠️ Could not save MTN check for ${orderId}: ${error?.message || error}`));
    const fresh = await query(`SELECT status FROM orders WHERE id = $1`, [orderId]);
    console.log(`📶 MTN check for order ${orderId} (${reference}): ${check.result ?? "?"}`);
    return res.json({
      success: true,
      data: {
        result: check.result ?? null,
        message: check.message,
        mtnDelivered: check.mtnDelivered ?? false,
        status: fresh.rows[0]?.status ?? order.status,
        records: check.records ?? [],
      },
    });
  } catch (error: any) {
    console.error("❌ Error checking order on MTN:", error);
    return res.status(500).json({ success: false, error: "Could not check this order on MTN" });
  }
}

// On-demand status check for a single order ("Verify status").
export async function syncOrderStatus(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database is not available" });
    }
    const { orderId } = req.params;
    const owner = await query(`SELECT user_id FROM orders WHERE id = $1`, [orderId]);
    if (owner.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Order not found" });
    }
    // Customers check their own orders; admins may check any.
    const { checkSelfOrAdmin } = await import("../utils/admin-auth");
    const self = await checkSelfOrAdmin(req as any, owner.rows[0].user_id);
    if (self.ok === false) {
      return res.status(self.status).json({ success: false, error: self.error });
    }

    try {
      const result = await applyProviderStatus(orderId);
      return res.json({ success: true, data: result });
    } catch (error: any) {
      if (error?.status === 400 || error?.status === 404) {
        return res.status(error.status).json({ success: false, error: error.message });
      }
      console.error(`❌ Provider status check failed for order ${orderId}:`, error?.message || error);
      return res.status(502).json({
        success: false,
        error: "We couldn't reach the data provider just now. Please try again in a minute.",
      });
    }
  } catch (error: any) {
    console.error("❌ Error syncing order status:", error);
    return res.status(500).json({ success: false, error: "Failed to check the order status" });
  }
}

export async function getAdminStats(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.json({
        success: true,
        overview: { total_revenue: 0, total_orders: 0, pending_orders: 0 },
        by_network: [],
      });
    }

    // Get overall statistics - revenue only from completed orders (matches Orders page logic)
    const overviewQuery = `
      SELECT
        COALESCE(SUM(CASE WHEN status = 'completed' THEN amount ELSE 0 END), 0) as total_revenue,
        COUNT(*) as total_orders,
        COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending_orders
      FROM orders
      WHERE status IN ('completed', 'pending', 'processing')
    `;

    const networkQuery = `
      SELECT
        network,
        COALESCE(SUM(CASE WHEN status = 'completed' THEN amount ELSE 0 END), 0) as revenue,
        COUNT(*) as orders,
        COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending_orders
      FROM orders
      WHERE status IN ('completed', 'pending', 'processing')
      GROUP BY network
      ORDER BY revenue DESC
    `;

    const [overviewResult, networkResult] = await Promise.all([
      query(overviewQuery),
      query(networkQuery),
    ]);

    const overview = overviewResult.rows[0] || {
      total_revenue: 0,
      total_orders: 0,
      pending_orders: 0,
    };

    const byNetwork = networkResult.rows.map((row) => ({
      network: row.network,
      revenue: Number(row.revenue) || 0,
      orders: Number(row.orders) || 0,
      pending_orders: Number(row.pending_orders) || 0,
    }));

    res.json({
      success: true,
      overview: {
        total_revenue: Number(overview.total_revenue) || 0,
        total_orders: Number(overview.total_orders) || 0,
        pending_orders: Number(overview.pending_orders) || 0,
      },
      by_network: byNetwork,
    });
  } catch (error) {
    console.error("Error fetching admin stats:", error);
    res.json({
      success: true,
      overview: { total_revenue: 0, total_orders: 0, pending_orders: 0 },
      by_network: [],
    });
  }
}

