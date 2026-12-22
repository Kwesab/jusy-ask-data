import { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { query, pool, isDatabaseAvailable } from "../database";
import {
  initializeTransaction,
  verifyTransaction,
  pesewasToGHS,
} from "../services/paystack";
import smsService from "../services/sms";
import {
  calculatePaymentAmount,
  calculateFeeAmount,
  roundCurrency,
  validateAmount,
} from "../utils/wallet";
import { logWalletOperation } from "../utils/wallet-reconciliation";
import { checkRateLimitDb } from "../utils/rate-limiter";
import { isAllowedCallbackUrl } from "../utils/callback-url";
import crypto from "crypto";
import { smsText } from "../services/sms-messages";

/**
 * Initialize Paystack transaction for wallet topup
 * POST /api/paystack/initialize
 */
export async function initializePaystackTransaction(
  req: Request,
  res: Response
) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { userId } = req.params;
    const { amount, email, callbackUrl } = req.body;

    // Ownership: top-ups are initialized for your own wallet (admins exempt).
    // Without this, anyone could seed pending transactions against any user.
    {
      const { checkSelfOrAdmin } = await import("../utils/admin-auth");
      const self = await checkSelfOrAdmin(req, userId);
      if (self.ok === false) {
        return res.status(self.status).json({ success: false, error: self.error });
      }
    }

    // Rate limit: max 5 wallet initializations per user per minute
    const rl = await checkRateLimitDb(`paystack_init:${userId}:${req.ip}`, 5, 60_000);
    if (!rl.allowed) {
      return res.status(429).json({ success: false, error: "Too many payment attempts. Please wait a minute and try again." });
    }

    // Validate required fields
    if (!amount || !email) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: amount, email",
      });
    }

    // amount is the desired credit amount (what user wants in wallet)
    const creditAmount = parseFloat(amount);
    const validation = validateAmount(creditAmount);
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        error: validation.error,
      });
    }

    // Calculate payment amount: user pays creditAmount + platform fee (see utils/wallet PLATFORM_FEE_PERCENTAGE)
    const paymentAmount = roundCurrency(calculatePaymentAmount(creditAmount));
    const feeAmount = roundCurrency(calculateFeeAmount(creditAmount));

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({
        success: false,
        error: "Invalid email format",
      });
    }

    // Get user info
    const userResult = await query(
      "SELECT id, phone, first_name, last_name FROM users WHERE id = $1",
      [userId]
    );

    if (userResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }

    const user = userResult.rows[0];

    // Generate unique reference
    const reference = `WALLET_${userId}_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

    // Prepare metadata (store credit amount for verification)
    const metadata = {
      userId,
      userPhone: user.phone,
      userName: `${user.first_name} ${user.last_name}`,
      type: "wallet_topup",
      creditAmount: creditAmount, // Store desired credit amount
      feeAmount: feeAmount,
    };

    // Initialize Paystack transaction with payment amount (creditAmount + platform fee)
    const requestedCallback = typeof callbackUrl === "string" && callbackUrl ? callbackUrl : undefined;
    if (requestedCallback && !isAllowedCallbackUrl(requestedCallback)) {
      // Never forward an arbitrary redirect target to the provider — it would
      // become the post-payment redirect and prime phishing.
      return res.status(400).json({
        success: false,
        error: "Invalid callback URL.",
      });
    }
    const paystackResponse = await initializeTransaction(
      email,
      paymentAmount, // Charge payment amount (includes platform fee)
      reference,
      requestedCallback || `${req.protocol}://${req.get("host")}/wallet?payment=success`,
      metadata
    );

    if (!paystackResponse.status) {
      return res.status(500).json({
        success: false,
        error: paystackResponse.message || "Failed to initialize payment",
      });
    }

    // Store pending transaction in database
    // Store credit amount (what will be credited)
    await query(
      `INSERT INTO wallet_transactions (user_id, type, amount, description, transaction_id, status, created_at)
       VALUES ($1, 'credit', $2, $3, $4, 'pending', NOW())`,
      [
        userId,
        creditAmount, // Store credit amount (what will be credited to wallet)
        `Paystack top-up (pending)`,
        paystackResponse.data.reference
      ]
    );

    res.json({
      success: true,
      data: {
        authorizationUrl: paystackResponse.data.authorization_url,
        accessCode: paystackResponse.data.access_code,
        reference: paystackResponse.data.reference,
        creditAmount: creditAmount, // Amount that will be credited
        paymentAmount: paymentAmount, // Amount user will pay
        feeAmount: feeAmount, // platform processing fee (see PLATFORM_FEE_PERCENTAGE)
      },
    });
  } catch (error: any) {
    console.error("Error initializing Paystack transaction:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to initialize payment",
    });
  }
}

/**
 * Verify Paystack transaction and credit wallet
 * POST /api/paystack/verify
 */
export async function verifyPaystackTransaction(req: Request, res: Response) {
  // Assigned once the DB row is known so the error audit below can name it.
  let auditUserId: string | null = null;
  const reference: string | undefined = (req.body?.reference ?? req.params?.reference)?.trim() || undefined;

  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    if (!reference) {
      return res.status(400).json({
        success: false,
        error: "Transaction reference is required",
      });
    }

    // Check if transaction already processed using utility
    const { verifyTransactionNotProcessed } = await import("../utils/wallet-reconciliation");
    const verificationResult = await verifyTransactionNotProcessed(reference);

    if (verificationResult.isProcessed) {
      return res.status(400).json({
        success: false,
        error: verificationResult.error || "Transaction has already been processed",
        existingTransaction: verificationResult.existingTransaction,
      });
    }

    // Reuse the row the helper already fetched — no second lookup.
    const helperRow = verificationResult.existingTransaction;
    if (!helperRow) {
      return res.status(404).json({
        success: false,
        error: "Transaction not found in database",
      });
    }

    const dbTransaction = helperRow;
    auditUserId = dbTransaction.user_id;

    // verify-topup only: ownership check + rate limit
    const topUpCtx = (req as any).verifyTopUpContext as { userId: string } | undefined;
    if (topUpCtx) {
      if (dbTransaction.user_id !== topUpCtx.userId) {
        return res.status(403).json({
          success: false,
          error: "This transaction does not belong to you.",
        });
      }
      // Rate limit: max 1 attempt per reference per user per 60 seconds
      const rateCheck = await query(
        `SELECT 1 FROM verification_logs 
         WHERE user_id = $1 AND reference = $2 AND created_at > NOW() - INTERVAL '60 seconds' 
         LIMIT 1`,
        [topUpCtx.userId, reference]
      );
      if (rateCheck.rows.length > 0) {
        return res.status(429).json({
          success: false,
          error: "Please wait 60 seconds before checking this transaction again.",
        });
      }
    }

    // Cut-off: automated verification only for transactions created after 2026-02-20
    const cutOffDate = new Date("2026-02-20T23:59:59Z");
    const transactionCreatedAt = dbTransaction.created_at ? new Date(dbTransaction.created_at) : new Date(0);
    if (transactionCreatedAt < cutOffDate) {
      return res.status(400).json({
        success: false,
        error: "This transaction is ineligible for automated verification. Please contact support.",
        code: "LEGACY_TRANSACTION",
      });
    }

    // Verify with Paystack API
    // Uses: GET https://api.paystack.co/transaction/verify/{reference}
    // Authorization: Bearer {SECRET_KEY}
    console.log(`🔍 Verifying Paystack transaction with reference: ${reference}`);
    let verification;
    try {
      verification = await verifyTransaction(reference);
    } catch (verifyErr: any) {
      if (topUpCtx) {
        await query(
          `INSERT INTO verification_logs (user_id, reference, paystack_response) VALUES ($1, $2, $3)`,
          [topUpCtx.userId, reference, { error: String(verifyErr?.message || verifyErr) }]
        );
      }
      const msg = String(verifyErr?.message || verifyErr).toLowerCase();
      if (msg.includes("transaction reference not found") || msg.includes("transaction not found") || msg.includes("transaction_not_found")) {
        console.warn(`⚠️ Paystack transaction not found: ${reference} - payment may not have been completed`);
        return res.status(404).json({
          success: false,
          error: "Transaction not found in Paystack. The payment may not have been completed, or the reference is invalid.",
        });
      }
      throw verifyErr;
    }

    if (topUpCtx) {
      await query(
        `INSERT INTO verification_logs (user_id, reference, paystack_response) VALUES ($1, $2, $3)`,
        [topUpCtx.userId, reference, verification]
      );
    }

    if (!verification.status) {
      console.error(`❌ Paystack verification failed for ${reference}:`, verification.message);
      return res.status(400).json({
        success: false,
        error: verification.message || "Transaction verification failed",
      });
    }

    console.log(`✅ Paystack API verification successful for ${reference}`);

    const transactionData = verification.data;

    // Check if transaction was successful
    if (transactionData.status !== "success") {
      const paystackStatus = transactionData.status || "unknown";
      const gatewayResponse = transactionData.gateway_response || "";

      const stillProcessing = ["pending", "ongoing", "processing", "open"].includes(
        paystackStatus.toLowerCase(),
      );
      if (stillProcessing) {
        console.warn(
          `⚠️ Paystack top-up ${reference} still processing: ${paystackStatus} — ${gatewayResponse}`,
        );
        return res.status(202).json({
          success: false,
          error:
            "Payment is still being processed. Please wait a moment and check again.",
          data: { retryable: true, paystackStatus },
        });
      }

      // "abandoned" only means the checkout was left open or closed. The
      // customer can still pay (e.g. Mobile Money approved late), so keep the
      // row pending: the webhook can then credit it. Only real failures close it.
      if (paystackStatus.toLowerCase() === "abandoned") {
        return res.status(400).json({
          success: false,
          error: "This payment was not completed. If you did pay, check again in a few minutes.",
          data: { paystackStatus, retryable: true },
        });
      }

      // Mark non-successful terminal states (failed, reversed, etc.)
      await query(
        `UPDATE wallet_transactions
         SET description = $1, status = 'rejected'
         WHERE transaction_id = $2 AND status = 'pending'`,
        [`Paystack top-up failed: ${gatewayResponse}`, reference],
      );

      return res.status(400).json({
        success: false,
        error: `Payment ${paystackStatus}: ${gatewayResponse}`,
        data: { paystackStatus },
      });
    }

    // Convert amount from pesewas to GHS (this is what Paystack received)
    const paymentAmountReceived = pesewasToGHS(transactionData.amount);

    // Extract credit amount from transaction description or use stored amount
    // The amount stored in DB is the credit amount (what user wants credited)
    const creditAmount = Number(dbTransaction.amount) || 0;
    
    // Calculate expected payment amount (creditAmount + platform fee)
    const expectedPaymentAmount = roundCurrency(calculatePaymentAmount(creditAmount));
    const feeAmount = roundCurrency(calculateFeeAmount(creditAmount));

    // Verify payment amount matches expected (allow small rounding differences)
    if (Math.abs(paymentAmountReceived - expectedPaymentAmount) > 0.10) {
      console.error(
        `Payment amount mismatch: Expected=${expectedPaymentAmount}, Received=${paymentAmountReceived}, Credit=${creditAmount}`
      );
      // Update transaction with error
      await query(
        `UPDATE wallet_transactions
         SET description = $1, status = 'rejected'
         WHERE transaction_id = $2`,
        [
          `Paystack top-up failed: Payment amount mismatch`,
          reference,
        ]
      );

      return res.status(400).json({
        success: false,
        error: `Payment amount mismatch. Expected GHS ${expectedPaymentAmount.toFixed(2)}, received GHS ${paymentAmountReceived.toFixed(2)}`,
      });
    }

    // Credit the original credit amount (not payment amount - platform fee covers transaction costs)
    const amountToCredit = roundCurrency(creditAmount);

    // Atomic: lock wallet_transaction first to prevent double-credit race conditions.
    // Uses a single pinned client — `query()` checks out/releases a pool connection per
    // call, so a BEGIN/COMMIT built from sequential `query()` calls is not really atomic
    // under concurrent load (the FOR UPDATE lock below could be taken on one connection
    // and released back to the pool before the next statement runs on another). This path
    // races against the `charge.success` webhook, which verifies/credits the same
    // reference — without a real transaction, both can see "pending" and double-credit.
    const topUpClient = await pool.connect();

    try {
      await topUpClient.query("BEGIN");
      // 1. Lock wallet_transaction row; double-check still pending (another request may have just committed)
      const lockedTx = await topUpClient.query(
        `SELECT id, description FROM wallet_transactions
         WHERE transaction_id = $1 FOR UPDATE`,
        [reference]
      );
      if (lockedTx.rows.length === 0) {
        await topUpClient.query("ROLLBACK");
        return res.status(404).json({ success: false, error: "Transaction not found" });
      }
      const desc = String(lockedTx.rows[0].description || "");
      if (!desc.toLowerCase().includes("pending")) {
        await topUpClient.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error: "Transaction has already been processed",
        });
      }

      const userResult = await topUpClient.query(
        `SELECT wallet_balance, phone, first_name, last_name
         FROM users WHERE id = $1 FOR UPDATE`,
        [dbTransaction.user_id]
      );
      if (userResult.rows.length === 0) {
        await topUpClient.query("ROLLBACK");
        return res.status(404).json({ success: false, error: "User not found" });
      }

      const user = userResult.rows[0];
      const currentBalance = Number(user.wallet_balance) || 0;
      const newBalance = currentBalance + amountToCredit;

      const description = "Paystack top-up";
      await topUpClient.query(
        `UPDATE wallet_transactions
         SET description = $1, amount = $2, status = 'completed'
         WHERE transaction_id = $3`,
        [description, amountToCredit, reference]
      );

      // 4. Update user balance
      await topUpClient.query("UPDATE users SET wallet_balance = $1 WHERE id = $2", [
        roundCurrency(newBalance),
        dbTransaction.user_id,
      ]);

      await topUpClient.query("COMMIT");

      // Send SMS confirmation (after commit — best-effort, don't hold the tx open for it)
      try {
        void smsService.sendWalletTopUpConfirmation(
          user.phone,
          amountToCredit,
          roundCurrency(newBalance)
        );
      } catch (smsError) {
        console.error("SMS notification failed:", smsError);
        // Continue even if SMS fails
      }

      console.log(`✅ Paystack top-up processed - Credit: GHS ${amountToCredit.toFixed(2)}, Payment: GHS ${paymentAmountReceived.toFixed(2)}, Fee: GHS ${feeAmount.toFixed(2)}, Balance: GHS ${roundCurrency(newBalance).toFixed(2)}`);

      res.json({
        success: true,
        message: "Payment verified and wallet credited successfully",
        data: {
          reference,
          paymentAmount: paymentAmountReceived,
          feeAmount: feeAmount,
          creditAmount: amountToCredit,
          newBalance: roundCurrency(newBalance),
          paidAt: transactionData.paid_at,
        },
      });
    } catch (error) {
      try { await topUpClient.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      topUpClient.release();
    }
    } catch (error: any) {
      console.error("Error verifying Paystack transaction:", error);
      
      // Audit log for errors
      if (auditUserId) {
        logWalletOperation("PAYSTACK_TOPUP_ERROR", auditUserId, {
          reference,
          error: error.message,
          stack: error.stack,
        });
      }
      
      res.status(500).json({
        success: false,
        error: error.message || "Failed to verify payment",
      });
    }
}

/**
 * Manual verify top-up by reference (for "ghost" transactions when webhook missed).
 * POST /api/paystack/verify-topup/:reference
 * Requires auth. Ownership check + 60s rate limit. Logs to verification_logs.
 */
export async function verifyTopUpByReference(req: Request, res: Response) {
  const reference = req.params.reference?.trim();
  if (!reference) {
    return res.status(400).json({
      success: false,
      error: "Transaction reference is required",
    });
  }

  // Require auth
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : undefined;
  if (!token) {
    return res.status(401).json({
      success: false,
      error: "Authentication required",
    });
  }

  let userId: string;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as { userId?: string };
    userId = decoded.userId as string;
    if (!userId) {
      return res.status(401).json({ success: false, error: "Invalid token" });
    }
  } catch {
    return res.status(401).json({ success: false, error: "Invalid or expired token" });
  }

  req.body = { reference };
  (req as any).verifyTopUpContext = { userId };
  return verifyPaystackTransaction(req, res);
}

/**
 * Verify Paystack webhook signature using HMAC SHA512
 * Paystack signs the raw request body with the secret key
 */
function verifyWebhookSignature(
  signature: string | undefined,
  rawBody: string | Buffer | Uint8Array,
): boolean {
  if (!signature) {
    console.warn("⚠️ Paystack webhook: No signature header found");
    return false;
  }

  const secretKey = process.env.PAYSTACK_SECRET_KEY;
  if (!secretKey) {
    console.error("❌ Paystack webhook: Secret key not configured");
    return false;
  }

  const hash = crypto
    .createHmac("sha512", secretKey)
    // Cast because some TS/Node typings treat `Buffer` as not-assignable to the
    // broader `BinaryLike` union in certain versions.
    .update(rawBody as any)
    .digest("hex");

  const expected = Buffer.from(hash, "utf8");
  const received = Buffer.from(signature, "utf8");
  const isValid =
    expected.length === received.length && crypto.timingSafeEqual(expected, received);
  if (!isValid) {
    // Never log the expected HMAC — it is a valid signature for an attacker-chosen body.
    console.error("❌ Paystack webhook: Invalid signature");
  } else {
    console.log("✅ Paystack webhook: Signature verified");
  }

  return isValid;
}

/**
 * Webhook handler for Paystack events
 * POST /api/paystack/webhook
 * Handles: charge.success (wallet top-up, QR purchases), transfer.success, transfer.failed
 */
export async function handlePaystackWebhook(req: Request, res: Response) {
  try {
    // Get raw body for signature verification
    // Note: This route should use express.raw() or express.text() middleware
    // The body will be a Buffer or string depending on middleware
    const rawBody = (req as any).rawBody || JSON.stringify(req.body);
    const signature = req.headers["x-paystack-signature"] as string | undefined;

    // Verify webhook signature – always enforce when secret is configured (incremental robustness)
    // Allow explicit bypass only via PAYSTACK_WEBHOOK_ALLOW_INSECURE=true (never use in production)
    if (process.env.PAYSTACK_WEBHOOK_ALLOW_INSECURE === "true") {
      console.warn("⚠️ Paystack webhook: Insecure mode - signature not verified (PAYSTACK_WEBHOOK_ALLOW_INSECURE=true)");
    } else {
      const isValid = verifyWebhookSignature(signature, rawBody);
      if (!isValid) {
        console.error("❌ Paystack webhook: Signature verification failed");
        return res.status(401).json({ error: "Invalid signature" });
      }
    }

    // Parse event from body (if rawBody was string, parse it; if already parsed, use req.body)
    const event = typeof rawBody === "string" ? JSON.parse(rawBody) : req.body;

    if (!event || !event.event) {
      console.error("❌ Paystack webhook: Invalid event structure");
      return res.status(400).json({ error: "Invalid event" });
    }

    console.log(`📥 Paystack webhook received: ${event.event}`);

    // --- Paystack Transfers: withdrawal status and refund on failure (idempotent, locked) ---
    if (
      event.event === "transfer.success" ||
      event.event === "transfer.failed" ||
      event.event === "transfer.reversed"
    ) {
      const reference = event.data?.reference;
      if (reference && typeof reference === "string") {
        // Pinned client: `query()` checks out/releases a pool connection per call, so a
        // BEGIN/COMMIT built from sequential `query()` calls is not really atomic under
        // concurrent load — the FOR UPDATE lock below needs to hold across every statement
        // in this block, which requires all of them to run on the same connection.
        const transferClient = await pool.connect();
        try {
          await transferClient.query("BEGIN");
          const wr = await transferClient.query(
            `SELECT id, agent_id, amount, status FROM withdrawal_requests WHERE transfer_reference = $1 FOR UPDATE`,
            [reference]
          );
          if (wr.rows.length > 0) {
            const row = wr.rows[0];
            // Idempotency: if already terminal, just commit and exit. A reversal can
            // land after transfer.success, so for it "completed" is not terminal —
            // the money came back to us and the agent's escrow must be refunded.
            const terminal =
              event.event === "transfer.reversed"
                ? ["failed", "rejected"]
                : ["completed", "failed", "rejected"];
            if (terminal.includes(row.status)) {
              await transferClient.query("COMMIT");
              console.log(`ℹ️ Paystack transfer webhook: withdrawal #${row.id} already ${row.status}, ignoring duplicate ${event.event}`);
            } else if (event.event === "transfer.success") {
              await transferClient.query(`UPDATE withdrawal_requests SET status = 'completed' WHERE id = $1`, [row.id]);
              await transferClient.query("COMMIT");
              console.log(`✅ Paystack transfer.success: withdrawal #${row.id} completed`);
              void smsService.sendToUser(row.agent_id, "withdrawal_paid", smsText.withdrawalPaid({ amount: Number(row.amount) }));
            } else {
              // transfer.failed / transfer.reversed: refund commission_balance atomically, idempotent via status check above
              const refundNote = `Withdrawal #${row.id} failed - amount refunded (Paystack ${event.event})`;
              const userRow = await transferClient.query(`SELECT commission_balance FROM users WHERE id = $1 FOR UPDATE`, [row.agent_id]);
              if (userRow.rows.length > 0) {
                const refundAmount = parseFloat(row.amount);
                // Use atomic increment to avoid race with concurrent refunds
                await transferClient.query(`UPDATE users SET commission_balance = commission_balance + $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`, [refundAmount, row.agent_id]);
                await transferClient.query(`UPDATE withdrawal_requests SET status = 'failed' WHERE id = $1`, [row.id]);
                // Idempotent wallet transaction insert (unique per withdrawal)
                const existingTx = await transferClient.query(`SELECT id FROM wallet_transactions WHERE description = $1 LIMIT 1`, [refundNote]);
                if (existingTx.rows.length === 0) {
                  await transferClient.query(
                    `INSERT INTO wallet_transactions (user_id, type, amount, description, status) VALUES ($1, 'credit', $2, $3, 'completed')`,
                    [row.agent_id, refundAmount, refundNote],
                  );
                }
                await transferClient.query("COMMIT");
                console.log(`✅ Paystack ${event.event}: withdrawal #${row.id} refunded GHS ${refundAmount}`);
                void smsService.sendToUser(row.agent_id, "withdrawal_failed", smsText.withdrawalFailed({ amount: refundAmount }));
              } else {
                await transferClient.query("ROLLBACK");
              }
            }
          } else {
            await transferClient.query("COMMIT");
          }
        } catch (err: any) {
          try { await transferClient.query("ROLLBACK"); } catch {}
          console.error("Paystack transfer webhook error:", err?.message || err);
          throw err; // → 500 so Paystack retries; the terminal-status check makes it idempotent
        } finally {
          transferClient.release();
        }
      }
      return res.status(200).json({ received: true });
    }

    if (event.event === "charge.success") {
      const transactionReference = event.data.reference;

      // Guest checker purchase (GCK_xxx): deliver vouchers even if the buyer
      // never returns to the storefront page.
      if (transactionReference && String(transactionReference).startsWith("GCK_")) {
        console.log(`🎫 Paystack webhook: Processing guest checker purchase ${transactionReference}`);
        try {
          const { fulfilGuestCheckerOrder } = await import("./checkers");
          const result = await fulfilGuestCheckerOrder(String(transactionReference));
          if (result.success) {
            console.log(`✅ Webhook delivered guest checker vouchers ${transactionReference}`);
            return res.status(200).json({ received: true });
          }
          console.error(`❌ Webhook guest checker fulfilment failed ${transactionReference}:`, result.error);
          return res.status(500).json({
            received: false,
            error: result.error || "Failed to deliver checker vouchers",
          });
        } catch (err: any) {
          console.error(`❌ Webhook error processing guest checker purchase ${transactionReference}:`, err?.message || err);
          // 500 so Paystack retries; fulfilGuestCheckerOrder is idempotent.
          return res.status(500).json({ received: false, error: err?.message || "Webhook processing error" });
        }
      }

      // Guest MTN AFA registration (AFA_G_xxx): create the registration even if
      // the buyer never returns to the page. Idempotent.
      if (transactionReference && String(transactionReference).startsWith("AFA_G_")) {
        try {
          const { completeGuestAfaPaymentByReference } = await import("./afa-guest");
          const amountPaid = typeof event.data?.amount === "number" ? event.data.amount / 100 : null;
          await completeGuestAfaPaymentByReference(String(transactionReference), amountPaid);
          console.log(`✅ Webhook processed guest AFA registration ${transactionReference}`);
          return res.status(200).json({ received: true });
        } catch (err: any) {
          console.error(`❌ Webhook guest AFA registration failed ${transactionReference}:`, err?.message || err);
          return res.status(500).json({ received: false, error: err?.message || "Failed to process AFA registration" });
        }
      }

      // Document fee (certificates/passports) paid by card (DOC_xxx): create the
      // application once, whether or not the customer returns to the page.
      if (transactionReference && String(transactionReference).startsWith("DOC_")) {
        try {
          const { completeDocumentPaymentByReference } = await import("./document-payments");
          await completeDocumentPaymentByReference(String(transactionReference), null);
          console.log(`✅ Webhook processed document payment ${transactionReference}`);
          return res.status(200).json({ received: true });
        } catch (err: any) {
          console.error(`❌ Webhook document payment failed ${transactionReference}:`, err?.message || err);
          return res.status(500).json({ received: false, error: err?.message || "Failed to process document payment" });
        }
      }

      // QR data purchase: customer_request (CUST_REQ_xxx) - process even if user never returns to callback
      if (transactionReference && String(transactionReference).startsWith("CUST_REQ_")) {
        console.log(`📦 Paystack webhook: Processing QR data purchase ${transactionReference}`);
        try {
          const { processCustomerRequestPayment } = await import("./customer-requests");
          const result = await processCustomerRequestPayment(transactionReference);
          if (result.success) {
            console.log(`✅ Webhook processed QR data purchase ${transactionReference}`);
            return res.status(200).json({ received: true });
          } else {
            console.error(`❌ Webhook QR purchase failed ${transactionReference}:`, result.error);
            // Return 500 so Paystack can retry the webhook (idempotent on our side)
            return res.status(500).json({
              received: false,
              error: result.error || "Failed to process QR purchase",
            });
          }
        } catch (err: any) {
          console.error(`❌ Webhook error processing QR purchase ${transactionReference}:`, err.message);
          // Return 500 to allow Paystack to retry; processCustomerRequestPayment is idempotent
          return res.status(500).json({
            received: false,
            error: err.message || "Webhook processing error",
          });
        }
      }

      // Airtime paid by card (AIRTIME_xxx): verify the charge and send the
      // top-up. The return page calls the same service; markAirtimePaid makes
      // only one of them send.
      if (transactionReference && String(transactionReference).startsWith("AIRTIME_")) {
        try {
          const { completeAirtimeCardPayment } = await import("../services/airtime-paystack");
          const result = await completeAirtimeCardPayment(String(transactionReference));
          console.log(`✅ Webhook processed airtime card payment ${transactionReference}: ${result.state}`);
          return res.status(200).json({ received: true });
        } catch (err: any) {
          console.error(`❌ Webhook airtime card payment failed ${transactionReference}:`, err?.message || err);
          return res.status(500).json({ received: false, error: err?.message || "Webhook processing error" });
        }
      }

      // Wallet top-up: idempotent, fully locked, same safety as verifyPaystackTransaction.
      // Pinned client — see comment on the transfer.success/failed block above for why a
      // BEGIN/COMMIT built from sequential `query()` calls doesn't actually hold the lock.
      // This path races against verifyPaystackTransaction (the redirect-callback verify) for
      // the same reference; without a real transaction here both can see "pending" and
      // double-credit the wallet.
      const verification = await verifyTransaction(transactionReference);
      if (verification.status && verification.data.status === "success") {
        const paymentAmountReceived = pesewasToGHS(verification.data.amount);
        const topUpWebhookClient = await pool.connect();
        try {
          await topUpWebhookClient.query("BEGIN");
          const lockedTx = await topUpWebhookClient.query(
            `SELECT id, user_id, amount, description, status FROM wallet_transactions WHERE transaction_id = $1 FOR UPDATE`,
            [transactionReference]
          );
          if (lockedTx.rows.length === 0) {
            await topUpWebhookClient.query("ROLLBACK");
          } else {
            const transaction = lockedTx.rows[0];
            const desc = String(transaction.description || "");
            const alreadyDone = transaction.status === "completed" || !desc.toLowerCase().includes("pending");
            if (alreadyDone) {
              await topUpWebhookClient.query("ROLLBACK");
              console.log(`ℹ️ Webhook: top-up ${transactionReference} already ${transaction.status}, skipping duplicate`);
            } else {
              const creditAmount = Number(transaction.amount) || 0;
              const expectedPaymentAmount = roundCurrency(calculatePaymentAmount(creditAmount));
              const amountToCredit = roundCurrency(creditAmount);
              if (Math.abs(paymentAmountReceived - expectedPaymentAmount) > 0.10) {
                console.error(`Webhook: Payment amount mismatch for ${transactionReference}`);
                await topUpWebhookClient.query(
                  `UPDATE wallet_transactions SET description = $1, status = 'rejected' WHERE transaction_id = $2`,
                  [`Paystack top-up failed (webhook): Payment amount mismatch`, transactionReference]
                );
                await topUpWebhookClient.query("COMMIT");
                topUpWebhookClient.release();
                return res.status(200).json({ received: true, event: event.event });
              }
              const userResult = await topUpWebhookClient.query(`SELECT wallet_balance, phone FROM users WHERE id = $1 FOR UPDATE`, [transaction.user_id]);
              if (userResult.rows.length > 0) {
                const user = userResult.rows[0];
                const currentBalance = Number(user.wallet_balance) || 0;
                const newBalance = roundCurrency(currentBalance + amountToCredit);
                await topUpWebhookClient.query("UPDATE users SET wallet_balance = $1 WHERE id = $2", [newBalance, transaction.user_id]);
                await topUpWebhookClient.query(
                  `UPDATE wallet_transactions SET description = $1, amount = $2, status = 'completed' WHERE transaction_id = $3`,
                  [`Paystack top-up`, amountToCredit, transactionReference]
                );
                await topUpWebhookClient.query("COMMIT");
                console.log(`✅ Webhook processed top-up for user ${transaction.user_id}: Credit GHS ${amountToCredit.toFixed(2)}`);
              } else {
                await topUpWebhookClient.query("ROLLBACK");
              }
            }
          }
        } catch (error) {
          try { await topUpWebhookClient.query("ROLLBACK"); } catch {}
          console.error("Error processing webhook:", error);
          topUpWebhookClient.release();
          throw error;
        }
        topUpWebhookClient.release();
      }
    }

    // Log unhandled events (for monitoring)
    if (event.event && !["charge.success", "transfer.success", "transfer.failed", "transfer.reversed"].includes(event.event)) {
      console.log(`ℹ️ Paystack webhook: Unhandled event type: ${event.event}`);
    }

    // Acknowledge handled and ignored events; failures are thrown to the catch below.
    res.status(200).json({ received: true, event: event.event });
  } catch (error: any) {
    console.error("❌ Error processing Paystack webhook:", error);
    console.error("   Stack:", error.stack);
    // 500 so Paystack retries: a 200 here silently dropped top-up credits on a
    // transient DB error. Every branch above is idempotent, so redelivery is safe.
    res.status(500).json({ received: false, error: "Webhook processing failed" });
  }
}



