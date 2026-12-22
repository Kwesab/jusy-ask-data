import { useState, useEffect } from "react";
import { formatMoney, formatDateTime } from "@/lib/format";
import { Link } from "react-router-dom";
import StorefrontLayout from "@/components/StorefrontLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { getApiUrl } from "@/utils/api-config";
import {
  CheckCircle2,
  Clock,
  Loader2,
  PackageCheck,
  ReceiptText,
  Search,
  ShieldCheck,
  Ticket,
  XCircle,
} from "lucide-react";
import { buyDataPathFor, getSignedInUser } from "@/utils/session";
import ReceiptDownloadButton from "@/components/receipt/ReceiptDownloadButton";

interface Voucher {
  serial: string;
  pin: string;
}

interface Purchase {
  reference: string;
  orderId?: string;
  status: string;
  statusMessage: string;
  /** "checker" for voucher purchases, "certificate"/"passport" for documents, absent for agent QR data orders. */
  kind?: string;
  packageName?: string;
  packageSize?: string;
  network?: string;
  recipientPhone?: string;
  amount: number;
  createdAt: string;
  completedAt: string | null;
  type?: string;
  quantity?: number;
  pins?: Voucher[];
  documentType?: string | null;
  applicationReference?: string | null;
  applicationStatus?: string | null;
  applicationStatusMessage?: string | null;
  refundPolicy?: string;
  paymentStatus?: string;
}

const STATUS_STYLES: Record<string, string> = {
  pending: "bg-amber-100 text-amber-800 border-amber-200",
  completed: "bg-emerald-100 text-emerald-800 border-emerald-200",
  failed: "bg-red-100 text-red-800 border-red-200",
  rejected: "bg-red-100 text-red-800 border-red-200",
  processing: "bg-blue-100 text-blue-800 border-blue-200",
};

export default function CheckOrderStatus() {
  const [reference, setReference] = useState("");
  const [order, setOrder] = useState<Purchase | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lookup = async (rawRef: string, e?: React.FormEvent) => {
    e?.preventDefault();
    const ref = (rawRef ?? reference).trim();
    if (!ref) {
      setError("Enter the payment reference from your receipt.");
      return;
    }
    setLoading(true);
    setError(null);
    setOrder(null);
    try {
      const response = await fetch(
        getApiUrl(`/customer-requests/paystack/status/${encodeURIComponent(ref)}`),
      );
      if (!response.ok && ref.startsWith("AFA_G_")) {
        // Guest MTN AFA registrations have their own status route.
        const afaResponse = await fetch(
          getApiUrl(`/afa/guest/status/${encodeURIComponent(ref)}`),
        );
        const afaData = await afaResponse.json().catch(() => ({}));
        if (afaResponse.ok && afaData.success) {
          setOrder(afaData.data);
          return;
        }
      }
      if (!response.ok) {
        const data = await response.json();
        setError(data.error || "We could not find a purchase for that reference.");
        return;
      }
      const data = await response.json();
      if (response.ok && data.success) {
        setOrder(data.data);
      } else {
        setError(data.error || "We could not find a purchase for that reference.");
      }
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  // Prefilled from a success screen — look it up immediately.
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get("ref");
    if (!ref) return;
    setReference(ref);
    void lookup(ref);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <StorefrontLayout
      productName="Find my purchase"
      nav={[
        { label: "Data bundles", href: buyDataPathFor(getSignedInUser()) },
        { label: "Checkers", href: "/store/checkers" },
        { label: "Business certificate", href: "/store/business-certificate" },
        { label: "Birth certificate", href: "/store/birth-certificate" },
        { label: "Passport", href: "/store/passport" },
      ]}
    >
      <section className="bg-gradient-to-br from-neutral-900 via-neutral-900 to-neutral-950 text-white">
        <div className="container mx-auto max-w-2xl px-4 py-12 text-center sm:py-16">
          <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold">
            <PackageCheck className="h-4 w-4" />
            Find my purchase
          </span>
          <h1 className="mt-4 text-3xl font-extrabold leading-tight sm:text-4xl">
            Track your order
          </h1>
          <p className="mt-3 text-white/70">
            Enter the Paystack reference from your payment receipt to see your
            order status, your checker voucher, or your document application.
          </p>
        </div>
      </section>

      <section className="container mx-auto max-w-2xl px-4 py-8 sm:py-12">
        <form onSubmit={(e) => lookup(reference, e)} className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
          <label htmlFor="lookup-ref" className="text-sm font-semibold text-neutral-700">
            Payment reference
          </label>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <Input
              id="lookup-ref"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="e.g. CUST_REQ_…, GCK_…, DOC_…, AFA_G_…"
              className="border-neutral-300 font-mono"
            />
            <Button type="submit" disabled={loading} className="h-11 sm:w-32">
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              Check
            </Button>
          </div>
          <p className="mt-2 text-xs text-neutral-500">
            Bought a checker voucher? This is where you get your serial number
            and PIN again.
          </p>
          {error && (
            <div className="mt-4 flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
              {error}
            </div>
          )}
        </form>

        {order && order.kind === "checker" && (
          <div className="mt-5 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 font-bold text-neutral-900">
                <Ticket className="h-5 w-5 text-violet-600" />
                {order.type} × {order.quantity}
              </span>
              <span className={`rounded-full border px-3 py-1 text-xs font-semibold capitalize ${STATUS_STYLES[order.status] ?? ""}`}>
                {order.status}
              </span>
            </div>
            <p className="mt-2 text-sm text-neutral-700">{order.statusMessage}</p>

            {order.status === "completed" && Array.isArray(order.pins) && order.pins.length > 0 ? (
              <div className="mt-4 space-y-3">
                {order.pins.map((v, i) => (
                  <div key={i} className="rounded-xl bg-neutral-50 p-4">
                    <div className="text-[11px] font-semibold uppercase text-neutral-400">
                      Serial {i + 1}
                    </div>
                    <div className="font-mono text-lg font-bold tracking-wide text-neutral-900">{v.serial}</div>
                    <div className="mt-2 text-[11px] font-semibold uppercase text-neutral-400">PIN</div>
                    <div className="font-mono text-lg font-bold tracking-wide text-neutral-900">{v.pin}</div>
                  </div>
                ))}
                <p className="text-xs text-neutral-500">
                  Use the serial and PIN on the official WAEC results portal.
                </p>
              </div>
            ) : (
              <p className="mt-3 text-xs text-neutral-500">
                We will show your serial and PIN here as soon as the payment is confirmed.
              </p>
            )}
          </div>
        )}

        {order && (order.kind === "certificate" || order.kind === "passport" || order.kind === "afa") && (
          <div className="mt-5 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="font-bold uppercase text-neutral-900">
                {order.kind === "afa" ? "MTN AFA registration" : `${order.documentType ?? ""} ${order.kind}`}
              </span>
              <span className={`rounded-full border px-3 py-1 text-xs font-semibold capitalize ${STATUS_STYLES[order.paymentStatus] ?? ""}`}>
                {order.paymentStatus}
              </span>
            </div>
            <p className="mt-2 text-sm text-neutral-700">{order.statusMessage}</p>
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <dt className="text-neutral-500">Fee paid</dt>
              <dd className="font-medium">{formatMoney(Number(order.amount || 0))}</dd>
              {order.applicationReference && (
                <>
                  <dt className="text-neutral-500">Application</dt>
                  <dd className="font-mono font-medium">{order.applicationReference}</dd>
                </>
              )}
              {order.applicationStatus && (
                <>
                  <dt className="text-neutral-500">Status</dt>
                  <dd className="font-medium">{order.applicationStatusMessage}</dd>
                </>
              )}
            </dl>
            {order.paymentStatus === "pending" && (
              <p className="mt-3 text-xs text-amber-800">
                Payment not confirmed yet? This page checks automatically. Wait a
                moment and look it up again. Keep your reference safe.
              </p>
            )}
          </div>
        )}

        {order && order.kind === undefined && (
          <div className="mt-5 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="font-bold text-neutral-900">{order.packageName}</span>
              <span className={`rounded-full border px-3 py-1 text-xs font-semibold capitalize ${STATUS_STYLES[order.status] ?? ""}`}>
                {order.status}
              </span>
            </div>
            <p className="mt-2 flex items-start gap-2 text-sm text-neutral-700">
              {order.status === "processing" ? (
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
              ) : (
                <PackageCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              )}
              {order.statusMessage}
            </p>
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <dt className="text-neutral-500">Recipient</dt>
              <dd className="font-mono">{order.recipientPhone}</dd>
              <dt className="text-neutral-500">Amount</dt>
              <dd>{formatMoney(Number(order.amount || 0))}</dd>
              <dt className="text-neutral-500">Bought</dt>
              <dd>{order.createdAt ? formatDateTime(order.createdAt) : "-"}</dd>
            </dl>
            {(order.status === "failed" || order.status === "rejected") && order.refundPolicy && (
              <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                <ShieldCheck className="mr-1.5 inline h-4 w-4" />
                {order.refundPolicy}
              </p>
            )}

            {/* A QR sale has no account behind it, so the receipt lives here. */}
            {order.reference && (
              <div className="mt-4 grid grid-cols-2 gap-2">
                <Link
                  to={`/receipt/qr/${encodeURIComponent(order.reference)}`}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-amber-400 text-sm font-semibold text-neutral-950 transition-colors hover:bg-amber-300"
                >
                  <ReceiptText className="h-4 w-4" />
                  View receipt
                </Link>
                <ReceiptDownloadButton
                  kind="qr"
                  orderId={order.reference}
                  label="Download PDF"
                  className="h-11 justify-center rounded-xl text-sm"
                />
              </div>
            )}
          </div>
        )}

        <p className="mt-6 text-center text-sm text-neutral-500">
          Paid inside your account instead?{" "}
          <Link to="/orders" className="font-semibold text-neutral-800 underline underline-offset-2">
            View your orders
          </Link>{" "}
          while signed in.
        </p>
      </section>
    </StorefrontLayout>
  );
}
