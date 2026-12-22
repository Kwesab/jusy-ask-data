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
 * Passport application intake.
 *
 * Mirrors the certificate flow: the customer submits the paper-form data
 * online (stored in `form_data` JSONB plus the three proof photos in
 * `attachments` JSONB), pays the admin-set fee from their wallet, and the
 * application moves pending → processing → ready → completed
 * (or rejected with a note — the fee is refunded on reject).
 */

export const PASSPORT_STATUSES = [
  "pending",
  "processing",
  "ready",
  "completed",
  "rejected",
] as const;
export type PassportStatus = (typeof PASSPORT_STATUSES)[number];

const GHANA_CARD_REGEX = /^GHA-\d{9}-\d$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;
const IMAGE_DATA_URL_REGEX = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=\s]+$/;
const MAX_TEXT_FIELD = 300;
/** ~1.8 MB of binary per image, base64-encoded. */
const MAX_ATTACHMENT_CHARS = 2_500_000;

const GENDER_OPTIONS = ["Male", "Female"];
const MARITAL_OPTIONS = ["Single", "Married", "Divorced", "Widowed"];
const LIVING_OPTIONS = ["Alive", "Deceased"];

const FIELD_LABELS: Record<string, string> = {
  surname: "Surname",
  firstName: "First name",
  middleName: "Middle name",
  gender: "Gender",
  dateOfBirth: "Date of birth",
  birthTown: "City/town of birth",
  nationality: "Nationality",
  height: "Height",
  maritalStatus: "Marital status",
  profession: "Profession",
  residenceCity: "City of residence",
  suburb: "Suburb",
  streetName: "Street name",
  houseNo: "House number",
  postalBox: "P.O. box",
  phone: "Phone number",
  email: "Email",
  schoolName: "School's name",
  yearAttended: "Year attended",
  yearCompleted: "Year completed",
  schoolTown: "Town of school",
  fatherName: "Father's name",
  fatherHometown: "Father's hometown",
  fatherStatus: "Father (alive or deceased)",
  fatherPhone: "Father's phone number",
  motherName: "Mother's name",
  motherHometown: "Mother's hometown",
  motherStatus: "Mother (alive or deceased)",
  motherPhone: "Mother's phone number",
  grandName: "Grandparent's name",
  grandHometown: "Grandparent's hometown",
  grandStatus: "Grandparent (alive or deceased)",
  grandPhone: "Grandparent's phone number",
  guarantor1Name: "First guarantor's name",
  guarantor1Occupation: "First guarantor's occupation",
  guarantor1Phone: "First guarantor's phone number",
  guarantor2Name: "Second guarantor's name",
  guarantor2Occupation: "Second guarantor's occupation",
  guarantor2Phone: "Second guarantor's phone number",
  witnessName: "Witness's full name",
  witnessOccupation: "Witness's occupation",
  witnessPosition: "Witness's position",
  witnessBusinessAddress: "Witness's business address",
  witnessBusinessPhone: "Witness's business telephone number",
  witnessResidentialAddress: "Witness's residential address",
  witnessResidentialPhone: "Witness's residential telephone number",
};

function fieldLabel(key: string): string {
  return FIELD_LABELS[key] || key;
}

export function normalizePassportStatus(value: unknown): PassportStatus | null {
  const s = String(value ?? "").trim().toLowerCase();
  return (PASSPORT_STATUSES as readonly string[]).includes(s) ? (s as PassportStatus) : null;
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

function normalizeChoice(value: string, options: string[]): string | null {
  const s = value.trim().toLowerCase();
  if (s === "m" || s === "male") return "Male";
  if (s === "f" || s === "female") return "Female";
  for (const option of options) {
    if (option.toLowerCase() === s) return option;
  }
  return null;
}

function normalizeLiving(value: string): string | null {
  const s = value.trim().toLowerCase();
  if (["alive", "living", "live", "yes"].includes(s)) return "Alive";
  if (["deceased", "dead", "death", "late", "no"].includes(s)) return "Deceased";
  return null;
}

export interface PassportValidationResult {
  ok: boolean;
  error?: string;
  fieldErrors: Record<string, string>;
  formData: Record<string, string>;
}

const REQUIRED_FIELDS = [
  "surname",
  "firstName",
  "gender",
  "dateOfBirth",
  "birthTown",
  "nationality",
  "profession",
  "residenceCity",
  "phone",
  "schoolName",
  "yearAttended",
  "yearCompleted",
  "schoolTown",
  "fatherName",
  "fatherStatus",
  "motherName",
  "motherStatus",
  "guarantor1Name",
  "guarantor1Phone",
  "guarantor2Name",
  "guarantor2Phone",
  "witnessName",
  "witnessOccupation",
  "witnessBusinessAddress",
  "witnessBusinessPhone",
  "witnessResidentialAddress",
] as const;

/** Validates + cleans a passport form payload. Pure — unit tested. */
export function validatePassportForm(raw: unknown): PassportValidationResult {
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

  for (const key of Object.keys(FIELD_LABELS)) {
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

  for (const key of REQUIRED_FIELDS) {
    if (!formData[key]) fieldErrors[key] = `${fieldLabel(key)} is required`;
  }

  if (formData.dateOfBirth && !isValidPastDate(formData.dateOfBirth)) {
    fieldErrors.dateOfBirth = "Enter a valid date of birth (YYYY-MM-DD, not in the future)";
  }

  if (formData.gender) {
    const gender = normalizeChoice(formData.gender, GENDER_OPTIONS);
    if (!gender || !GENDER_OPTIONS.includes(gender)) {
      fieldErrors.gender = "Gender must be Male or Female";
    } else {
      formData.gender = gender;
    }
  }

  if (formData.maritalStatus) {
    const marital = normalizeChoice(formData.maritalStatus, MARITAL_OPTIONS);
    if (!marital) {
      fieldErrors.maritalStatus = "Marital status must be Single, Married, Divorced or Widowed";
    } else {
      formData.maritalStatus = marital;
    }
  }

  for (const key of ["fatherStatus", "motherStatus", "grandStatus"] as const) {
    if (formData[key]) {
      const living = normalizeLiving(formData[key]);
      if (!living) {
        fieldErrors[key] = `${fieldLabel(key)} must be Alive or Deceased`;
      } else {
        formData[key] = living;
      }
    }
  }

  // Phone numbers: applicant + guarantors required, parents required when
  // alive, grandparent always optional (paper forms often leave a dash).
  const phoneFields: { key: string; required: boolean }[] = [
    { key: "phone", required: true },
    { key: "fatherPhone", required: formData.fatherStatus === "Alive" },
    { key: "motherPhone", required: formData.motherStatus === "Alive" },
    { key: "grandPhone", required: false },
    { key: "guarantor1Phone", required: true },
    { key: "guarantor2Phone", required: true },
    { key: "witnessBusinessPhone", required: true },
    { key: "witnessResidentialPhone", required: false },
  ];
  for (const { key, required } of phoneFields) {
    const raw = formData[key] ? String(formData[key]).trim().toLowerCase() : "";
    if (raw && ["-", "—", "–", "n/a", "na", "none", "nil"].includes(raw)) {
      formData[key] = "";
    }
    if (!formData[key]) {
      if (required) fieldErrors[key] = `${fieldLabel(key)} is required`;
      continue;
    }
    const local = toLocalPhone(formData[key]);
    if (!local) {
      fieldErrors[key] = "Enter a valid 10-digit Ghana phone number";
    } else {
      formData[key] = local;
    }
  }

  if (
    formData.guarantor1Phone &&
    formData.guarantor2Phone &&
    !fieldErrors.guarantor1Phone &&
    !fieldErrors.guarantor2Phone &&
    formData.guarantor1Phone === formData.guarantor2Phone
  ) {
    fieldErrors.guarantor2Phone = "The two guarantors must have different phone numbers";
  }

  const currentYear = new Date().getFullYear();
  const yearAttended = formData.yearAttended ? Number(formData.yearAttended) : NaN;
  const yearCompleted = formData.yearCompleted ? Number(formData.yearCompleted) : NaN;
  if (formData.yearAttended && !/^\d{4}$/.test(formData.yearAttended)) {
    fieldErrors.yearAttended = "Year attended must be a 4-digit year";
  } else if (formData.yearAttended && (yearAttended < 1900 || yearAttended > currentYear)) {
    fieldErrors.yearAttended = `Year attended must be between 1900 and ${currentYear}`;
  }
  if (formData.yearCompleted && !/^\d{4}$/.test(formData.yearCompleted)) {
    fieldErrors.yearCompleted = "Year completed must be a 4-digit year";
  } else if (formData.yearCompleted && (yearCompleted < 1900 || yearCompleted > currentYear)) {
    fieldErrors.yearCompleted = `Year completed must be between 1900 and ${currentYear}`;
  }
  if (
    !fieldErrors.yearAttended &&
    !fieldErrors.yearCompleted &&
    formData.yearAttended &&
    formData.yearCompleted &&
    yearCompleted < yearAttended
  ) {
    fieldErrors.yearCompleted = "Year completed cannot be before year attended";
  }

  if (formData.email && !EMAIL_REGEX.test(formData.email)) {
    fieldErrors.email = "Enter a valid email address";
  }

  const firstError = Object.keys(fieldErrors)[0];
  return {
    ok: firstError === undefined,
    error: firstError ? fieldErrors[firstError] : undefined,
    fieldErrors,
    formData,
  };
}

export interface PassportAttachmentResult {
  ok: boolean;
  error?: string;
  fieldErrors: Record<string, string>;
  attachments: {
    passportPhoto?: string;
    ghanaCardPhoto?: string;
    ghanaCardBackPhoto?: string;
    birthCertificatePhoto?: string;
    professionProofPhoto?: string;
  };
}

/** All three proofs are required for a first-time application; the applicant's
 *  own passport photo is optional. Pure — unit tested. */
export function sanitizePassportAttachments(raw: unknown): PassportAttachmentResult {
  const fieldErrors: Record<string, string> = {};
  const attachments: PassportAttachmentResult["attachments"] = {};
  const specs = [
    { key: "ghanaCardPhoto", label: "Ghana Card picture" },
    { key: "birthCertificatePhoto", label: "Birth certificate picture" },
    { key: "professionProofPhoto", label: "Proof of profession" },
  ] as const;

  if (raw !== undefined && raw !== null && (typeof raw !== "object" || Array.isArray(raw))) {
    return {
      ok: false,
      error: "attachments must be an object",
      fieldErrors: { attachments: "Invalid attachments" },
      attachments,
    };
  }

  const source = (raw ?? {}) as Record<string, unknown>;
  const keep = (key: string, label: string, value: unknown): string | null => {
    if (value === undefined || value === null || value === "") return null;
    if (typeof value !== "string") {
      fieldErrors[key] = `${label} must be an image`;
      return null;
    }
    if (value.length > MAX_ATTACHMENT_CHARS) {
      fieldErrors[key] = `${label} is too large (max ~1.8MB)`;
      return null;
    }
    if (!IMAGE_DATA_URL_REGEX.test(value)) {
      fieldErrors[key] = `${label} must be a PNG, JPG or WEBP image`;
      return null;
    }
    return value;
  };

  // Optional: the applicant's passport-size photo. Skipping it is fine — the
  // office can take one on capture day.
  const passportPhoto = keep("passportPhoto", "Passport photo", source.passportPhoto);
  if (passportPhoto) attachments.passportPhoto = passportPhoto;

  // Back of the Ghana Card. The form asks for it; the server accepts older
  // forms without it so a page loaded before this change still submits.
  const ghanaCardBackPhoto = keep("ghanaCardBackPhoto", "Back of the Ghana Card", source.ghanaCardBackPhoto);
  if (ghanaCardBackPhoto) attachments.ghanaCardBackPhoto = ghanaCardBackPhoto;

  for (const { key, label } of specs) {
    const value = keep(key, label, source[key]);
    if (value) attachments[key] = value;
    else if (!source[key]) fieldErrors[key] = `${label} is required`;
  }

  const firstError = Object.keys(fieldErrors)[0];
  return {
    ok: firstError === undefined,
    error: firstError ? fieldErrors[firstError] : undefined,
    fieldErrors,
    attachments,
  };
}

/** e.g. PPT-20260929-4F2A */
export function generatePassportReference(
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
  return `PPT-${y}${m}${d}-${suffix}`;
}

export function applicantNameFor(formData: Record<string, any>): string {
  return [formData.firstName, formData.middleName, formData.surname]
    .map((v) => String(v || "").trim())
    .filter(Boolean)
    .join(" ");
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

const LIST_COLUMNS = `a.id, a.reference, a.user_id, a.applicant_name, a.contact_phone,
       a.contact_email, a.ghana_card, a.form_data, a.attachments, a.status, a.admin_note,
       a.amount_charged, a.submitted_for, a.created_at, a.updated_at, a.reviewed_at`;

function mapPassportRow(row: any, includeAttachments = false) {
  const attachments = row.attachments && typeof row.attachments === "object" ? row.attachments : {};
  const mapped: Record<string, any> = {
    id: row.id,
    reference: row.reference,
    userId: row.user_id ?? null,
    applicantName: row.applicant_name,
    contactPhone: row.contact_phone ?? null,
    contactEmail: row.contact_email ?? null,
    ghanaCard: row.ghana_card ?? null,
    formData: row.form_data && typeof row.form_data === "object" ? row.form_data : {},
    hasAttachments: Boolean(
      attachments.ghanaCardPhoto || attachments.birthCertificatePhoto || attachments.professionProofPhoto,
    ),
    status: row.status,
    adminNote: row.admin_note ?? null,
    amountCharged: Number(row.amount_charged || 0),
    submittedFor: row.submitted_for === "other" ? "other" : "self",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    reviewedAt: row.reviewed_at ?? null,
  };
  if (row.applicant_phone !== undefined) mapped.applicantPhone = row.applicant_phone ?? null;
  if (row.submitter_first_name !== undefined || row.submitter_phone !== undefined) {
    const name = [row.submitter_first_name, row.submitter_last_name]
      .map((v) => String(v || "").trim())
      .filter(Boolean)
      .join(" ");
    mapped.submittedBy = { name: name || null, phone: row.submitter_phone ?? row.applicant_phone ?? null };
  }
  if (includeAttachments) {
    mapped.attachments = {
      passportPhoto: attachments.passportPhoto ?? null,
      ghanaCardPhoto: attachments.ghanaCardPhoto ?? null,
      ghanaCardBackPhoto: attachments.ghanaCardBackPhoto ?? null,
      birthCertificatePhoto: attachments.birthCertificatePhoto ?? null,
      professionProofPhoto: attachments.professionProofPhoto ?? null,
    };
  }
  return mapped;
}

function clampLimit(value: unknown, fallback = 100, max = 500): number {
  const parsed = parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(max, parsed);
}

// ── Customer: submit a passport application ─────────────────────────────────
// POST /api/passports/applications
export async function createPassportApplication(req: Request, res: Response) {
  try {
    const userId = getAuthUserId(req);
    if (!userId) return res.status(401).json({ success: false, error: "Authentication required" });
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database is not available" });
    }

    const rl = await checkRateLimitDb(`passport_apply:${userId}`, 10, 60_000);
    if (!rl.allowed) {
      return res.status(429).json({
        success: false,
        error: "Too many submissions. Please wait a minute and try again.",
      });
    }

    const form = validatePassportForm(req.body?.formData);
    if (!form.ok) {
      return res.status(400).json({ success: false, error: form.error, fieldErrors: form.fieldErrors });
    }

    const sanitized = sanitizePassportAttachments(req.body?.attachments);
    if (!sanitized.ok) {
      return res.status(400).json({
        success: false,
        error: sanitized.error,
        fieldErrors: sanitized.fieldErrors,
      });
    }
    const attachments = sanitized.attachments;

    const userRow = await query("SELECT id, phone, is_active FROM users WHERE id = $1", [userId]);
    if (userRow.rows.length === 0) {
      return res.status(401).json({ success: false, error: "Account not found" });
    }
    if (userRow.rows[0].is_active === false) {
      return res.status(403).json({ success: false, error: "Your account is frozen. Please contact support." });
    }

    const openApplication = await query(
      `SELECT reference FROM passport_applications
       WHERE user_id = $1 AND status IN ('pending','processing','ready')
       ORDER BY created_at DESC LIMIT 1`,
      [userId],
    );
    if (openApplication.rows.length > 0) {
      const reference = openApplication.rows[0].reference;
      return res.status(409).json({
        success: false,
        error: `You already have an open passport application (${reference}). Wait for it to be completed before submitting another.`,
        data: { reference },
      });
    }

    const formData = form.formData;
    const applicantName = applicantNameFor(formData);
    const contactPhone = formData.phone || String(userRow.rows[0].phone || "");
    const contactEmail = formData.email || null;
    const ghanaCard = (formData as any).ghanaCard || null;
    const submittedFor = normalizeSubmittedFor(req.body?.submittedFor);

    // Admin-set fee (GHS 0 = free). Locked transaction so a double-submit
    // can never debit twice.
    const fee = await getDocumentFee("passport");

    let inserted: any = null;
    if (fee > 0) {
      for (let attempt = 0; attempt < 5 && !inserted; attempt += 1) {
        const reference = generatePassportReference();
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
            `SELECT reference FROM passport_applications
             WHERE user_id = $1 AND status IN ('pending','processing','ready')
             LIMIT 1`,
            [userId],
          );
          if (openInside.rows.length > 0) {
            await client.query("ROLLBACK");
            return res.status(409).json({
              success: false,
              error: `You already have an open passport application (${openInside.rows[0].reference}). Wait for it to be completed before submitting another.`,
              data: { reference: openInside.rows[0].reference },
            });
          }

          if (balance < fee) {
            await client.query("ROLLBACK");
            return res.status(400).json({
              success: false,
              error: `Insufficient balance for this passport application. Fee: GHS ${fee.toFixed(2)}, available: GHS ${balance.toFixed(2)}. Please top up your wallet and try again.`,
            });
          }

          let appRow: any = null;
          try {
            const result = await client.query(
              `INSERT INTO passport_applications
                 (reference, user_id, applicant_name, contact_phone, contact_email, ghana_card, form_data, attachments, status, amount_charged, submitted_for)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9,$10)
               RETURNING id, reference, status, applicant_name, created_at`,
              [
                reference,
                userId,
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
            [userId, fee, `Passport application fee (${reference})`, { kind: "passport_fee", reference }],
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
        const reference = generatePassportReference();
        try {
          const result = await query(
            `INSERT INTO passport_applications
               (reference, user_id, applicant_name, contact_phone, contact_email, ghana_card, form_data, attachments, status, submitted_for)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9)
             RETURNING id, reference, status, applicant_name, created_at`,
            [
              reference,
              userId,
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
          ? `Passport application submitted. Reference ${inserted.reference}. GHS ${fee.toFixed(2)} has been deducted from your wallet.`
          : `Passport application submitted. Reference ${inserted.reference}.`,
      data: {
        id: inserted.id,
        reference: inserted.reference,
        status: inserted.status,
        applicantName: inserted.applicant_name,
        createdAt: inserted.created_at,
        amountCharged: fee,
      },
    });
  } catch (error: any) {
    console.error("Error creating passport application:", error);
    return res.status(500).json({ success: false, error: "Failed to submit application" });
  }
}

// ── Customer: my applications + statuses ────────────────────────────────────
// GET /api/passports/applications/me?limit=
export async function getMyPassportApplications(req: Request, res: Response) {
  try {
    const userId = getAuthUserId(req);
    if (!userId) return res.status(401).json({ success: false, error: "Authentication required" });
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database is not available" });
    }

    const limit = clampLimit(req.query.limit, 50, 200);
    const result = await query(
      `SELECT ${LIST_COLUMNS}
       FROM passport_applications a
       WHERE a.user_id = $1
       ORDER BY a.created_at DESC
       LIMIT $2`,
      [userId, limit],
    );

    return res.json({
      success: true,
      data: result.rows.map((row: any) => mapPassportRow(row)),
      count: result.rows.length,
    });
  } catch (error: any) {
    console.error("Error fetching my passport applications:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch applications" });
  }
}

// ── Admin: list applications ────────────────────────────────────────────────
// GET /api/passports/admin/applications?status=&search=&limit=
export async function listPassportApplications(req: Request, res: Response) {
  const admin = await requireAdmin(req);
  if (!admin.ok) return res.status((admin as any).status).json({ success: false, error: (admin as any).error });
  if (!isDatabaseAvailable()) {
    return res.status(503).json({ success: false, error: "Database is not available" });
  }

  try {
    const { status: rawStatus, search } = req.query as Record<string, string>;
    const status = rawStatus && rawStatus !== "all" ? normalizePassportStatus(rawStatus) : null;
    if (rawStatus && rawStatus !== "all" && !status) {
      return res.status(400).json({ success: false, error: "Invalid status filter" });
    }

    const where: string[] = [];
    const params: any[] = [];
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
       FROM passport_applications a
       LEFT JOIN users u ON u.id = a.user_id
       ${whereSql}
       ORDER BY a.created_at DESC
       LIMIT $${params.length}`,
      params,
    );

    const countsResult = await query(
      `SELECT COUNT(*)::int AS all,
              COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
              COUNT(*) FILTER (WHERE status = 'processing')::int AS processing,
              COUNT(*) FILTER (WHERE status = 'ready')::int AS ready,
              COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
              COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected
       FROM passport_applications`,
    );

    return res.json({
      success: true,
      data: result.rows.map((row: any) => mapPassportRow(row)),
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
    console.error("Error listing passport applications:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch applications" });
  }
}

// ── Admin: full application detail (includes proof photos) ──────────────────
// GET /api/passports/admin/applications/:id
export async function getPassportApplicationDetail(req: Request, res: Response) {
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
       FROM passport_applications a
       LEFT JOIN users u ON u.id = a.user_id
       WHERE a.id = $1`,
      [id],
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Application not found" });
    }
    return res.json({ success: true, data: mapPassportRow(result.rows[0], true) });
  } catch (error: any) {
    console.error("Error fetching passport application detail:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch application" });
  }
}

// ── Admin: update status / note ─────────────────────────────────────────────
// PATCH /api/passports/admin/applications/:id  { status, adminNote? }
export async function updatePassportApplication(req: Request, res: Response) {
  const admin = await requireAdmin(req);
  if (!admin.ok) return res.status((admin as any).status).json({ success: false, error: (admin as any).error });
  if (!isDatabaseAvailable()) {
    return res.status(503).json({ success: false, error: "Database is not available" });
  }

  const { id } = req.params;
  if (!UUID_REGEX.test(String(id || ""))) {
    return res.status(400).json({ success: false, error: "Invalid application id" });
  }

  const status = normalizePassportStatus(req.body?.status);
  if (!status) {
    return res.status(400).json({
      success: false,
      error: `status must be one of: ${PASSPORT_STATUSES.join(", ")}`,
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
      `WITH before AS (SELECT status FROM passport_applications WHERE id = $4::UUID)
       UPDATE passport_applications
       SET status = $1::VARCHAR(20),
           admin_note = COALESCE($2::TEXT, admin_note),
           reviewed_by = $3::UUID,
           reviewed_at = CASE WHEN $1::TEXT = 'pending' THEN reviewed_at ELSE CURRENT_TIMESTAMP END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4::UUID
       RETURNING id, user_id, reference, status, admin_note, amount_charged, updated_at, reviewed_at,
                 contact_phone, (SELECT status FROM before) AS previous_status`,
      [status, adminNote, admin.adminId, id],
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Application not found" });
    }
    const updated = result.rows[0];

    // Tell the applicant when their application actually moves on.
    if (updated.status !== updated.previous_status && updated.status !== "pending") {
      const text = smsText.applicationUpdate({ kind: "passport", reference: updated.reference, status: updated.status });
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
        table: "passport_applications",
        userId: updated.user_id ?? null,
        amountCharged: Number(updated.amount_charged || 0),
        reference: updated.reference,
        kind: "passport",
      });
    }

    return res.json({
      success: refund.ok,
      message: refundMessage(refund, updated.reference, "passport"),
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
    console.error("Error updating passport application:", error);
    return res.status(500).json({ success: false, error: "Failed to update application" });
  }
}
