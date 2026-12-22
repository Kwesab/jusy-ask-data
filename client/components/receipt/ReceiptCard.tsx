import type { ReactNode } from "react";
import {
  CheckCircle2,
  CircleAlert,
  Clock3,
  type LucideIcon,
} from "lucide-react";
import NetworkLogo from "@/components/NetworkLogo";
import { formatMoney } from "@/lib/format";
import { SITE } from "@/seo/site";
import { cn } from "@/lib/utils";

export type ReceiptTone = "success" | "pending" | "failed";

export interface ReceiptDetail {
  label: string;
  value: ReactNode;
  /** IDs and references read better in a monospace, wrapping style. */
  mono?: boolean;
}

export interface ReceiptCardProps {
  tone: ReceiptTone;
  statusLabel: string;
  /** "Amount paid" normally; the bundle size when the amount is hidden. */
  amountLabel: string;
  /** `null` hides the money and shows `amountText` instead. */
  amountPaid: number | null;
  amountText?: string;
  network: string;
  title: string;
  subtitle: string;
  price: number;
  fee?: number;
  total: number;
  details: ReceiptDetail[];
  issuedAt: string;
}

const TONE: Record<ReceiptTone, { Icon: LucideIcon; label: string }> = {
  success: { Icon: CheckCircle2, label: "text-emerald-400 print:text-neutral-700" },
  pending: { Icon: Clock3, label: "text-amber-300 print:text-neutral-700" },
  failed: { Icon: CircleAlert, label: "text-red-400 print:text-neutral-700" },
};

/**
 * A till slip, not a dashboard card. The amount sits inside the black band
 * in the same amber as the JAD mark; everything under it is plain ruled
 * paper. No gradients, no floating panels, no shadow.
 */
export default function ReceiptCard({
  tone,
  statusLabel,
  amountLabel,
  amountPaid,
  amountText,
  network,
  title,
  subtitle,
  price,
  fee = 0,
  total,
  details,
  issuedAt,
}: ReceiptCardProps) {
  const { Icon, label: toneLabel } = TONE[tone];
  const website = SITE.url.replace(/^https?:\/\//, "").replace(/\/$/, "");

  return (
    <article
      aria-label="Payment receipt"
      className="relative w-full max-w-[400px] overflow-hidden rounded-lg border border-black/10 bg-white print:max-w-none print:rounded-none print:border-0"
    >
      <header className="bg-black px-5 pb-6 pt-5 text-white print:border-b-2 print:border-neutral-900 print:bg-white print:text-neutral-900">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[5px] bg-amber-400 text-[10px] font-extrabold tracking-tight text-black print:border print:border-neutral-900 print:bg-white print:text-neutral-900"
            >
              BTN
            </span>
            <div>
              <p className="text-[14px] font-semibold leading-tight">
                JEHUCAL E-Business Centre
              </p>
              <p className="mt-0.5 text-[11px] leading-none text-white/50 print:text-neutral-500">
                Data and airtime, Ghana
              </p>
            </div>
          </div>
          <p className="pt-0.5 text-[11px] text-white/60 print:text-neutral-500">
            Receipt
          </p>
        </div>

        <p className="mt-8 text-[11px] font-medium text-white/50 print:text-neutral-500">
          {amountLabel}
        </p>
        <div className="mt-1 flex items-baseline gap-2">
          {amountPaid !== null ? (
            <>
              <span className="text-[16px] font-semibold text-white/55 print:text-neutral-500">
                GHS
              </span>
              <span className="text-[54px] font-bold leading-[0.85] tracking-[-0.035em] tabular-nums text-amber-400 print:text-neutral-900">
                {formatMoney(amountPaid, { showSymbol: false })}
              </span>
            </>
          ) : (
            <span className="text-[42px] font-bold leading-none tracking-[-0.02em] text-white print:text-neutral-900">
              {amountText || "—"}
            </span>
          )}
        </div>

        <div className="mt-3 flex items-center gap-1.5">
          <Icon className={cn("h-3.5 w-3.5", toneLabel)} aria-hidden="true" />
          <span className={cn("text-xs font-medium", toneLabel)}>
            {statusLabel}
          </span>
        </div>
      </header>

      <div className="px-5 pt-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] border border-neutral-200 p-1">
            <NetworkLogo network={network} className="h-8 w-8" />
          </div>
          <div className="min-w-0">
            <p className="text-[14px] font-semibold leading-tight text-neutral-900">
              {title}
            </p>
            <p className="mt-0.5 truncate text-xs text-neutral-500">
              {subtitle}
            </p>
          </div>
        </div>
      </div>

      <div className="px-5 pt-5">
        {amountPaid !== null && fee > 0 && (
          <dl className="text-[12.5px]">
            <div className="flex items-center justify-between gap-4 border-b border-neutral-200/80 py-2">
              <dt className="text-neutral-500">Price</dt>
              <dd className="font-medium tabular-nums text-neutral-900">
                {formatMoney(price)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 border-b border-neutral-200/80 py-2">
              <dt className="text-neutral-500">Processing fee</dt>
              <dd className="font-medium tabular-nums text-neutral-900">
                {formatMoney(fee)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 border-t border-neutral-900 pt-2 text-[13px] font-semibold">
              <dt>Total</dt>
              <dd className="tabular-nums">{formatMoney(total)}</dd>
            </div>
          </dl>
        )}

        <dl
          className={cn(
            "text-[12.5px]",
            amountPaid !== null && fee > 0 ? "mt-4" : "mt-1",
          )}
        >
          {details.map((item) => (
            <div
              key={item.label}
              className="flex items-start justify-between gap-5 border-b border-neutral-100 py-2.5 last:border-0"
            >
              <dt className="shrink-0 text-neutral-500">{item.label}</dt>
              <dd
                className={cn(
                  "min-w-0 text-right font-medium text-neutral-900",
                  item.mono &&
                    "break-all font-mono text-[10.5px] font-normal leading-relaxed",
                )}
              >
                {item.value}
              </dd>
            </div>
          ))}
        </dl>

        {/* Tear line with edge notches, clamped by the card's overflow */}
        <div className="relative my-5">
          <div className="border-t border-dashed border-neutral-300" />
          <span
            aria-hidden="true"
            className="absolute -left-[26px] top-1/2 h-5 w-5 -translate-y-1/2 rounded-full bg-[#ecebe7] print:bg-white"
          />
          <span
            aria-hidden="true"
            className="absolute -right-[26px] top-1/2 h-5 w-5 -translate-y-1/2 rounded-full bg-[#ecebe7] print:bg-white"
          />
        </div>

        <footer className="pb-5">
          <p className="text-[12px] font-semibold text-neutral-900">
            Thanks for choosing JEHUCAL E-Business Centre.
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-neutral-500">
            Keep this as proof of payment. Questions go to{" "}
            <a
              href={`mailto:${SITE.email}`}
              className="text-neutral-700 underline decoration-neutral-300 underline-offset-2 hover:text-neutral-900"
            >
              {SITE.email}
            </a>{" "}
            or {website}.
          </p>
          <p className="mt-3 font-mono text-[10px] text-neutral-400">
            Issued {issuedAt}
          </p>
        </footer>
      </div>
    </article>
  );
}

