/**
 * Dry-run audit of delivered orders that never earned a commission.
 *
 * Commission is normally credited the moment an order completes. It is skipped
 * silently when the sale price is at or below the bundle's base price, when the
 * package has since been deleted, or when the referrer has no active price.
 * This report explains every skipped order and says whether money is actually
 * owed, without touching a single balance.
 */
import { query, isDatabaseAvailable } from "../database";

export type CommissionGapReason =
  | "owes_commission"
  | "price_below_base"
  | "missing_package"
  | "no_agent_price"
  | "needs_review"
  | "by_design";

export interface CommissionGapRow {
  orderId: string;
  reference: string | null;
  phone: string | null;
  packageName: string | null;
  amount: number;
  basePrice: number | null;
  basePriceAtPurchase: number | null;
  buyerName: string | null;
  buyerRole: string | null;
  hasReferrer: boolean;
  paymentMethod: string | null;
  completedAt: string | null;
  reason: CommissionGapReason;
  /** What the platform would owe if this order were settled today. */
  owed: number;
  note: string;
}

export interface BelowBasePrice {
  agentId: string;
  agentName: string;
  packageId: string;
  packageName: string;
  basePrice: number;
  agentPrice: number;
  gap: number;
}

export interface CommissionAudit {
  checked: number;
  owes: number;
  owed: number;
  rows: CommissionGapRow[];
  counts: Record<CommissionGapReason, number>;
  belowBasePrices: BelowBasePrice[];
  startingPrices: {
    ordersMissingPackage: number;
    ordersMissingSnapshot: number;
  };
}

interface RawRow {
  id: string;
  external_reference: string | null;
  phone_number: string | null;
  package_name: string | null;
  package_id: string | null;
  amount: string | number;
  payment_method: string | null;
  completed_at: string | null;
  buyer_name: string | null;
  buyer_role: string | null;
  referrer_id: string | null;
  base_price_at_purchase: string | number | null;
  base_price: string | number | null;
  sub_agent_price: string | number | null;
}

const money = (n: number) => Math.round(n * 100) / 100;
const amountOf = (v: string | number | null): number | null =>
  v === null || v === undefined || v === "" ? null : Number(v);

/** Classify one order. Pure, so the rules can be tested without a database. */
export function classifyCommissionGap(row: RawRow): Omit<CommissionGapRow, "orderId" | "reference" | "phone" | "packageName" | "completedAt"> {
  const amount = Number(row.amount || 0);
  const baseAtPurchase = amountOf(row.base_price_at_purchase);
  const currentBase = amountOf(row.base_price);
  const base = baseAtPurchase ?? currentBase;
  const role = String(row.buyer_role || "");
  const hasReferrer = Boolean(row.referrer_id);
  const isLinkSale = row.payment_method === "paystack" || row.payment_method === "cash";
  const subAgentPrice = amountOf(row.sub_agent_price);

  const baseRow = {
    amount,
    basePrice: currentBase,
    basePriceAtPurchase: baseAtPurchase,
    buyerName: row.buyer_name,
    buyerRole: role || null,
    hasReferrer,
    paymentMethod: row.payment_method,
    owed: 0,
  };

  if (base === null || base <= 0) {
    return { ...baseRow, reason: "missing_package", note: "The package or its base price no longer exists, so the profit cannot be worked out." };
  }

  let owed = 0;
  let reason: CommissionGapReason = "by_design";
  let note = "";

  if (role === "agent" && (!isLinkSale || amount <= base)) {
    if (isLinkSale && amount < base) {
      return { ...baseRow, reason: "price_below_base", note: `Guest price GHS ${money(amount)} is below the base price GHS ${money(base)}.` };
    }
    return { ...baseRow, reason: "by_design", note: "Agent bought at base price. No commission is due on a direct purchase." };
  }

  if (role === "sub-agent" && hasReferrer) {
    const cost = amountAtSale(row, base);
    if (isLinkSale) {
      const sub = subAgentPrice;
      if (sub === null || sub <= base) {
        return {
          ...baseRow,
          reason: "no_agent_price",
          note: `The referrer has no sub-agent price above the base price (GHS ${money(base)}). The agent must set one.`,
        };
      }
      const linkOwner = amount - sub;
      const referrer = sub - base;
      owed = Math.max(0, linkOwner) + Math.max(0, referrer);
      reason = owed > 0 ? "owes_commission" : "price_below_base";
      note = `QR sale split: link owner GHS ${money(linkOwner)}, referrer GHS ${money(referrer)}.`;
    } else if (amount > cost) {
      owed = amount - cost;
      reason = "owes_commission";
      note = `Bought at GHS ${money(amount)} against a base of GHS ${money(cost)}.`;
    } else if (baseAtPurchase === null) {
      reason = "needs_review";
      note = "No price was recorded when this order was placed, so it cannot be settled automatically.";
    } else {
      return {
        ...baseRow,
        reason: "price_below_base",
        note: `Sub-agent price GHS ${money(amount)} was at or below the GHS ${money(cost)} base price when the order was placed.`,
      };
    }
  } else if (role === "customer" && hasReferrer) {
    if (amount > base) {
      owed = amount - base;
      reason = "owes_commission";
      note = `Customer paid GHS ${money(amount)} against a base of GHS ${money(base)}.`;
    } else {
      reason = "price_below_base";
      note = `Customer paid GHS ${money(amount)}, at or below the GHS ${money(base)} base price.`;
    }
  } else if (role === "agent" && isLinkSale) {
    owed = amount - base;
    reason = owed > 0 ? "owes_commission" : "price_below_base";
    note = `Guest price GHS ${money(amount)} against a base of GHS ${money(base)}.`;
  } else {
    note = role === "customer" ? "Customer has no referrer agent, so no commission is due." : "No commission rule applies to this buyer.";
  }

  if (reason === "owes_commission" && baseAtPurchase === null) {
    reason = "needs_review";
    note = `${note} No purchase-time base price was recorded, so this needs a human check.`;
  }

  return { ...baseRow, reason, owed: money(owed), note };
}

function amountAtSale(row: RawRow, fallbackBase: number): number {
  const snapshot = amountOf(row.base_price_at_purchase);
  return snapshot !== null && snapshot > 0 ? snapshot : fallbackBase;
}

/** Every delivered, unrefunded order with no commission credit, plus price rows that undercut base. */
export async function auditCommissions(days = 90, limit = 300): Promise<CommissionAudit> {
  const empty: CommissionAudit = {
    checked: 0,
    owes: 0,
    owed: 0,
    rows: [],
    counts: { owes_commission: 0, price_below_base: 0, missing_package: 0, no_agent_price: 0, needs_review: 0, by_design: 0 },
    belowBasePrices: [],
    startingPrices: { ordersMissingPackage: 0, ordersMissingSnapshot: 0 },
  };
  if (!isDatabaseAvailable()) return empty;

  const [gaps, below] = await Promise.all([
    query(
      `SELECT o.id, o.external_reference, o.phone_number, o.package_name, o.package_id,
              o.amount, o.payment_method, o.completed_at,
              o.base_price_at_purchase, dp.base_price,
              NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '') AS buyer_name,
              u.role AS buyer_role, u.referrer_id,
              app.sub_agent_price
       FROM orders o
       JOIN users u ON u.id = o.user_id
       LEFT JOIN data_packages dp ON dp.id = o.package_id
       LEFT JOIN agent_package_prices app
         ON app.agent_id = u.referrer_id AND app.package_id = o.package_id AND app.is_active = true
       WHERE o.status = 'completed'
         AND NOT COALESCE(o.is_refunded, false)
         AND o.completed_at >= NOW() - ($1 || ' days')::interval
         AND NOT EXISTS (
           SELECT 1 FROM wallet_transactions wt
           WHERE wt.order_id = o.id AND wt.type = 'credit'
             AND (wt.description ILIKE '%commission%'
                  OR wt.description ILIKE '%QR sale%'
                  OR wt.description ILIKE '%Referrer agent%'
                  OR COALESCE(wt.metadata->>'kind','') ILIKE '%commission%')
         )
       ORDER BY o.completed_at DESC
       LIMIT $2`,
      [String(days), limit],
    ),
    query(
      `SELECT app.agent_id, app.package_id,
              NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '') AS agent_name,
              dp.name AS package_name, dp.base_price,
              COALESCE(app.sub_agent_price, app.price) AS agent_price
       FROM agent_package_prices app
       JOIN users u ON u.id = app.agent_id
       JOIN data_packages dp ON dp.id = app.package_id
       WHERE app.is_active = true
         AND dp.is_active = true
         AND COALESCE(app.sub_agent_price, app.price) <= dp.base_price
       ORDER BY (dp.base_price - COALESCE(app.sub_agent_price, app.price)) DESC, agent_name
       LIMIT 200`,
    ),
  ]);

  const rows: CommissionGapRow[] = gaps.rows.map((raw: RawRow) => {
    const c = classifyCommissionGap(raw);
    return {
      ...c,
      orderId: raw.id,
      reference: raw.external_reference,
      phone: raw.phone_number,
      packageName: raw.package_name,
      completedAt: raw.completed_at,
    };
  });

  const counts = { ...empty.counts };
  for (const row of rows) counts[row.reason]++;
  const owedRows = rows.filter((r) => r.reason === "owes_commission");
  const belowBasePrices: BelowBasePrice[] = below.rows.map((r: any) => {
    const basePrice = Number(r.base_price || 0);
    const agentPrice = Number(r.agent_price || 0);
    return {
      agentId: r.agent_id,
      agentName: r.agent_name || "Agent",
      packageId: r.package_id,
      packageName: r.package_name || "Bundle",
      basePrice,
      agentPrice,
      gap: money(basePrice - agentPrice),
    };
  });

  return {
    checked: rows.length,
    owes: owedRows.length,
    owed: money(owedRows.reduce((sum, r) => sum + r.owed, 0)),
    rows,
    counts,
    belowBasePrices,
    startingPrices: {
      ordersMissingPackage: gaps.rows.filter((r: RawRow) => !r.package_id || amountOf(r.base_price) === null).length,
      ordersMissingSnapshot: gaps.rows.filter((r: RawRow) => amountOf(r.base_price_at_purchase) === null).length,
    },
  };
}
