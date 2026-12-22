/**
 * Our wallet balances at the airtime providers, for Admin > Airtime.
 *
 * DataSika has a wallet endpoint, so its balance is read live. Techlink has no
 * documented balance endpoint, but it returns our new balance with each order,
 * so we keep the last one it reported (and when) in platform_settings.
 */
import { query } from "../database";
import { getWallet } from "./datasika-api";

export interface ProviderWalletBalance {
  id: "datasika" | "techlink";
  label: string;
  balance: number | null;
  /** When the balance was read. For Techlink: the time of its last order answer. */
  asOf: string | null;
  live: boolean;
  note: string | null;
}

/** Save the balance Techlink reported. Never throws: a top-up must not fail over this. */
export async function recordTechlinkBalance(balance: number | null | undefined): Promise<void> {
  if (typeof balance !== "number" || !Number.isFinite(balance)) return;
  try {
    await query(
      `UPDATE platform_settings
          SET techlink_balance = $1, techlink_balance_at = CURRENT_TIMESTAMP
        WHERE id = (SELECT id FROM platform_settings ORDER BY id LIMIT 1)`,
      [Math.round(balance * 100) / 100],
    );
  } catch (error: any) {
    console.warn("Could not save the Techlink balance:", error?.message || error);
  }
}

export async function getAirtimeWalletBalances(): Promise<ProviderWalletBalance[]> {
  const [datasika, techlink] = await Promise.all([
    getWallet()
      .then((w): ProviderWalletBalance => ({
        id: "datasika",
        label: "DataSika",
        balance: w.balance,
        asOf: new Date().toISOString(),
        live: true,
        note: null,
      }))
      .catch((): ProviderWalletBalance => ({
        id: "datasika",
        label: "DataSika",
        balance: null,
        asOf: null,
        live: true,
        note: "Could not reach DataSika",
      })),
    query(`SELECT techlink_balance, techlink_balance_at FROM platform_settings ORDER BY id LIMIT 1`)
      .then((r): ProviderWalletBalance => {
        const row = r.rows[0] || {};
        const has = row.techlink_balance !== null && row.techlink_balance !== undefined;
        return {
          id: "techlink",
          label: "Techlink GH",
          balance: has ? Number(row.techlink_balance) : null,
          asOf: row.techlink_balance_at ? new Date(row.techlink_balance_at).toISOString() : null,
          live: false,
          note: has ? null : "Shows after the next Techlink top-up",
        };
      })
      .catch((): ProviderWalletBalance => ({
        id: "techlink",
        label: "Techlink GH",
        balance: null,
        asOf: null,
        live: false,
        note: "Shows after the next Techlink top-up",
      })),
  ]);
  return [datasika, techlink];
}
