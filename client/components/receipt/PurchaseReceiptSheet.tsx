import { Link } from "react-router-dom";
import { ReceiptText, CheckCircle2, CircleAlert, Clock3 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import ReceiptDownloadButton from "./ReceiptDownloadButton";
import PurchaseTicket from "./PurchaseTicket";
import { purchaseStatusCopy } from "./receipt-model";

export interface JustPurchased {
  id: string;
  status: string;
  network: string;
  name: string;
  size: string;
  phone: string;
  amount: number;
}

const TONE_RING = {
  success: "border-emerald-200 bg-emerald-50 text-emerald-600",
  pending: "border-amber-200 bg-amber-50 text-amber-600",
  failed: "border-red-200 bg-red-50 text-red-600",
} as const;

const TONE_ICON = {
  success: CheckCircle2,
  pending: Clock3,
  failed: CircleAlert,
} as const;

/**
 * The moment after paying inside the app: proof of payment above the fold,
 * the full receipt one tap away. Kept out of the page so it can be previewed
 * and tested on its own.
 */
export default function PurchaseReceiptSheet({
  purchase,
  onClose,
}: {
  purchase: JustPurchased | null;
  onClose: () => void;
}) {
  const copy = purchase ? purchaseStatusCopy(purchase.status) : null;
  const Icon = copy ? TONE_ICON[copy.tone] : CheckCircle2;

  return (
    <Dialog
      open={purchase !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="overflow-hidden rounded-2xl border-neutral-200 p-0 sm:max-w-[420px]">
        {purchase && copy && (
          <>
            <div className="px-6 pb-1 pt-8 text-center">
              <div
                className={cn(
                  "mx-auto flex h-14 w-14 items-center justify-center rounded-full border",
                  TONE_RING[copy.tone],
                )}
              >
                <Icon className="h-7 w-7" aria-hidden="true" />
              </div>
              <DialogTitle className="mt-4 text-[22px] font-bold leading-tight tracking-tight text-neutral-900">
                {copy.title}
              </DialogTitle>
              <DialogDescription className="mx-auto mt-2 max-w-[19rem] text-[13px] leading-relaxed text-neutral-500">
                {copy.detail}
              </DialogDescription>
            </div>

            <div className="px-5 pt-5">
              <PurchaseTicket
                network={purchase.network}
                bundleSize={purchase.size || purchase.name}
                recipient={purchase.phone}
                amount={purchase.amount}
                status={purchase.status}
                footnote="Paid from wallet"
              />
            </div>

            <div className="space-y-2 px-5 pb-5 pt-4">
              <Link
                to={`/receipt/data/${purchase.id}`}
                className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-amber-400 text-sm font-semibold text-neutral-950 shadow-sm transition-colors hover:bg-amber-300 active:bg-amber-500"
              >
                <ReceiptText className="h-4 w-4" />
                View receipt
              </Link>
              <div className="grid grid-cols-2 gap-2">
                <ReceiptDownloadButton
                  kind="data"
                  orderId={purchase.id}
                  label="Download PDF"
                  className="h-11 justify-center rounded-xl"
                />
                <Link
                  to={`/orders/${purchase.id}`}
                  className="inline-flex h-11 items-center justify-center rounded-xl border border-neutral-200 bg-white px-3 text-xs font-semibold text-neutral-700 transition-colors hover:bg-neutral-50"
                >
                  Track order
                </Link>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-full rounded-xl py-2.5 text-[13px] font-semibold text-neutral-500 transition-colors hover:text-neutral-900"
              >
                Done
              </button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
