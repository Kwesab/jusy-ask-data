import { describe, expect, it } from "vitest";
import { buildSinglePagePdf, receiptFilename } from "./exportReceipt";
import { plainTextReceipt } from "./ReceiptView";
import type { ReceiptCardProps } from "./ReceiptCard";

const SAMPLE_MODEL: ReceiptCardProps = {
  tone: "success",
  statusLabel: "Delivered",
  amountLabel: "Amount paid",
  amountPaid: 4.26,
  amountText: "1 GB",
  network: "MTN",
  title: "MTN Data Bundle",
  subtitle: "1 GB to 053 477 8823",
  price: 4.26,
  fee: 0,
  total: 4.26,
  details: [
    { label: "Service", value: "MTN Data Bundle" },
    { label: "Delivered to", value: "053 477 8823" },
    { label: "Order ID", value: "ord-123", mono: true },
  ],
  issuedAt: "03 Dec 2026, 01:45",
};

describe("receipt export helpers", () => {
  it("builds a valid single-page PDF with accurate xref offsets", () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
    const pdfBytes = buildSinglePagePdf(fakeJpeg, 1000, 1500);
    const pdfText = new TextDecoder("latin1").decode(pdfBytes);

    expect(pdfText.startsWith("%PDF-1.4\n")).toBe(true);
    expect(pdfText).toContain("/Filter /DCTDecode");
    expect(pdfText).toContain("/Width 1000 /Height 1500");
    expect(pdfText.trimEnd().endsWith("%%EOF")).toBe(true);

    const startXrefMatch = pdfText.match(/startxref\n(\d+)\n%%EOF/);
    expect(startXrefMatch).not.toBeNull();
    const xrefOffset = Number(startXrefMatch![1]);
    expect(pdfText.slice(xrefOffset, xrefOffset + 4)).toBe("xref");

    const entryMatches = [...pdfText.matchAll(/^(\d{10}) 00000 n $/gm)];
    expect(entryMatches).toHaveLength(5);
    entryMatches.forEach((match, idx) => {
      const objOffset = Number(match[1]);
      expect(pdfText.slice(objOffset, objOffset + 7)).toBe(`${idx + 1} 0 obj`);
    });
  });

  it("formats safe filenames for png and pdf downloads", () => {
    expect(receiptFilename("DS-J96EPH3L", "png")).toBe("BTN-receipt-DS-J96EPH3L.png");
    expect(receiptFilename("ref/with spaces?*", "pdf")).toBe("BTN-receipt-ref-with-spaces.pdf");
    expect(receiptFilename(undefined, "pdf")).toBe("BTN-receipt-receipt.pdf");
  });

  it("includes tracking URL only when passed and hides amounts when amountPaid is null", () => {
    const full = plainTextReceipt(SAMPLE_MODEL, "https://example.com/receipt/data/ord-123");
    expect(full).toContain("Amount paid: GHS 4.26");
    expect(full).toContain("Track receipt: https://example.com/receipt/data/ord-123");

    const masked = plainTextReceipt({
      ...SAMPLE_MODEL,
      amountLabel: "Data bundle",
      amountPaid: null,
    });
    expect(masked).toContain("Data bundle: 1 GB");
    expect(masked).not.toContain("GHS 4.26");
    expect(masked).not.toContain("Track receipt:");
  });
});

