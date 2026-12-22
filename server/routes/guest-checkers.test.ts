import { describe, expect, it, vi, beforeEach } from "vitest";

// ── Hoisted mocks ──────────────────────────────────────────────────────────
const { mockQuery, mockPoolQuery, mockRelease, mockConnect, mockInitPaystack, mockVerifyPaystack } =
  vi.hoisted(() => ({
    mockQuery: vi.fn(),
    mockPoolQuery: vi.fn(),
    mockRelease: vi.fn(),
    mockConnect: vi.fn(),
    mockInitPaystack: vi.fn(),
    mockVerifyPaystack: vi.fn(),
  }));

process.env.JWT_SECRET = "test-secret";

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  query: mockQuery,
  pool: { connect: mockConnect },
}));

vi.mock("../services/paystack", () => ({
  initializeTransaction: mockInitPaystack,
  verifyTransaction: mockVerifyPaystack,
}));

vi.mock("../utils/rate-limiter", () => ({
  checkRateLimitDb: async () => ({ allowed: true, retryAfterMs: 0 }),
}));

// ── In-memory fixture ──────────────────────────────────────────────────────
type Pin = { id: string; serial: string; pin: string; type: string; status: string; sold_to_user_id: string | null };
type Order = {
  reference: string; type: string; quantity: number; phone_number: string; email: string;
  amount: string; status: string; pins: any[] | null;
};

let pins: Pin[] = [];
let orders: Order[] = [];
let sales: any[] = [];
let bulkTiers: { min: number; price: number }[] = [];

let productPrice = 18;
let productActive = true;
let paystackCharge = 18;

// Plain `query` (pool helper) — used by the post-rollback stock-out flag and
// the Paystack-init failure flags.
mockQuery.mockImplementation(async (text: string, params?: any[]) => {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.startsWith("UPDATE guest_checker_orders SET status = 'failed'")) {
    const o = orders.find((x) => x.reference === params?.[0]);
    if (o && o.status === "pending") o.status = "failed";
    return { rows: [], rowCount: 1 };
  }
  return { rows: [], rowCount: 0 };
});

function makeClient() {
  const txState = { open: false };
  const client = {
    async query(text: string, params?: any[]) {
      const t = text.replace(/\s+/g, " ").trim();

      if (t.startsWith("BEGIN") || t.startsWith("COMMIT") || t.startsWith("ROLLBACK")) {
        txState.open = t.startsWith("BEGIN");
        return { rows: [], rowCount: 0 };
      }
      if (t.includes("pg_advisory_xact_lock")) return { rows: [] };

      // Product lookup (FOR UPDATE) — type-aware, like the real table.
      if (t.includes("FROM checker_products") && t.includes("FOR UPDATE")) {
        const type = params?.[0];
        if (type !== "WASSCE") return { rows: [] };
        return {
          rows: [
            {
              type: "WASSCE",
              name: "WASSCE Result Checker",
              price: productPrice,
              is_active: productActive,
            },
          ],
        };
      }
      // Bulk tier lookup (new: checker_bulk_offers). Default: no tiers.
      if (t.includes("FROM checker_bulk_offers")) {
        return { rows: bulkTiers.map((x) => ({ min_quantity: x.min, unit_price: x.price })) };
      }
      // Stock count
      if (t.includes("COUNT(*)::int AS available") && t.includes("checker_pins")) {
        const avail = pins.filter((p) => p.type === params?.[0] && p.status === "available");
        return { rows: [{ available: avail.length }] };
      }
      // Insert guest order
      if (t.startsWith("INSERT INTO guest_checker_orders")) {
        orders.push({
          reference: params![0], type: params![1], quantity: params![2], phone_number: params![3],
          email: params![4], amount: params![5], status: "pending", pins: null,
        });
        return { rows: [], rowCount: 1 };
      }
      // Lock order by reference
      if (t.includes("FROM guest_checker_orders WHERE reference = $1 FOR UPDATE")) {
        const o = orders.find((x) => x.reference === params?.[0]);
        return { rows: o ? [o] : [] };
      }
      // Read order (plain)
      if (t.includes("FROM guest_checker_orders WHERE reference = $1") && !t.includes("FOR UPDATE")) {
        const o = orders.find((x) => x.reference === params?.[0]);
        return { rows: o ? [o] : [] };
      }
      // Draw pins
      if (t.includes("FROM checker_pins") && t.includes("FOR UPDATE SKIP LOCKED")) {
        const type = params?.[0];
        const limit = params?.[1];
        const avail = pins.filter((p) => p.type === type && p.status === "available").slice(0, limit);
        return { rows: avail };
      }
      // Mark pin sold (params: price, pinId)
      if (t.startsWith("UPDATE checker_pins") && t.includes("status = 'sold'")) {
        const p = pins.find((x) => x.id === params?.[1]);
        if (!p || p.status !== "available") return { rows: [], rowCount: 0 };
        p.status = "sold";
        p.sold_to_user_id = null;
        return { rows: [], rowCount: 1 };
      }
      // Insert sale
      if (t.startsWith("INSERT INTO checker_sales")) {
        sales.push({ pin_id: params![1], type: params![2], serial: params![3], user_id: null });
        return { rows: [], rowCount: 1 };
      }
      // Complete guest order
      if (t.startsWith("UPDATE guest_checker_orders SET status = 'completed'")) {
        const o = orders.find((x) => x.reference === params?.[0]);
        if (o) { o.status = "completed"; o.pins = JSON.parse(params![1]); }
        return { rows: [], rowCount: 1 };
      }
      // Fail guest order
      if (t.startsWith("UPDATE guest_checker_orders SET status = 'failed'")) {
        const o = orders.find((x) => x.reference === params?.[0]);
        if (o && o.status === "pending") o.status = "failed";
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release: mockRelease,
  };
  return client;
}

mockConnect.mockImplementation(async () => makeClient());

function mockReq(body: any, ip = "1.2.3.4") {
  return { headers: {}, body, ip } as any;
}
function mockRes() {
  const res: any = { statusCode: 200 };
  res.status = (code: number) => { res.statusCode = code; return res; };
  res.json = (b: any) => { res.body = b; return res; };
  return res;
}

function seedPins(count: number, type = "WASSCE") {
  pins = Array.from({ length: count }, (_, i) => ({
    id: `pin-${i + 1}`, serial: `S${1000 + i}`, pin: `P${9000 + i}`, type, status: "available", sold_to_user_id: null,
  }));
}

describe("guest checker checkout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    orders = [];
    sales = [];
    pins = [];
    bulkTiers = [];
    productPrice = 18;
    productActive = true;
    mockConnect.mockImplementation(async () => makeClient());
    // Default checkout stub: echo the reference the handler generated.
    mockInitPaystack.mockImplementation(
      async (_email: any, _amount: any, reference: string) => ({
        status: true,
        data: { authorization_url: "https://pay.test/checkout", reference },
      }),
    );
  });

  it("prices from the database, ignoring any client-side amount", async () => {
    seedPins(5);
    productPrice = 18;
    mockInitPaystack.mockResolvedValueOnce({ status: true, data: { authorization_url: "https://pay.test/x", reference: "GCK_1" } });

    const { initializeGuestCheckerOrder } = await import("./checkers");
    const res = mockRes();
    await initializeGuestCheckerOrder(
      mockReq({ type: "WASSCE", quantity: 2, phoneNumber: "0241234567", email: "a@b.com", amount: 0.01 }),
      res,
    );

    expect(res.body.success).toBe(true);
    expect(res.body.data.amount).toBe(36); // 18 × 2, server-side
    expect(mockInitPaystack).toHaveBeenCalledWith("a@b.com", 36, expect.any(String), expect.any(String), expect.any(Object));
  });

  it("applies an admin bulk tier when the quantity reaches it", async () => {
    seedPins(50);
    productPrice = 18;
    bulkTiers = [{ min: 10, price: 15 }]; // 10+ → GHS 15 each

    const { initializeGuestCheckerOrder } = await import("./checkers");
    const res = mockRes();
    await initializeGuestCheckerOrder(
      mockReq({ type: "WASSCE", quantity: 25, phoneNumber: "0241234567", email: "a@b.com" }),
      res,
    );

    expect(res.body.success).toBe(true);
    expect(res.body.data.amount).toBe(375); // 25 × 15, tier price
    expect(res.body.data.unitPrice).toBe(15);
    expect(res.body.data.appliedTier).toBe(10);
    // The buyer pays the tier price, not 25 × 18.
    expect(mockInitPaystack).toHaveBeenCalledWith("a@b.com", 375, expect.any(String), expect.any(String), expect.any(Object));
  });

  it("uses the highest qualifying tier when several apply", async () => {
    seedPins(100); // must cover the 60 being ordered
    productPrice = 18;
    bulkTiers = [
      { min: 10, price: 16 },
      { min: 50, price: 12 },
      { min: 100, price: 10 },
    ];

    const { initializeGuestCheckerOrder } = await import("./checkers");
    const res = mockRes();
    await initializeGuestCheckerOrder(
      mockReq({ type: "WASSCE", quantity: 60, phoneNumber: "0241234567", email: "a@b.com" }),
      res,
    );

    // 60 qualifies for the 50-tier but not the 100-tier.
    expect(res.body.data.amount).toBe(720); // 60 × 12
    expect(res.body.data.appliedTier).toBe(50);
  });

  it("falls back to the base price below the lowest tier", async () => {
    seedPins(50);
    productPrice = 18;
    bulkTiers = [{ min: 10, price: 15 }];

    const { initializeGuestCheckerOrder } = await import("./checkers");
    const res = mockRes();
    await initializeGuestCheckerOrder(
      mockReq({ type: "WASSCE", quantity: 3, phoneNumber: "0241234567", email: "a@b.com" }),
      res,
    );

    expect(res.body.data.amount).toBe(54); // 3 × 18, no tier
    expect(res.body.data.appliedTier).toBeNull();
  });

  it("still charges the base price for a mismatched client tier hint", async () => {
    seedPins(5);
    productPrice = 18;

    const { initializeGuestCheckerOrder } = await import("./checkers");
    const res = mockRes();
    await initializeGuestCheckerOrder(
      mockReq({ type: "WASSCE", quantity: 2, phoneNumber: "0241234567", email: "a@b.com", unitPrice: 0.01, amount: 0.02 }),
      res,
    );

    expect(res.body.data.amount).toBe(36); // client hint ignored
  });

  it("rejects an unsellable product, bad phone, bad email, and bad quantity", async () => {
    const { initializeGuestCheckerOrder } = await import("./checkers");

    seedPins(5);
    productActive = false;
    const r1 = mockRes();
    await initializeGuestCheckerOrder(mockReq({ type: "WASSCE", quantity: 1, phoneNumber: "0241234567", email: "a@b.com" }), r1);
    expect(r1.statusCode).toBe(400);

    productActive = true;
    const r2 = mockRes();
    await initializeGuestCheckerOrder(mockReq({ type: "WASSCE", quantity: 1, phoneNumber: "12345", email: "a@b.com" }), r2);
    expect(r2.statusCode).toBe(400);

    const r3 = mockRes();
    await initializeGuestCheckerOrder(mockReq({ type: "WASSCE", quantity: 1, phoneNumber: "0241234567", email: "not-an-email" }), r3);
    expect(r3.statusCode).toBe(400);

    const r4 = mockRes();
    await initializeGuestCheckerOrder(mockReq({ type: "PROMO-FREE", quantity: 1, phoneNumber: "0241234567", email: "a@b.com" }), r4);
    expect(r4.statusCode).toBe(400);
  });

  it("uses a random receipt email when none is given", async () => {
    seedPins(5);
    const { initializeGuestCheckerOrder } = await import("./checkers");
    const res = mockRes();
    await initializeGuestCheckerOrder(mockReq({ type: "WASSCE", quantity: 1, phoneNumber: "0241234567", email: "" }), res);
    expect(res.statusCode).not.toBe(400);
    expect(orders[0]?.email).toMatch(/^guest-[0-9a-f]{12}@billiontechnest\.com$/);
  });

  it("refuses checkout when stock cannot cover the quantity", async () => {
    seedPins(2);
    const { initializeGuestCheckerOrder } = await import("./checkers");
    const res = mockRes();
    await initializeGuestCheckerOrder(mockReq({ type: "WASSCE", quantity: 5, phoneNumber: "0241234567", email: "a@b.com" }), res);
    expect(res.statusCode).toBe(409);
    expect(orders.length).toBe(0);
  });

  it("delivers distinct vouchers and marks them sold, idempotently", async () => {    seedPins(5);
    mockVerifyPaystack.mockResolvedValue({ status: true, data: { status: "success", amount: 1800 } });

    const { initializeGuestCheckerOrder, verifyGuestCheckerOrder, fulfilGuestCheckerOrder } = await import("./checkers");
    const initRes = mockRes();
    await initializeGuestCheckerOrder(mockReq({ type: "WASSCE", quantity: 2, phoneNumber: "0241234567", email: "a@b.com" }), initRes);
    const reference = initRes.body.data.reference;

    const v1 = mockRes();
    await verifyGuestCheckerOrder(mockReq({ reference }), v1);
    expect(v1.body.success).toBe(true);
    expect(v1.body.data.pins).toHaveLength(2);
    expect(new Set(v1.body.data.pins.map((p: any) => p.serial)).size).toBe(2);
    expect(pins.filter((p) => p.status === "sold")).toHaveLength(2);
    expect(sales).toHaveLength(2);

    // Second call (webhook racing the browser) returns the SAME vouchers.
    const again = await fulfilGuestCheckerOrder(reference);
    expect(again.success).toBe(true);
    expect(again.data.pins).toEqual(v1.body.data.pins);
    expect(sales).toHaveLength(2);
  });

  it("closes the order for refund when stock runs out after payment", async () => {
    seedPins(5);
    const { initializeGuestCheckerOrder, fulfilGuestCheckerOrder } = await import("./checkers");
    const initRes = mockRes();
    await initializeGuestCheckerOrder(mockReq({ type: "WASSCE", quantity: 2, phoneNumber: "0241234567", email: "a@b.com" }), initRes);
    const reference = initRes.body.data.reference;

    // Someone else buys every remaining voucher before fulfilment runs.
    pins = pins.map((p) => ({ ...p, status: "sold" }));

    const result = await fulfilGuestCheckerOrder(reference);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/sold out.*refund/i);
    expect(orders[0].status).toBe("failed");
    expect(sales).toHaveLength(0);
  });

  it("does not deliver before Paystack confirms success", async () => {
    seedPins(5);
    mockVerifyPaystack.mockResolvedValue({ status: true, data: { status: "pending" } });

    const { initializeGuestCheckerOrder, verifyGuestCheckerOrder } = await import("./checkers");
    const initRes = mockRes();
    await initializeGuestCheckerOrder(mockReq({ type: "WASSCE", quantity: 1, phoneNumber: "0241234567", email: "a@b.com" }), initRes);
    const reference = initRes.body.data.reference;

    const res = mockRes();
    await verifyGuestCheckerOrder(mockReq({ reference }), res);
    expect(res.statusCode).toBe(202);
    expect(pins.filter((p) => p.status === "sold")).toHaveLength(0);
    expect(orders[0].status).toBe("pending");
  });
});
