/**
 * Airtime fees, set on Admin > Airtime.
 *
 *   Your fee       what the customer pays on top of the face value
 *                  (airtime_fee_percent / airtime_fee_flat)
 *   Techlink's fee what Techlink adds to our wallet debit
 *                  (techlink_fee_percent / techlink_fee_flat)
 *
 * Each value saved on the admin page wins. A value left empty (NULL) falls
 * back to the Render variable (AIRTIME_FEE_* / TECHLINK_FEE_*), so nothing
 * changes until an admin saves one. Every fee and profit figure (the price a
 * customer is charged, the price shown before buying, the admin profit
 * numbers) reads from here, so they always agree.
 */
import { query, isDatabaseAvailable } from "../database";

export type FeeKey = "airtimeFeePercent" | "airtimeFeeFlat" | "techlinkFeePercent" | "techlinkFeeFlat";
export type FeeSource = "admin" | "environment" | "none";

const FIELDS: { key: FeeKey; column: string; env: string; max: number }[] = [
  { key: "airtimeFeePercent", column: "airtime_fee_percent", env: "AIRTIME_FEE_PERCENT", max: 50 },
  { key: "airtimeFeeFlat", column: "airtime_fee_flat", env: "AIRTIME_FEE_FLAT", max: 100 },
  { key: "techlinkFeePercent", column: "techlink_fee_percent", env: "TECHLINK_FEE_PERCENT", max: 50 },
  { key: "techlinkFeeFlat", column: "techlink_fee_flat", env: "TECHLINK_FEE_FLAT", max: 100 },
];

export type AirtimeFeeSettings = Record<FeeKey, number> & { source: Record<FeeKey, FeeSource> };

const nonNegative = (v: unknown) => Math.max(0, Number(v) || 0);

/** Saved value, else the Render variable, else 0. Pure, unit tested. */
export function resolveFeeSettings(row: Record<string, unknown> | undefined, env: Record<string, string | undefined> = process.env): AirtimeFeeSettings {
  const out: any = { source: {} };
  for (const f of FIELDS) {
    const saved = row?.[f.column];
    if (saved !== null && saved !== undefined && saved !== "") {
      out[f.key] = nonNegative(saved);
      out.source[f.key] = "admin";
    } else if (env[f.env] !== undefined && env[f.env] !== "") {
      out[f.key] = nonNegative(env[f.env]);
      out.source[f.key] = "environment";
    } else {
      out[f.key] = 0;
      out.source[f.key] = "none";
    }
  }
  return out;
}

/** The current fees. A failed read falls back to the Render variables. */
export async function getAirtimeFeeSettings(): Promise<AirtimeFeeSettings> {
  if (!isDatabaseAvailable()) return resolveFeeSettings(undefined);
  try {
    const r = await query(
      `SELECT ${FIELDS.map((f) => f.column).join(", ")} FROM platform_settings ORDER BY id LIMIT 1`,
    );
    return resolveFeeSettings(r.rows[0]);
  } catch {
    return resolveFeeSettings(undefined);
  }
}

/** The fees in the shape airtimeFeeFor / providerFeeFor / airtimeProfitFor read. */
export function feeEnv(s: AirtimeFeeSettings): Record<string, string> {
  return Object.fromEntries(FIELDS.map((f) => [f.env, String(s[f.key])]));
}

/**
 * Check what the admin typed. A number sets the fee; an empty value (null or
 * "") clears it so the Render variable applies again; a missing key is left
 * as it is. Pure, unit tested.
 */
export function validateFeeInput(raw: unknown):
  | { ok: true; values: Partial<Record<FeeKey, number | null>> }
  | { ok: false; error: string } {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const values: Partial<Record<FeeKey, number | null>> = {};
  for (const f of FIELDS) {
    if (!(f.key in source)) continue;
    const v = source[f.key];
    if (v === null || v === "") {
      values[f.key] = null;
      continue;
    }
    const n = Number(v);
    const label = f.key.endsWith("Percent") ? "percent" : "flat fee (GHS)";
    if (!Number.isFinite(n) || n < 0) return { ok: false, error: `Each ${label} must be 0 or more.` };
    if (n > f.max) return { ok: false, error: `That ${label} looks too high (max ${f.max}).` };
    values[f.key] = Math.round(n * 1000) / 1000;
  }
  if (Object.keys(values).length === 0) return { ok: false, error: "Nothing to save." };
  return { ok: true, values };
}

export async function saveAirtimeFeeSettings(values: Partial<Record<FeeKey, number | null>>): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const f of FIELDS) {
    if (!(f.key in values)) continue;
    params.push(values[f.key]);
    sets.push(`${f.column} = $${params.length}`);
  }
  const updated = await query(
    `UPDATE platform_settings SET ${sets.join(", ")}, updated_at = CURRENT_TIMESTAMP
     WHERE id = (SELECT id FROM platform_settings ORDER BY id LIMIT 1)
     RETURNING id`,
    params,
  );
  // A brand-new database may not have the settings row yet.
  if (updated.rows.length === 0) {
    const cols = FIELDS.filter((f) => f.key in values).map((f) => f.column);
    await query(
      `INSERT INTO platform_settings (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
      params,
    );
  }
}
