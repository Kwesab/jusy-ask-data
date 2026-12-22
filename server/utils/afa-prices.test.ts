import { describe, expect, it, vi, beforeEach } from "vitest";

let row: any = null;
let fail = false;
vi.mock("../database", () => ({
  query: vi.fn(async () => {
    if (fail) throw new Error("column does not exist");
    return { rows: row ? [row] : [] };
  }),
}));

import { getAfaPriceForRole, getAfaPrices } from "./afa-prices";

beforeEach(() => {
  row = null;
  fail = false;
});

describe("admin-set AFA prices", () => {
  it("charges customers the customer price and agents/sub-agents the agent price", async () => {
    row = { afa_customer_price: "25.00", afa_agent_price: "18.50" };
    expect(await getAfaPriceForRole("customer")).toBe(25);
    expect(await getAfaPriceForRole(null)).toBe(25);
    expect(await getAfaPriceForRole("agent")).toBe(18.5);
    expect(await getAfaPriceForRole("Sub-Agent")).toBe(18.5);
  });

  it("never makes registration free: missing, zero or unreadable prices fall back to 20 / 15", async () => {
    row = { afa_customer_price: "0", afa_agent_price: null };
    expect(await getAfaPrices()).toEqual({ customer: 20, agent: 15 });
    fail = true;
    expect(await getAfaPrices()).toEqual({ customer: 20, agent: 15 });
  });
});
