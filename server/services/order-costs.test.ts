import { describe, expect, it, vi, beforeEach } from "vitest";

const { mockQuery } = vi.hoisted(() => ({
  mockQuery: vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [] as unknown[] })),
}));
vi.mock("../database", () => ({ query: mockQuery, isDatabaseAvailable: () => true }));

import { loadProfitRows, recordOrderCost, summarizeProfit, type ProfitRow } from "./order-costs";

const row = (over: Partial<ProfitRow>): ProfitRow => ({
  date: "2026-11-24",
  network: "MTN",
  size: "1GB",
  amount: 4.5,
  is_refunded: false,
  provider_cost: 3.95,
  provider_cost_source: "provider",
  commission: 0,
  ...over,
});

beforeEach(() => mockQuery.mockClear());

describe("summarizeProfit", () => {
  it("profit = what the customer paid − provider cost − commission", () => {
    const s = summarizeProfit([row({}), row({ amount: 9, provider_cost: 7.9, commission: 0.5, size: "2GB" })]);
    expect(s.total).toMatchObject({ orders: 2, revenue: 13.5, cost: 11.85, commission: 0.5, profit: 1.15 });
  });

  it("leaves orders with no cost out of cost and profit, and counts them", () => {
    const s = summarizeProfit([row({}), row({ provider_cost: null, provider_cost_source: null })]);
    expect(s.total).toMatchObject({ orders: 2, revenue: 9, cost: 3.95, profit: 0.55, unknownCost: 1 });
  });

  it("counts a delivered order we refunded as a loss", () => {
    const s = summarizeProfit([row({ is_refunded: true })]);
    expect(s.total).toMatchObject({ revenue: 0, cost: 3.95, profit: -3.95 });
  });

  it("groups by day, network and bundle, and flags estimates", () => {
    const s = summarizeProfit([
      row({ date: "2026-11-23" }),
      row({ date: "2026-11-24", network: "TELECEL", size: "5GB", amount: 20, provider_cost: 18, provider_cost_source: "estimate" }),
    ]);
    expect(s.byDay.map((d) => d.key)).toEqual(["2026-11-23", "2026-11-24"]);
    expect(s.byNetwork.map((d) => d.key)).toEqual(["TELECEL", "MTN"]);
    expect(s.byBundle.map((d) => d.key)).toContain("TELECEL 5GB");
    expect(s.total.estimated).toBe(1);
  });
});

describe("recordOrderCost", () => {
  it("saves the provider's cost on the order", async () => {
    await recordOrderCost("o1", { cost: 3.954, costSource: "provider" });
    expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining("SET provider_cost = $2"), ["o1", 3.95, "provider"]);
  });

  it("does nothing when the provider gave no cost", async () => {
    await recordOrderCost("o1", {});
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe("loadProfitRows", () => {
  it("counts a bundle on the day it was delivered, not the day it was ordered", async () => {
    await loadProfitRows("2026-12-02T00:00:00.000Z", "2026-12-03T00:00:00.000Z");

    const [sql, params] = mockQuery.mock.calls[0];
    // Old completed rows without a delivery time still fall back to created_at.
    expect(sql).toContain("to_char(COALESCE(o.completed_at, o.created_at), 'YYYY-MM-DD') AS date");
    expect(sql).toContain("COALESCE(o.completed_at, o.created_at) >= $1");
    expect(sql).toContain("COALESCE(o.completed_at, o.created_at) < $2");
    expect(sql).not.toContain("o.created_at >= $1");
    expect(params).toEqual(["2026-12-02T00:00:00.000Z", "2026-12-03T00:00:00.000Z"]);
  });
});
