import { describe, expect, it, vi, beforeEach } from "vitest";

let orderStatus = "processing";
let held: any[] = [];
const ledger: any[] = [];
const balances: Record<string, number> = {};

async function fakeQuery(text: string, params?: any[]) {
  if (text === "BEGIN" || text === "COMMIT" || text === "ROLLBACK") return { rows: [] };
  if (text.includes("SELECT status, is_refunded FROM orders")) {
    return { rows: [{ status: orderStatus, is_refunded: false }] };
  }
  if (text.includes("FROM pending_commissions")) return { rows: held };
  if (text.includes("DELETE FROM pending_commissions")) {
    held = [];
    return { rows: [] };
  }
  if (text.includes("INSERT INTO wallet_transactions")) {
    if (ledger.some((row) => row.transactionId === params?.[3])) return { rows: [] };
    ledger.push({ userId: params?.[0], amount: params?.[1], transactionId: params?.[3] });
    return { rows: [{ id: "w1" }] };
  }
  if (text.includes("UPDATE users SET commission_balance")) {
    balances[params?.[1]] = (balances[params?.[1]] ?? 0) + Number(params?.[0]);
    return { rows: [] };
  }
  // Commission already credited check and anything else: nothing found.
  return { rows: [] };
}

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  query: vi.fn(fakeQuery),
  pool: { connect: async () => ({ query: vi.fn(fakeQuery), release: () => {} }) },
}));

import { processCommissionForCompletedOrder } from "../routes/data-orders";

beforeEach(() => {
  orderStatus = "processing";
  held = [
    {
      order_id: "o1",
      user_id: "agent1",
      amount: "2.50",
      description: "Commission (QR sale): MTN 1GB for 0241000000 - Agent profit",
      transaction_id: "COMM_o1_LINKOWNER",
    },
  ];
  ledger.length = 0;
  for (const key of Object.keys(balances)) delete balances[key];
});

describe("commission only after the data goes through", () => {
  it("pays nothing while the order is not delivered", async () => {
    for (const status of ["pending", "processing", "failed"]) {
      orderStatus = status;
      await processCommissionForCompletedOrder("o1");
    }
    expect(ledger).toHaveLength(0);
    expect(balances.agent1).toBeUndefined();
  });

  it("pays the held commission once, when the order completes", async () => {
    orderStatus = "completed";
    await processCommissionForCompletedOrder("o1");
    await processCommissionForCompletedOrder("o1");
    expect(ledger).toEqual([{ userId: "agent1", amount: 2.5, transactionId: "COMM_o1_LINKOWNER" }]);
    expect(balances.agent1).toBe(2.5);
  });
});
