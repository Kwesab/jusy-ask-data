import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockVerify, mockDbhCreate, mockBisdelCreate, mockAfaBuy } = vi.hoisted(() => ({
  mockVerify: vi.fn(),
  mockDbhCreate: vi.fn(),
  mockBisdelCreate: vi.fn(),
  mockAfaBuy: vi.fn(),
}));

vi.mock("../database", () => ({
  isDatabaseAvailable: () => true,
  // These tests cover DataBossHub as the main provider.
  query: vi.fn(async () => ({ rows: [{ mtn_provider: "databosshub", main_data_provider: "databosshub" }] })),
}));

vi.mock("./databosshub-api", () => ({
  default: { createOrder: mockDbhCreate, verifyMtnNumbers: mockVerify },
}));

vi.mock("./bisdel-gh-api", () => ({
  default: { createOrder: mockBisdelCreate, getOrderStatus: vi.fn() },
}));

vi.mock("./xraygh-api", () => ({ default: {} }));

vi.mock("./afa-portal-data", async () => {
  const actual = await vi.importActual<typeof import("./afa-portal-data")>("./afa-portal-data");
  return { ...actual, purchaseAfaPortalBundle: mockAfaBuy, getAfaPortalOrder: vi.fn() };
});

const order = { network: "mtn", phoneNumber: "0551234567", packageSize: "1GB", reference: "order-1" };

async function buy() {
  const svc = (await import("./data-purchase")).default;
  return svc.purchaseData(order);
}

beforeEach(() => vi.clearAllMocks());

describe("MTN routing by number check", () => {
  it("sends a verified number to the MTN provider", async () => {
    mockVerify.mockResolvedValueOnce([{ phone: "0551234567", eligible: true, status: "VERIFIED" }]);
    mockDbhCreate.mockResolvedValueOnce({ status: "success", reference: "DBH-1" });

    const res = await buy();

    expect(res).toMatchObject({ success: true, provider: "databosshub", numberCheck: "verified" });
    expect(mockAfaBuy).not.toHaveBeenCalled();
  });

  it("sends a number that is not verified to AFA Portal", async () => {
    mockVerify.mockResolvedValueOnce([{ phone: "0551234567", eligible: false, status: "NOT_VERIFIED" }]);
    mockAfaBuy.mockResolvedValueOnce({ ok: true, reference: "DT-1", order: { status: "processing" } });

    const res = await buy();

    expect(res).toMatchObject({ success: true, provider: "afaportal", externalId: "DT-1", numberCheck: "not_verified" });
    expect(mockAfaBuy).toHaveBeenCalledWith({ phone: "0551234567", size: "1GB", reference: "order-1", network: "mtn_express" });
    expect(mockDbhCreate).not.toHaveBeenCalled();
    expect(mockBisdelCreate).not.toHaveBeenCalled();
  });

  it("keeps an AFA Portal failure on AFA Portal, with the reason", async () => {
    mockVerify.mockResolvedValueOnce([{ phone: "0551234567", eligible: false, status: "NOT_VERIFIED" }]);
    mockAfaBuy.mockResolvedValueOnce({ ok: false, error: "Insufficient wallet balance" });

    const res = await buy();

    expect(res).toMatchObject({ success: false, provider: "afaportal", numberCheck: "not_verified" });
    expect(res.message).toMatch(/Insufficient wallet balance/);
    expect(mockDbhCreate).not.toHaveBeenCalled();
  });

  it("sends the normal way when the check can't answer", async () => {
    mockVerify.mockRejectedValueOnce(new Error("DataBossHub request timed out after 8s"));
    mockDbhCreate.mockResolvedValueOnce({ status: "success", reference: "DBH-2" });

    const res = await buy();

    expect(res).toMatchObject({ success: true, provider: "databosshub", numberCheck: "unchecked" });
    expect(mockAfaBuy).not.toHaveBeenCalled();
  });

  it("does not check Telecel numbers", async () => {
    mockDbhCreate.mockResolvedValueOnce({ status: "success", reference: "DBH-3" });
    const svc = (await import("./data-purchase")).default;

    const res = await svc.purchaseData({ ...order, network: "telecel", phoneNumber: "0201234567", packageSize: "10GB" });

    expect(res.numberCheck).toBeUndefined();
    expect(mockVerify).not.toHaveBeenCalled();
  });
  it("sends to AFA Portal when DataBossHub refuses the number as not verified", async () => {
    mockVerify.mockRejectedValueOnce(new Error("timeout"));
    mockDbhCreate.mockRejectedValueOnce(new Error('DataBossHub rejected this number as not MTN-verified, and this account has no "MTN Unverified" bundles.'));
    mockAfaBuy.mockResolvedValueOnce({ ok: true, reference: "DT-9", order: { status: "processing" } });

    const res = await buy();

    expect(res).toMatchObject({ success: true, provider: "afaportal", externalId: "DT-9", numberCheck: "not_verified" });
    expect(mockAfaBuy).toHaveBeenCalledWith(expect.objectContaining({ reference: "order-1" }));
  });

  it("does not send to AFA Portal when DataBossHub's own unverified re-placement may have gone through", async () => {
    mockVerify.mockRejectedValueOnce(new Error("timeout"));
    mockDbhCreate.mockRejectedValueOnce(new Error('DataBossHub rejected 0551234567 as not MTN-verified, and the fallback to "MTN Unverified" also failed: DataBossHub request timed out'));

    const res = await buy();

    expect(res).toMatchObject({ success: false, provider: "databosshub" });
    expect(mockAfaBuy).not.toHaveBeenCalled();
  });

  it("does not send elsewhere when DataBossHub fails for another reason", async () => {
    mockVerify.mockRejectedValueOnce(new Error("timeout"));
    mockDbhCreate.mockRejectedValueOnce(new Error("Insufficient balance"));

    const res = await buy();

    expect(res).toMatchObject({ success: false, provider: "databosshub" });
    expect(mockAfaBuy).not.toHaveBeenCalled();
  });
});
