import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  state: {} as any,
  ledger: [] as any[],
  settledAt: null as string | null,
  queries: [] as string[],
  failCredit: false,
}));

vi.mock("../database", () => {
  const handler = async (text: string, params?: any[]) => {
    h.queries.push(text);
    if (text === "BEGIN" || text === "COMMIT" || text === "ROLLBACK") return { rows: [] };
    if (text.includes("pg_advisory_xact_lock")) return { rows: [] };
    if (text.includes("SELECT status, is_refunded FROM orders")) {
      return { rows: [{ status: h.state.status ?? "completed", is_refunded: false }] };
    }
    if (text.includes("SELECT commission_settled_at FROM orders")) {
      return { rows: [{ commission_settled_at: h.settledAt }] };
    }
    if (text.includes("UPDATE orders SET commission_settled_at")) {
      if (!h.settledAt) h.settledAt = new Date().toISOString();
      return { rows: [] };
    }
    if (text.includes("FROM pending_commissions")) return { rows: h.state.held ?? [] };
    if (text.includes("LEFT JOIN data_packages")) return { rows: h.state.order ? [h.state.order] : [] };
    if (text.includes("SELECT role, referrer_id FROM users")) {
      return { rows: h.state.buyer ? [h.state.buyer] : [] };
    }
    if (text.includes("FROM agent_package_prices")) {
      return { rows: h.state.referrerPrice ? [h.state.referrerPrice] : [] };
    }
    if (text.includes("FROM wallet_transactions") && text.includes("order_id")) {
      const id = params?.[0];
      return { rows: h.ledger.filter((r) => r.order_id === id) };
    }
    if (text.includes("UPDATE users SET commission_balance")) {
      if (h.failCredit) throw new Error("connection reset");
      return { rows: [{ id: params?.[1] }] };
    }
    if (text.includes("INSERT INTO wallet_transactions")) {
      if (h.failCredit) throw new Error("connection reset");
      h.ledger.push({ order_id: params?.[3], amount: params?.[1] });
      return { rows: [{ id: "w1" }] };
    }
    return { rows: [] };
  };

  return {
    isDatabaseAvailable: () => true,
    query: vi.fn(handler),
    pool: { connect: async () => ({ query: vi.fn(handler), release: () => {} }) },
  };
});

import { processCommissionForCompletedOrder, reconcileMissingCommissions } from "./data-orders";

beforeEach(() => {
  h.ledger.length = 0;
  h.settledAt = null;
  h.queries.length = 0;
  h.failCredit = false;
  h.state = {
    status: "completed",
    held: [],
    order: {
      user_id: "buyer1",
      package_id: "p1",
      amount: "10",
      package_name: "MTN 1GB",
      phone_number: "0241000000",
      payment_method: null,
      base_price_at_purchase: "10",
      sub_agent_price_at_purchase: null,
      base_price: "10",
    },
    buyer: { role: "agent", referrer_id: null },
    referrerPrice: { sub_agent_price: "9" },
  };
});

describe("commission settlement", () => {
  it("settles an agent buying at cost, with no ledger entry", async () => {
    await processCommissionForCompletedOrder("o1");
    expect(h.ledger).toHaveLength(0);
    expect(h.settledAt).not.toBeNull();
  });

  it("settles a sub-agent order priced at or below cost instead of retrying forever", async () => {
    h.state.buyer = { role: "sub-agent", referrer_id: "ref1" };
    h.state.order.amount = "8.75";
    h.state.order.base_price = "8.80";
    h.state.order.base_price_at_purchase = "8.80";
    h.state.order.sub_agent_price_at_purchase = "8.75";

    await processCommissionForCompletedOrder("o2");

    expect(h.ledger).toHaveLength(0);
    expect(h.settledAt).not.toBeNull();
  });

  it("does not settle when crediting fails, so the replay retries it", async () => {
    h.state.buyer = { role: "sub-agent", referrer_id: "ref1" };
    h.state.order.amount = "10";
    h.state.order.base_price = "8";
    h.state.order.base_price_at_purchase = "8";
    h.state.order.sub_agent_price_at_purchase = "9";
    h.failCredit = true;

    await processCommissionForCompletedOrder("o3");

    expect(h.ledger).toHaveLength(0);
    expect(h.settledAt).toBeNull();
  });

  it("replays only unsettled orders with a possible referrer", async () => {
    h.state.order = null;
    await reconcileMissingCommissions(7, 50);

    const candidateSql = h.queries.find(
      (q) => q.includes("FROM orders o") && q.includes("NOT EXISTS"),
    );
    expect(candidateSql).toContain("commission_settled_at IS NULL");
    expect(candidateSql).toContain("u.role IN ('sub-agent', 'customer')");
  });
});
