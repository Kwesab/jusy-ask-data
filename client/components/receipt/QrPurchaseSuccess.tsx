import { Link } from "react-router-dom";
import {
  Check,
  CheckCircle2,
  Copy,
  ReceiptText,
  ShieldCheck,
} from "lucide-react";
import ReceiptCard from "./ReceiptCard";
import ReceiptDownloadButton from "./ReceiptDownloadButton";
import { purchaseStatusCopy, qrReceipt } from "./receipt-model";

export interface QrPurchaseSuccessProps {
  /** The order status the server last reported. */
  status: string | null;
  /** The agent whose link the buyer paid through. */
  agentName: string;
  network?: string | null;
  bundleSize?: string | null;
  recipient?: string | null;
  amount?: number | null;
  /** The Paystack reference — the guest's only handle on this order. */
  reference?: string | null;
  orderId?: string | null;
  createdAt?: string | null;
  completedAt?: string | null;
  onTrack: () => void;
  onCopyReference: () => void;
  copiedReference?: boolean;
}

/**
 * The guest's confirmation after paying through an agent's QR link. There is
 * no account behind this page, so the ticket itself is the proof: the real
 * till slip, a PDF of it, and the reference in plain text to copy.
 */
export default function QrPurchaseSuccess({
  status,
  agentName,
  network,
  bundleSize,
  recipient,
  amount,
  reference,
  orderId,
  createdAt,
  completedAt,
  onTrack,
  onCopyReference,
  copiedReference = false,
}: QrPurchaseSuccessProps) {
  const copy = purchaseStatusCopy(status);

  // The store's public view is the source of truth; these fallbacks let the
  // ticket render from the callback URL while that view is still loading.
  const hasFacts = Boolean(bundleSize || recipient || amount);
  const ticket = hasFacts
    ? qrReceipt(
        {
          orderId,
          reference,
          status: status || "pending",
          packageSize: bundleSize,
          network,
          recipientPhone: recipient,
          amount: amount ?? 0,
          createdAt: createdAt || new Date().toISOString(),
          completedAt: completedAt || null,
        },
        { showAmount: true, maskRecipient: false },
      )
    : null;

  return (
    <div className="relative min-h-[100dvh] overflow-hidden bg-neutral-950">
      {/* Two soft lights keep the page from reading as a black hole. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-32 left-1/2 h-80 w-80 -translate-x-1/2 rounded-full bg-emerald-500/20 blur-[110px]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-40 -right-10 h-72 w-72 rounded-full bg-amber-500/10 blur-[100px]"
      />

      <main className="relative mx-auto flex min-h-[100dvh] w-full max-w-md flex-col px-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
        <header className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[6px] bg-amber-400 text-[10px] font-extrabold tracking-tight text-black">
              BTN
            </span>
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold leading-tight text-white">
                {agentName}
              </p>
              <p className="text-[11px] leading-tight text-white/40">Receipt</p>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[10px] font-medium text-white/50">
            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
            Paystack
          </span>
        </header>

        <div className="mt-7 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-emerald-500/30 bg-emerald-500/15">
            <CheckCircle2 className="h-7 w-7 text-emerald-400" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-[26px] font-extrabold leading-tight tracking-tight text-white">
            Payment successful
          </h1>
          <p className="mx-auto mt-2 max-w-[20rem] text-[13px] leading-relaxed text-white/55">
            {copy.detail}
          </p>
        </div>

        <div className="mt-6">
          {ticket ? (
            <div className="rounded-2xl bg-white p-2 shadow-2xl shadow-black/50">
              <ReceiptCard {...ticket} />
            </div>
          ) : (
            <div
              aria-busy="true"
              aria-label="Loading your receipt"
              className="space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5"
            >
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 animate-pulse rounded-lg bg-white/10" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-1/2 animate-pulse rounded bg-white/10" />
                  <div className="h-2.5 w-1/3 animate-pulse rounded bg-white/10" />
                </div>
              </div>
              <div className="h-9 w-2/5 animate-pulse rounded bg-white/10" />
              <div className="space-y-2.5 pt-2">
                {[0, 1, 2].map((row) => (
                  <div key={row} className="flex justify-between gap-6">
                    <div className="h-2.5 w-1/4 animate-pulse rounded bg-white/10" />
                    <div className="h-2.5 w-1/3 animate-pulse rounded bg-white/10" />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {reference && (
          <div className="mt-5 space-y-1">
            <button
              type="button"
              onClick={onTrack}
              className="inline-flex h-11 w-full items-center justify-center rounded-xl border border-white/15 bg-white/5 text-xs font-semibold text-white transition-colors hover:bg-white/10"
            >
              Track this order
            </button>
            <button
              type="button"
              onClick={onCopyReference}
              className="inline-flex w-full items-center justify-center gap-1.5 py-2 text-[11.5px] font-medium text-white/45 transition-colors hover:text-white/80"
            >
              {copiedReference ? (
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {copiedReference ? "Reference copied" : "Copy payment reference"}
            </button>
          </div>
        )}

        <p className="mt-4 pb-2 text-center text-[11px] leading-relaxed text-white/30">
          Keep this page as proof of payment — bookmark it or download the PDF.
        </p>
      </main>

      {/* The two things a guest came for stay in reach while the slip scrolls. */}
      {reference && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-white/10 bg-neutral-950/85 backdrop-blur">
          <div className="mx-auto flex w-full max-w-md gap-2 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
            <ReceiptDownloadButton
              kind="qr"
              orderId={reference}
              variant="solid"
              label="Download PDF"
              className="h-12 flex-1 justify-center rounded-xl text-sm"
            />
            <Link
              to={`/receipt/qr/${encodeURIComponent(reference)}`}
              className="inline-flex h-12 flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 text-sm font-semibold text-white transition-colors hover:bg-white/10"
            >
              <ReceiptText className="h-4 w-4" />
              Full receipt
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
