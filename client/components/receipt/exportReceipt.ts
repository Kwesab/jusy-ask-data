import { formatMoney } from "@/lib/format";
import { SITE } from "@/seo/site";
import type { ReceiptCardProps, ReceiptTone } from "./ReceiptCard";

const CARD_WIDTH = 400;
const OUTER_PAD = 16;
const CANVAS_SCALE = 2.5;
const FONT_SANS =
  'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const FONT_MONO =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace';

const TONE_HEX: Record<ReceiptTone, string> = {
  success: "#34d399",
  pending: "#fcd34d",
  failed: "#f87171",
};

function networkLogoUrl(network: string): string | null {
  const lower = (network || "").toLowerCase();
  if (lower.includes("mtn")) {
    return "https://cdn.builder.io/api/v1/image/assets%2Fbc269ba1ae514c8cb5655e2af9bc5e6a%2Fee3073e4652c454699b2328fdbc7a8cb?format=webp&width=96";
  }
  if (lower.includes("telecel")) {
    return "https://cdn.builder.io/api/v1/image/assets%2Fbc269ba1ae514c8cb5655e2af9bc5e6a%2F62b36e8337274896a9f30d9b516412a5?format=webp&width=96";
  }
  if (lower.includes("at") || lower.includes("airteltigo")) {
    return "https://cdn.builder.io/api/v1/image/assets%2Fbc269ba1ae514c8cb5655e2af9bc5e6a%2F6c4a0ff5f390472b93465e6eac027df9?format=webp&width=96";
  }
  return null;
}

function loadCorsImage(url: string, timeoutMs = 1500): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);
    img.onload = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(img);
      }
    };
    img.onerror = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(null);
      }
    };
    img.src = url;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const value = String(text ?? "").trim();
  if (!value) return ["—"];
  const words = value.split(/\s+/);
  const lines: string[] = [];
  let current = "";

  const pushLongToken = (token: string) => {
    let chunk = "";
    for (const ch of token) {
      const next = chunk + ch;
      if (ctx.measureText(next).width > maxWidth && chunk) {
        lines.push(chunk);
        chunk = ch;
      } else {
        chunk = next;
      }
    }
    if (chunk) current = chunk;
  };

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      current = "";
    }
    if (ctx.measureText(word).width <= maxWidth) {
      current = word;
    } else {
      pushLongToken(word);
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : ["—"];
}

function detailTextValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return "—";
}

function drawFallbackNetworkBadge(
  ctx: CanvasRenderingContext2D,
  network: string,
  x: number,
  y: number,
  size: number,
) {
  const lower = (network || "").toLowerCase();
  let bg = "#e5e5e5";
  let fg = "#262626";
  let label = (network || "-").slice(0, 3).toUpperCase();

  if (lower.includes("mtn")) {
    bg = "#ffcc00";
    fg = "#111111";
    label = "MTN";
  } else if (lower.includes("telecel")) {
    bg = "#e60000";
    fg = "#ffffff";
    label = "TEL";
  } else if (lower.includes("airtel") || lower === "at") {
    bg = "#003399";
    fg = "#ffffff";
    label = "AT";
  }

  ctx.save();
  drawRoundedRect(ctx, x, y, size, size, 6);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.font = `700 11px ${FONT_SANS}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, x + size / 2, y + size / 2 + 0.5);
  ctx.restore();
}

function drawToneBadge(
  ctx: CanvasRenderingContext2D,
  tone: ReceiptTone,
  cx: number,
  cy: number,
) {
  const color = TONE_HEX[tone];
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  if (tone === "success") {
    ctx.moveTo(cx - 2.6, cy + 0.1);
    ctx.lineTo(cx - 0.6, cy + 2.2);
    ctx.lineTo(cx + 2.8, cy - 2);
  } else if (tone === "pending") {
    ctx.moveTo(cx, cy - 2.7);
    ctx.lineTo(cx, cy + 0.3);
    ctx.lineTo(cx + 2.1, cy + 1.5);
  } else {
    ctx.moveTo(cx, cy - 2.6);
    ctx.lineTo(cx, cy + 0.5);
    ctx.moveTo(cx, cy + 2.6);
    ctx.lineTo(cx, cy + 2.8);
  }
  ctx.stroke();
  ctx.restore();
}

export async function renderReceiptCanvas(
  model: ReceiptCardProps,
): Promise<HTMLCanvasElement> {
  const logoSrc = networkLogoUrl(model.network);
  const logoImgPromise = logoSrc ? loadCorsImage(logoSrc) : Promise.resolve(null);

  const scratch = document.createElement("canvas");
  const mctx = scratch.getContext("2d");
  if (!mctx) throw new Error("Canvas rendering is not supported on this device.");

  const website = SITE.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const cardPadX = 20;
  const innerWidth = CARD_WIDTH - cardPadX * 2;
  const showFeeBreakdown = model.amountPaid !== null && (model.fee ?? 0) > 0;

  // Pre-measure wrapped detail rows and footer paragraph
  interface MeasuredDetail {
    label: string;
    lines: string[];
    mono: boolean;
    height: number;
  }
  const measuredDetails: MeasuredDetail[] = model.details.map((item) => {
    const mono = Boolean(item.mono);
    mctx.font = `500 12.5px ${FONT_SANS}`;
    const labelWidth = mctx.measureText(item.label).width;
    const maxValWidth = Math.max(140, innerWidth - labelWidth - 20);
    mctx.font = mono
      ? `400 10.5px ${FONT_MONO}`
      : `500 12.5px ${FONT_SANS}`;
    const lines = wrapText(mctx, detailTextValue(item.value), maxValWidth);
    const lineHeight = mono ? 16 : 17;
    const height = 20 + lines.length * lineHeight;
    return { label: item.label, lines, mono, height };
  });

  mctx.font = `400 11px ${FONT_SANS}`;
  const supportSentence = `Keep this as proof of payment. Questions go to ${SITE.email} or ${website}.`;
  const supportLines = wrapText(mctx, supportSentence, innerWidth);

  const headerHeight = 20 + 36 + 30 + 16 + (model.amountPaid !== null ? 46 : 42) + 14 + 16 + 22;
  const productHeight = 20 + 42 + 16;
  const feeHeight = showFeeBreakdown ? 34 * 3 + 10 : 0;
  const detailsHeight = measuredDetails.reduce((sum, d) => sum + d.height, 0) + 6;
  const tearHeight = 40;
  const footerHeight = 16 + 6 + supportLines.length * 16 + 14 + 14 + 20;
  const cardHeight =
    headerHeight + productHeight + feeHeight + detailsHeight + tearHeight + footerHeight;

  const totalWidth = CARD_WIDTH + OUTER_PAD * 2;
  const totalHeight = cardHeight + OUTER_PAD * 2;

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(totalWidth * CANVAS_SCALE);
  canvas.height = Math.round(totalHeight * CANVAS_SCALE);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas rendering is not supported on this device.");

  ctx.scale(CANVAS_SCALE, CANVAS_SCALE);

  // Outer warm frame background
  ctx.fillStyle = "#ecebe7";
  ctx.fillRect(0, 0, totalWidth, totalHeight);

  const cardX = OUTER_PAD;
  const cardY = OUTER_PAD;

  // Soft border & white card body clipped to rounded corners
  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, CARD_WIDTH, cardHeight, 8);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.clip();

  // Black header band
  ctx.fillStyle = "#000000";
  ctx.fillRect(cardX, cardY, CARD_WIDTH, headerHeight);

  // Header top row: JAD mark + brand + "Receipt"
  const hx = cardX + cardPadX;
  let hy = cardY + 20;

  drawRoundedRect(ctx, hx, hy, 36, 36, 5);
  ctx.fillStyle = "#fbbf24";
  ctx.fill();
  ctx.fillStyle = "#000000";
  ctx.font = `800 10px ${FONT_SANS}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("JAD", hx + 18, hy + 18.5);

  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillStyle = "#ffffff";
  ctx.font = `600 14px ${FONT_SANS}`;
  ctx.fillText("JEHUCAL E-Business Centre", hx + 46, hy + 2);

  ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
  ctx.font = `400 11px ${FONT_SANS}`;
  ctx.fillText("Data and airtime, Ghana", hx + 46, hy + 20);

  ctx.textAlign = "right";
  ctx.fillStyle = "rgba(255, 255, 255, 0.65)";
  ctx.font = `400 11px ${FONT_SANS}`;
  ctx.fillText("Receipt", cardX + CARD_WIDTH - cardPadX, hy + 2);

  // Amount label
  hy += 36 + 28;
  ctx.textAlign = "left";
  ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
  ctx.font = `500 11px ${FONT_SANS}`;
  ctx.fillText(model.amountLabel, hx, hy);

  // Amount value
  hy += 18;
  if (model.amountPaid !== null) {
    ctx.fillStyle = "rgba(255, 255, 255, 0.6)";
    ctx.font = `600 16px ${FONT_SANS}`;
    ctx.textBaseline = "alphabetic";
    const ghsText = "GHS";
    ctx.fillText(ghsText, hx, hy + 38);
    const ghsW = ctx.measureText(ghsText).width;

    ctx.fillStyle = "#fbbf24";
    ctx.font = `700 48px ${FONT_SANS}`;
    ctx.fillText(
      formatMoney(model.amountPaid, { showSymbol: false }),
      hx + ghsW + 8,
      hy + 40,
    );
    hy += 46;
  } else {
    ctx.fillStyle = "#ffffff";
    ctx.font = `700 38px ${FONT_SANS}`;
    ctx.textBaseline = "top";
    ctx.fillText(model.amountText || "—", hx, hy);
    hy += 42;
  }

  // Status line
  hy += 12;
  drawToneBadge(ctx, model.tone, hx + 6.5, hy + 7);
  ctx.textBaseline = "top";
  ctx.fillStyle = TONE_HEX[model.tone];
  ctx.font = `500 12px ${FONT_SANS}`;
  ctx.fillText(model.statusLabel, hx + 19, hy + 0.5);

  // Product row
  let cy = cardY + headerHeight + 20;
  const logoImg = await logoImgPromise;
  drawRoundedRect(ctx, hx, cy, 40, 40, 6);
  ctx.strokeStyle = "#e5e5e5";
  ctx.lineWidth = 1;
  ctx.stroke();

  if (logoImg) {
    ctx.save();
    drawRoundedRect(ctx, hx + 4, cy + 4, 32, 32, 4);
    ctx.clip();
    ctx.drawImage(logoImg, hx + 4, cy + 4, 32, 32);
    ctx.restore();
  } else {
    drawFallbackNetworkBadge(ctx, model.network, hx + 4, cy + 4, 32);
  }

  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillStyle = "#171717";
  ctx.font = `600 14px ${FONT_SANS}`;
  ctx.fillText(model.title, hx + 52, cy + 3);

  ctx.fillStyle = "#737373";
  ctx.font = `400 12px ${FONT_SANS}`;
  const subLines = wrapText(ctx, model.subtitle, innerWidth - 52);
  ctx.fillText(subLines[0] || "", hx + 52, cy + 22);

  cy += 42 + 16;

  // Fee breakdown
  if (showFeeBreakdown) {
    const rows: Array<{ label: string; value: string; bold?: boolean; borderTop?: boolean }> = [
      { label: "Price", value: formatMoney(model.price) },
      { label: "Processing fee", value: formatMoney(model.fee ?? 0) },
      { label: "Total", value: formatMoney(model.total), bold: true, borderTop: true },
    ];
    for (const r of rows) {
      if (r.borderTop) {
        ctx.strokeStyle = "#171717";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(hx, cy);
        ctx.lineTo(cardX + CARD_WIDTH - cardPadX, cy);
        ctx.stroke();
      }
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillStyle = r.bold ? "#171717" : "#737373";
      ctx.font = `${r.bold ? 600 : 400} ${r.bold ? 13 : 12.5}px ${FONT_SANS}`;
      ctx.fillText(r.label, hx, cy + 17);

      ctx.textAlign = "right";
      ctx.fillStyle = "#171717";
      ctx.font = `${r.bold ? 600 : 500} ${r.bold ? 13 : 12.5}px ${FONT_SANS}`;
      ctx.fillText(r.value, cardX + CARD_WIDTH - cardPadX, cy + 17);

      if (!r.borderTop) {
        ctx.strokeStyle = "rgba(229, 229, 229, 0.85)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(hx, cy + 34);
        ctx.lineTo(cardX + CARD_WIDTH - cardPadX, cy + 34);
        ctx.stroke();
      }
      cy += 34;
    }
    cy += 10;
  }

  // Detail rows
  measuredDetails.forEach((detail, index) => {
    const rowTop = cy + 10;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.fillStyle = "#737373";
    ctx.font = `400 12.5px ${FONT_SANS}`;
    ctx.fillText(detail.label, hx, rowTop);

    ctx.textAlign = "right";
    ctx.fillStyle = "#171717";
    ctx.font = detail.mono
      ? `400 10.5px ${FONT_MONO}`
      : `500 12.5px ${FONT_SANS}`;
    const lineHeight = detail.mono ? 16 : 17;
    detail.lines.forEach((line, lineIdx) => {
      ctx.fillText(
        line,
        cardX + CARD_WIDTH - cardPadX,
        rowTop + (detail.mono ? 1.5 : 0) + lineIdx * lineHeight,
      );
    });

    if (index < measuredDetails.length - 1) {
      ctx.strokeStyle = "#f5f5f5";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, cy + detail.height);
      ctx.lineTo(cardX + CARD_WIDTH - cardPadX, cy + detail.height);
      ctx.stroke();
    }
    cy += detail.height;
  });

  // Tear line + edge notches
  const tearY = cy + tearHeight / 2;
  ctx.save();
  ctx.strokeStyle = "#d4d4d4";
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(hx, tearY);
  ctx.lineTo(cardX + CARD_WIDTH - cardPadX, tearY);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = "#ecebe7";
  ctx.beginPath();
  ctx.arc(cardX, tearY, 10, 0, Math.PI * 2);
  ctx.arc(cardX + CARD_WIDTH, tearY, 10, 0, Math.PI * 2);
  ctx.fill();

  // Footer
  let fy = cy + tearHeight;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillStyle = "#171717";
  ctx.font = `600 12px ${FONT_SANS}`;
  ctx.fillText("Thanks for choosing JEHUCAL E-Business Centre.", hx, fy);

  fy += 20;
  ctx.fillStyle = "#737373";
  ctx.font = `400 11px ${FONT_SANS}`;
  supportLines.forEach((line, idx) => {
    ctx.fillText(line, hx, fy + idx * 16);
  });

  fy += supportLines.length * 16 + 12;
  ctx.fillStyle = "#a3a3a3";
  ctx.font = `400 10px ${FONT_MONO}`;
  ctx.fillText(`Issued ${model.issuedAt}`, hx, fy);

  ctx.restore();

  // Subtle outer card border
  drawRoundedRect(ctx, cardX, cardY, CARD_WIDTH, cardHeight, 8);
  ctx.strokeStyle = "rgba(0, 0, 0, 0.1)";
  ctx.lineWidth = 1;
  ctx.stroke();

  return canvas;
}

export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not create PNG image."));
    }, "image/png");
  });
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Assemble a valid single-page PDF 1.4 document embedding a baseline JPEG image.
 * Pure client-side generation with zero external PDF dependencies.
 */
export function buildSinglePagePdf(
  jpegBytes: Uint8Array,
  pixelWidth: number,
  pixelHeight: number,
): Uint8Array {
  const pageWidth = 595.28; // A4 width in pt
  const margin = 48;
  const maxDrawWidth = 340;
  const aspect = pixelHeight / Math.max(1, pixelWidth);
  const drawWidth = Math.min(maxDrawWidth, pageWidth - margin * 2);
  const drawHeight = drawWidth * aspect;
  const pageHeight = Math.max(841.89, drawHeight + margin * 2);
  const x = (pageWidth - drawWidth) / 2;
  const y = pageHeight - margin - drawHeight;

  const contentStream = `q\n${drawWidth.toFixed(2)} 0 0 ${drawHeight.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm\n/Im0 Do\nQ\n`;
  const encoder = new TextEncoder();

  const chunks: Uint8Array[] = [];
  let offset = 0;
  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    chunks.push(b);
    offset += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    offset += b.length;
  };

  const offsets: number[] = [0];
  pushStr("%PDF-1.4\n");
  pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  offsets.push(offset);
  pushStr("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  offsets.push(offset);
  pushStr("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");

  offsets.push(offset);
  pushStr(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth.toFixed(2)} ${pageHeight.toFixed(2)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`,
  );

  offsets.push(offset);
  pushStr(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`,
  );
  pushBytes(jpegBytes);
  pushStr("\nendstream\nendobj\n");

  offsets.push(offset);
  pushStr(
    `5 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`,
  );

  const xrefOffset = offset;
  pushStr(`xref\n0 ${offsets.length}\n`);
  pushStr("0000000000 65535 f \n");
  for (let i = 1; i < offsets.length; i++) {
    pushStr(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );

  const output = new Uint8Array(offset);
  let cursor = 0;
  for (const chunk of chunks) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }
  return output;
}

export async function exportReceiptPng(model: ReceiptCardProps): Promise<Blob> {
  const canvas = await renderReceiptCanvas(model);
  return canvasToPngBlob(canvas);
}

export async function exportReceiptPdf(model: ReceiptCardProps): Promise<Blob> {
  const canvas = await renderReceiptCanvas(model);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.94);
  const base64 = dataUrl.split(",")[1] || "";
  const jpegBytes = base64ToBytes(base64);
  const pdfBytes = buildSinglePagePdf(jpegBytes, canvas.width, canvas.height);
  const buffer = new ArrayBuffer(pdfBytes.byteLength);
  new Uint8Array(buffer).set(pdfBytes);
  return new Blob([buffer], { type: "application/pdf" });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function receiptFilename(
  reference: string | undefined,
  ext: "png" | "pdf",
): string {
  const clean = String(reference || "receipt")
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `JAD-receipt-${clean || "order"}.${ext}`;
}
