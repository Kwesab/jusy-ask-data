import { query } from "../database";

/**
 * Admin-set MTN AFA registration prices (GHS), stored on `platform_settings`.
 * Customers and guests pay `customer`; agents and sub-agents pay `agent`.
 *
 * A missing or non-positive value falls back to the old fixed prices, so a
 * settings read failure never makes registration free.
 */

export interface AfaPrices {
  customer: number;
  agent: number;
}

export const DEFAULT_AFA_PRICES: AfaPrices = { customer: 20, agent: 15 };

function toPrice(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export async function getAfaPrices(): Promise<AfaPrices> {
  try {
    const result = await query(
      `SELECT afa_customer_price, afa_agent_price FROM platform_settings ORDER BY id LIMIT 1`,
    );
    const row = result.rows?.[0];
    if (!row) return DEFAULT_AFA_PRICES;
    return {
      customer: toPrice(row.afa_customer_price, DEFAULT_AFA_PRICES.customer),
      agent: toPrice(row.afa_agent_price, DEFAULT_AFA_PRICES.agent),
    };
  } catch {
    return DEFAULT_AFA_PRICES;
  }
}

export async function getAfaPriceForRole(role: string | null | undefined): Promise<number> {
  const prices = await getAfaPrices();
  const normalized = String(role || "").toLowerCase();
  return normalized === "agent" || normalized === "sub-agent" ? prices.agent : prices.customer;
}
