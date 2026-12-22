import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import QrPurchaseSuccess from "./QrPurchaseSuccess";

/**
 * The guest side of a QR sale: no account, no session — only this page. It has
 * to carry the proof of payment and both downloads on its own.
 */

const render = (props: Partial<Parameters<typeof QrPurchaseSuccess>[0]> = {}) =>
  renderToString(
    <MemoryRouter>
      <QrPurchaseSuccess
        status="processing"
        agentName="Billion Tech Nest"
        network="mtn"
        bundleSize="10GB"
        recipient="0599657973"
        amount={43}
        reference="CUST_REQ_9F2C7B41A8"
        orderId="ea50e089-faba-415e-b7ef-cde8ee8bd778"
        createdAt="2026-12-06T11:05:00.000Z"
        onTrack={() => {}}
        onCopyReference={() => {}}
        {...props}
      />
    </MemoryRouter>,
  );

describe("QrPurchaseSuccess", () => {
  it("confirms the payment even while the bundle is still processing", () => {
    const html = render();
    expect(html).toContain("Payment successful");
    expect(html).toContain("on its way");
  });

  it("shows the till slip with what was bought and what was paid", () => {
    const html = render();
    expect(html).toContain("43.00");
    expect(html).toContain("10GB");
    expect(html).toContain("059 965 7973");
    expect(html).toContain("CUST_REQ_9F2C7B41A8");
  });

  it("keeps the downloads reachable from the confirmation", () => {
    const html = render();
    expect(html).toContain("Download PDF");
    expect(html).toContain("/receipt/qr/CUST_REQ_9F2C7B41A8");
    expect(html).toContain("Full receipt");
  });

  it("does not claim delivery before the network confirms", () => {
    const html = render();
    expect(html).not.toContain("Delivered on");
    expect(html).toContain("Processing");
  });
});
