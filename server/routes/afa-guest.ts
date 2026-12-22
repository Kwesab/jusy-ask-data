import { Request, Response } from "express";
import { randomUUID } from "crypto";
import { query, pool, isDatabaseAvailable } from "../database";
import { checkRateLimitDb } from "../utils/rate-limiter";
import { isAllowedCallbackUrl, siteUrl } from "../utils/callback-url";
import { initializeTransaction, verifyTransaction, pesewasToGHS } from "../services/paystack";
import { statusFromDescription } from "./afa";
import { getAfaPrices } from "../utils/afa-prices";

/**
 * MTN AFA registration without an account (card / Mobile Money via Paystack).
 *
 * Mirrors guest checkers and document payments: the validated form waits in
 * `afa_guest_payments` until Paystack confirms the charge, then the
 * registration is created as the same `wallet_transactions` debit the admin
 * already reviews, with no user attached (user_id NULL). Either the browser
 * return or the webhook can finalise it, and only once.
 */

const GHANA_CARD_REGEX = /^GHA-\d{9}-\d$/i;

function isValidEmail(email: unknown): email is string {
  return typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 150;
}

function clean(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

/** Same registrant duplicate guard as the account path: phone or ID already pending/approved. */
async function findActiveRegistration(phoneNumber: string, idNumber: string) {
  const phoneTail = phoneNumber.replace(/\D/g, "").slice(-9);
  const idNorm = idNumber.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const result = await query(
    `SELECT id FROM wallet_transactions
     WHERE type = 'debit'
       AND description LIKE '%AFA registration%'
       AND description NOT ILIKE '%rejected%'
       AND (
         RIGHT(regexp_replace(COALESCE(metadata->'afa'->>'phoneNumber',''), '\\D', '', 'g'), 9) = $1
         OR UPPER(regexp_replace(COALESCE(metadata->'afa'->>'idNumber',''), '[^A-Z0-9]', '', 'g')) = $2
       )
     LIMIT 1`,
    [phoneTail, idNorm],
  );
  return result.rows[0] || null;
}

// POST /api/afa/guest/initialize
export async function initializeGuestAfaRegistration(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Service is starting up. Please try again in a moment." });
    }

    const rl = await checkRateLimitDb(`afa_guest_init:${req.ip}`, 10, 60_000);
    if (!rl.allowed) {
      return res.status(429).json({ success: false, error: "Too many attempts. Please wait a minute and try again." });
    }

    const fullName = clean(req.body?.fullName, 120);
    const phoneNumber = String(req.body?.phoneNumber ?? "").replace(/\D/g, "");
    const town = clean(req.body?.town, 80);
    const occupation = clean(req.body?.occupation, 80);
    const idType = clean(req.body?.idType, 30) || "Ghana Card";
    const idNumber = clean(req.body?.idNumber, 40);
    // Email is optional. Paystack still needs one for the receipt, so a
    // blank field gets a random address on our own domain.
    const email =
      clean(req.body?.email, 150) ||
      `guest-${randomUUID().replace(/-/g, "").slice(0, 12)}@jehucal.com`;

    if (!fullName || !town || !occupation || !idNumber) {
      return res.status(400).json({ success: false, error: "Fill in all the fields." });
    }
    if (phoneNumber.length !== 10 || !phoneNumber.startsWith("0")) {
      return res.status(400).json({ success: false, error: "Enter a valid 10-digit Ghana phone number (e.g. 024 123 4567)." });
    }
    if (idType === "Ghana Card" && !GHANA_CARD_REGEX.test(idNumber)) {
      return res.status(400).json({ success: false, error: "Enter a valid Ghana Card number in the format GHA-123456789-0." });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ success: false, error: "Enter a valid email address for your receipt." });
    }

    if (await findActiveRegistration(phoneNumber, idNumber)) {
      return res.status(409).json({
        success: false,
        error: "A registration for this phone number or ID is already pending or approved. Only one active registration is allowed per person.",
      });
    }

    const requestedCallback = req.body?.callbackUrl;
    if (requestedCallback !== undefined && requestedCallback !== null && !isAllowedCallbackUrl(requestedCallback)) {
      return res.status(400).json({ success: false, error: "Invalid callback URL." });
    }

    const reference = `AFA_G_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
    // Guests pay the admin-set customer price.
    const amount = (await getAfaPrices()).customer;
    await query(
      `INSERT INTO afa_guest_payments
         (reference, full_name, phone_number, town, occupation, id_type, id_number, email, amount)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [reference, fullName, phoneNumber, town, occupation, idType, idNumber, email, amount],
    );

    let init: any;
    try {
      init = await initializeTransaction(
        email,
        amount,
        reference,
        isAllowedCallbackUrl(requestedCallback)
          ? requestedCallback
          : `${siteUrl()}/store/afa?payment=success&reference=${encodeURIComponent(reference)}`,
        { kind: "guest_afa", paymentReference: reference },
      );
    } catch (e: any) {
      await query("UPDATE afa_guest_payments SET status = 'failed' WHERE reference = $1 AND status = 'pending'", [reference]);
      return res.status(502).json({ success: false, error: e?.message || "Could not start the payment. Please try again." });
    }
    if (!init?.status || !init.data?.authorization_url) {
      await query("UPDATE afa_guest_payments SET status = 'failed' WHERE reference = $1 AND status = 'pending'", [reference]);
      return res.status(502).json({ success: false, error: init?.message || "Could not start the payment. Please try again." });
    }

    return res.json({
      success: true,
      data: { reference, authorizationUrl: init.data.authorization_url, amount },
    });
  } catch (error: any) {
    console.error("initializeGuestAfaRegistration error:", error?.message || error);
    return res.status(500).json({ success: false, error: "Could not start the payment. Please try again." });
  }
}

/**
 * Creates the registration once payment is confirmed. Idempotent and
 * reference-locked: the webhook, the browser return and the status lookup
 * can all call it.
 */
export async function completeGuestAfaPaymentByReference(reference: string, amountPaid: number | null) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [`afa-guest:${reference}`]);
    const found = await client.query("SELECT * FROM afa_guest_payments WHERE reference = $1 FOR UPDATE", [reference]);
    if (found.rows.length === 0) {
      await client.query("ROLLBACK");
      return null;
    }
    const payment = found.rows[0];
    if (payment.status === "completed" && payment.registration_id) {
      await client.query("COMMIT");
      return { registrationId: payment.registration_id as string };
    }
    if (amountPaid !== null && amountPaid + 0.001 < Number(payment.amount)) {
      throw new Error("The amount received is less than the registration fee.");
    }

    const description = `MTN AFA registration (pending admin approval) - ${payment.full_name} / ${payment.phone_number} / ${payment.id_type}`;
    const metadata = {
      afa: {
        fullName: payment.full_name,
        phoneNumber: payment.phone_number,
        town: payment.town,
        occupation: payment.occupation,
        idNumber: payment.id_number,
        idType: payment.id_type,
      },
      guest: { paymentReference: reference, email: payment.email },
    };
    const inserted = await client.query(
      `INSERT INTO wallet_transactions (user_id, type, amount, description, transaction_id, metadata)
       VALUES (NULL, 'debit', $1, $2, $3, $4)
       RETURNING id`,
      [payment.amount, description, reference, metadata],
    );
    const registrationId = inserted.rows[0].id as string;
    await client.query(
      `UPDATE afa_guest_payments SET status = 'completed', registration_id = $1, completed_at = CURRENT_TIMESTAMP
       WHERE reference = $2`,
      [registrationId, reference],
    );
    await client.query("COMMIT");
    return { registrationId };
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

// POST /api/afa/guest/verify  { reference }
export async function verifyGuestAfaRegistration(req: Request, res: Response) {
  try {
    const reference = String(req.body?.reference ?? "").trim();
    if (!reference.startsWith("AFA_G_") || reference.length > 100) {
      return res.status(400).json({ success: false, error: "A valid payment reference is required." });
    }
    const rl = await checkRateLimitDb(`afa_guest_verify:${req.ip}:${reference}`, 10, 60_000);
    if (!rl.allowed) {
      return res.status(429).json({ success: false, error: "Too many checks. Please wait a minute." });
    }

    const verified = await verifyTransaction(reference);
    const paystackStatus = String(verified?.data?.status || "").toLowerCase();
    if (!verified?.status || paystackStatus !== "success") {
      if (["pending", "ongoing", "processing", "open"].includes(paystackStatus)) {
        return res.status(202).json({ success: false, error: "Your payment is still confirming. Check again in a moment.", data: { retryable: true } });
      }
      await query("UPDATE afa_guest_payments SET status = 'failed' WHERE reference = $1 AND status = 'pending'", [reference]);
      return res.status(402).json({ success: false, error: "This payment was not completed. No registration was made." });
    }

    const amountPaid = typeof verified.data?.amount === "number" ? pesewasToGHS(verified.data.amount) : null;
    const result = await completeGuestAfaPaymentByReference(reference, amountPaid);
    if (!result) {
      return res.status(404).json({ success: false, error: "We could not find that payment." });
    }
    return res.json({ success: true, data: { reference, status: "pending" } });
  } catch (error: any) {
    console.error("verifyGuestAfaRegistration error:", error?.message || error);
    return res.status(500).json({ success: false, error: "We could not confirm that payment. Please contact support with your reference." });
  }
}

/**
 * Public tracking by payment reference (used by /check-order).
 * GET /api/afa/guest/status/:reference
 */
export async function getGuestAfaRegistrationStatus(req: Request, res: Response) {
  try {
    const reference = String(req.params.reference ?? "").trim();
    if (!reference.startsWith("AFA_G_") || reference.length > 100) {
      return res.status(400).json({ success: false, error: "A valid payment reference is required." });
    }
    const rl = await checkRateLimitDb(`afa_guest_status:${req.ip}:${reference}`, 20, 60_000);
    if (!rl.allowed) {
      return res.status(429).json({ success: false, error: "Too many checks. Please wait a minute." });
    }

    const found = await query(
      `SELECT reference, full_name, amount, status, registration_id, created_at
       FROM afa_guest_payments WHERE reference = $1 LIMIT 1`,
      [reference],
    );
    if (found.rows.length === 0) {
      return res.status(404).json({ success: false, error: "No registration found for this reference." });
    }
    const payment = found.rows[0];

    if (payment.status === "pending") {
      // Paid but never finalised (closed browser, missed webhook): finish it now.
      try {
        const verified = await verifyTransaction(reference);
        if (verified?.status && String(verified.data?.status || "").toLowerCase() === "success") {
          const amountPaid = typeof verified.data?.amount === "number" ? pesewasToGHS(verified.data.amount) : null;
          const done = await completeGuestAfaPaymentByReference(reference, amountPaid);
          if (done) {
            payment.status = "completed";
            payment.registration_id = done.registrationId;
          }
        }
      } catch {
        // Fall through to the stored status.
      }
    }

    let registrationStatus: "pending" | "approved" | "rejected" | null = null;
    if (payment.registration_id) {
      const reg = await query("SELECT description FROM wallet_transactions WHERE id = $1", [payment.registration_id]);
      if (reg.rows[0]) registrationStatus = statusFromDescription(reg.rows[0].description);
    }

    const paymentMessages: Record<string, string> = {
      pending: "Payment not confirmed yet",
      completed: "Registration received",
      failed: "This payment was not completed. No registration was made.",
    };
    const registrationMessages: Record<string, string> = {
      pending: "Waiting for approval",
      approved: "Approved",
      rejected: "Not approved. Contact support on WhatsApp with your reference for your refund.",
    };

    return res.json({
      success: true,
      data: {
        kind: "afa",
        reference,
        applicantName: payment.full_name,
        amount: Number(payment.amount || 0),
        paymentStatus: payment.status,
        statusMessage: paymentMessages[payment.status] || "Status unavailable",
        applicationStatus: registrationStatus,
        applicationStatusMessage: registrationStatus ? registrationMessages[registrationStatus] : null,
        createdAt: payment.created_at,
      },
    });
  } catch (error: any) {
    console.error("getGuestAfaRegistrationStatus error:", error?.message || error);
    return res.status(500).json({ success: false, error: "Could not load that registration." });
  }
}
