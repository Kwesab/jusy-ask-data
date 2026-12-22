import { CheckCircle2, CircleAlert, Clock3 } from "lucide-react";
import NetworkLogo from "@/components/NetworkLogo";
import { formatMoney, formatPhoneDisplay } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  networkLabel,
  purchaseStatusCopy,
  type PurchaseStatusTone,
} from "./receipt-model";

const TONE_ICON = {
  success: CheckCircle2,
  pending: Clock3,
  failed: CircleAlert,
} as const;

const CHIP_TONE: Record<PurchaseStatusTone, string> = {
  success: "border-emerald-200 bg-emerald-50 text-emerald-700",
  pending: "border-amber-200 bg-amber-50 text-amber-700",
  failed: "border-red-200 bg-red-50 text-red-700",
};

/** The small coloured state pill, shared by every post-payment surface. */
export function PurchaseStatusChip({
  status,
  className,
}: {
  status: unknown;
  className?: string;
}) {
  const copy = purchaseStatusCopy(status);
  const Icon = TONE_ICON[copy.tone];

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-[3px] text-[10.5px] font-semibold leading-none",
        CHIP_TONE[copy.tone],
        className,
      )}
    >
      <Icon className="h-3 w-3" aria-hidden="true" />
      {copy.chip}
    </span>
  );
}

export interface PurchaseTicketProps {
  network?: string | null;
  bundleSize?: string | null;
  recipient?: string | null;
  amount?: number | null;
  status?: unknown;
  /** Short reference shown on the torn-off foot of the ticket. */
  reference?: string | null;
  /** Plain line for the foot, e.g. where the money came from. */
  footnote?: string | null;
  className?: string;
}

/**
 * A pocket-sized version of the till slip for the moment right after paying:
 * what was bought, for which number, what it cost, and where it is. The full
 * slip is one tap away — this is the part that fits on one thumb's screen.
 */
export default function PurchaseTicket({
  network,
  bundleSize,
  recipient,
  amount,
  status,
  reference,
  footnote,
  className,
}: PurchaseTicketProps) {
  const label = networkLabel(network);
  const size = String(bundleSize ?? "").trim();
  const hasAmount = typeof amount === "number" && Number.isFinite(amount);

  return (
    <div
      className={cn(
        "overflow-hidden rounded-2xl border border-neutral-200 bg-white",
        className,
      )}
    >
      <div className="flex items-center gap-3 px-4 py-4">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-neutral-200 bg-neutral-50 p-1.5">
          <NetworkLogo network={network || "mtn"} className="h-8 w-8" />
        </span>

        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold leading-tight text-neutral-900">
            {[label, size].filter(Boolean).join(" ")}
          </p>
          <p className="mt-1 truncate font-mono text-[11.5px] leading-none text-neutral-500">
            {formatPhoneDisplay(recipient)}
          </p>
        </div>

        <div className="shrink-0 text-right">
          <p className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-neutral-400">
            Paid
          </p>
          <p className="mt-0.5 text-[17px] font-extrabold leading-none tabular-nums text-neutral-900">
            {hasAmount ? formatMoney(amount) : "—"}
          </p>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-dashed border-neutral-200 bg-neutral-50/80 px-4 py-2.5">
        <PurchaseStatusChip status={status} />
        {footnote ? (
          <span className="truncate text-[10.5px] font-medium text-neutral-500">
            {footnote}
          </span>
        ) : reference ? (
          <span
            className="min-w-0 truncate font-mono text-[10px] uppercase tracking-tight text-neutral-400"
            title={String(reference)}
          >
            {String(reference)}
          </span>
        ) : null}
      </div>
    </div>
  );
}
