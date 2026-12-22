import { describe, it, expect, vi, beforeEach } from "vitest";

// ── Hoisted mocks ──────────────────────────────────────────────────────────
const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }));

vi.mock("undici", () => ({
  Agent: class {
    constructor(_options?: unknown) {}
  },
  fetch: mockFetch,
}));

process.env.DATABOSSHUB_API_KEY = "test-key";

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

async function loadService() {
  vi.resetModules();
  const mod = await import("./databosshub-api");
  return mod.default;
}

/** Live catalogue shape: `network` + `plan_name` (+ available flag). */
function mixedCatalogue() {
  return {
    status: "success",
    data: {
      bundles: [
        { network: "Airteltigo", plan_name: "1 GB", price: "3.92", available: true },
        { network: "Airteltigo", plan_name: "5 GB", price: "19.80", available: true },
        { network: "Telecel", plan_name: "10 GB", price: "37.50", available: true },
        { network: "Telecel", plan_name: "15 GB", price: "54.00", available: true },
        { network: "Express(MTN)", plan_name: "1 GB", price: "4.03", available: true },
      ],
    },
  };
}

function stubProvider(onPlace: (body: any) => ReturnType<typeof jsonResponse>) {
  const placed: any[] = [];
  mockFetch.mockImplementation(async (url: unknown, init: any = {}) => {
    const href = String(url);
    if (href.includes("/order-status")) {
      return jsonResponse({ status: "error", message: "Order not found" }, 404);
    }
    if (href.endsWith("/bundles")) {
      return jsonResponse(mixedCatalogue());
    }
    if (href.endsWith("/order")) {
      const body = JSON.parse(init.body);
      placed.push(body);
      return onPlace(body);
    }
    throw new Error(`Unexpected DataBossHub call: ${href}`);
  });
  return placed;
}

function succeeds(body: any) {
  return jsonResponse({
    status: "success",
    reference: body.reference,
    data: { reference: body.reference, order_id: "7711", status: "success" },
  });
}

describe("DataBossHub non-MTN families", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resolves Telecel and Airteltigo plans from the live field names", async () => {
    const svc = await loadService();
    stubProvider((body) => succeeds(body));

    await expect(svc.resolveBundlePlanForFamily("telecel", "10GB")).resolves.toMatchObject({
      bundle_network: "Telecel",
      data_plan: "10 GB",
    });
    await expect(svc.resolveBundlePlanForFamily("airteltigo", "5GB")).resolves.toMatchObject({
      bundle_network: "Airteltigo",
      data_plan: "5 GB",
    });
  });

  it("reports a missing plan with the family catalogue (callers fail loudly, no fallback)", async () => {
    const svc = await loadService();
    stubProvider((body) => succeeds(body));

    // DataBossHub sells no small Telecel bundles — the error message is the
    // exact signal data-purchase.ts uses to trigger the XrayGH fallback.
    const error = await svc.resolveBundlePlanForFamily("telecel", "1GB").catch((e: any) => e);
    expect(error.message).toMatch(/^DataBossHub has no Telecel plan/);
    expect(error.message).toContain("10 GB");
  });

  it("places Telecel orders on the Telecel product with the caller reference", async () => {
    const svc = await loadService();
    const placed = stubProvider((body) => succeeds(body));

    const result = await svc.createOrder("0201234567", "10GB", "ORD-TL-1", "telecel");

    expect(placed).toHaveLength(1);
    expect(placed[0]).toEqual({
      network: "Telecel",
      data_plan: "10 GB",
      beneficiary: "0201234567",
      reference: "ORD-TL-1",
    });
    expect(result.fulfilment_network).toBe("Telecel");
    expect(result.reference).toBe("ORD-TL-1");
  });

  it("keeps the default family on MTN (existing callers unchanged)", async () => {
    const svc = await loadService();
    const placed = stubProvider((body) => succeeds(body));

    const result = await svc.createOrder("0244000000", "1GB", "ORD-MTN-1");

    expect(placed).toHaveLength(1);
    expect(placed[0].network).toBe("Express(MTN)");
    expect(result.fulfilment_network).toBe("Express(MTN)");
  });
});
