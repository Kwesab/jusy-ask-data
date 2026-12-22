import { describe, expect, it, vi, beforeEach } from "vitest";

let row: any = null;
vi.mock("../database", () => ({
  query: vi.fn(async () => ({ rows: row ? [row] : [] })),
}));

import { getDocumentFee, getGuestDocumentFee } from "./document-fees";

beforeEach(() => {
  row = null;
});

describe("guest document prices", () => {
  it("charges guests the guest price and accounts the normal price", async () => {
    row = {
      business_certificate_fee: "100",
      birth_certificate_fee: "80",
      passport_fee: "300",
      business_certificate_guest_fee: "120",
      birth_certificate_guest_fee: "90",
      passport_guest_fee: "350",
    };
    expect(await getGuestDocumentFee("business")).toBe(120);
    expect(await getGuestDocumentFee("birth")).toBe(90);
    expect(await getGuestDocumentFee("passport")).toBe(350);
    expect(await getDocumentFee("passport")).toBe(300);
  });

  it("a guest price of 0 or none means guests pay the normal price", async () => {
    row = { business_certificate_fee: "100", passport_fee: "300", business_certificate_guest_fee: "0" };
    expect(await getGuestDocumentFee("business")).toBe(100);
    expect(await getGuestDocumentFee("passport")).toBe(300);
  });
});
