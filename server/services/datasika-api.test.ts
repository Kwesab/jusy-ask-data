import { describe, expect, it } from "vitest";
import { parseAirtimeCatalog } from "./datasika-api";

const DOC_PAYLOAD = {
  services: {
    airtime: {
      available: true,
      pricing: "face_value",
      networks: [
        { network: "MTN", min_amount: 1, max_amount: 1000, denomination_type: "RANGE", fixed_amounts: null, currency: "GHS" },
        { network: "Telecel", min_amount: 1, max_amount: 500, denomination_type: "RANGE", fixed_amounts: null, currency: "GHS" },
        { network: "AirtelTigo", min_amount: 1, max_amount: 500, denomination_type: "RANGE", fixed_amounts: null, currency: "GHS" },
      ],
    },
  },
  enabled_services: ["data_bundles", "airtime"],
};

describe("parseAirtimeCatalog", () => {
  it("reads the three Ghana networks and their limits", () => {
    const catalog = parseAirtimeCatalog(DOC_PAYLOAD);
    expect(catalog.available).toBe(true);
    expect(catalog.pricing).toBe("face_value");
    expect(catalog.networks).toEqual([
      { network: "MTN", min: 1, max: 1000, fixedAmounts: null, currency: "GHS" },
      { network: "Telecel", min: 1, max: 500, fixedAmounts: null, currency: "GHS" },
      { network: "AirtelTigo", min: 1, max: 500, fixedAmounts: null, currency: "GHS" },
    ]);
  });

  it("keeps fixed denominations when a network uses them", () => {
    const catalog = parseAirtimeCatalog({
      services: {
        airtime: {
          available: true,
          networks: [
            {
              network: "MTN",
              min_amount: 1,
              max_amount: 100,
              fixed_amounts: [5, 10, 20],
              currency: "GHS",
            },
          ],
        },
      },
    });
    expect(catalog.networks[0].fixedAmounts).toEqual([5, 10, 20]);
  });

  it("surfaces a switched-off service and its reason", () => {
    const catalog = parseAirtimeCatalog({
      services: { airtime: { available: false, reason: "team_service_off", networks: [] } },
    });
    expect(catalog.available).toBe(false);
    expect(catalog.reason).toBe("team_service_off");
    expect(catalog.networks).toEqual([]);
  });

  it("does not invent a network when the slice is missing", () => {
    const catalog = parseAirtimeCatalog({ services: {} });
    expect(catalog.available).toBe(false);
    expect(catalog.networks).toEqual([]);
  });

  it("drops networks with broken amount rules", () => {
    const catalog = parseAirtimeCatalog({
      services: {
        airtime: {
          available: true,
          networks: [
            { network: "MTN", min_amount: 0, max_amount: 100 },
            { network: "Telecel", min_amount: 10, max_amount: 5 },
            { network: "Vodafone", min_amount: 1, max_amount: 100 },
            { network: "AirtelTigo", min_amount: 1, max_amount: 100 },
          ],
        },
      },
    });
    expect(catalog.networks.map((n) => n.network)).toEqual(["AirtelTigo"]);
  });
});
