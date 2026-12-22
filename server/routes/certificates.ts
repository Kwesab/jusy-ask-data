import { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { query, pool, isDatabaseAvailable } from "../database";
import { checkRateLimitDb } from "../utils/rate-limiter";
import { getDocumentFee } from "../utils/document-fees";
import { checkAdminAuth } from "../utils/admin-auth";
import {
  refundMessage,
  refundRejectedApplication,
  type RefundOutcome,
} from "../utils/document-refunds";
import smsService from "../services/sms";
import { smsText } from "../services/sms-messages";

/**
 * Certificate application intake (Business Certificate + Birth Certificate).
 *
 * Customers submit the paper-form data online; the submission is stored with all
 * field values in `form_data` (JSONB) plus the Ghana Card photo / signature in
 * `attachments` (JSONB, compressed data URLs — no filesystem writes, so this works
 * on the serverless deployments too).
 *
 * Flow: pending → processing → ready → completed (or rejected with a note).
 */

export const CERTIFICATE_TYPES = ["business", "birth"] as const;
export type CertificateType = (typeof CERTIFICATE_TYPES)[number];

export const CERTIFICATE_STATUSES = [
  "pending",
  "processing",
  "ready",
  "completed",
  "rejected",
] as const;
export type CertificateStatus = (typeof CERTIFICATE_STATUSES)[number];

const REFERENCE_PREFIX: Record<CertificateType, string> = {
  business: "BIZ",
  birth: "BIR",
};

const GHANA_CARD_REGEX = /^GHA-\d{9}-\d$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;
const IMAGE_DATA_URL_REGEX = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=\s]+$/;
const MAX_TEXT_FIELD = 300;
/** ~1.8 MB of binary per image, base64-encoded. */
const MAX_ATTACHMENT_CHARS = 2_500_000;

const BUSINESS_FIELDS = [
  "businessName1",
  "businessName2",
  "businessName3",
  "natureOfBusiness",
  "bizHouseNo",
  "bizStreet",
  "bizArea",
  "bizCity",
  "bizRegion",
  "bizNearestLandmark",
  "bizDigitalAddress",
  "firstName",
  "surname",
  "dateOfBirth",
  "occupation",
  "nationality",
  "gender",
  "maritalStatus",
  "resHouseNo",
  "resStreet",
  "resArea",
  "resCity",
  "resDistrict",
  "resRegion",
  "resNearestLandmark",
  "resDigitalAddress",
  "postalBox",
  "postalCity",
  "postalRegion",
  "phone",
  "tin",
  "email",
  "ghanaCard",
] as const;

const BIRTH_FIELDS = [
  "fullName",
  "sex",
  "dateOfBirth",
  "hospitalBorn",
  "motherName",
  "fatherName",
  "fatherOccupation",
  "informant",
  "ghanaCardNumber",
] as const;

export const BUSINESS_REQUIRED_FIELDS = [
  "businessName1",
  "firstName",
  "surname",
  "dateOfBirth",
  "bizCity",
  "bizRegion",
  "resCity",
  "resRegion",
  "phone",
  "ghanaCard",
] as const;

export const BIRTH_REQUIRED_FIELDS = [
  "fullName",
  "sex",
  "dateOfBirth",
  "hospitalBorn",
  "motherName",
  "fatherName",
  "informant",
  "ghanaCardNumber",
] as const;

const FIELD_LABELS: Record<string, string> = {
  businessName1: "Business name",
  businessName2: "Second business name",
  businessName3: "Third business name",
  natureOfBusiness: "Nature of business",
  bizHouseNo: "Business house number",
  bizStreet: "Business street",
  bizArea: "Business area",
  bizCity: "Business city/town",
  bizRegion: "Business region",
  bizNearestLandmark: "Business nearest landmark",
  bizDigitalAddress: "Business digital address",
  firstName: "First name",
  surname: "Surname",
  dateOfBirth: "Date of birth",
  occupation: "Occupation",
  nationality: "Nationality",
  gender: "Gender",
  maritalStatus: "Marital status",
  resHouseNo: "Residential house number",
  resStreet: "Residential street",
  resArea: "Residential area",
  resCity: "Residential city/town",
  resDistrict: "Residential district",
  resRegion: "Residential region",
  resNearestLandmark: "Residential nearest landmark",
  resDigitalAddress: "Residential digital address code",
  postalBox: "Postal P.O. box",
  postalCity: "Postal city",
  postalRegion: "Postal region",
  phone: "Phone number",
  tin: "TIN",
  email: "Email",
  ghanaCard: "Ghana Card number",
  fullName: "Full name",
  sex: "Sex",
  hospitalBorn: "Hospital born",
  motherName: "Mother's name",
  fatherName: "Father's name",
  fatherOccupation: "Father's occupation",
  informant: "Informant",
  ghanaCardNumber: "Ghana Card number",
};

/** Human readable label for a form field key (reused in error messages / UI). */
export function fieldLabel(key: string): string {
  return FIELD_LABELS[key] || key;
}

export function normalizeCertificateType(value: unknown): CertificateType | null {
  const s = String(value ?? "").trim().toLowerCase();
  return (CERTIFICATE_TYPES as readonly string[]).includes(s) ? (s as CertificateType) : null;
}

export function normalizeCertificateStatus(value: unknown): CertificateStatus | null {
  const s = String(value ?? "").trim().toLowerCase();
  return (CERTIFICATE_STATUSES as readonly string[]).includes(s) ? (s as CertificateStatus) : null;
}

function requiredFields(type: CertificateType): readonly string[] {
  return type === "business" ? BUSINESS_REQUIRED_FIELDS : BIRTH_REQUIRED_FIELDS;
}

function formFields(type: CertificateType): readonly string[] {
  return type === "business" ? BUSINESS_FIELDS : BIRTH_FIELDS;
}

/** Strict YYYY-MM-DD check: real calendar date, not in the future, not before 1900. */
export function isValidPastDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return false;
  }
  if (year < 1900) return false;
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return date.getTime() <= todayUtc;
}

export function isValidGhanaCard(value: string): boolean {
  return GHANA_CARD_REGEX.test(value.trim());
}

/** Digits only, Ghana local format (10 digits, e.g. 0550356817). */
export function normalizePhone(value: string): string {
  return value.replace(/\D/g, "");
}

/**
 * A Ghana mobile number in local form: 10 digits starting with 0.
 * International typing (+233...) is converted, not rejected, so pasted and
 * autofilled numbers behave exactly like masked typing.
 */
export function toLocalPhone(value: string): string | null {
  const digits = String(value ?? "").replace(/\D/g, "");
  const local =
    digits.startsWith("233") && digits.length >= 11
      ? `0${digits.slice(3)}`
      : digits;
  return /^0\d{9}$/.test(local) ? local : null;
}

export interface FormValidationResult {
  ok: boolean;
  error?: string;
  fieldErrors: Record<string, string>;
  formData: Record<string, string>;
}

/** Validates + cleans a certificate form payload. Pure — unit tested. */
export function validateCertificateForm(type: CertificateType, raw: unknown): FormValidationResult {
  const fieldErrors: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      error: "formData must be an object",
      fieldErrors: { formData: "Invalid form data" },
      formData: {},
    };
  }

  const source = raw as Record<string, unknown>;
  const formData: Record<string, string> = {};

  for (const key of formFields(type)) {
    const value = source[key];
    if (value === undefined || value === null) continue;
    if (typeof value === "object") {
      fieldErrors[key] = `${fieldLabel(key)} must be text`;
      continue;
    }
    const text = String(value).trim();
    if (!text) continue;
    if (text.length > MAX_TEXT_FIELD) {
      fieldErrors[key] = `${fieldLabel(key)} is too long (max ${MAX_TEXT_FIELD} characters)`;
      continue;
    }
    formData[key] = text;
  }

  for (const key of requiredFields(type)) {
    if (!formData[key]) fieldErrors[key] = `${fieldLabel(key)} is required`;
  }

  if (formData.dateOfBirth && !isValidPastDate(formData.dateOfBirth)) {
    fieldErrors.dateOfBirth = "Enter a valid date of birth (YYYY-MM-DD, not in the future)";
  }

  if (formData.phone) {
    const local = toLocalPhone(formData.phone);
    if (!local) {
      fieldErrors.phone = "Enter a valid 10-digit Ghana phone number";
    } else {
      formData.phone = local;
    }
  }

  if (type === "business" && formData.ghanaCard && !isValidGhanaCard(formData.ghanaCard)) {
    fieldErrors.ghanaCard = "Ghana Card must be in the format GHA-123456789-0";
  }
  if (type === "birth" && formData.ghanaCardNumber && !isValidGhanaCard(formData.ghanaCardNumber)) {
    fieldErrors.ghanaCardNumber = "Ghana Card must be in the format GHA-123456789-0";
  }
  if (formData.ghanaCard) formData.ghanaCard = formData.ghanaCard.toUpperCase();
  if (formData.ghanaCardNumber) formData.ghanaCardNumber = formData.ghanaCardNumber.toUpperCase();

  if (formData.email && !EMAIL_REGEX.test(formData.email)) {
    fieldErrors.email = "Enter a valid email address";
  }

  if (formData.sex) {
    const sex = formData.sex.toLowerCase();
    if (sex === "m" || sex === "male") formData.sex = "Male";
    else if (sex === "f" || sex === "female") formData.sex = "Female";
    else fieldErrors.sex = "Sex must be Male or Female";
  }

  const firstError = Object.keys(fieldErrors)[0];
  return {
    ok: firstError === undefined,
    error: firstError ? fieldErrors[firstError] : undefined,
    fieldErrors,
    formData,
  };
}

export interface AttachmentValidationResult {
  ok: boolean;
  error?: string;
  fieldErrors: Record<string, string>;
  attachments: { ghanaCardPhoto?: string; ghanaCardBackPhoto?: string; signature?: string };
}

/** Keeps only well-formed image data URLs under the size cap. Pure — unit tested. */
export function sanitizeCertificateAttachments(raw: unknown): AttachmentValidationResult {
  const fieldErrors: Record<string, string> = {};
  const attachments: { ghanaCardPhoto?: string; ghanaCardBackPhoto?: string; signature?: string } = {};
  if (raw === undefined || raw === null) {
    return { ok: true, fieldErrors, attachments };
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      error: "attachments must be an object",
      fieldErrors: { attachments: "Invalid attachments" },
      attachments,
    };
  }

  const source = raw as Record<string, unknown>;
  for (const key of ["ghanaCardPhoto", "ghanaCardBackPhoto", "signature"] as const) {
    const value = source[key];
    if (value === undefined || value === null || value === "") continue;
    const label =
      key === "signature" ? "Signature" : key === "ghanaCardBackPhoto" ? "Back of the Ghana Card" : "Ghana Card picture";
    if (typeof value !== "string") {
      fieldErrors[key] = `${label} must be an image`;
      continue;
    }
    if (value.length > MAX_ATTACHMENT_CHARS) {
      fieldErrors[key] = `${label} is too large (max ~1.8MB)`;
      continue;
    }
    if (!IMAGE_DATA_URL_REGEX.test(value)) {
      fieldErrors[key] = `${label} must be a PNG, JPG or WEBP image`;
      continue;
    }
    attachments[key] = value;
  }

  const firstError = Object.keys(fieldErrors)[0];
  return {
    ok: firstError === undefined,
    error: firstError ? fieldErrors[firstError] : undefined,
    fieldErrors,
    attachments,
  };
}

/** e.g. BIZ-20260929-4F2A / BIR-20260929-9C1D */
export function generateCertificateReference(
  type: CertificateType,
  now: Date = new Date(),
  random: () => number = Math.random,
): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const suffix = Math.floor(random() * 36 ** 4)
    .toString(36)
    .toUpperCase()
    .padStart(4, "0");
  return `${REFERENCE_PREFIX[type]}-${y}${m}${d}-${suffix}`;
}

export function applicantNameFor(type: CertificateType, formData: Record<string, any>): string {
  if (type === "birth") return String(formData.fullName || "").trim();
  const person = [formData.firstName, formData.surname]
    .map((v) => String(v || "").trim())
    .filter(Boolean)
    .join(" ");
  const business = String(formData.businessName1 || "").trim();
  if (person && business) return `${person} (${business})`;
  return person || business;
}

// ── Auth helpers ────────────────────────────────────────────────────────────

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

async function requireAdmin(
  req: Request,
): Promise<{ ok: true; adminId: string } | { ok: false; status: number; error: string }> {
  return checkAdminAuth(req);
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SubmittedFor = "self" | "other";

/** Who the application is for — an agent filling for a customer sends "other". */
export function normalizeSubmittedFor(value: unknown): SubmittedFor {
  return String(value ?? "").trim().toLowerCase() === "other" ? "other" : "self";
}

const LIST_COLUMNS = `a.id, a.reference, a.user_id, a.type, a.applicant_name, a.contact_phone,
       a.contact_email, a.ghana_card, a.form_data, a.attachments, a.status, a.admin_note,
       a.amount_charged, a.submitted_for, a.created_at, a.updated_at, a.reviewed_at`;

function submitterOf(row: any) {
  const name = [row.submitter_first_name, row.submitter_last_name]
    .map((v) => String(v || "").trim())
    .filter(Boolean)
    .join(" ");
  return {
    name: name || null,
    phone: row.submitter_phone ?? row.applicant_phone ?? null,
  };
}

function mapApplicationRow(row: any, includeAttachments = false) {
  const attachments = row.attachments && typeof row.attachments === "object" ? row.attachments : {};
  const mapped: Record<string, any> = {
    id: row.id,
    reference: row.reference,
    userId: row.user_id ?? null,
    type: row.type,
    applicantName: row.applicant_name,
    contactPhone: row.contact_phone ?? null,
    contactEmail: row.contact_email ?? null,
    ghanaCard: row.ghana_card ?? null,
    formData: row.form_data && typeof row.form_data === "object" ? row.form_data : {},
    hasAttachments: Boolean(attachments.ghanaCardPhoto || attachments.ghanaCardBackPhoto || attachments.signature),
    status: row.status,
    adminNote: row.admin_note ?? null,
    amountCharged: Number(row.amount_charged || 0),
    submittedFor: row.submitted_for === "other" ? "other" : "self",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    reviewedAt: row.reviewed_at ?? null,
  };
  if (row.applicant_phone !== undefined) mapped.applicantPhone = row.applicant_phone ?? null;
  if (row.submitter_first_name !== undefined) mapped.submittedBy = submitterOf(row);
  if (includeAttachments) {
    mapped.attachments = {
      ghanaCardPhoto: attachments.ghanaCardPhoto ?? null,
      signature: attachments.signature ?? null,
    };
  }
  return mapped;
}

function clampLimit(value: unknown, fallback = 100, max = 500): number {
  const parsed = parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(max, parsed);
}

// ── Customer: submit a certificate application ──────────────────────────────
// POST /api/certificates/applications
export async function createCertificateApplication(req: Request, res: Response) {
  try {
    const userId = getAuthUserId(req);
    if (!userId) return res.status(401).json({ success: false, error: "Authentication required" });
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database is not available" });
    }

    const rl = await checkRateLimitDb(`certificate_apply:${userId}`, 10, 60_000);
    if (!rl.allowed) {
      return res.status(429).json({
        success: false,
        error: "Too many submissions. Please wait a minute and try again.",
      });
    }

    const type = normalizeCertificateType(req.body?.type);
    if (!type) {
      return res.status(400).json({ success: false, error: "type must be 'business' or 'birth'" });
    }

    const form = validateCertificateForm(type, req.body?.formData);
    if (!form.ok) {
      return res.status(400).json({ success: false, error: form.error, fieldErrors: form.fieldErrors });
    }

    const sanitized = sanitizeCertificateAttachments(req.body?.attachments);
    if (!sanitized.ok) {
      return res.status(400).json({
        success: false,
        error: sanitized.error,
        fieldErrors: sanitized.fieldErrors,
      });
    }
    const attachments = sanitized.attachments;

    if (type === "business") {
      const missing: Record<string, string> = {};
      if (!attachments.ghanaCardPhoto) missing.ghanaCardPhoto = "Ghana Card picture is required";
      if (!attachments.signature) missing.signature = "Signature is required";
      if (Object.keys(missing).length > 0) {
        return res.status(400).json({
          success: false,
          error: Object.values(missing)[0],
          fieldErrors: missing,
        });
      }
    }

    const userRow = await query("SELECT id, phone, is_active FROM users WHERE id = $1", [userId]);
    if (userRow.rows.length === 0) {
      return res.status(401).json({ success: false, error: "Account not found" });
    }
    if (userRow.rows[0].is_active === false) {
      return res.status(403).json({ success: false, error: "Your account is frozen. Please contact support." });
    }

    const openApplication = await query(
      `SELECT reference FROM certificate_applications
       WHERE user_id = $1 AND type = $2 AND status IN ('pending','processing','ready')
       ORDER BY created_at DESC LIMIT 1`,
      [userId, type],
    );
    if (openApplication.rows.length > 0) {
      const reference = openApplication.rows[0].reference;
      return res.status(409).json({
        success: false,
        error: `You already have an open ${type} certificate application (${reference}). Wait for it to be completed before submitting another.`,
        data: { reference },
      });
    }

    const formData = form.formData;
    const applicantName = applicantNameFor(type, formData);
    const contactPhone = formData.phone || String(userRow.rows[0].phone || "");
    const contactEmail = formData.email || null;
    const ghanaCard = (type === "business" ? formData.ghanaCard : formData.ghanaCardNumber) || null;
    const label = type === "business" ? "Business certificate" : "Birth certificate";
    const submittedFor = normalizeSubmittedFor(req.body?.submittedFor);

    // Admin-set fee (GHS 0 = free). Charged from the wallet inside a locked
    // transaction so a double-submit can never debit twice.
    const fee = await getDocumentFee(type);

    let inserted: any = null;
    if (fee > 0) {
      for (let attempt = 0; attempt < 5 && !inserted; attempt += 1) {
        const reference = generateCertificateReference(type);
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const locked = await client.query(
            `SELECT wallet_balance, phone FROM users WHERE id = $1 AND is_active = true FOR UPDATE`,
            [userId],
          );
          if (locked.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(401).json({ success: false, error: "Account not found" });
          }
          const balance = Number(locked.rows[0].wallet_balance || 0);
          const phone = contactPhone || String(locked.rows[0].phone || "");

          const openInside = await client.query(
            `SELECT reference FROM certificate_applications
             WHERE user_id = $1 AND type = $2 AND status IN ('pending','processing','ready')
             LIMIT 1`,
            [userId, type],
          );
          if (openInside.rows.length > 0) {
            await client.query("ROLLBACK");
            return res.status(409).json({
              success: false,
              error: `You already have an open ${type} certificate application (${openInside.rows[0].reference}). Wait for it to be completed before submitting another.`,
              data: { reference: openInside.rows[0].reference },
            });
          }

          if (balance < fee) {
            await client.query("ROLLBACK");
            return res.status(400).json({
              success: false,
              error: `Insufficient balance for this ${label.toLowerCase()} application. Fee: GHS ${fee.toFixed(2)}, available: GHS ${balance.toFixed(2)}. Please top up your wallet and try again.`,
            });
          }

          let appRow: any = null;
          try {
            const result = await client.query(
              `INSERT INTO certificate_applications
                 (reference, user_id, type, applicant_name, contact_phone, contact_email, ghana_card, form_data, attachments, status, amount_charged, submitted_for)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',$10,$11)
               RETURNING id, reference, type, status, applicant_name, created_at`,
              [
                reference,
                userId,
                type,
                applicantName,
                phone,
                contactEmail,
                ghanaCard,
                JSON.stringify(formData),
                JSON.stringify(attachments),
                fee,
                submittedFor,
              ],
            );
            appRow = result.rows[0];
          } catch (insertError: any) {
            // 23505 = unique_violation (reference collision) — retry with a new reference
            await client.query("ROLLBACK");
            if (String(insertError?.code) === "23505" && attempt < 4) continue;
            throw insertError;
          }

          await client.query(
            `UPDATE users SET wallet_balance = wallet_balance - $1 WHERE id = $2`,
            [fee, userId],
          );
          await client.query(
            `INSERT INTO wallet_transactions (user_id, type, amount, description, metadata)
             VALUES ($1,'debit',$2,$3,$4)`,
            [
              userId,
              fee,
              `${label} application fee (${reference})`,
              { kind: "certificate_fee", reference, certificate_type: type },
            ],
          );
          await client.query("COMMIT");
          inserted = appRow;
        } catch (innerError) {
          try { await client.query("ROLLBACK"); } catch {}
          throw innerError;
        } finally {
          client.release();
        }
      }
      if (!inserted) {
        return res.status(500).json({
          success: false,
          error: "Could not create a unique application reference. Please try again.",
        });
      }
    } else {
      for (let attempt = 0; attempt < 5 && !inserted; attempt += 1) {
        const reference = generateCertificateReference(type);
        try {
          const result = await query(
            `INSERT INTO certificate_applications
               (reference, user_id, type, applicant_name, contact_phone, contact_email, ghana_card, form_data, attachments, status, submitted_for)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',$10)
             RETURNING id, reference, type, status, applicant_name, created_at`,
            [
              reference,
              userId,
              type,
              applicantName,
              contactPhone,
              contactEmail,
              ghanaCard,
              JSON.stringify(formData),
              JSON.stringify(attachments),
              submittedFor,
            ],
          );
          inserted = result.rows[0];
        } catch (insertError: any) {
          // 23505 = unique_violation (reference collision) — retry with a new reference
          if (String(insertError?.code) === "23505" && attempt < 4) continue;
          throw insertError;
        }
      }
      if (!inserted) {
        return res.status(500).json({
          success: false,
          error: "Could not create a unique application reference. Please try again.",
        });
      }
    }

    return res.status(201).json({
      success: true,
      message:
        fee > 0
          ? `${label} application submitted. Reference ${inserted.reference}. GHS ${fee.toFixed(2)} has been deducted from your wallet.`
          : `${label} application submitted. Reference ${inserted.reference}.`,
      data: {
        id: inserted.id,
        reference: inserted.reference,
        type: inserted.type,
        status: inserted.status,
        applicantName: inserted.applicant_name,
        createdAt: inserted.created_at,
        amountCharged: fee,
      },
    });
  } catch (error: any) {
    console.error("Error creating certificate application:", error);
    return res.status(500).json({ success: false, error: "Failed to submit application" });
  }
}

// ── Customer: my applications + statuses ────────────────────────────────────
// GET /api/certificates/applications/me?type=&limit=
export async function getMyCertificateApplications(req: Request, res: Response) {
  try {
    const userId = getAuthUserId(req);
    if (!userId) return res.status(401).json({ success: false, error: "Authentication required" });
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database is not available" });
    }

    const params: any[] = [userId];
    let typeFilter = "";
    const type = req.query.type ? normalizeCertificateType(req.query.type) : null;
    if (req.query.type && !type) {
      return res.status(400).json({ success: false, error: "Invalid type filter" });
    }
    if (type) {
      params.push(type);
      typeFilter = `AND a.type = $${params.length}`;
    }
    const limit = clampLimit(req.query.limit, 50, 200);
    params.push(limit);

    const result = await query(
      `SELECT ${LIST_COLUMNS}
       FROM certificate_applications a
       WHERE a.user_id = $1 ${typeFilter}
       ORDER BY a.created_at DESC
       LIMIT $${params.length}`,
      params,
    );

    return res.json({
      success: true,
      data: result.rows.map((row: any) => mapApplicationRow(row)),
      count: result.rows.length,
    });
  } catch (error: any) {
    console.error("Error fetching my certificate applications:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch applications" });
  }
}

// ── Admin: list applications ────────────────────────────────────────────────
// GET /api/certificates/admin/applications?type=&status=&search=&limit=
export async function listCertificateApplications(req: Request, res: Response) {
  const admin = await requireAdmin(req);
  if (!admin.ok) return res.status((admin as any).status).json({ success: false, error: (admin as any).error });
  if (!isDatabaseAvailable()) {
    return res.status(503).json({ success: false, error: "Database is not available" });
  }

  try {
    const { type: rawType, status: rawStatus, search } = req.query as Record<string, string>;
    const type = rawType && rawType !== "all" ? normalizeCertificateType(rawType) : null;
    if (rawType && rawType !== "all" && !type) {
      return res.status(400).json({ success: false, error: "Invalid type filter" });
    }
    const status = rawStatus && rawStatus !== "all" ? normalizeCertificateStatus(rawStatus) : null;
    if (rawStatus && rawStatus !== "all" && !status) {
      return res.status(400).json({ success: false, error: "Invalid status filter" });
    }

    const where: string[] = [];
    const params: any[] = [];
    if (type) {
      params.push(type);
      where.push(`a.type = $${params.length}`);
    }
    if (status) {
      params.push(status);
      where.push(`a.status = $${params.length}`);
    }
    const term = String(search || "").trim();
    if (term) {
      params.push(`%${term}%`);
      const idx = params.length;
      where.push(
        `(a.applicant_name ILIKE $${idx} OR a.reference ILIKE $${idx} OR COALESCE(a.contact_phone,'') ILIKE $${idx}
          OR COALESCE(u.phone,'') ILIKE $${idx} OR a.form_data::text ILIKE $${idx})`,
      );
    }
    const limit = clampLimit(req.query.limit, 100, 500);
    params.push(limit);
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

    const result = await query(
      `SELECT ${LIST_COLUMNS}, u.phone AS applicant_phone,
              u.first_name AS submitter_first_name, u.last_name AS submitter_last_name,
              u.phone AS submitter_phone
       FROM certificate_applications a
       LEFT JOIN users u ON u.id = a.user_id
       ${whereSql}
       ORDER BY a.created_at DESC
       LIMIT $${params.length}`,
      params,
    );

    // Counts respect the type filter so the tabs stay meaningful.
    const countParams: any[] = [];
    let countWhere = "";
    if (type) {
      countParams.push(type);
      countWhere = `WHERE type = $1`;
    }
    const countsResult = await query(
      `SELECT COUNT(*)::int AS all,
              COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
              COUNT(*) FILTER (WHERE status = 'processing')::int AS processing,
              COUNT(*) FILTER (WHERE status = 'ready')::int AS ready,
              COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
              COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected
       FROM certificate_applications ${countWhere}`,
      countParams,
    );

    return res.json({
      success: true,
      data: result.rows.map((row: any) => mapApplicationRow(row)),
      count: result.rows.length,
      counts: countsResult.rows[0] || {
        all: 0,
        pending: 0,
        processing: 0,
        ready: 0,
        completed: 0,
        rejected: 0,
      },
    });
  } catch (error: any) {
    console.error("Error listing certificate applications:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch applications" });
  }
}

// ── Admin: full application detail (includes Ghana Card photo + signature) ──
// GET /api/certificates/admin/applications/:id
export async function getCertificateApplicationDetail(req: Request, res: Response) {
  const admin = await requireAdmin(req);
  if (!admin.ok) return res.status((admin as any).status).json({ success: false, error: (admin as any).error });
  if (!isDatabaseAvailable()) {
    return res.status(503).json({ success: false, error: "Database is not available" });
  }

  const { id } = req.params;
  if (!UUID_REGEX.test(String(id || ""))) {
    return res.status(400).json({ success: false, error: "Invalid application id" });
  }

  try {
    const result = await query(
      `SELECT ${LIST_COLUMNS}, u.phone AS applicant_phone,
              u.first_name AS submitter_first_name, u.last_name AS submitter_last_name,
              u.phone AS submitter_phone
       FROM certificate_applications a
       LEFT JOIN users u ON u.id = a.user_id
       WHERE a.id = $1`,
      [id],
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Application not found" });
    }
    return res.json({ success: true, data: mapApplicationRow(result.rows[0], true) });
  } catch (error: any) {
    console.error("Error fetching certificate application detail:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch application" });
  }
}

// ── Admin: update status / note ─────────────────────────────────────────────
// PATCH /api/certificates/admin/applications/:id  { status, adminNote? }
export async function updateCertificateApplication(req: Request, res: Response) {
  const admin = await requireAdmin(req);
  if (!admin.ok) return res.status((admin as any).status).json({ success: false, error: (admin as any).error });
  if (!isDatabaseAvailable()) {
    return res.status(503).json({ success: false, error: "Database is not available" });
  }

  const { id } = req.params;
  if (!UUID_REGEX.test(String(id || ""))) {
    return res.status(400).json({ success: false, error: "Invalid application id" });
  }

  const status = normalizeCertificateStatus(req.body?.status);
  if (!status) {
    return res.status(400).json({
      success: false,
      error: `status must be one of: ${CERTIFICATE_STATUSES.join(", ")}`,
    });
  }

  const rawNote = req.body?.adminNote;
  let adminNote: string | null = null;
  if (rawNote !== undefined && rawNote !== null && String(rawNote).trim()) {
    adminNote = String(rawNote).trim();
    if (adminNote.length > 1000) {
      return res.status(400).json({ success: false, error: "Note is too long (max 1000 characters)" });
    }
  }

  try {
    const result = await query(
      `WITH before AS (SELECT status FROM certificate_applications WHERE id = $4::UUID)
       UPDATE certificate_applications
       SET status = $1::VARCHAR(20),
           admin_note = COALESCE($2::TEXT, admin_note),
           reviewed_by = $3::UUID,
           reviewed_at = CASE WHEN $1::TEXT = 'pending' THEN reviewed_at ELSE CURRENT_TIMESTAMP END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4::UUID
       RETURNING id, user_id, reference, status, admin_note, amount_charged, updated_at, reviewed_at,
                 contact_phone, type, (SELECT status FROM before) AS previous_status`,
      [status, adminNote, admin.adminId, id],
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Application not found" });
    }
    const updated = result.rows[0];

    // Tell the applicant when their application actually moves on.
    if (updated.status !== updated.previous_status && updated.status !== "pending") {
      const text = smsText.applicationUpdate({ kind: `${updated.type} certificate`, reference: updated.reference, status: updated.status });
      if (updated.contact_phone) void smsService.send(updated.contact_phone, "application_update", text);
      else void smsService.sendToUser(updated.user_id, "application_update", text);
    }

    // A rejected application gets its fee back when the applicant paid from
    // a wallet (credit — money stays in the business). Guests paid by card
    // and get NO automatic refund: the admin is told the Paystack reference
    // and decides manually. The amount_charged guard keeps rejects idempotent.
    let refund: RefundOutcome = { ok: true, amount: 0, via: "none" };
    if (status === "rejected" && Number(updated.amount_charged || 0) > 0) {
      refund = await refundRejectedApplication({
        applicationId: id,
        table: "certificate_applications",
        userId: updated.user_id ?? null,
        amountCharged: Number(updated.amount_charged || 0),
        reference: updated.reference,
        kind: "certificate",
      });
    }

    return res.json({
      success: refund.ok,
      message: refundMessage(refund, updated.reference, "certificate"),
      data: {
        id: updated.id,
        reference: updated.reference,
        status: updated.status,
        adminNote: updated.admin_note ?? null,
        updatedAt: updated.updated_at,
        reviewedAt: updated.reviewed_at ?? null,
        refunded: refund.ok ? refund.amount : 0,
      },
    });
  } catch (error: any) {
    console.error("Error updating certificate application:", error);
    return res.status(500).json({ success: false, error: "Failed to update application" });
  }
}
