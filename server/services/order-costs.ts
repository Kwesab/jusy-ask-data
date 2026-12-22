/**
 * What each data order costs us, and the profit it makes.
 *
 *   profit = what the customer paid (orders.amount)
 *          − what the provider charged us (orders.provider_cost)
 *          − commission paid to agents for the order (wallet_transactions)
 *
 * Where the cost comes from (orders.provider_cost_source):
 *   provider    AFA Portal's own charge on the order ("amount"): exact.
 *   price_list  DataBossHub's bundle price for the plan it used, when placed.
 *   estimate    Older DataBossHub orders: today's bundle price (filled later).
 *
 * Only delivered orders count. A failed order the provider refunded costs
 * nothing and earns nothing; a delivered order we refunded is a loss (cost,
 * no revenue).
 */
import { query, isDatabaseAvailable } from "../database";

export type CostSource = "provider" | "price_list" | "estimate";

/** Save the cost the provider gave when the order was placed (latest placement wins). */
export async function recordOrderCost(orderId: string, purchase: { cost?: number; costSource?: string }): Promise<void> {
  const cost = Number(purchase?.cost);
  if (!Number.isFinite(cost) || cost < 0) return;
  await query(
    `UPDATE orders SET provider_cost = $2, provider_cost_source = $3 WHERE id = $1`,
    [orderId, Math.round(cost * 100) / 100, purchase.costSource || "provider"],
  ).catch((error: any) => console.warn(`⚠️ Could not save the cost of order ${orderId}: ${error?.message || error}`));
}

/**
 * Fill in costs that were never recorded (older orders, or a placement that
 * did not say). AFA Portal orders: its exact charge, looked up order by
 * order (60 requests a minute allowed, so a few per pass). DataBossHub
 * orders: today's bundle price, marked "estimate". Never throws.
 */
export async function fillMissingOrderCosts(opts: { afaLimit?: number; dbhLimit?: number } = {}): Promise<{ filled: number }> {
  if (!isDatabaseAvailable()) return { filled: 0 };
  const { afaLimit = 10, dbhLimit = 25 } = opts;
  let filled = 0;
  try {
    const afa = await query(
      `SELECT id, external_reference FROM orders
       WHERE provider_cost IS NULL AND status IN ('completed', 'processing')
         AND external_provider = 'afaportal' AND external_reference IS NOT NULL
       ORDER BY created_at DESC LIMIT $1`,
      [afaLimit],
    );
    if (afa.rows.length) {
      const { getAfaPortalOrder } = await import("./afa-portal-data");
      for (const row of afa.rows) {
        try {
          const order = (await getAfaPortalOrder(row.external_reference))?.data ?? {};
          const charged = order.refunded === true ? 0 : Number(order.amount);
          if (Number.isFinite(charged) && charged >= 0) {
            await query(
              `UPDATE orders SET provider_cost = $2, provider_cost_source = 'provider' WHERE id = $1 AND provider_cost IS NULL`,
              [row.id, charged],
            );
            filled++;
          }
        } catch {
          // Try again on a later pass.
        }
      }
    }

    const dbh = await query(
      `SELECT id, network, package_size FROM orders
       WHERE provider_cost IS NULL AND status IN ('completed', 'processing')
         AND external_provider = 'databosshub'
       ORDER BY created_at DESC LIMIT $1`,
      [dbhLimit],
    );
    if (dbh.rows.length) {
      const svc = (await import("./databosshub-api")).default;
      for (const row of dbh.rows) {
        try {
          const network = String(row.network || "").toLowerCase();
          // The price list, even for plans DataBossHub marks unavailable today
          // (it is only the backup now, so most MTN plans are switched off).
          const price = await svc.listPriceFor(
            network === "mtn" ? "mtn" : network === "telecel" ? "telecel" : "airteltigo",
            row.package_size,
          );
          if (price !== null) {
            await query(
              `UPDATE orders SET provider_cost = $2, provider_cost_source = 'estimate' WHERE id = $1 AND provider_cost IS NULL`,
              [row.id, price],
            );
            filled++;
          }
        } catch {
          // No matching plan today: leave it unknown.
        }
      }
    }
  } catch (error: any) {
    console.warn("⚠️ Filling order costs failed:", error?.message || error);
  }
  if (filled) console.log(`💰 Filled the cost of ${filled} order(s)`);
  return { filled };
}

// ── The report ───────────────────────────────────────────────────────────────

export interface ProfitRow {
  date: string;
  network: string;
  size: string;
  amount: number;
  is_refunded: boolean;
  provider_cost: number | null;
  provider_cost_source: string | null;
  commission: number;
}

export interface ProfitTotals {
  orders: number;
  revenue: number;
  cost: number;
  commission: number;
  profit: number;
  /** Delivered orders whose cost is still unknown (left out of cost and profit). */
  unknownCost: number;
  estimated: number;
}

const empty = (): ProfitTotals => ({ orders: 0, revenue: 0, cost: 0, commission: 0, profit: 0, unknownCost: 0, estimated: 0 });
const r2 = (n: number) => Math.round(n * 100) / 100;

function add(t: ProfitTotals, row: ProfitRow): void {
  t.orders++;
  const revenue = row.is_refunded ? 0 : row.amount;
  t.revenue += revenue;
  t.commission += row.commission;
  if (row.provider_cost === null) {
    t.unknownCost++;
    return;
  }
  if (row.provider_cost_source === "estimate") t.estimated++;
  t.cost += row.provider_cost;
  t.profit += revenue - row.provider_cost - row.commission;
}

const round = (t: ProfitTotals): ProfitTotals => ({ ...t, revenue: r2(t.revenue), cost: r2(t.cost), commission: r2(t.commission), profit: r2(t.profit) });

/** Totals for the range, and per day, network and bundle. Pure, unit tested. */
export function summarizeProfit(rows: ProfitRow[]) {
  const total = empty();
  const byDay = new Map<string, ProfitTotals>();
  const byNetwork = new Map<string, ProfitTotals>();
  const byBundle = new Map<string, ProfitTotals>();
  for (const row of rows) {
    add(total, row);
    for (const [map, key] of [
      [byDay, row.date],
      [byNetwork, row.network],
      [byBundle, `${row.network} ${row.size}`],
    ] as const) {
      if (!map.has(key)) map.set(key, empty());
      add(map.get(key)!, row);
    }
  }
  const list = (m: Map<string, ProfitTotals>, sort: (a: [string, ProfitTotals], b: [string, ProfitTotals]) => number) =>
    [...m.entries()].sort(sort).map(([key, t]) => ({ key, ...round(t) }));
  return {
    total: round(total),
    byDay: list(byDay, (a, b) => a[0].localeCompare(b[0])),
    byNetwork: list(byNetwork, (a, b) => b[1].profit - a[1].profit),
    byBundle: list(byBundle, (a, b) => b[1].orders - a[1].orders),
  };
}

/**
 * Delivered orders in [start, end) with cost and commission, ready for
 * summarizeProfit. The day is the delivery day (completed_at), not the day
 * the order was placed: a bundle ordered at 22:40 and delivered at 07:44
 * belongs to the day the customer actually got their data - the same day the
 * dashboard and the provider's own report count it. Old completed rows that
 * have no completed_at fall back to created_at.
 */
export async function loadProfitRows(start: string, end: string): Promise<ProfitRow[]> {
  const r = await query(
    `SELECT to_char(COALESCE(o.completed_at, o.created_at), 'YYYY-MM-DD') AS date,
            UPPER(o.network) AS network,
            COALESCE(NULLIF(o.package_size, ''), o.package_name) AS size,
            o.amount, COALESCE(o.is_refunded, false) AS is_refunded,
            o.provider_cost, o.provider_cost_source,
            COALESCE((
              SELECT SUM(wt.amount) FROM wallet_transactions wt
              WHERE wt.order_id = o.id AND wt.type = 'credit'
                AND (wt.transaction_id LIKE 'COMM\\_%'
                     OR wt.description ILIKE '%commission%'
                     OR wt.description ILIKE '%QR sale%'
                     OR wt.description ILIKE '%Referrer agent%'
                     OR COALESCE(wt.metadata->>'kind', '') ILIKE '%commission%')
            ), 0) AS commission
     FROM orders o
     WHERE o.status = 'completed'
       AND COALESCE(o.completed_at, o.created_at) >= $1
       AND COALESCE(o.completed_at, o.created_at) < $2`,
    [start, end],
  );
  return r.rows.map((x: any) => ({
    date: x.date,
    network: x.network || "?",
    size: x.size || "?",
    amount: Number(x.amount) || 0,
    is_refunded: x.is_refunded === true,
    provider_cost: x.provider_cost === null || x.provider_cost === undefined ? null : Number(x.provider_cost),
    provider_cost_source: x.provider_cost_source ?? null,
    commission: Number(x.commission) || 0,
  }));
}
