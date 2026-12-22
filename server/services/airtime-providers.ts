/**
 * Which airtime provider takes new orders.
 *
 * The admin chooses on the airtime dashboard. The choice is stored in
 * `platform_settings.airtime_provider` and copied onto each order when it is
 * created, so switching providers never moves an order that is already open.
 * `AIRTIME_PROVIDER` is only a fallback for a database that has not been
 * migrated yet.
 */
import { isDatabaseAvailable, query } from "../database";

export type AirtimeProviderId = "datasika" | "techlink";

export const AIRTIME_PROVIDER_LABELS: Record<AirtimeProviderId, string> = {
  datasika: "DataSika",
  techlink: "Techlink GH",
};

export function normalizeAirtimeProvider(value: unknown): AirtimeProviderId | null {
  const text = String(value ?? "").trim().toLowerCase();
  if (text === "datasika") return "datasika";
  if (text === "techlink" || text === "techlinkgh" || text === "techlink-gh") return "techlink";
  return null;
}

export function airtimeProviderLabel(value: unknown): string {
  const provider = normalizeAirtimeProvider(value) || "datasika";
  return AIRTIME_PROVIDER_LABELS[provider];
}

/** The provider new airtime orders go to. DataSika unless the admin chose otherwise. */
export async function getAirtimeProvider(): Promise<AirtimeProviderId> {
  try {
    if (!isDatabaseAvailable()) {
      return normalizeAirtimeProvider(process.env.AIRTIME_PROVIDER) || "datasika";
    }
    const result = await query(
      `SELECT airtime_provider FROM platform_settings ORDER BY id LIMIT 1`,
    );
    const saved = normalizeAirtimeProvider(result.rows[0]?.airtime_provider);
    if (saved) return saved;
  } catch {
    // Column may not exist yet, or the database is briefly unavailable.
  }
  return normalizeAirtimeProvider(process.env.AIRTIME_PROVIDER) || "datasika";
}
