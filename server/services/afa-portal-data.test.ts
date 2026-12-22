import { beforeEach, describe, expect, it, vi } from "vitest";

const portalFetch = vi.fn();
vi.mock("../database", () => ({ query: vi.fn(), isDatabaseAvailable: () => false }));

vi.mock("./afa-portal", () => ({
  portalFetch: (...args: unknown[]) => portalFetch(...args),
  extractError: (status: number, json: any) => json?.message || `status ${status}`,
}));

import { afaPortalCallbackUrl, ghanaDateTime, isAfaPortalTestKey, matchAfaPortalPackage, verifyAfaPortalSignature, mtnCheckAfaPortalOrder, mtnCheckMessage, purchaseAfaPortalBundle, sizeToMb, type AfaPortalPackage } from "./afa-portal-data";

const PACKAGES = {
  data: [
    { id: 41, network: "mtn", name: "890MB", capacity_mb: 890, price: "6.50" },
    { id: 42, network: "mtn", name: "1GB", capacity_mb: 1000, price: "6.50" },
    { id: 43, network: "mtn", name: "2GB", capacity_mb: 2000, price: "12.00" },
  ],
};

const parsed: AfaPortalPackage[] = PACKAGES.data.map((p) => ({
  id: p.id, network: p.network, name: p.name, capacityMb: p.capacity_mb, price: Number(p.price),
}));

/** First call lists packages, second places the order. */
function reply(purchase: { status: number; json: any } | Error) {
  portalFetch.mockResolvedValueOnce({ status: 200, json: PACKAGES });
  if (purchase instanceof Error) portalFetch.mockRejectedValueOnce(purchase);
  else portalFetch.mockResolvedValueOnce(purchase);
}

beforeEach(() => portalFetch.mockReset());

describe("sizeToMb", () => {
  it("reads GB and MB", () => {
    expect(sizeToMb("1GB")).toBe(1000);
    expect(sizeToMb("1.5 GB")).toBe(1500);
    expect(sizeToMb("890MB")).toBe(890);
    expect(sizeToMb("2")).toBe(2000);
    expect(sizeToMb("big")).toBeNull();
  });
});

describe("matchAfaPortalPackage", () => {
  it("matches by name, then by size", () => {
    expect(matchAfaPortalPackage(parsed, "1 gb")?.id).toBe(42);
    expect(matchAfaPortalPackage(parsed, "2000MB")?.id).toBe(43);
    expect(matchAfaPortalPackage(parsed, "5GB")).toBeNull();
  });
});

describe("purchaseAfaPortalBundle", () => {
  const input = { phone: "0241234567", size: "1GB", reference: "order-1" };

  it("sends the matching package id with our reference", async () => {
    reply({ status: 201, json: { data: { reference: "DT-1", status: "processing" } } });
    const r = await purchaseAfaPortalBundle(input);
    expect(r).toMatchObject({ ok: true, reference: "DT-1" });
    expect(portalFetch.mock.calls[1][1].body).toEqual({ package_id: 42, phone: "0241234567", client_reference: "order-1" });
  });

  it("treats a 409 repeat as the original order", async () => {
    reply({ status: 409, json: { data: { reference: "DT-1", status: "completed" } } });
    expect(await purchaseAfaPortalBundle(input)).toMatchObject({ ok: true, reference: "DT-1" });
  });

  it("fails cleanly when the network refuses the bundle", async () => {
    reply({ status: 422, json: { data: { reference: "DT-2", status: "failed", failure_reason: "Number not on MTN" } } });
    expect(await purchaseAfaPortalBundle(input)).toEqual(
      expect.objectContaining({ ok: false, error: "Number not on MTN" }),
    );
  });

  it("fails cleanly on low balance, without marking it unknown", async () => {
    reply({ status: 402, json: { message: "Insufficient wallet balance" } });
    const r = await purchaseAfaPortalBundle(input);
    expect(r.ok).toBe(false);
    expect(r.statusUnknown).toBeUndefined();
  });

  it("marks timeouts and server errors as unknown", async () => {
    reply(Object.assign(new Error("aborted"), { name: "AbortError" }));
    expect((await purchaseAfaPortalBundle(input)).statusUnknown).toBe(true);
    reply({ status: 500, json: null });
    expect((await purchaseAfaPortalBundle(input)).statusUnknown).toBe(true);
  });

  it("does not buy when the size isn't sold", async () => {
    portalFetch.mockResolvedValueOnce({ status: 200, json: PACKAGES });
    const r = await purchaseAfaPortalBundle({ ...input, size: "5GB" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/no MTN 5GB/);
    expect(portalFetch).toHaveBeenCalledTimes(1);
  });
});

describe("mtnCheckAfaPortalOrder", () => {
  it("reads MTN's answer", async () => {
    portalFetch.mockResolvedValueOnce({
      status: 200,
      json: { data: { result: "found", mtn_delivered: true, status_updated: true, status: "completed", message: "MTN confirms a 2GB bundle was delivered.", mtn_records: [{ date: "2026-11-16T21:59:04+00:00", gb: 2, status: "delivered", failed_reason: null }] } },
    });
    const r = await mtnCheckAfaPortalOrder("DT-1");
    expect(r).toMatchObject({ ok: true, result: "found", mtnDelivered: true, statusUpdated: true, status: "completed" });
    expect(r.records).toHaveLength(1);
    expect(portalFetch.mock.calls[0][0]).toBe("/api/v1/data/orders/DT-1/mtn-check");
  });

  it("explains the documented errors in plain words", async () => {
    portalFetch.mockResolvedValueOnce({ status: 422, json: {} });
    expect((await mtnCheckAfaPortalOrder("DT-1")).message).toMatch(/only works for MTN/);
    portalFetch.mockResolvedValueOnce({ status: 429, json: {} });
    expect((await mtnCheckAfaPortalOrder("DT-1")).code).toBe("MTN_CHECK_RATE_LIMITED");
    portalFetch.mockResolvedValueOnce({ status: 503, json: {} });
    expect((await mtnCheckAfaPortalOrder("DT-1")).message).toMatch(/Try again shortly/);
  });
});

describe("mtnCheckMessage", () => {
  it("uses the same words as AFA Portal", () => {
    expect(mtnCheckMessage({ result: "found", gb: 2, phone: "0246713546", deliveredAt: "2026-11-22T22:22:00+00:00" }))
      .toBe("MTN confirms a 2GB bundle was delivered to 0246713546 on 22 Nov 2026, 10:22 PM.");
    expect(mtnCheckMessage({ result: "none", gb: 1, phone: "0550356817" }))
      .toBe("MTN does not show a 1GB bundle for 0550356817 since the order was placed. It may still be on its way. Check again later.");
    expect(mtnCheckMessage({ result: "maybe", gb: 1, phone: "0550356817" })).toMatch(/may belong to another order/);
  });

  it("falls back to AFA Portal's message without the last sentence", () => {
    expect(mtnCheckMessage({ result: "found", fallback: "MTN confirms delivery. The order is now marked Delivered." }))
      .toBe("MTN confirms delivery.");
  });

  it("formats Ghana time", () => {
    expect(ghanaDateTime("2026-11-16T00:05:00Z")).toBe("16 Nov 2026, 12:05 AM");
    expect(ghanaDateTime("nope")).toBeNull();
  });
});

describe("AFA Portal callbacks and test keys", () => {
  const secret = "whsec_test";
  const body = '{"event":"data.order.delivered","data":{"reference":"DT-1"}}';
  const sign = (t: number, b = body) =>
    `t=${t},v1=${require("node:crypto").createHmac("sha256", secret).update(`${t}.${b}`).digest("hex")}`;

  it("accepts a fresh, correctly signed callback", () => {
    expect(verifyAfaPortalSignature(sign(1_764_000_000), Buffer.from(body), secret, 1_764_000_060)).toBe(true);
  });

  it("refuses an edited body, a wrong secret, an old message and no header", () => {
    expect(verifyAfaPortalSignature(sign(1_764_000_000), body.replace("DT-1", "DT-2"), secret, 1_764_000_000)).toBe(false);
    expect(verifyAfaPortalSignature(sign(1_764_000_000), body, "whsec_other", 1_764_000_000)).toBe(false);
    expect(verifyAfaPortalSignature(sign(1_764_000_000), body, secret, 1_764_000_000 + 301)).toBe(false);
    expect(verifyAfaPortalSignature(undefined, body, secret)).toBe(false);
  });

  it("only asks for callbacks when the secret is saved and the site address is known", () => {
    expect(afaPortalCallbackUrl({ FRONTEND_URL: "https://jehucal.com, https://www.x.com" } as any, "whsec_1"))
      .toBe("https://jehucal.com/api/webhooks/afaportal");
    expect(afaPortalCallbackUrl({ FRONTEND_URL: "https://jehucal.com" } as any, "")).toBeNull();
    expect(afaPortalCallbackUrl({ AFA_PORTAL_CALLBACK_URL: "https://api.x.com/cb" } as any, "whsec_1")).toBe("https://api.x.com/cb");
  });

  it("spots a test key", () => {
    expect(isAfaPortalTestKey("ak_test_123")).toBe(true);
    expect(isAfaPortalTestKey("ak_live_123")).toBe(false);
  });

  it("refuses to send orders with a test key", async () => {
    const saved = process.env.AFA_PORTAL_API_KEY;
    process.env.AFA_PORTAL_API_KEY = "ak_test_abc";
    const r = await purchaseAfaPortalBundle({ phone: "0241234567", size: "1GB", reference: "order-1" });
    process.env.AFA_PORTAL_API_KEY = saved;
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/TEST key/);
    expect(portalFetch).not.toHaveBeenCalled();
  });
});
