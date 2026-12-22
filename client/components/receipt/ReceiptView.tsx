import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  Loader2,
  Printer,
  Share2,
} from "lucide-react";
import ReceiptCard, { type ReceiptCardProps, type ReceiptTone } from "./ReceiptCard";
import {
  downloadBlob,
  exportReceiptPdf,
  exportReceiptPng,
  receiptFilename,
} from "./exportReceipt";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface ReceiptViewProps {
  model: ReceiptCardProps;
  referenceLabel?: string;
  backTo: string;
  backLabel: string;
  showAmount: boolean;
  maskRecipient: boolean;
  onShowAmountChange: (value: boolean) => void;
  onMaskRecipientChange: (value: boolean) => void;
}

const STATUS_TEXT_COLOR: Record<ReceiptTone, string> = {
  success: "text-emerald-700",
  pending: "text-amber-700",
  failed: "text-red-700",
};

export function plainTextReceipt(
  model: ReceiptCardProps,
  trackingUrl?: string,
): string {
  const lines = [
    "JEHUCAL E-Business Centre — receipt",
    model.statusLabel,
    model.amountPaid !== null
      ? `${model.amountLabel}: ${formatMoney(model.amountPaid)}`
      : `${model.amountLabel}: ${model.amountText || "—"}`,
    `${model.title} — ${model.subtitle}`,
  ];
  if (model.amountPaid !== null) {
    lines.push(`Price: ${formatMoney(model.price)}`);
    if (model.fee > 0) lines.push(`Processing fee: ${formatMoney(model.fee)}`);
    lines.push(`Total: ${formatMoney(model.total)}`);
  }
  lines.push("");
  for (const item of model.details) {
    if (typeof item.value === "string" || typeof item.value === "number") {
      lines.push(`${item.label}: ${item.value}`);
    }
  }
  if (trackingUrl) {
    lines.push("", `Track receipt: ${trackingUrl}`);
  }
  lines.push("", "Issued by JEHUCAL E-Business Centre");
  return lines.join("\n");
}

function ToggleRow({
  title,
  subtitle,
  checked,
  onChange,
}: {
  title: string;
  subtitle: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left transition-colors hover:bg-neutral-50/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-neutral-900/20"
    >
      <span className="min-w-0">
        <span className="block text-[14px] font-semibold text-neutral-900">
          {title}
        </span>
        <span className="mt-0.5 block text-[12px] leading-snug text-neutral-500">
          {subtitle}
        </span>
      </span>
      <span
        aria-hidden="true"
        className={cn(
          "relative h-6 w-11 shrink-0 rounded-full transition-colors",
          checked ? "bg-amber-500" : "bg-neutral-300",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-xs transition-[left]",
            checked ? "left-[22px]" : "left-0.5",
          )}
        />
      </span>
    </button>
  );
}

/**
 * Screen chrome around the receipt: privacy/display switches, framed preview,
 * share sheet (image/text), PNG download, PDF download, copy text, and print.
 * The receipt card itself stays a single printable document.
 */
export default function ReceiptView({
  model,
  referenceLabel,
  backTo,
  backLabel,
  showAmount,
  maskRecipient,
  onShowAmountChange,
  onMaskRecipientChange,
}: ReceiptViewProps) {
  const [busy, setBusy] = useState<"share" | "image" | "pdf" | null>(null);
  const [done, setDone] = useState<"share" | "image" | "pdf" | "text" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => setDone(null), 2200);
    return () => window.clearTimeout(timer);
  }, [done]);

  const trackingUrl = maskRecipient ? undefined : window.location.href;

  const copyToClipboard = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      window.prompt("Copy this receipt", value);
      return true;
    }
  };

  const handleCopyText = async () => {
    setActionError(null);
    await copyToClipboard(plainTextReceipt(model, trackingUrl));
    setDone("text");
  };

  const handleSaveImage = async () => {
    setActionError(null);
    setBusy("image");
    try {
      const blob = await exportReceiptPng(model);
      downloadBlob(blob, receiptFilename(referenceLabel, "png"));
      setDone("image");
    } catch (error: any) {
      setActionError(error?.message || "Could not save the receipt image.");
    } finally {
      setBusy(null);
    }
  };

  const handleDownloadPdf = async () => {
    setActionError(null);
    setBusy("pdf");
    try {
      const blob = await exportReceiptPdf(model);
      downloadBlob(blob, receiptFilename(referenceLabel, "pdf"));
      setDone("pdf");
    } catch (error: any) {
      setActionError(error?.message || "Could not create the receipt PDF.");
    } finally {
      setBusy(null);
    }
  };

  const handleShare = async () => {
    setActionError(null);
    const text = plainTextReceipt(model, trackingUrl);

    if (typeof navigator.share === "function") {
      setBusy("share");
      try {
        const pngBlob = await exportReceiptPng(model);
        const file = new File([pngBlob], receiptFilename(referenceLabel, "png"), {
          type: "image/png",
        });
        if (
          typeof navigator.canShare === "function" &&
          navigator.canShare({ files: [file] })
        ) {
          await navigator.share({
            files: [file],
            title: "JEHUCAL E-Business Centre receipt",
            text,
          });
          setDone("share");
          return;
        }
      } catch (error: any) {
        if (error?.name === "AbortError") return;
        // Fall through to text/URL share if file sharing isn't supported.
      } finally {
        setBusy(null);
      }

      try {
        await navigator.share({
          title: "JEHUCAL E-Business Centre receipt",
          text,
          ...(trackingUrl ? { url: trackingUrl } : {}),
        });
        setDone("share");
        return;
      } catch (error: any) {
        if (error?.name === "AbortError") return;
      }
    }

    await copyToClipboard(text);
    setDone("share");
  };

  const heading =
    model.tone === "pending" ? "Order confirmation" : "Order receipt";

  return (
    <div className="mx-auto w-full max-w-[440px] print:max-w-none">
      {/* Top header */}
      <header className="flex items-center justify-between gap-3 print:hidden">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            to={backTo}
            aria-label={backLabel}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-neutral-700 transition-colors hover:bg-black/5 hover:text-neutral-900"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <div className="min-w-0">
            <h1 className="truncate text-[16px] font-bold leading-tight text-neutral-900">
              {heading}
            </h1>
            <p className="mt-0.5 flex items-center gap-1.5 truncate text-[12px] text-neutral-500">
              {referenceLabel && (
                <>
                  <span className="truncate font-mono">{referenceLabel}</span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span className={cn("font-semibold", STATUS_TEXT_COLOR[model.tone])}>
                {model.statusLabel}
              </span>
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            aria-label="Print receipt"
            title="Print receipt"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-black/10 bg-white/80 text-neutral-700 transition-colors hover:bg-white hover:text-neutral-900"
          >
            <Printer className="h-4 w-4" />
          </button>
          <span
            aria-hidden="true"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-black/10 bg-amber-400 text-[10px] font-extrabold tracking-tight text-black"
          >
            BTN
          </span>
        </div>
      </header>

      {/* Stacked toggles */}
      <section className="mt-4 divide-y divide-neutral-100 overflow-hidden rounded-2xl border border-black/10 bg-white print:hidden">
        <ToggleRow
          title="Show amount"
          subtitle={
            showAmount
              ? `${formatMoney(model.total)} paid`
              : "Amount hidden on receipt"
          }
          checked={showAmount}
          onChange={onShowAmountChange}
        />
        <ToggleRow
          title="Hide part of the number"
          subtitle="For when you forward or post this receipt. Also leaves out the tracking link."
          checked={maskRecipient}
          onChange={onMaskRecipientChange}
        />
      </section>

      {/* Preview label + framed receipt card */}
      <div className="mt-5 flex items-center justify-between gap-2 px-0.5 print:hidden">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
          {model.tone === "pending" ? "Your confirmation" : "Your receipt"}
        </p>
        <p className="text-[11px] text-neutral-500">
          Exactly what you save or share
        </p>
      </div>

      <div className="mt-2 flex justify-center rounded-2xl border border-black/5 bg-[#e2dfd7] p-3 sm:p-4 print:mt-0 print:border-0 print:bg-transparent print:p-0">
        <ReceiptCard {...model} />
      </div>

      {/* Bottom functional actions */}
      <div className="mt-4 space-y-2.5 print:hidden">
        {actionError && (
          <p
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
          >
            {actionError}
          </p>
        )}

        <button
          type="button"
          onClick={handleDownloadPdf}
          disabled={busy !== null}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-amber-400 text-[14px] font-semibold text-neutral-950 shadow-xs transition-colors hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-70"
        >
          {busy === "pdf" ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : done === "pdf" ? (
            <Check className="h-4 w-4" />
          ) : (
            <Download className="h-4 w-4" />
          )}
          {busy === "pdf"
            ? "Preparing PDF…"
            : done === "pdf"
              ? "PDF saved"
              : "Download PDF"}
        </button>

        <div className="grid grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={handleSaveImage}
            disabled={busy !== null}
            className="flex flex-col items-center justify-center gap-1 rounded-xl border border-black/10 bg-white px-2 py-2.5 text-[12px] font-medium text-neutral-800 transition-colors hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy === "image" ? (
              <Loader2 className="h-4 w-4 animate-spin text-amber-600" />
            ) : done === "image" ? (
              <Check className="h-4 w-4 text-emerald-600" />
            ) : (
              <Download className="h-4 w-4 text-amber-600" />
            )}
            <span>{done === "image" ? "Saved" : "Save image"}</span>
          </button>

          <button
            type="button"
            onClick={handleShare}
            disabled={busy !== null}
            className="flex flex-col items-center justify-center gap-1 rounded-xl border border-black/10 bg-white px-2 py-2.5 text-[12px] font-medium text-neutral-800 transition-colors hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy === "share" ? (
              <Loader2 className="h-4 w-4 animate-spin text-amber-600" />
            ) : done === "share" ? (
              <Check className="h-4 w-4 text-emerald-600" />
            ) : (
              <Share2 className="h-4 w-4 text-amber-600" />
            )}
            <span>{done === "share" ? "Shared" : "Share"}</span>
          </button>

          <button
            type="button"
            onClick={handleCopyText}
            disabled={busy !== null}
            className="flex flex-col items-center justify-center gap-1 rounded-xl border border-black/10 bg-white px-2 py-2.5 text-[12px] font-medium text-neutral-800 transition-colors hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {done === "text" ? (
              <Check className="h-4 w-4 text-emerald-600" />
            ) : (
              <Copy className="h-4 w-4 text-amber-600" />
            )}
            <span>{done === "text" ? "Copied" : "Copy text"}</span>
          </button>
        </div>

        <div className="flex items-center justify-between gap-3 px-0.5 pt-0.5">
          <p className="text-[11px] leading-snug text-neutral-500">
            The PDF and image match the receipt above.
          </p>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-neutral-600 underline decoration-neutral-300 underline-offset-2 hover:text-neutral-900"
          >
            <Printer className="h-3 w-3" />
            Print
          </button>
        </div>
      </div>
    </div>
  );
}
