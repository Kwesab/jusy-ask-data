import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle,
  Clock,
  Copy,
  Loader2,
  ReceiptText,
  RefreshCw,
  XCircle,
} from "lucide-react";
import Layout from "@/components/Layout";
import NetworkLogo from "@/components/NetworkLogo";
import MtnCheckPanel from "@/components/app/MtnCheckPanel";
import { OrderStatusPill } from "@/components/app/StatusPill";
import ReceiptDownloadButton from "@/components/receipt/ReceiptDownloadButton";
import WhatsAppIcon from "@/components/WhatsAppIcon";
import { notify } from "@/components/app/notify";
import { formatDateTime, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { getApiUrl } from "@/utils/api-config";
import { canCheckOnMtn } from "@/utils/mtn-check";
import { loadReceiptOrder } from "@/components/receipt/receipt-api";

/** Office WhatsApp — same line shown on login and in the site footer. */
const ADMIN_WHATSAPP = "233200000000";

/** The order row as the receipt endpoint returns it (snake_case). */
interface OrderRow {
  id: string;
  network?: string | null;
  package_name?: string | null;
  package_size?: string | null;
  phone_number?: string | null;
  amount?: string | number | null;
  status?: string | null;
  created_at?: string | null;
  completed_at?: string | null;
  external_reference?: string | null;
  external_provider?: string | null;
  failed_provider?: string | null;
  payment_method?: string | null;
  transaction_id?: string | null;
  mtn_check_result?: string | null;
  mtn_check_message?: string | null;
}

/**
 * One order, on its own page.
 *
 * Tapping a row in Orders lands here instead of unfolding it in place: the
 * timeline, the provider reference and the receipt all need room, and the URL
 * can be reopened, refreshed or shared with the office.
 */
export default function OrderDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [user, setUser] = useState<any>(null);
  const [order, setOrder] = useState<OrderRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const raw = localStorage.getItem("user");
    if (raw) {
      try {
        setUser(JSON.parse(raw));
      } catch {
        setUser(null);
      }
    }
  }, []);

  const load = useCallback(async () => {
    if (!id) {
      setError("That order link is not valid.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setOrder((await loadReceiptOrder("data", id)) as OrderRow);
    } catch (e: any) {
      setError(e?.message || "Could not load that order.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const status = String(order?.status || "pending");
  const amount = Number(order?.amount || 0);
  const packageName =
    order?.package_name ||
    [order?.network, order?.package_size].filter(Boolean).join(" ") ||
    "Data bundle";
  const phone = order?.phone_number || "—";
  const reference = order?.external_reference || order?.transaction_id || null;
  const canSync =
    Boolean(reference) &&
    (status === "pending" ||
      status === "processing" ||
      String(reference).startsWith("XX1-"));

  const handleSyncStatus = async () => {
    if (!order || syncing) return;
    setSyncing(true);
    try {
      const response = await fetch(
        getApiUrl(`/data-orders/${order.id}/status-sync`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
        },
      );
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) {
        notify.error(
          data?.error,
          "We could not check that order just now. Please try again.",
        );
        return;
      }
      const result = data.data || {};
      if (result.status) {
        setOrder((current) =>
          current ? { ...current, status: result.status } : current,
        );
      }
      if (result.flaggedForReview) {
        notify.info(
          "We've asked the office to double-check this order. They'll sort it out.",
        );
      } else if (result.status === "completed") {
        notify.success("Delivered. The network confirmed your bundle.");
      } else if (result.status === "failed") {
        notify.info(
          "The network couldn't deliver this bundle. The office has been told and will resend it or refund you.",
        );
      } else {
        notify.info(
          "Still sending. We keep checking automatically and will update it here.",
        );
      }
    } catch (err) {
      notify.error(err, "We could not refresh that order's status. Please try again.");
    } finally {
      setSyncing(false);
    }
  };

  const copyOrderId = async () => {
    if (!order) return;
    try {
      await navigator.clipboard.writeText(order.id);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      notify.error("Could not copy the order ID. You can select it instead.");
    }
  };

  const reportUrl = order
    ? `https://wa.me/${ADMIN_WHATSAPP}?text=${encodeURIComponent(
        [
          "Hello, I need help with my order.",
          `*Order:* ${packageName} for ${phone}`,
          `*Amount:* ${formatMoney(amount)}`,
          `*Status:* ${status}`,
          `*Ordered:* ${formatDateTime(order.created_at)}`,
          `*Order ID:* ${order.id}`,
        ].join("\n"),
      )}`
    : "#";

  return (
    <Layout user={user}>
      <div className="min-h-screen bg-neutral-50">
        {/* Page header — back to the list, plus a quiet refresh */}
        <div className="border-b border-neutral-200 bg-white">
          <div className="container mx-auto flex items-center justify-between gap-3 px-4 py-4">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => navigate("/orders")}
                aria-label="Back to orders"
                className="-ml-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <h1 className="truncate text-xl font-bold text-neutral-900">
                Order details
              </h1>
            </div>
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
            >
              <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
              {loading ? "Loading…" : "Refresh"}
            </button>
          </div>
        </div>

        <div className="container mx-auto max-w-3xl px-4 py-6 sm:py-8">
          {loading && !order ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-neutral-200 bg-white px-6 py-16 text-neutral-500">
              <Loader2 className="h-6 w-6 animate-spin" />
              <p className="mt-3 text-sm">Loading your order…</p>
            </div>
          ) : !order ? (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-10 text-center">
              <AlertCircle className="mx-auto mb-3 h-9 w-9 text-red-500" />
              <p className="text-sm font-semibold text-red-800">
                We couldn't open that order
              </p>
              <p className="mt-1 text-xs text-red-700">
                {error || "It may have been removed, or the link is incomplete."}
              </p>
              <Link
                to="/orders"
                className="mt-4 inline-flex h-11 items-center justify-center rounded-xl border border-red-300 bg-white px-4 text-sm font-semibold text-red-800 hover:bg-red-100"
              >
                Back to orders
              </Link>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Summary */}
              <section className="rounded-xl border border-neutral-200 bg-white p-4 sm:p-5">
                <div className="flex items-start gap-3">
                  <NetworkLogo
                    network={order.network}
                    className="h-11 w-11 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-bold text-neutral-900">
                      {packageName}
                    </p>
                    <p className="mt-0.5 text-sm text-neutral-600">{phone}</p>
                    <p className="mt-0.5 text-xs text-neutral-500">
                      {formatDateTime(order.created_at)}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <p className="text-base font-bold text-neutral-900">
                      {formatMoney(amount)}
                    </p>
                    <OrderStatusPill status={status} />
                  </div>
                </div>

                {/* Timeline */}
                <div className="mt-5 border-t border-neutral-100 pt-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-700">
                    Order status
                  </p>
                  <div className="relative mt-3 flex flex-col gap-4 text-xs sm:flex-row sm:items-center sm:gap-2">
                    <div className="absolute bottom-3 left-[9px] top-3 z-0 w-px bg-neutral-200 sm:hidden" />

                    <div className="relative z-10 flex items-center gap-2">
                      <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-neutral-50 bg-emerald-500 shadow-sm sm:h-4 sm:w-4 sm:border-none">
                        <CheckCircle className="h-3 w-3 text-white" />
                      </div>
                      <span className="font-medium text-neutral-800 sm:font-normal">
                        Payment received
                      </span>
                    </div>
                    <div className="hidden h-px flex-1 bg-neutral-300 sm:block" />

                    <div className="relative z-10 flex items-center gap-2">
                      <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-neutral-50 bg-amber-500 shadow-sm sm:h-4 sm:w-4 sm:border-none">
                        <Clock className="h-3 w-3 text-white" />
                      </div>
                      <span className="font-medium text-neutral-800 sm:font-normal">
                        Sending to network
                      </span>
                    </div>
                    <div className="hidden h-px flex-1 bg-neutral-300 sm:block" />

                    <div className="relative z-10 flex items-center gap-2">
                      <div
                        className={cn(
                          "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-neutral-50 shadow-sm sm:h-4 sm:w-4 sm:border-none",
                          status === "completed"
                            ? "bg-emerald-600"
                            : status === "failed" || status === "rejected"
                              ? "bg-red-500"
                              : "bg-amber-400",
                        )}
                      >
                        {status === "completed" ? (
                          <CheckCircle className="h-3 w-3 text-white" />
                        ) : status === "failed" || status === "rejected" ? (
                          <XCircle className="h-3 w-3 text-white" />
                        ) : (
                          <Clock className="h-3 w-3 text-white" />
                        )}
                      </div>
                      <span className="font-medium text-neutral-800 sm:font-normal">
                        {status === "completed"
                          ? "Delivered"
                          : status === "rejected"
                            ? "Refunded"
                            : status === "failed"
                              ? "Failed"
                              : status === "processing"
                                ? "Processing"
                                : "Pending"}
                      </span>
                    </div>
                  </div>
                </div>
              </section>

              {/* Provider reference + live check */}
              {canSync && reference && (
                <section className="flex flex-col justify-between gap-3 rounded-xl border border-blue-100 bg-blue-50 p-4 text-xs text-blue-800 sm:flex-row sm:items-center">
                  <div className="space-y-0.5">
                    <p className="font-bold text-blue-900">Provider reference</p>
                    <p className="break-all font-mono font-medium select-all">
                      {reference}
                    </p>
                    {String(reference).startsWith("XX1-") && (
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-blue-500">
                        Provider: Bisdel GH (MTN)
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleSyncStatus}
                    disabled={syncing}
                    className="inline-flex items-center self-start rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-blue-700 hover:shadow disabled:opacity-50 sm:self-auto"
                  >
                    <RefreshCw
                      className={cn("mr-1.5 h-3.5 w-3.5", syncing && "animate-spin")}
                    />
                    {syncing ? "Checking…" : "Check status"}
                  </button>
                </section>
              )}

              {/* Failed money note */}
              {(status === "failed" || status === "rejected") && (
                <section className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-800">
                  <p className="mb-1 font-semibold">What happened to your money?</p>
                  <p>
                    This order did not complete on the network. Any amount that was
                    deducted for this order will be{" "}
                    <span className="font-semibold">returned to your wallet</span>.
                    You can confirm this under{" "}
                    <span className="font-semibold">Transaction history</span> or
                    tap <span className="font-semibold">Report</span> below and the
                    details go straight to the office on WhatsApp.
                  </p>
                </section>
              )}

              {canCheckOnMtn({
                network: order.network || undefined,
                packageName,
                externalProvider: order.external_provider,
                failedProvider: order.failed_provider,
              }) && (
                <section className="rounded-xl border border-neutral-200 bg-white p-4">
                  <MtnCheckPanel
                    orderId={order.id}
                    lastResult={order.mtn_check_result}
                    lastMessage={order.mtn_check_message}
                    onChecked={(next) => {
                      if (next) {
                        setOrder((current) =>
                          current ? { ...current, status: next } : current,
                        );
                      }
                    }}
                  />
                </section>
              )}

              {/* Details */}
              <section className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
                <dl className="divide-y divide-neutral-100 text-sm">
                  <DetailRow label="Order ID">
                    <span className="flex items-center gap-2">
                      <span className="break-all font-mono text-xs text-neutral-800">
                        {order.id}
                      </span>
                      <button
                        type="button"
                        onClick={copyOrderId}
                        aria-label="Copy order ID"
                        className="shrink-0 rounded-md p-1 text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      {copied && (
                        <span className="text-[11px] font-medium text-emerald-600">
                          Copied
                        </span>
                      )}
                    </span>
                  </DetailRow>
                  <DetailRow label="Ordered">{formatDateTime(order.created_at)}</DetailRow>
                  <DetailRow label="Delivered">
                    {order.completed_at ? formatDateTime(order.completed_at) : "—"}
                  </DetailRow>
                  <DetailRow label="Paid from">
                    {order.payment_method === "paystack"
                      ? "Paystack"
                      : order.payment_method === "cash"
                        ? "Cash"
                        : "Wallet balance"}
                  </DetailRow>
                  <DetailRow label="Reference">
                    <span className="break-all font-mono text-xs text-neutral-800">
                      {reference || "—"}
                    </span>
                  </DetailRow>
                </dl>
              </section>

              {/* Actions */}
              <section className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2.5">
                  <Link
                    to={`/receipt/data/${order.id}`}
                    className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-amber-400 text-sm font-semibold text-neutral-950 transition-colors hover:bg-amber-300"
                  >
                    <ReceiptText className="h-4 w-4" />
                    View receipt
                  </Link>
                  <ReceiptDownloadButton
                    kind="data"
                    orderId={order.id}
                    label="Download PDF"
                    className="h-12 justify-center rounded-xl text-sm"
                  />
                </div>
                <a
                  href={reportUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-neutral-200 bg-white text-sm font-semibold text-neutral-700 transition-colors hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-800"
                >
                  <WhatsAppIcon className="h-4 w-4" />
                  Report this order
                </a>
              </section>
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}

function DetailRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      <dt className="shrink-0 text-xs font-medium text-neutral-500">{label}</dt>
      <dd className="min-w-0 text-right text-xs text-neutral-800">{children}</dd>
    </div>
  );
}
