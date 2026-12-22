import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockVerify, mockDbhCreate, mockAfaBuy } = vi.hoisted(() => ({
  mockVerify: vi.fn(),
  mockDbhCreate: vi.fn(),
  mockAfaBuy: vi.fn(),
}));

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  // AFA Portal is the main provider.
  query: vi.fn(async () => ({ rows: [{ main_data_provider: "afaportal" }] })),
}));

vi.mock("./databosshub-api", () => ({
  default: { createOrder: mockDbhCreate, verifyMtnNumbers: mockVerify },
}));
vi.mock("./bisdel-gh-api", () => ({ default: { createOrder: vi.fn(), getOrderStatus: vi.fn() } }));
vi.mock("./xraygh-api", () => ({ default: {} }));
vi.mock("./afa-portal-data", async () => {
  const actual = await vi.importActual<typeof import("./afa-portal-data")>("./afa-portal-data");
  return { ...actual, purchaseAfaPortalBundle: mockAfaBuy, getAfaPortalOrder: vi.fn() };
});

import { afaPortalNetworkFor } from "./afa-portal-data";

async function buy(network: string, size = "1GB") {
  const svc = (await import("./data-purchase")).default;
  return svc.purchaseData({ network, phoneNumber: "0551234567", packageSize: size, reference: "order-1" });
}

const verified = () => mockVerify.mockResolvedValueOnce([{ phone: "0551234567", eligible: true }]);
const notVerified = () => mockVerify.mockResolvedValueOnce([{ phone: "0551234567", eligible: false }]);

beforeEach(() => vi.clearAllMocks());

describe("afaPortalNetworkFor", () => {
  it("maps our networks to AFA Portal products", () => {
    expect(afaPortalNetworkFor("mtn", "verified")).toBe("mtn");
    expect(afaPortalNetworkFor("mtn", "unchecked")).toBe("mtn");
    expect(afaPortalNetworkFor("mtn", "not_verified")).toBe("mtn_express");
    expect(afaPortalNetworkFor("telecel")).toBe("telecel");
    expect(afaPortalNetworkFor("at-ishare")).toBe("airteltigo");
    expect(afaPortalNetworkFor("at")).toBe("airteltigo");
    expect(afaPortalNetworkFor("at-bigtime")).toBeNull();
  });
});

describe("AFA Portal as the main provider", () => {
  it("sends a verified MTN number to AFA Portal's MTN product", async () => {
    verified();
    mockAfaBuy.mockResolvedValueOnce({ ok: true, reference: "DT-1", order: { status: "processing", amount: "3.95" } });
    const res = await buy("mtn");
    expect(res).toMatchObject({ success: true, provider: "afaportal", externalId: "DT-1", numberCheck: "verified" });
    // AFA Portal's own charge on the order is the exact cost.
    expect(res).toMatchObject({ cost: 3.95, costSource: "provider" });
    expect(mockAfaBuy).toHaveBeenCalledWith(expect.objectContaining({ network: "mtn" }));
    expect(mockDbhCreate).not.toHaveBeenCalled();
  });

  it("sends an unverified MTN number to AFA Portal's MTN Unverified product", async () => {
    notVerified();
    mockAfaBuy.mockResolvedValueOnce({ ok: true, reference: "DT-2" });
    const res = await buy("mtn");
    expect(res).toMatchObject({ success: true, provider: "afaportal", numberCheck: "not_verified" });
    expect(mockAfaBuy).toHaveBeenCalledWith(expect.objectContaining({ network: "mtn_express" }));
  });

  it("sends Telecel and AirtelTigo to AFA Portal", async () => {
    mockAfaBuy.mockResolvedValue({ ok: true, reference: "DT-3" });
    await buy("telecel");
    await buy("at-ishare");
    expect(mockAfaBuy).toHaveBeenNthCalledWith(1, expect.objectContaining({ network: "telecel" }));
    expect(mockAfaBuy).toHaveBeenNthCalledWith(2, expect.objectContaining({ network: "airteltigo" }));
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it("sends a bundle AFA Portal does not sell to DataBossHub", async () => {
    verified();
    mockAfaBuy.mockResolvedValueOnce({ ok: false, notSold: true, error: "AFA Portal has no MTN 25GB bundle right now." });
    mockDbhCreate.mockResolvedValueOnce({ status: "success", reference: "DBH-1", fulfilment_price: 92.5 });
    const res = await buy("mtn", "25GB");
    expect(res).toMatchObject({ success: true, provider: "databosshub", externalId: "DBH-1" });
    // DataBossHub: its bundle price for the plan it used.
    expect(res).toMatchObject({ cost: 92.5, costSource: "price_list" });
  });

  it("sends BigTime straight to DataBossHub", async () => {
    mockDbhCreate.mockResolvedValueOnce({ status: "success", reference: "DBH-2" });
    const res = await buy("at-bigtime");
    expect(res).toMatchObject({ success: true, provider: "databosshub" });
    expect(mockAfaBuy).not.toHaveBeenCalled();
  });

  it("does not retry at DataBossHub when AFA Portal fails an order it sells", async () => {
    verified();
    mockAfaBuy.mockResolvedValueOnce({ ok: false, error: "Provider wallet has insufficient balance (402)." });
    const res = await buy("mtn");
    expect(res).toMatchObject({ success: false, provider: "afaportal" });
    expect(res.message).toMatch(/insufficient balance/);
    expect(mockDbhCreate).not.toHaveBeenCalled();
  });

  it("does not retry elsewhere when AFA Portal times out", async () => {
    mockAfaBuy.mockResolvedValueOnce({ ok: false, statusUnknown: true, error: "AFA Portal did not answer in time." });
    const res = await buy("telecel");
    expect(res).toMatchObject({ success: false, provider: "afaportal", statusUnknown: true });
    expect(mockDbhCreate).not.toHaveBeenCalled();
  });
});
