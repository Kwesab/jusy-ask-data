import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  lockFree: true,
  due: [] as { id: string }[],
  stuck: [] as { external_reference: string }[],
  unsent: [] as { id: string }[],
  failedDue: [] as { id: string }[],
  unlocked: 0,
  statusSql: "",
  handOverSql: "",
  unsentSql: "",
}));

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  query: vi.fn(async (sql: string) => {
    if (sql.includes("SELECT external_reference FROM orders")) return { rows: state.stuck };
    if (sql.includes("UPDATE orders")) {
      // The hand-over of old unsent orders (not the refunded-order unlock).
      if (sql.includes("SET status = 'failed'")) state.handOverSql = sql;
      return { rows: [] };
    }
    if (sql.includes("IN ('wallet', 'cash', 'api')")) {
      state.unsentSql = sql;
      return { rows: state.unsent };
    }
    if (sql.includes("failed_reference IS NOT NULL")) return { rows: state.failedDue };
    // Cost filling (order-costs) has nothing to fill in these tests.
    if (sql.includes("provider_cost IS NULL")) return { rows: [] };
    if (sql.includes("FROM orders")) {
      state.statusSql = sql;
      return { rows: state.due };
    }
    return { rows: [] };
  }),
  pool: {
    connect: async () => ({
      query: vi.fn(async (sql: string) => {
        if (sql.includes("pg_try_advisory_lock")) return { rows: [{ ok: state.lockFree }] };
        if (sql.includes("pg_advisory_unlock")) state.unlocked++;
        return { rows: [] };
      }),
      release: () => {},
    }),
  },
}));

import { pollOpenOrders } from "./order-status-poller";

const noRecovery = vi.fn(async () => ({ success: true }));
const noSend = vi.fn(async () => "skipped");

beforeEach(() => {
  state.lockFree = true;
  state.due = [];
  state.stuck = [];
  state.unsent = [];
  state.failedDue = [];
  state.unlocked = 0;
  state.statusSql = "";
  state.unsentSql = "";
  noRecovery.mockClear();
});

describe("pollOpenOrders — provider status", () => {
  it("checks every due order and counts changes", async () => {
    state.due = [{ id: "a" }, { id: "b" }];
    const apply = vi.fn(async (id: string) => ({
      changed: id === "a",
      status: id === "a" ? "completed" : "processing",
      previousStatus: "processing",
    }));
    const summary = await pollOpenOrders(apply, 0, noRecovery, noSend);
    expect(apply).toHaveBeenCalledTimes(2);
    expect(summary).toEqual({ checked: 2, changed: 1, failed: 0, recovered: 0, sent: 0, delivered: 0 });
    expect(state.unlocked).toBe(1);
  });

  it("keeps going when one provider call fails", async () => {
    state.due = [{ id: "a" }, { id: "b" }];
    const apply = vi
      .fn()
      .mockRejectedValueOnce(new Error("provider timeout"))
      .mockResolvedValueOnce({ changed: false, status: "processing", previousStatus: "processing" });
    const summary = await pollOpenOrders(apply, 0, noRecovery, noSend);
    expect(summary).toEqual({ checked: 1, changed: 0, failed: 1, recovered: 0, sent: 0, delivered: 0 });
  });

  it("skips the pass when another checker holds the lock", async () => {
    state.lockFree = false;
    state.due = [{ id: "a" }];
    const apply = vi.fn();
    const summary = await pollOpenOrders(apply, 0, noRecovery, noSend);
    expect(summary.skipped).toBe("locked");
    expect(apply).not.toHaveBeenCalled();
  });

  it("leaves interrupted QR reservations to the recovery sweep", async () => {
    await pollOpenOrders(vi.fn(), 0, noRecovery, noSend);
    // A reserved QR order carries the Paystack reference, not a provider one.
    expect(state.statusSql).toContain("NOT (payment_method = 'paystack'");
    expect(state.statusSql).toContain("CUST_REQ_%");
  });
});

describe("pollOpenOrders — interrupted QR purchases", () => {
  it("finishes stuck paid QR purchases without anyone pressing anything", async () => {
    state.stuck = [{ external_reference: "CUST_REQ_1" }, { external_reference: "CUST_REQ_2" }];
    const recover = vi.fn(async () => ({ success: true, data: { recovered: true } }));
    const summary = await pollOpenOrders(vi.fn(), 0, recover, noSend);
    expect(recover).toHaveBeenCalledWith("CUST_REQ_1");
    expect(recover).toHaveBeenCalledWith("CUST_REQ_2");
    expect(summary.recovered).toBe(2);
  });

  it("one failing recovery doesn't stop the others or the status checks", async () => {
    state.stuck = [{ external_reference: "CUST_REQ_1" }, { external_reference: "CUST_REQ_2" }];
    state.due = [{ id: "a" }];
    const recover = vi
      .fn()
      .mockRejectedValueOnce(new Error("Paystack unreachable"))
      .mockResolvedValueOnce({ success: true });
    const apply = vi.fn(async () => ({ changed: false, status: "processing", previousStatus: "processing" }));
    const summary = await pollOpenOrders(apply, 0, recover, noSend);
    expect(summary.recovered).toBe(1);
    expect(apply).toHaveBeenCalledTimes(1);
  });
});

describe("pollOpenOrders — paid orders never sent", () => {
  it("sends them to the provider without an admin", async () => {
    state.unsent = [{ id: "w1" }, { id: "w2" }];
    const send = vi.fn(async (id: string) => (id === "w1" ? "processing" : "skipped"));
    const summary = await pollOpenOrders(vi.fn(), 0, noRecovery, send);
    expect(send).toHaveBeenCalledWith("w1");
    expect(send).toHaveBeenCalledWith("w2");
    // w2 was already taken by another sender — not counted.
    expect(summary.sent).toBe(1);
  });

  it("a failing send doesn't stop the status checks", async () => {
    state.unsent = [{ id: "w1" }];
    state.due = [{ id: "a" }];
    const send = vi.fn().mockRejectedValueOnce(new Error("provider down"));
    const apply = vi.fn(async () => ({ changed: false, status: "processing", previousStatus: "processing" }));
    const summary = await pollOpenOrders(apply, 0, noRecovery, send);
    expect(summary.sent).toBe(0);
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("never auto-sends old orders that may have been sent by hand", async () => {
    await pollOpenOrders(vi.fn(), 0, noRecovery, noSend);
    // Old unsent orders are handed to the admin as failed, not sent.
    expect(state.handOverSql).toContain("SET status = 'failed'");
    expect(state.handOverSql).toContain("INTERVAL '30 minutes'");
  });

  it("leaves orders held for manual sending or copied by hand alone", async () => {
    await pollOpenOrders(vi.fn(), 0, noRecovery, noSend);
    expect(state.unsentSql).toContain("COALESCE(held_manual, false) = false");
    expect(state.unsentSql).toContain("copied_at IS NULL");
    // The hand-over sweep uses the same filter: a held order must not be
    // marked failed behind the admin's back either.
    expect(state.handOverSql).toContain("COALESCE(held_manual, false) = false");
    expect(state.handOverSql).toContain("copied_at IS NULL");
  });
});

describe("pollOpenOrders — provider-failed orders", () => {
  it("re-checks failed orders and counts the ones delivered after all", async () => {
    state.failedDue = [{ id: "f1" }, { id: "f2" }, { id: "f3" }];
    const recheck = vi.fn(async (id: string) => (id === "f1" ? "delivered" : id === "f2" ? "flagged" : "unchanged"));
    const summary = await pollOpenOrders(vi.fn(), 0, noRecovery, noSend, recheck);
    expect(recheck).toHaveBeenCalledTimes(3);
    expect(summary.delivered).toBe(1);
  });

  it("keeps going when one re-check throws", async () => {
    state.failedDue = [{ id: "f1" }, { id: "f2" }];
    const recheck = vi.fn(async (id: string) => {
      if (id === "f1") throw new Error("AFA Portal down");
      return "delivered";
    });
    const summary = await pollOpenOrders(vi.fn(), 0, noRecovery, noSend, recheck);
    expect(summary.delivered).toBe(1);
  });
});
