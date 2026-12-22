import { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { query, pool, isDatabaseAvailable } from "../database";
import { checkRateLimitDb } from "../utils/rate-limiter";
import { isAllowedCallbackUrl, siteUrl } from "../utils/callback-url";
import { getDocumentFee, getGuestDocumentFee } from "../utils/document-fees";
import {
  initializeTransaction,
  verifyTransaction,
  pesewasToGHS,
} from "../services/paystack";
import {
  validateCertificateForm,
  sanitizeCertificateAttachments,
  normalizeCertificateType,
  generateCertificateReference,
  applicantNameFor as certificateApplicantNameFor,
} from "./certificates";
import {
  validatePassportForm,
  sanitizePassportAttachments,
  generatePassportReference,
  applicantNameFor as passportApplicantNameFor,
} from "./passports";

/**
 * Card payments for document fees (certificates + passports).
 *
 * The wallet path lives in `certificates.ts` / `passports.ts`. This module is
 * only for "pay the admin-set fee by card": it holds the validated application
 * in `document_payments` until Paystack confirms the charge, then creates the
 * application. Nothing is created — and the customer is never charged twice —
 * until payment succeeds, and either the browser return or the webhook can
 * finalise it.
 */

const KINDS = ["certificate", "passport"] as const;
type Kind = (typeof KINDS)[number];

function getAuthUserId(req: Request): string | null {
  try {
    const auth = req.headers.authorization;
    const token = auth?.startsWith("Bearer ") ? auth.slice(7) : undefined;
    if (!token || !process.env.JWT_SECRET) return null;
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;
    return (decoded.userId ?? decoded.id ?? null) as string | null;
  } catch {
    return null;
  }
}

interface PreparedPayment {
  kind: Kind;
  docType: string | null;
  applicantName: string;
  contactPhone: string | null;
  contactEmail: string | null;
  ghanaCard: string | null;
  formData: Record<string, any>;
  attachments: Record<string, any>;
  submittedFor: "self" | "other";
}

type PrepareResult =
  | { ok: true; value: PreparedPayment }
  | { ok: false; status: number; error: string; fieldErrors?: Record<string, string> };

/** Validates the submission exactly like the wallet submit endpoints do. */
function preparePayment(kind: Kind, body: any): PrepareResult {
  const submittedFor =
    String(body?.submittedFor || "").trim().toLowerCase() === "other" ? "other" : "self";
  if (kind === "certificate") {
    const type = normalizeCertificateType(body?.type);
    if (!type) {
      return { ok: false, status: 400, error: "type must be 'business' or 'birth'" };
    }
    const form = validateCertificateForm(type, body?.formData);
    if (!form.ok) {
      return { ok: false, status: 400, error: form.error || "Invalid form data", fieldErrors: form.fieldErrors };
    }
    const sanitized = sanitizeCertificateAttachments(body?.attachments);
    if (!sanitized.ok) {
      return { ok: false, status: 400, error: sanitized.error || "Invalid attachments", fieldErrors: sanitized.fieldErrors };
    }
    if (type === "business") {
      const missing: Record<string, string> = {};
      if (!sanitized.attachments.ghanaCardPhoto) missing.ghanaCardPhoto = "Ghana Card picture is required";
      if (!sanitized.attachments.signature) missing.signature = "Signature is required";
      if (Object.keys(missing).length > 0) {
        return { ok: false, status: 400, error: Object.values(missing)[0], fieldErrors: missing };
      }
    }
    const formData = form.formData as Record<string, any>;
    return {
      ok: true,
      value: {
        kind,
        docType: type,
        applicantName: certificateApplicantNameFor(type, formData),
        contactPhone: formData.phone || null,
        contactEmail: formData.email || null,
        ghanaCard: (type === "business" ? formData.ghanaCard : formData.ghanaCardNumber) || null,
        formData,
        attachments: sanitized.attachments,
        submittedFor,
      },
    };
  }

  const form = validatePassportForm(body?.formData);
  if (!form.ok) {
    return { ok: false, status: 400, error: form.error || "Invalid form data", fieldErrors: form.fieldErrors };
  }
  const sanitized = sanitizePassportAttachments(body?.attachments);
  if (!sanitized.ok) {
    return { ok: false, status: 400, error: sanitized.error || "Invalid attachments", fieldErrors: sanitized.fieldErrors };
  }
  const formData = form.formData as Record<string, any>;
  return {
    ok: true,
    value: {
      kind,
      docType: null,
      applicantName: passportApplicantNameFor(formData),
      contactPhone: formData.phone || null,
      contactEmail: formData.email || null,
      ghanaCard: formData.ghanaCard || null,
      formData,
      attachments: sanitized.attachments,
      submittedFor,
    },
  };
}

// POST /api/document-payments/initialize
export async function initializeDocumentPayment(req: Request, res: Response) {
  try {
    // Signed-in users pay from their own account context; guests (no token)
    // apply from the public storefront and are contacted via the details
    // they enter. Both paths create the same pending payment.
    const userId = getAuthUserId(req);
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database is not available" });
    }

    const rl = await checkRateLimitDb(
      userId ? `doc_pay_init:${userId}` : `doc_pay_init_ip:${req.ip}`,
      10,
      60_000,
    );
    if (!rl.allowed) {
      return res.status(429).json({ success: false, error: "Too many payment attempts. Please wait a minute and try again." });
    }

    const kindParam = String(req.body?.kind || "").trim().toLowerCase();
    const kind = (KINDS as readonly string[]).includes(kindParam) ? (kindParam as Kind) : null;
    if (!kind) {
      return res.status(400).json({ success: false, error: "kind must be 'certificate' or 'passport'" });
    }

    const prepared = preparePayment(kind, req.body);
    if (prepared.ok === false) {
      return res.status(prepared.status).json({ success: false, error: prepared.error, fieldErrors: prepared.fieldErrors });
    }

    // Guests must leave a way to reach them; the account path can fall back
    // to the account's phone/email.
    let userRow: any = null;
    if (userId) {
      userRow = (await query("SELECT id, phone, email, is_active FROM users WHERE id = $1", [userId])).rows[0] || null;
      if (!userRow) {
        return res.status(401).json({ success: false, error: "Account not found" });
      }
      if (userRow.is_active === false) {
        return res.status(403).json({ success: false, error: "Your account is frozen. Please contact support." });
      }
    } else {
      if (!prepared.value.contactPhone || !prepared.value.contactEmail) {
        return res.status(400).json({
          success: false,
          error: "Enter your phone number and email so we can reach you about this application.",
          fieldErrors: {
            ...(prepared.value.contactPhone ? {} : { phone: "Phone number is required" }),
            ...(prepared.value.contactEmail ? {} : { email: "Email is required" }),
          },
        });
      }
    }

    // Guests pay the guest fee when the admin set one; accounts pay the normal fee.
    const feeKind = (prepared.value.kind === "certificate" ? prepared.value.docType : "passport") as any;
    const fee = userId ? await getDocumentFee(feeKind) : await getGuestDocumentFee(feeKind);
    if (!(fee > 0)) {
      return res.status(400).json({ success: false, error: "This document is free right now. No payment is needed." });
    }

    // One open application at a time (account path only — guests have no
    // account to check, and their submissions are rate-limited above).
    if (userId) {
      const open = prepared.value.kind === "certificate"
        ? await query(
            `SELECT reference FROM certificate_applications
             WHERE user_id = $1 AND type = $2 AND status IN ('pending','processing','ready') LIMIT 1`,
            [userId, prepared.value.docType],
          )
        : await query(
            `SELECT reference FROM passport_applications
             WHERE user_id = $1 AND status IN ('pending','processing','ready') LIMIT 1`,
            [userId],
          );
      if (open.rows.length > 0) {
        const label = prepared.value.kind === "certificate" ? `${prepared.value.docType} certificate` : "passport";
        return res.status(409).json({
          success: false,
          error: `You already have an open ${label} application (${open.rows[0].reference}). Wait for it to be completed before submitting another.`,
          data: { reference: open.rows[0].reference },
        });
      }
    }

    const reference = userId
      ? `DOC_${userId}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
      : `DOC_G_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    // Paystack needs an email for the receipt — the applicant's own.
    const email =
      prepared.value.contactEmail ||
      (userRow ? userRow.email : null) ||
      (userRow ? `${String(userRow.phone || userId)}@jehucal.com` : null);
    if (!email) {
      return res.status(400).json({ success: false, error: "An email address is required for the card payment receipt." });
    }

    const inserted = await query(
      `INSERT INTO document_payments
         (reference, user_id, kind, doc_type, applicant_name, contact_phone, contact_email, ghana_card, form_data, attachments, amount, status, submitted_for)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'pending',$12)
       RETURNING id`,
      [
        reference,
        userId,
        prepared.value.kind,
        prepared.value.docType,
        prepared.value.applicantName,
        prepared.value.contactPhone || (userRow ? userRow.phone : null),
        prepared.value.contactEmail || (userRow ? userRow.email : null),
        prepared.value.ghanaCard,
        JSON.stringify(prepared.value.formData),
        JSON.stringify(prepared.value.attachments),
        fee,
        prepared.value.submittedFor,
      ],
    );

    // Same redirect guard as wallet top-ups: only our own origins.
    const requestedCallback = req.body?.callbackUrl;
    if (requestedCallback !== undefined && requestedCallback !== null && !isAllowedCallbackUrl(requestedCallback)) {
      await query("UPDATE document_payments SET status = 'failed' WHERE reference = $1", [reference]);
      return res.status(400).json({ success: false, error: "Invalid callback URL." });
    }

    const init = await initializeTransaction(
      email,
      fee,
      reference,
      isAllowedCallbackUrl(requestedCallback) ? requestedCallback : `${siteUrl()}/certificates?payment=success`,
      { kind: "document_fee", paymentReference: reference, docKind: prepared.value.kind, docType: prepared.value.docType, userId },
    );

    if (!init.status || !init.data?.authorization_url) {
      await query("UPDATE document_payments SET status = 'failed' WHERE reference = $1", [reference]);
      return res.status(502).json({ success: false, error: init.message || "Could not start the card payment. Please try again." });
    }

    return res.json({
      success: true,
      data: {
        requiresPayment: true,
        authorizationUrl: init.data.authorization_url,
        reference,
        amount: fee,
        paymentId: inserted.rows[0].id,
      },
    });
  } catch (error: any) {
    console.error("Error initializing document payment:", error);
    return res.status(500).json({ success: false, error: error?.message || "Could not start the card payment. Please try again." });
  }
}

/** Creates the application once payment is confirmed. Idempotent, concurrency-safe. */
async function finalisePayment(payment: any, amountPaid: number | null) {
  if (payment.status === "completed" && payment.application_reference) {
    return { kind: payment.kind as Kind, reference: payment.application_reference as string };
  }

  // Webhook redelivery and the browser return can arrive at the same instant —
  // serialize on the payment reference so only one of them creates the row.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [
      `doc-pay:${payment.reference}`,
    ]);
    const current = await client.query(
      `SELECT status, application_reference, kind FROM document_payments WHERE reference = $1 FOR UPDATE`,
      [payment.reference],
    );
    if (current.rows.length === 0) {
      await client.query("ROLLBACK");
      throw new Error("We could not find that payment.");
    }
    const row = current.rows[0];
    if (row.status === "completed" && row.application_reference) {
      await client.query("COMMIT");
      return { kind: row.kind as Kind, reference: row.application_reference as string };
    }
    // One-open-application rule, re-checked under the same lock — same
    // predicate as initializeDocumentPayment (pending/processing/ready,
    // certificates scoped by type). Two concurrent payments (different
    // references, same user/kind) must not both finalise.
    const openCheck =
      payment.kind === "certificate"
        ? await client.query(
            `SELECT id FROM certificate_applications WHERE user_id = $1 AND type = $2 AND status IN ('pending','processing','ready') LIMIT 1`,
            [payment.user_id, payment.doc_type]
          )
        : await client.query(
            `SELECT id FROM passport_applications WHERE user_id = $1 AND status IN ('pending','processing','ready') LIMIT 1`,
            [payment.user_id]
          );
    if (openCheck.rows.length > 0) {
      await client.query("ROLLBACK");
      throw new Error("You already have an open application of this type. Finish or wait for it before paying again.");
    }
    await finalisePaymentInTx(client, payment, amountPaid);
    await client.query("COMMIT");
    return {
      kind: payment.kind as Kind,
      reference: payment.application_reference as string,
    };
  } catch (innerError) {
    try { await client.query("ROLLBACK"); } catch {}
    throw innerError;
  } finally {
    client.release();
  }
}

/**
 * Inserts the application row and marks the payment completed. Must run inside
 * finalisePayment's locked transaction; sets payment.application_reference so
 * the caller can return it.
 */
async function finalisePaymentInTx(client: any, payment: any, amountPaid: number | null) {
  if (amountPaid !== null && amountPaid + 0.001 < Number(payment.amount)) {
    throw new Error("The amount received is less than the document fee.");
  }

  let applicationReference: string | null = null;
  let applicationId: string | null = null;

  if (payment.kind === "certificate") {
    for (let attempt = 0; attempt < 5 && !applicationId; attempt += 1) {
      applicationReference = generateCertificateReference(payment.doc_type as any);
      try {
        const r = await client.query(
          `INSERT INTO certificate_applications
             (reference, user_id, type, applicant_name, contact_phone, contact_email, ghana_card, form_data, attachments, status, amount_charged, submitted_for)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',$10,$11)
           RETURNING id`,
          [applicationReference, payment.user_id, payment.doc_type, payment.applicant_name, payment.contact_phone, payment.contact_email, payment.ghana_card, payment.form_data, payment.attachments, payment.amount, payment.submitted_for === "other" ? "other" : "self"],
        );
        applicationId = r.rows[0].id;
      } catch (insertError: any) {
        if (String(insertError?.code) === "23505" && attempt < 4) continue;
        throw insertError;
      }
    }
  } else {
    for (let attempt = 0; attempt < 5 && !applicationId; attempt += 1) {
      applicationReference = generatePassportReference();
      try {
        const r = await client.query(
          `INSERT INTO passport_applications
             (reference, user_id, applicant_name, contact_phone, contact_email, ghana_card, form_data, attachments, status, amount_charged, submitted_for)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9,$10)
           RETURNING id`,
          [applicationReference, payment.user_id, payment.applicant_name, payment.contact_phone, payment.contact_email, payment.ghana_card, payment.form_data, payment.attachments, payment.amount, payment.submitted_for === "other" ? "other" : "self"],
        );
        applicationId = r.rows[0].id;
      } catch (insertError: any) {
        if (String(insertError?.code) === "23505" && attempt < 4) continue;
        throw insertError;
      }
    }
  }

  if (!applicationId || !applicationReference) {
    throw new Error("Could not create a unique application reference. Please try again.");
  }

  await client.query(
    `UPDATE document_payments
        SET status = 'completed', application_id = $1, application_reference = $2, updated_at = CURRENT_TIMESTAMP
       WHERE reference = $3`,
    [applicationId, applicationReference, payment.reference],
  );

  payment.application_reference = applicationReference;
}

// POST /api/document-payments/verify
export async function verifyDocumentPayment(req: Request, res: Response) {
  try {
    // Signed-in users must own the payment; guests identify by the reference
    // alone (it is the secret printed on their Paystack receipt).
    const userId = getAuthUserId(req);
    const reference = String(req.body?.reference || req.query?.reference || "").trim();
    if (!reference) return res.status(400).json({ success: false, error: "Payment reference is required" });

    const found = await query("SELECT * FROM document_payments WHERE reference = $1", [reference]);
    if (found.rows.length === 0) {
      return res.status(404).json({ success: false, error: "We could not find that payment." });
    }
    const payment = found.rows[0];
    if (userId && String(payment.user_id) !== userId) {
      return res.status(403).json({ success: false, error: "This payment belongs to another account." });
    }

    if (payment.status === "completed" && payment.application_reference) {
      return res.json({ success: true, data: { reference: payment.application_reference, kind: payment.kind } });
    }

    const verified = await verifyTransaction(reference);
    const paystackStatus = String(verified?.data?.status || "").toLowerCase();
    // Not finished yet (e.g. a Mobile Money approval still waiting on the
    // phone): ask the page to check again, like the other card flows do.
    // Telling the customer to "try again" here made them pay twice.
    if (verified?.status && ["pending", "ongoing", "processing", "open", "queued"].includes(paystackStatus)) {
      return res.status(202).json({
        success: false,
        error: "Your payment is still confirming. Please wait a moment.",
        data: { reference, status: paystackStatus, retryable: true },
      });
    }
    if (!verified?.status || verified?.data?.status !== "success") {
      return res.status(402).json({
        success: false,
        error: "That card payment was not completed. Please try again.",
        data: { reference, status: verified?.data?.status ?? "unknown" },
      });
    }

    const amountPaid = typeof verified.data?.amount === "number" ? pesewasToGHS(verified.data.amount) : null;
    const result = await finalisePayment(payment, amountPaid);
    return res.json({ success: true, data: { reference: result.reference, kind: result.kind } });
  } catch (error: any) {
    console.error("Error verifying document payment:", error);
    return res.status(500).json({ success: false, error: error?.message || "We could not confirm that payment. Please contact support with your reference." });
  }
}

/** Called by the Paystack webhook so payment never depends on the browser return. */
export async function completeDocumentPaymentByReference(reference: string, amountPaid: number | null) {
  const found = await query("SELECT * FROM document_payments WHERE reference = $1", [reference]);
  if (found.rows.length === 0) return null;
  return finalisePayment(found.rows[0], amountPaid);
}



/**
 * Public status lookup for document applications by payment reference.
 * GET /api/document-payments/status/:reference
 *
 * Guests (no account) track what they sent with the DOC_ reference from
 * their Paystack receipt � the same role /check-order plays for data orders
 * and checker vouchers. Rate-limited per reference.
 */
export async function getDocumentPaymentStatus(req: Request, res: Response) {
  try {
    const reference = String(req.params.reference ?? "").trim();
    if (!reference || reference.length < 6 || reference.length > 120) {
      return res.status(400).json({ success: false, error: "A valid payment reference is required." });
    }
    const rl = await checkRateLimitDb(`doc_pay_status:${req.ip}:${reference}`, 20, 60_000);
    if (!rl.allowed) {
      return res.status(429).json({ success: false, error: "Too many checks. Please wait a minute." });
    }

    const found = await query(
      `SELECT reference, kind, doc_type, status, application_reference, amount, submitted_for, created_at
       FROM document_payments WHERE reference = $1 LIMIT 1`,
      [reference]
    );
    if (found.rows.length === 0) {
      return res.status(404).json({ success: false, error: "No application found for this reference." });
    }
    const payment = found.rows[0];

    if (payment.status === "pending") {
      // Paid but the order row was never created (missed webhook / closed
      // browser): give the confirm path a kick � it is idempotent.
      try {
        const verified = await verifyTransaction(reference);
        if (verified?.status && String(verified.data?.status || "").toLowerCase() === "success") {
          const amountPaid = typeof verified.data?.amount === "number" ? pesewasToGHS(verified.data.amount) : null;
          await completeDocumentPaymentByReference(reference, amountPaid);
        } else if (["failed", "reversed"].includes(String(verified?.data?.status || "").toLowerCase())) {
          // Only a real failure closes it. "abandoned" or "ongoing" can still
          // be paid, and the webhook then finishes it.
          await query("UPDATE document_payments SET status = 'failed' WHERE reference = $1 AND status = 'pending'", [reference]);
          payment.status = "failed";
        }
      } catch {
        // Fall through to the stored status.
      }
    }

    let application: any = null;
    if (payment.application_reference) {
      const table = payment.kind === "passport" ? "passport_applications" : "certificate_applications";
      application = (await query(
        `SELECT reference, type, applicant_name, status, amount_charged, created_at, updated_at
         FROM ${table} WHERE reference = $1 LIMIT 1`,
        [payment.application_reference]
      )).rows[0] || null;
    }

    const messages: Record<string, string> = {
      pending: "Payment not confirmed yet",
      completed: "Application received",
      failed: "This application was not completed. Contact support with your reference.",
    };
    const appMessages: Record<string, string> = {
      pending: "Received � in the review queue",
      processing: "Being prepared",
      ready: "Ready",
      rejected: "Not approved � contact support with your reference",
      completed: "Completed",
    };

    return res.json({
      success: true,
      data: {
        kind: payment.kind,
        reference,
        amount: Number(payment.amount || 0),
        paymentStatus: payment.status,
        statusMessage: messages[payment.status] || "Status unavailable",
        documentType: payment.doc_type,
        applicationReference: payment.application_reference || null,
        applicationStatus: application?.status || null,
        applicationStatusMessage: application ? (appMessages[application.status] || application.status) : null,
        createdAt: payment.created_at,
      },
    });
  } catch (error: any) {
    console.error("Error fetching document payment status:", error);
    return res.status(500).json({ success: false, error: "Could not load that application." });
  }
}
