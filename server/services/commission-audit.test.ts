import { describe, expect, it } from "vitest";
import { classifyCommissionGap } from "./commission-audit";

const raw = (over: Record<string, unknown>): any => ({
  id: "o1",
  external_reference: null,
  phone_number: null,
  package_name: "MTN 3GB",
  package_id: "p1",
  amount: 13.2,
  payment_method: null,
  completed_at: null,
  buyer_name: "Ruth",
  buyer_role: "sub-agent",
  referrer_id: "agent-1",
  base_price_at_purchase: 13.0,
  base_price: 13.5,
  sub_agent_price: 13.2,
  ...over,
});

describe("classifyCommissionGap", () => {
  it("settles a sub-agent sale against the base price at purchase", () => {
    // The base later moved to 13.50; the sale was 13.20 against 13.00, so
    // GHS 0.20 is owed rather than silently skipped.
    const r = classifyCommissionGap(raw({}));
    expect(r.reason).toBe("owes_commission");
    expect(r.owed).toBe(0.2);
  });

  it("marks an order below the purchase-time base as a price problem", () => {
    const r = classifyCommissionGap(raw({ amount: 12.9, base_price_at_purchase: 13.0, sub_agent_price: 12.9 }));
    expect(r.reason).toBe("price_below_base");
    expect(r.owed).toBe(0);
  });

  it("asks for a human when there is no purchase-time price", () => {
    const r = classifyCommissionGap(raw({ base_price_at_purchase: null, amount: 13.4, base_price: 13.5 }));
    expect(r.reason).toBe("needs_review");
  });

  it("does not pay an agent buying for themselves", () => {
    const r = classifyCommissionGap(raw({ buyer_role: "agent", referrer_id: null, amount: 13.5, base_price: 13.5, base_price_at_purchase: 13.5 }));
    expect(r.reason).toBe("by_design");
    expect(r.owed).toBe(0);
  });

  it("pays a referred customer's agent the guest-price margin", () => {
    const r = classifyCommissionGap(raw({ buyer_role: "customer", amount: 5, base_price: 4, base_price_at_purchase: 4, sub_agent_price: null }));
    expect(r.reason).toBe("owes_commission");
    expect(r.owed).toBe(1);
  });

  it("cannot price an order whose package is gone", () => {
    const r = classifyCommissionGap(raw({ package_id: null, base_price: null, base_price_at_purchase: null }));
    expect(r.reason).toBe("missing_package");
  });

  it("splits a sub-agent QR sale between the link owner and the referrer", () => {
    const r = classifyCommissionGap(
      raw({ payment_method: "paystack", amount: 15, base_price_at_purchase: 12, base_price: 12.5, sub_agent_price: 13 }),
    );
    expect(r.reason).toBe("owes_commission");
    expect(r.owed).toBe(3); // link owner 2.00 + referrer 1.00
  });
});
