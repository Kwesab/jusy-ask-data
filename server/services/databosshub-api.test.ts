import { describe, it, expect, vi, beforeEach } from "vitest";

// ── Hoisted mocks ──────────────────────────────────────────────────────────
// The service talks to DataBossHub through undici's fetch, so stubbing the
// module keeps these tests offline and deterministic.
const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }));

vi.mock("undici", () => ({
  Agent: class {
    constructor(_options?: unknown) {}
  },
  fetch: mockFetch,
}));

// The service reads the key in its constructor, so it must exist before import.
process.env.DATABOSSHUB_API_KEY = "test-key";

/** Minimal fetch Response stand-in — the service only uses ok/status/text(). */
function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

/** Fresh service instance per test so the 10-minute bundle cache never leaks. */
async function loadService() {
  vi.resetModules();
  const mod = await import("./databosshub-api");
  return mod.default;
}

/** The shape DataBossHub /bundles returns today (network + plan_name). */
function currentApiCatalogue() {
  return {
    status: "success",
    data: {
      bundles: [
        { network: "Airteltigo", plan_name: "2 GB", price: "7.80", available: true },
        { network: "Express(MTN)", plan_name: "1 GB", price: "4.03", available: true },
        { network: "Express(MTN)", plan_name: "2 GB", price: "8.05", available: true },
        { network: "Express(MTN)", plan_name: "5 GB", price: "20.10", available: true },
        { network: "Express(MTN)", plan_name: "7GB", price: "28.00", available: true },
        { network: "Express(MTN)", plan_name: "10 GB", price: "40.00", available: true },
      ],
    },
  };
}

describe("DataBossHub bundle resolution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("maps every size the site sells against the current API field names", async () => {
    const svc = await loadService();
    mockFetch.mockImplementation(async () => jsonResponse(currentApiCatalogue()));

    // "2GB" is the exact size that failed in production: the API returns
    // "2 GB", so an adapter that only reads the legacy data_plan field — or
    // compares un-normalised strings — cannot resolve it.
    const expected: Record<string, string> = {
      "1GB": "1 GB",
      "2GB": "2 GB",
      "5GB": "5 GB",
      "7GB": "7GB",
      "10GB": "10 GB",
    };

    for (const [requested, plan] of Object.entries(expected)) {
      await expect(svc.resolveBundlePlan(requested)).resolves.toMatchObject({
        bundle_network: "Express(MTN)",
        data_plan: plan,
      });
    }
  });

  it("still understands the legacy bundle_network/data_plan payload", async () => {
    const svc = await loadService();
    mockFetch.mockImplementation(async () =>
      jsonResponse({ data: [{ bundle_network: "Express(MTN)", data_plan: "2GB" }] }),
    );

    await expect(svc.resolveBundlePlan("2GB")).resolves.toMatchObject({
      bundle_network: "Express(MTN)",
      data_plan: "2GB",
    });
  });

  it("reports an unreadable catalogue instead of blaming the package size", async () => {
    const svc = await loadService();
    // Entries exist, but none of the fields the adapter knows about.
    mockFetch.mockImplementation(async () =>
      jsonResponse({ status: "success", data: { bundles: [{ volume: "2GB" }] } }),
    );

    const error = await svc.resolveBundlePlan("2GB").catch((e: any) => e);
    expect(error.message).toMatch(/catalogue unavailable/i);
    expect(error.message).toContain("volume"); // names the unexpected keys
    expect(error.message).not.toMatch(/Could not map package size/);
    expect(error.code).toBe("DATABOSSHUB_CATALOGUE_UNREADABLE");
  });

  it("reports an empty catalogue with the provider's own message", async () => {
    const svc = await loadService();
    mockFetch.mockImplementation(async () =>
      jsonResponse({ status: "error", message: "Invalid API key" }),
    );

    const error = await svc.resolveBundlePlan("2GB").catch((e: any) => e);
    expect(error.message).toMatch(/catalogue unavailable/i);
    expect(error.message).toContain("Invalid API key");
    expect(error.code).toBe("DATABOSSHUB_CATALOGUE_UNREADABLE");
  });

  it("surfaces an HTTP 401 as a catalogue error, not a mapping failure", async () => {
    const svc = await loadService();
    mockFetch.mockImplementation(async () =>
      jsonResponse({ status: "error", message: "Unauthorized" }, 401),
    );

    const error = await svc.resolveBundlePlan("2GB").catch((e: any) => e);
    expect(error.message).toContain("HTTP 401");
    expect(error.message).toMatch(/catalogue unavailable/i);
  });

  it("says which networks came back when the account has no MTN contract", async () => {
    const svc = await loadService();
    mockFetch.mockImplementation(async () =>
      jsonResponse({
        status: "success",
        data: {
          bundles: [
            { network: "Airteltigo", plan_name: "1 GB", available: true },
            { network: "Telecel", plan_name: "2 GB", available: true },
          ],
        },
      }),
    );

    const error = await svc.resolveBundlePlan("2GB").catch((e: any) => e);
    expect(error.message).toMatch(/none for MTN/);
    expect(error.message).toContain("Airteltigo");
    expect(error.message).toContain("Telecel");
  });

  it("never silently sends an order for a plan marked unavailable", async () => {
    const svc = await loadService();
    mockFetch.mockImplementation(async () =>
      jsonResponse({
        status: "success",
        data: {
          bundles: [
            {
              network: "Express(MTN)",
              plan_name: "2 GB",
              available: false,
              availability_message: "Out of stock",
            },
          ],
        },
      }),
    );

    const error = await svc.resolveBundlePlan("2GB").catch((e: any) => e);
    expect(error.message).toMatch(/currently unavailable/i);
    expect(error.message).toContain("Out of stock");
  });

  it("still reports a genuinely missing size with the available plans listed", async () => {
    const svc = await loadService();
    mockFetch.mockImplementation(async () => jsonResponse(currentApiCatalogue()));

    const error = await svc.resolveBundlePlan("50GB").catch((e: any) => e);
    expect(error.message).toContain('Could not map package size "50GB"');
    expect(error.message).toContain("Available MTN plans");
  });

  // The live catalogue lists three MTN-family networks at different prices:
  // Express(MTN) 2 GB = 8.05, MTN 2 GB = 8.04, MTN Unverified 2 GB = 8.40.
  // Plain "MTN" is the cheapest across the board, so it is the fulfilment
  // network; the choice must not depend on the order the provider happens to use.
  it("prefers plain MTN over Express(MTN) regardless of list order", async () => {
    const svc = await loadService();
    mockFetch.mockImplementation(async () =>
      jsonResponse({
        status: "success",
        data: {
          bundles: [
            // Express(MTN) first: a position-based pick would take this one.
            { network: "Express(MTN)", plan_name: "2 GB", price: "8.05", available: true },
            { network: "MTN Unverified", plan_name: "2 GB", price: "8.40", available: true },
            { network: "MTN", plan_name: "2 GB", price: "8.04", available: true },
          ],
        },
      }),
    );

    await expect(svc.resolveBundlePlan("2GB")).resolves.toMatchObject({
      bundle_network: "MTN",
      data_plan: "2 GB",
    });
  });

  it("falls back to Express(MTN) when the account has no plain MTN contract", async () => {
    const svc = await loadService();
    mockFetch.mockImplementation(async () =>
      jsonResponse({
        status: "success",
        data: {
          bundles: [
            { network: "MTN Unverified", plan_name: "2 GB", price: "8.40", available: true },
            { network: "Express(MTN)", plan_name: "2 GB", price: "8.05", available: true },
          ],
        },
      }),
    );

    await expect(svc.resolveBundlePlan("2GB")).resolves.toMatchObject({
      bundle_network: "Express(MTN)",
      data_plan: "2 GB",
    });
  });

  it("locks the MTN fulfilment preference to MTN first, Express second", async () => {
    const { MTN_NETWORK_PRIORITY, mtnNetworkRank } = await import("./databosshub-api");

    expect(MTN_NETWORK_PRIORITY).toEqual(["MTN", "EXPRESS"]);
    expect(mtnNetworkRank("MTN")).toBe(0);
    expect(mtnNetworkRank("Express(MTN)")).toBe(1);
    expect(mtnNetworkRank("MTN-EXPRESS")).toBe(1);
    expect(mtnNetworkRank("MTN Unverified")).toBe(-1);
    expect(mtnNetworkRank(undefined)).toBe(-1);
  });

  it("never auto-fulfils an unverified MTN variant", async () => {
    const svc = await loadService();
    mockFetch.mockImplementation(async () =>
      jsonResponse({
        status: "success",
        data: {
          bundles: [
            { network: "MTN Unverified", plan_name: "2 GB", price: "8.40", available: true },
          ],
        },
      }),
    );

    const error = await svc.resolveBundlePlan("2GB").catch((e: any) => e);
    expect(error.message).toMatch(/non-sellable MTN variants/);
    expect(error.message).toContain("MTN Unverified");
    expect(error.message).not.toMatch(/Could not map package size/);
  });

  it("keeps a legacy MTN network string such as MTN-EXPRESS sellable", async () => {
    const svc = await loadService();
    mockFetch.mockImplementation(async () =>
      jsonResponse({
        status: "success",
        data: { bundles: [{ network: "MTN-EXPRESS", plan_name: "2 GB", available: true }] },
      }),
    );

    await expect(svc.resolveBundlePlan("2GB")).resolves.toMatchObject({
      bundle_network: "MTN-EXPRESS",
      data_plan: "2 GB",
    });
  });
});

describe("DataBossHub order placement vs MTN number verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /**
   * The live catalogue: plain MTN (cheapest), Express(MTN) and the separate
   * MTN Unverified product the provider points rejected numbers at.
   */
  function liveCatalogue() {
    return {
      status: "success",
      data: {
        bundles: [
          { network: "Express(MTN)", plan_name: "2 GB", price: "8.05", available: true },
          { network: "MTN", plan_name: "2 GB", price: "8.04", available: true },
          { network: "MTN Unverified", plan_name: "2 GB", price: "8.40", available: true },
        ],
      },
    };
  }

  /** The provider's verbatim rejection for an unverified beneficiary. */
  const NOT_VERIFIED_MESSAGE =
    "This number is not verified. Use MTN Unverified packages to place this order.";

  /**
   * URL-aware fetch stub. The service calls GET /bundles (catalogue),
   * GET /order-status (idempotency guard) and POST /order (placement); every
   * POST body is recorded so a test can prove which product was bought.
   */
  function stubProvider(
    catalogue: unknown,
    onPlace: (body: any, attempt: number) => ReturnType<typeof jsonResponse>
  ) {
    const placed: any[] = [];

    mockFetch.mockImplementation(async (url: unknown, init: any = {}) => {
      const href = String(url);

      if (href.includes("/order-status")) {
        // No prior order for this reference — the normal "first approval" path.
        return jsonResponse({ status: "error", message: "Order not found" }, 404);
      }
      if (href.endsWith("/bundles")) {
        return jsonResponse(catalogue);
      }
      if (href.endsWith("/order")) {
        const body = JSON.parse(init.body);
        placed.push(body);
        return onPlace(body, placed.length);
      }

      throw new Error(`Unexpected DataBossHub call: ${href}`);
    });

    return placed;
  }

  function succeeds(body: any) {
    return jsonResponse({
      status: "success",
      reference: body.reference,
      data: { reference: body.reference, order_id: "9911", status: "success" },
    });
  }

  it("re-places a not-verified number on MTN Unverified, same reference", async () => {
    const svc = await loadService();
    const placed = stubProvider(liveCatalogue(), (body) =>
      body.network === "MTN"
        ? jsonResponse({ status: "error", message: NOT_VERIFIED_MESSAGE }, 422)
        : succeeds(body),
    );

    const result = await svc.createOrder("0537916409", "2GB", "ORD-UNVERIFIED-1");

    // Exactly one rejected attempt on MTN, then one on the unverified product —
    // a validation rejection must never be retried in a loop.
    expect(placed.map((b) => b.network)).toEqual(["MTN", "MTN Unverified"]);
    expect(placed[1]).toEqual({
      network: "MTN Unverified",
      data_plan: "2 GB",
      beneficiary: "0537916409",
      reference: "ORD-UNVERIFIED-1",
    });

    expect(result.fulfilment_network).toBe("MTN Unverified");
    expect(result.mtn_number_verified).toBe(false);
    // The admin-facing message must explain why the pricier product was bought.
    expect(String(result.message)).toMatch(/not MTN-verified/i);
    expect(String(result.message)).toContain("MTN Unverified");
  });

  it("detects the rejection even when the provider answers HTTP 200", async () => {
    const svc = await loadService();
    const placed = stubProvider(liveCatalogue(), (body) =>
      body.network === "MTN"
        ? jsonResponse({ status: "error", message: NOT_VERIFIED_MESSAGE })
        : succeeds(body),
    );

    const result = await svc.createOrder("0537916409", "2GB", "ORD-UNVERIFIED-200");

    expect(placed.map((b) => b.network)).toEqual(["MTN", "MTN Unverified"]);
    expect(result.fulfilment_network).toBe("MTN Unverified");
  });

  it("places a verified number straight on MTN and reports the network", async () => {
    const svc = await loadService();
    const placed = stubProvider(liveCatalogue(), (body) => succeeds(body));

    const result = await svc.createOrder("0244000000", "2GB", "ORD-VERIFIED");

    expect(placed).toHaveLength(1);
    expect(placed[0].network).toBe("MTN");
    expect(result.fulfilment_network).toBe("MTN");
    // Only the fallback path may claim a number is unverified.
    expect(result.mtn_number_verified).toBeUndefined();
  });

  it("never re-places the order for an unrelated provider rejection", async () => {
    const svc = await loadService();
    const placed = stubProvider(liveCatalogue(), () =>
      jsonResponse({ status: "error", message: "Insufficient wallet balance" }, 422),
    );

    const error = await svc.createOrder("0244000000", "2GB", "ORD-BALANCE").catch((e: any) => e);

    expect(error.message).toContain("Insufficient wallet balance");
    expect(placed).toHaveLength(1);
    expect(placed[0].network).toBe("MTN");
  });

  it("explains the dead end when the account has no unverified MTN product", async () => {
    const svc = await loadService();
    const placed = stubProvider(
      {
        status: "success",
        data: {
          bundles: [{ network: "MTN", plan_name: "2 GB", price: "8.04", available: true }],
        },
      },
      () => jsonResponse({ status: "error", message: NOT_VERIFIED_MESSAGE }, 422),
    );

    const error = await svc.createOrder("0537916409", "2GB", "ORD-NO-FALLBACK").catch((e: any) => e);

    expect(placed).toHaveLength(1);
    expect(error.message).toMatch(/not MTN-verified/);
    expect(error.message).toMatch(/no unverified replacement is available/i);
    expect(error.message).toMatch(/no "MTN Unverified" bundles/);
  });

  it("resolves the unverified plan by size from the live catalogue", async () => {
    const svc = await loadService();
    stubProvider(liveCatalogue(), (body) => succeeds(body));

    await expect(svc.resolveUnverifiedBundlePlan("2GB")).resolves.toMatchObject({
      bundle_network: "MTN Unverified",
      data_plan: "2 GB",
    });
  });

  it("refuses to fall back to an unverified plan the provider marked unavailable", async () => {
    const svc = await loadService();
    stubProvider(
      {
        status: "success",
        data: {
          bundles: [
            { network: "MTN", plan_name: "2 GB", price: "8.04", available: true },
            {
              network: "MTN Unverified",
              plan_name: "2 GB",
              price: "8.40",
              available: false,
              availability_message: "Out of stock",
            },
          ],
        },
      },
      () => jsonResponse({ status: "error", message: NOT_VERIFIED_MESSAGE }, 422),
    );

    const error = await svc.resolveUnverifiedBundlePlan("2GB").catch((e: any) => e);
    expect(error.message).toMatch(/no "MTN Unverified" plan for "2GB"/);
    // The unavailable plan must not be advertised as buyable.
    expect(error.message).not.toContain("Available unverified plans: [2 GB]");
  });

  it("caches nothing about verification: a second number still tries MTN first", async () => {
    const svc = await loadService();
    const placed = stubProvider(liveCatalogue(), (body) =>
      body.network === "MTN"
        ? jsonResponse({ status: "error", message: NOT_VERIFIED_MESSAGE }, 422)
        : succeeds(body),
    );

    await svc.createOrder("0537916409", "2GB", "ORD-U1");
    await svc.createOrder("0537916409", "2GB", "ORD-U2");

    // Both orders walked the same MTN → MTN Unverified path: verification is a
    // property of the number, and even that is never remembered account-wide.
    expect(placed.map((b) => b.network)).toEqual([
      "MTN",
      "MTN Unverified",
      "MTN",
      "MTN Unverified",
    ]);
  });
});

describe("DataBossHub list price for profit estimates", () => {
  beforeEach(() => mockFetch.mockReset());

  it("reads the price even when the plan is switched off today", async () => {
    const svc = await loadService();
    mockFetch.mockImplementation(async () =>
      jsonResponse({
        status: "success",
        data: {
          bundles: [
            { network: "MTN", plan_name: "1 GB", price: "4.02", available: false },
            { network: "Express(MTN)", plan_name: "1 GB", price: "4.03", available: true },
            { network: "Telecel", plan_name: "10 GB", price: "37.50", available: false },
          ],
        },
      }),
    );
    await expect(svc.listPriceFor("mtn", "1GB")).resolves.toBe(4.02);
    await expect(svc.listPriceFor("telecel", "10GB")).resolves.toBe(37.5);
    await expect(svc.listPriceFor("mtn", "99GB")).resolves.toBeNull();
  });
});
