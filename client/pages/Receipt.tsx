import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { Loader2, ReceiptText } from "lucide-react";
import ReceiptView from "@/components/receipt/ReceiptView";
import {
  buildReceiptModel,
  isReceiptKind,
  receiptReference,
  type ReceiptPrefs,
} from "@/components/receipt/receipt-model";
import { loadReceiptOrder } from "@/components/receipt/receipt-api";

export default function Receipt() {
  const { kind, id } = useParams<{ kind: string; id: string }>();
  const [order, setOrder] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<ReceiptPrefs>({
    showAmount: true,
    maskRecipient: false,
  });

  const backTo = kind === "airtime" ? "/airtime" : kind === "qr" ? "/check-order" : "/orders";
  const backLabel =
    kind === "airtime"
      ? "Back to airtime"
      : kind === "qr"
        ? "Track another order"
        : "Back to orders";

  const load = useCallback(async () => {
    if (!isReceiptKind(kind) || !id) {
      setError("That receipt link is not valid.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setOrder(await loadReceiptOrder(kind, id));
    } catch (e: any) {
      setError(e?.message || "Could not load that receipt.");
    } finally {
      setLoading(false);
    }
  }, [kind, id]);

  useEffect(() => {
    load();
  }, [load]);

  const model = useMemo(() => {
    if (!order || !isReceiptKind(kind)) return null;
    return buildReceiptModel(kind, order, prefs);
  }, [order, kind, prefs]);

  const referenceLabel = useMemo(() => {
    if (!order || !isReceiptKind(kind)) return undefined;
    return receiptReference(kind, order);
  }, [order, kind]);

  return (
    <div className="min-h-screen bg-[#ecebe7] px-4 py-6 print:bg-white print:p-0">
      {loading ? (
        <div className="mx-auto flex w-full max-w-[440px] flex-col items-center justify-center rounded-2xl border border-neutral-200 bg-white px-6 py-20 text-neutral-500">
          <Loader2 className="h-6 w-6 animate-spin" />
          <p className="mt-3 text-sm">Preparing your receipt…</p>
        </div>
      ) : model ? (
        <ReceiptView
          model={model}
          referenceLabel={referenceLabel}
          backTo={backTo}
          backLabel={backLabel}
          showAmount={prefs.showAmount}
          maskRecipient={prefs.maskRecipient}
          onShowAmountChange={(showAmount) =>
            setPrefs((current) => ({ ...current, showAmount }))
          }
          onMaskRecipientChange={(maskRecipient) =>
            setPrefs((current) => ({ ...current, maskRecipient }))
          }
        />
      ) : (
        <div className="mx-auto w-full max-w-[420px] rounded-lg border border-neutral-200 bg-white px-6 py-12 text-center">
          <ReceiptText className="mx-auto h-8 w-8 text-neutral-300" />
          <p className="mt-3 text-sm font-semibold text-neutral-900">
            Receipt not available
          </p>
          <p className="mt-1 text-sm text-neutral-500">
            {error || "We could not find that order."}
          </p>
          <button
            type="button"
            onClick={load}
            className="mt-4 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-50"
          >
            Try again
          </button>
        </div>
      )}
    </div>
  );
}
