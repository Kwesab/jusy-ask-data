import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dbState = vi.hoisted(() => ({
  activeOrders: false,
  failedWatch: false,
  activeAirtime: false,
  orderWorkQueries: 0,
  airtimeWorkQueries: 0,
  providerKeyQueries: 0,
}));

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  query: vi.fn(async (sql: string) => {
    if (sql.includes("AS active") && sql.includes("FROM orders")) {
      dbState.orderWorkQueries += 1;
      return {
        rows: [{ active: dbState.activeOrders, failed_watch: dbState.failedWatch }],
      };
    }
    if (sql.includes("AS active") && sql.includes("FROM airtime_orders")) {
      dbState.airtimeWorkQueries += 1;
      return { rows: [{ active: dbState.activeAirtime }] };
    }
    if (sql.includes("FROM provider_secrets")) {
      dbState.providerKeyQueries += 1;
      return { rows: [] };
    }
    return { rows: [] };
  }),
  pool: {
    connect: async () => ({
      query: vi.fn(async (sql: string) => {
        if (sql.includes("pg_try_advisory_lock")) return { rows: [{ ok: true, locked: true }] };
        return { rows: [] };
      }),
      release: () => { },
    }),
  },
}));

vi.mock("./fulfilment-mode", () => ({
  isAutoSendEnabled: async () => true,
}));

vi.mock("../routes/data-orders", () => ({
  applyProviderStatus: vi.fn(),
  autoSendOrder: vi.fn(),
  recheckFailedOrder: vi.fn(),
  unlockProviderRefundedOrders: vi.fn(async () => 0),
  clearSlowDeliveryFlags: vi.fn(async () => 0),
  reconcileMissingCommissions: vi.fn(async () => ({ checked: 0, credited: [] })),
}));

vi.mock("../routes/customer-requests", () => ({
  processCustomerRequestPayment: vi.fn(),
}));

vi.mock("./order-costs", () => ({
  fillMissingOrderCosts: vi.fn(async () => ({ filled: 0 })),
}));

vi.mock("./airtime-orders", () => ({
  ensureAirtimeOrdersTable: vi.fn(async () => { }),
  markAirtimeForReview: vi.fn(),
}));

vi.mock("./airtime-processor", () => ({
  applyProviderOrder: vi.fn(),
  refreshProviderOrder: vi.fn(),
  sendAirtimeOrder: vi.fn(),
}));

vi.mock("./datasika-api", () => ({
  DataSikaError: class extends Error { },
  getAirtimeStatus: vi.fn(),
}));

describe("idle-aware background pollers", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    dbState.activeOrders = false;
    dbState.failedWatch = false;
    dbState.activeAirtime = false;
    dbState.orderWorkQueries = 0;
    dbState.airtimeWorkQueries = 0;
    dbState.providerKeyQueries = 0;
    delete process.env.PROVIDER_KEYS_REFRESH_MS;
    delete process.env.ORDER_STATUS_POLL;
    delete process.env.AIRTIME_STATUS_POLL;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("order poller goes dormant when idle and wakes on new order", async () => {
    const { startOrderStatusPoller, wakeOrderStatusPoller } = await import("./order-status-poller");
    startOrderStatusPoller();

    // Startup pass runs after 8s and sees no open orders -> stops polling.
    await vi.advanceTimersByTimeAsync(9_000);
    expect(dbState.orderWorkQueries).toBe(1);

    // Advance 30 minutes of complete idle: zero additional DB queries!
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(dbState.orderWorkQueries).toBe(1);

    // A new order arrives and wakes the poller.
    dbState.activeOrders = true;
    wakeOrderStatusPoller(5_000);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(dbState.orderWorkQueries).toBe(2);

    // Order settles on the next cycle -> goes dormant again.
    dbState.activeOrders = false;
    await vi.advanceTimersByTimeAsync(180_000);
    expect(dbState.orderWorkQueries).toBe(3);

    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(dbState.orderWorkQueries).toBe(3);
  });

  it("airtime poller goes dormant when idle and wakes on new airtime", async () => {
    const { startAirtimeStatusPoller, wakeAirtimeStatusPoller } = await import("./airtime-status-poller");
    startAirtimeStatusPoller();

    await vi.advanceTimersByTimeAsync(6_000);
    expect(dbState.airtimeWorkQueries).toBe(1);

    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(dbState.airtimeWorkQueries).toBe(1);

    dbState.activeAirtime = true;
    wakeAirtimeStatusPoller(5_000);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(dbState.airtimeWorkQueries).toBe(2);

    dbState.activeAirtime = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(dbState.airtimeWorkQueries).toBe(3);

    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(dbState.airtimeWorkQueries).toBe(3);
  });

  it("provider keys load once on boot with no idle polling and refresh only when stale", async () => {
    const { startProviderKeyRefresh, refreshProviderKeysIfStale } = await import("./provider-keys");
    startProviderKeyRefresh();
    await vi.advanceTimersByTimeAsync(100);
    expect(dbState.providerKeyQueries).toBe(1);

    // Advance 30 minutes with no traffic: zero idle queries!
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(dbState.providerKeyQueries).toBe(1);

    // Calling refreshProviderKeysIfStale after 30 min triggers one refresh; immediate repeat is skipped.
    await refreshProviderKeysIfStale(15 * 60_000);
    expect(dbState.providerKeyQueries).toBe(2);
    await refreshProviderKeysIfStale(15 * 60_000);
    expect(dbState.providerKeyQueries).toBe(2);
  });
});
