import { query } from "../database";

/**
 * Admin-set document fees (GHS) for birth certificates, business
 * certificates and passports. Stored on `platform_settings`, charged from
 * the customer's wallet on submit, refunded if the admin rejects.
 *
 * Missing table/columns (migration not run yet) means "free" — never block
 * a submission on a settings read failure.
 */

export interface DocumentFees {
  birth: number;
  business: number;
  passport: number;
}

export type DocumentKind = "birth" | "business" | "passport";

const FREE: DocumentFees = { birth: 0, business: 0, passport: 0 };

function toFee(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export async function getDocumentFees(): Promise<DocumentFees> {
  try {
    const result = await query(
      `SELECT birth_certificate_fee, business_certificate_fee, passport_fee
       FROM platform_settings ORDER BY id LIMIT 1`,
    );
    if (!result.rows || result.rows.length === 0) return FREE;
    const row = result.rows[0];
    return {
      birth: toFee(row.birth_certificate_fee),
      business: toFee(row.business_certificate_fee),
      passport: toFee(row.passport_fee),
    };
  } catch {
    return FREE;
  }
}

export async function getDocumentFee(kind: DocumentKind): Promise<number> {
  return (await getDocumentFees())[kind];
}

/**
 * What a guest (no account, pays by card) is charged. The admin can set a
 * separate guest fee; 0 or unset means guests pay the normal fee.
 */
export async function getGuestDocumentFee(kind: DocumentKind): Promise<number> {
  try {
    const result = await query(
      `SELECT birth_certificate_guest_fee, business_certificate_guest_fee, passport_guest_fee
       FROM platform_settings ORDER BY id LIMIT 1`,
    );
    const row = result.rows?.[0];
    const guest = toFee(
      kind === "birth"
        ? row?.birth_certificate_guest_fee
        : kind === "business"
          ? row?.business_certificate_guest_fee
          : row?.passport_guest_fee,
    );
    if (guest > 0) return guest;
  } catch {
    // Columns not there yet: fall back to the normal fee.
  }
  return getDocumentFee(kind);
}
