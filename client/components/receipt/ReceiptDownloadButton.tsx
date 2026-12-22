import { useState, type MouseEvent } from "react";
import { Check, Download, Loader2 } from "lucide-react";
import { notify } from "@/components/app/notify";
import { cn } from "@/lib/utils";
import {
  downloadBlob,
  exportReceiptPdf,
  receiptFilename,
} from "./exportReceipt";
import { loadReceiptOrder } from "./receipt-api";
import {
  buildReceiptModel,
  receiptReference,
  type ReceiptKind,
} from "./receipt-model";

type DownloadState = "idle" | "loading" | "done";

export interface ReceiptDownloadButtonProps {
  kind: ReceiptKind;
  orderId: string;
  /** `icon` fits a table row; `outline` is a normal labelled button. */
  variant?: "icon" | "outline" | "solid";
  label?: string;
  className?: string;
}

/**
 * One tap from any order list to the same PDF the receipt page makes.
 *
 * It re-reads the order from the server instead of trusting the row on screen,
 * so the download cannot show an old amount or someone else's order.
 */
export default function ReceiptDownloadButton({
  kind,
  orderId,
  variant = "outline",
  label = "Receipt",
  className,
}: ReceiptDownloadButtonProps) {
  const [state, setState] = useState<DownloadState>("idle");

  const handleDownload = async (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (state === "loading") return;

    setState("loading");
    try {
      const order = await loadReceiptOrder(kind, orderId);
      const model = buildReceiptModel(kind, order, {
        showAmount: true,
        maskRecipient: false,
      });
      const blob = await exportReceiptPdf(model);
      downloadBlob(
        blob,
        receiptFilename(receiptReference(kind, order), "pdf"),
      );
      setState("done");
      notify.success("Receipt downloaded.");
      window.setTimeout(() => setState("idle"), 2200);
    } catch (error) {
      setState("idle");
      notify.error(error, "Could not download that receipt. Try again.");
    }
  };

  const Icon =
    state === "loading" ? Loader2 : state === "done" ? Check : Download;
  const iconClass = cn(
    "h-4 w-4 shrink-0",
    state === "loading" && "animate-spin",
  );
  const accessibleLabel =
    state === "loading"
      ? "Preparing receipt"
      : state === "done"
        ? "Receipt downloaded"
        : `Download receipt as PDF`;

  if (variant === "icon") {
    return (
      <button
        type="button"
        onClick={handleDownload}
        disabled={state === "loading"}
        aria-label={accessibleLabel}
        title={accessibleLabel}
        className={cn(
          "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-500 transition-colors hover:bg-neutral-50 hover:text-neutral-900 disabled:cursor-wait disabled:opacity-60",
          state === "done" && "border-emerald-200 text-emerald-600",
          className,
        )}
      >
        <Icon className={iconClass} />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleDownload}
      disabled={state === "loading"}
      aria-label={accessibleLabel}
      title={accessibleLabel}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors disabled:cursor-wait disabled:opacity-60",
        variant === "solid"
          ? "bg-amber-400 text-neutral-950 hover:bg-amber-300"
          : "border border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50",
        className,
      )}
    >
      <Icon className={iconClass} />
      {state === "done" ? "Saved" : label}
    </button>
  );
}
