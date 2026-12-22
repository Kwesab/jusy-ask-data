import { useCallback, useEffect, useState } from "react";
import AdminLayout from "@/components/AdminLayout";
import { useConfirm } from "@/components/app/ConfirmDialog";
import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";
import { formatDateTime, formatMoney } from "@/lib/format";
import ReceiptDownloadButton from "@/components/receipt/ReceiptDownloadButton";
import { cn } from "@/lib/utils";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  RotateCcw,
  Wallet,
} from "lucide-react";

interface WalletBalance {
  id: "datasika" | "techlink";
  label: string;
  balance: number | null;
  asOf: string | null;
  live: boolean;
  note: string | null;
}

/** Below this the wallet is flagged so it gets topped up before orders fail. */
const LOW_WALLET = 100;

interface AdminAirtimeOrder {
  id: string;
  network: string;
  phoneNumber: string;
  recipient: string | null;
  faceValue: number;
  fee: number;
  amountCharged: number;
  paymentMethod?: string;
  paymentReference?: string | null;
  status: "pending" | "processing" | "delivered" | "failed" | "refunded";
  provider?: string;
  providerStatus: string | null;
  providerOrderId: string | null;
  isRefunded: boolean;
  failureReason: string | null;
  needsReview: boolean;
  createdAt: string;
  completedAt: string | null;
  refundedAt: string | null;
  user: { phone: string; name: string };
}

interface Summary {
  todayCount: number;
  todayDelivered: number;
  todayFaceValue: number;
  todayFees: number;
  todayProviderFees: number;
  todayProfit: number;
  todayRefunded: number;
  lifetimeFaceValue: number;
  lifetimeFees: number;
  lifetimeProviderFees: number;
  lifetimeProfit: number;
  needsReview: number;
}

interface AirtimeProviderInfo {
  id: "datasika" | "techlink";
  label: string;
}

interface PricingInfo {
  customerFeePercent: number;
  customerFeeFlat: number;
  providerFeePercent: number;
  providerFeeFlat: number;
  providerFeeConfigured: boolean;
}

const PROVIDER_OPTIONS: AirtimeProviderInfo[] = [
  { id: "datasika", label: "DataSika" },
  { id: "techlink", label: "Techlink GH" },
];

const FILTERS = [
  { key: "", label: "All" },
  { key: "delivered", label: "Delivered" },
  { key: "processing", label: "Processing" },
  { key: "refunded", label: "Refunded" },
  { key: "review", label: "Needs review" },
] as const;

function statusClasses(status: string) {
  if (status === "delivered") return "border-emerald-200 bg-emerald-50 text-emerald-800";
  if (status === "refunded" || status === "failed") return "border-red-200 bg-red-50 text-red-800";
  return "border-amber-200 bg-amber-50 text-amber-900";
}

/** "2% + GHS 0.10" — a zero side is left out so the line stays short. */
function describeFee(percent: number, flat: number) {
  const parts: string[] = [];
  if (percent > 0) parts.push(`${percent}%`);
  if (flat > 0) parts.push(formatMoney(flat));
  return parts.length ? parts.join(" + ") : "none";
}

/** The provider recorded on an order, which may differ from the active one. */
function orderProviderLabel(order: AdminAirtimeOrder) {
  return order.provider === "techlink" ? "Techlink GH" : "DataSika";
}

export default function AdminAirtime() {
  const confirm = useConfirm();
  const [user, setUser] = useState<any>(null);
  const [orders, setOrders] = useState<AdminAirtimeOrder[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [wallets, setWallets] = useState<WalletBalance[]>([]);
  const [provider, setProvider] = useState<AirtimeProviderInfo>(PROVIDER_OPTIONS[0]);
  const [pricing, setPricing] = useState<PricingInfo | null>(null);
  const [switchingProvider, setSwitchingProvider] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refunding, setRefunding] = useState<string | null>(null);
  const [editingFees, setEditingFees] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const query =
        filter === "review"
          ? "?review=true&limit=100"
          : filter
            ? `?status=${encodeURIComponent(filter)}&limit=100`
            : "?limit=100";
      const response = await fetchWithSilentTokenRefresh(
        getApiUrl(`/airtime/admin/orders${query}`),
      );
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) {
        throw new Error(body?.error || "Could not load airtime orders.");
      }
      setOrders(body.data.orders || []);
      setSummary(body.data.summary || null);
      if (body.data.provider?.id) {
        setProvider({
          id: body.data.provider.id,
          label: body.data.provider.label || PROVIDER_OPTIONS.find((p) => p.id === body.data.provider.id)?.label || "Provider",
        });
      }
      setPricing(body.data.pricing || null);
      setWallets(Array.isArray(body.data.walletBalances) ? body.data.walletBalances : []);
    } catch (e: any) {
      setError(e?.message || "Could not load airtime orders.");
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    const raw = localStorage.getItem("user");
    if (raw) {
      try {
        setUser(JSON.parse(raw));
      } catch {
        /* Layout handles it */
      }
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const refundOrder = async (order: AdminAirtimeOrder) => {
    const paidByCard = order.paymentMethod === "paystack";
    const providerName = orderProviderLabel(order);
    const confirmed = await confirm({
      title: `Refund ${formatMoney(order.faceValue)} to ${order.user?.phone || "this customer"}?`,
      description: paidByCard
        ? `This was paid by card. The order is closed and flagged for a Paystack refund — no wallet money is involved. Check the ${providerName} dashboard first; if the airtime was delivered, refunding pays for it twice.`
        : `Check the ${providerName} dashboard first. If the airtime was delivered, refunding pays for it twice.`,
      confirmLabel: paidByCard ? "Mark for card refund" : "Refund to wallet",
      tone: "danger",
    });
    if (!confirmed) return;
    setRefunding(order.id);
    setError(null);
    try {
      const response = await fetchWithSilentTokenRefresh(
        getApiUrl(`/airtime/admin/orders/${order.id}/refund`),
        { method: "POST" },
      );
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) {
        throw new Error(body?.error || "Could not refund that order.");
      }
      await load();
    } catch (e: any) {
      setError(e?.message || "Could not refund that order.");
    } finally {
      setRefunding(null);
    }
  };

  const switchProvider = async (next: AirtimeProviderInfo) => {
    if (next.id === provider.id) return;
    const confirmed = await confirm({
      title: `Make ${next.label} the airtime provider?`,
      description:
        "New top-ups will use this provider. Orders that are already open stay with the provider they were created on.",
      confirmLabel: "Switch provider",
    });
    if (!confirmed) return;
    setSwitchingProvider(next.id);
    setError(null);
    try {
      const response = await fetchWithSilentTokenRefresh(
        getApiUrl("/airtime/admin/provider"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: next.id }),
        },
      );
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) {
        throw new Error(body?.error || "Could not switch the airtime provider.");
      }
      setProvider({ id: body.data.provider, label: body.data.label });
      await load();
    } catch (e: any) {
      setError(e?.message || "Could not switch the airtime provider.");
    } finally {
      setSwitchingProvider(null);
    }
  };

  // A fee that is lower than the provider's on either component loses money
  // somewhere: percent on large top-ups, flat on small ones.
  const feeUndercutsProvider =
    pricing !== null &&
    pricing.providerFeeConfigured &&
    (pricing.customerFeePercent < pricing.providerFeePercent ||
      pricing.customerFeeFlat < pricing.providerFeeFlat);

  const cards = [
    {
      label: "Sold today",
      value: formatMoney(summary?.todayFaceValue ?? 0),
      note: `${summary?.todayDelivered ?? 0} delivered (airtime value)`,
      icon: CheckCircle2,
    },
    {
      label: "Profit today",
      value: formatMoney(summary?.todayProfit ?? 0),
      note: `Fees ${formatMoney(summary?.todayFees ?? 0)}, provider ${formatMoney(summary?.todayProviderFees ?? 0)}`,
      icon: Wallet,
      strong: true,
    },
    {
      label: "Refunded today",
      value: String(summary?.todayRefunded ?? 0),
      note: "Returned to wallets",
      icon: RotateCcw,
    },
    {
      label: "Needs review",
      value: String(summary?.needsReview ?? 0),
      note: "Provider did not confirm",
      icon: AlertTriangle,
    },
  ];

  // What we keep per top-up: our fee minus the provider's, part by part.
  const keepPercent = pricing ? Math.round((pricing.customerFeePercent - pricing.providerFeePercent) * 1000) / 1000 : 0;
  const keepFlat = pricing ? Math.round((pricing.customerFeeFlat - pricing.providerFeeFlat) * 100) / 100 : 0;
  const example = 20;
  const exampleKeep = pricing
    ? (example * keepPercent) / 100 + keepFlat
    : 0;

  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        <div className="border-b border-neutral-200 bg-white">
          <div className="container mx-auto max-w-6xl px-4 py-5 sm:px-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400">
                  Admin
                </p>
                <h1 className="mt-1 text-xl font-bold text-neutral-900 sm:text-2xl">
                  Airtime
                </h1>
                <p className="mt-1 text-sm text-neutral-500">
                  Face-value top-ups. Airtime sales are not data revenue and pay no
                  commission.
                </p>
              </div>
              <div className="flex flex-wrap items-start gap-3">
                <div>
                  <p className="text-xs font-medium text-neutral-500">Provider</p>
                  <div className="mt-1 inline-flex rounded-lg border border-neutral-200 bg-neutral-100 p-1">
                    {PROVIDER_OPTIONS.map((option) => {
                      const active = option.id === provider.id;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => switchProvider(option)}
                          disabled={active || switchingProvider !== null}
                          className={cn(
                            "rounded-md px-3 py-1.5 text-sm font-semibold transition-colors",
                            active ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-500 hover:text-neutral-900 disabled:opacity-50",
                          )}
                        >
                          {switchingProvider === option.id ? "Switching..." : option.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={load}
                  disabled={loading}
                  className="mt-5 inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
                >
                  <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
                  Refresh
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="container mx-auto max-w-6xl px-4 py-6 sm:px-6">
          {error && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              {error}
            </div>
          )}

          {wallets.length > 0 && (
            <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {wallets.map((wallet) => (
                <WalletCard key={wallet.id} wallet={wallet} active={wallet.id === provider.id} />
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {cards.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.label}
                  className={cn(
                    "rounded-xl border bg-white p-4",
                    (card as any).strong ? "border-emerald-200" : "border-neutral-200",
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-medium text-neutral-500">{card.label}</p>
                    <Icon className="h-4 w-4 shrink-0 text-neutral-400" />
                  </div>
                  <p
                    className={cn(
                      "mt-2 text-xl font-bold tabular-nums",
                      (card as any).strong ? "text-emerald-700" : "text-neutral-900",
                    )}
                  >
                    {card.value}
                  </p>
                  <p className="mt-1 text-[11px] leading-snug text-neutral-400">
                    {card.note}
                  </p>
                </div>
              );
            })}
          </div>

          {pricing && (
            <div className="mt-4 rounded-xl border border-neutral-200 bg-white p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-neutral-900">Pricing</p>
                  <p className="text-xs text-neutral-500">Added to the airtime value. New top-ups use it straight away.</p>
                </div>
                {!editingFees && (
                  <button
                    type="button"
                    onClick={() => setEditingFees(true)}
                    className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm font-semibold text-neutral-700 hover:bg-neutral-50"
                  >
                    Edit
                  </button>
                )}
              </div>

              {editingFees ? (
                <AirtimeFeesEditor
                  onCancel={() => setEditingFees(false)}
                  onSaved={() => {
                    setEditingFees(false);
                    void load();
                  }}
                />
              ) : (
                <>
                  <div className="mt-4 grid grid-cols-3 gap-3">
                    <PriceFigure
                      label="Customer pays"
                      value={describeFee(pricing.customerFeePercent, pricing.customerFeeFlat) === "none" ? "Face value" : `+${describeFee(pricing.customerFeePercent, pricing.customerFeeFlat)}`}
                    />
                    <PriceFigure
                      label={`${provider.label} takes`}
                      value={describeFee(pricing.providerFeePercent, pricing.providerFeeFlat) === "none" ? "Nothing" : describeFee(pricing.providerFeePercent, pricing.providerFeeFlat)}
                    />
                    <PriceFigure
                      label="You keep"
                      value={describeKeep(keepPercent, keepFlat)}
                      tone={keepPercent < 0 || keepFlat < 0 ? "bad" : keepPercent > 0 || keepFlat > 0 ? "good" : undefined}
                    />
                  </div>
                  <p className="mt-3 text-xs text-neutral-500">
                    On a {formatMoney(example)} top-up you keep{" "}
                    <strong className={exampleKeep >= 0 ? "text-emerald-700" : "text-red-700"}>{formatMoney(exampleKeep)}</strong>.
                  </p>
                  {!pricing.providerFeeConfigured && (
                    <p className="mt-2 text-xs font-medium text-amber-700">
                      {provider.label}'s fee is not set yet, so profit is shown too high. Press Edit to add it.
                    </p>
                  )}
                  {feeUndercutsProvider && (
                    <p className="mt-2 text-xs font-medium text-red-600">
                      Your fee is below {provider.label}'s on some top-ups, so those lose money.
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {(summary?.needsReview ?? 0) > 0 && filter !== "review" && (
            <button
              type="button"
              onClick={() => setFilter("review")}
              className="mt-4 flex w-full items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-left"
            >
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
              <span className="text-sm text-amber-900">
                <strong>{summary?.needsReview} order(s) could not be confirmed.</strong>{" "}
                Check the provider dashboard shown on each order before refunding — the
                airtime may have been delivered.
              </span>
            </button>
          )}

          <div className="mt-5 flex flex-wrap gap-2">
            {FILTERS.map((item) => (
              <button
                key={item.key || "all"}
                type="button"
                onClick={() => setFilter(item.key)}
                className={cn(
                  "rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors",
                  filter === item.key
                    ? "border-neutral-900 bg-neutral-900 text-white"
                    : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="mt-3 overflow-hidden rounded-xl border border-neutral-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-left text-sm">
                <thead className="bg-neutral-50 text-[11px] uppercase tracking-wide text-neutral-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">When</th>
                    <th className="px-4 py-3 font-semibold">Customer</th>
                    <th className="px-4 py-3 font-semibold">Top-up</th>
                    <th className="px-4 py-3 font-semibold">Value</th>
                    <th className="px-4 py-3 font-semibold">Fee</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Provider</th>
                    <th className="px-4 py-3 font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {loading && orders.length === 0 ? (
                    Array.from({ length: 5 }).map((_, index) => (
                      <tr key={index}>
                        <td colSpan={8} className="px-4 py-4">
                          <div className="h-4 w-full animate-pulse rounded bg-neutral-100" />
                        </td>
                      </tr>
                    ))
                  ) : orders.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-neutral-500">
                        <Clock className="mx-auto mb-2 h-5 w-5 text-neutral-300" />
                        No airtime orders here yet.
                      </td>
                    </tr>
                  ) : (
                    orders.map((order) => (
                      <tr key={order.id} className="align-top">
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-neutral-500">
                          {formatDateTime(order.createdAt)}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-neutral-900">
                            {order.user?.name || order.user?.phone || "—"}
                          </p>
                          <p className="text-xs text-neutral-500">
                            {order.user?.phone}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-neutral-900">
                            {order.network} · {order.phoneNumber}
                          </p>
                          <p className="text-xs text-neutral-500">
                            {order.recipient || "E.164 pending"}
                          </p>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-medium tabular-nums text-neutral-900">
                          {formatMoney(order.faceValue)}
                          {order.paymentMethod === "paystack" && (
                            <span className="ml-1.5 rounded border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                              Card
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 tabular-nums text-neutral-600">
                          {formatMoney(order.fee)}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={cn(
                              "inline-flex rounded-full border px-2.5 py-1 text-[11px] font-semibold capitalize",
                              statusClasses(order.status),
                            )}
                          >
                            {order.status}
                          </span>
                          {order.needsReview && (
                            <p className="mt-1 text-[11px] font-medium text-amber-700">
                              Needs review
                            </p>
                          )}
                          {order.failureReason && !order.needsReview && (
                            <p
                              className="mt-1 max-w-[220px] truncate text-[11px] text-neutral-400"
                              title={order.failureReason}
                            >
                              {order.failureReason}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-neutral-500">
                          <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                            {order.provider === "techlink" ? "Techlink GH" : "DataSika"}
                          </p>
                          {order.providerOrderId ? (
                            <span className="font-mono">{order.providerOrderId}</span>
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              <Loader2
                                className={cn(
                                  "h-3 w-3",
                                  (order.status === "pending" ||
                                    order.status === "processing") &&
                                    "animate-spin",
                                )}
                              />
                              {order.providerStatus || "—"}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {order.status === "delivered" ? (
                            <ReceiptDownloadButton
                              kind="airtime"
                              orderId={order.id}
                              variant="icon"
                            />
                          ) : order.needsReview && !order.isRefunded ? (
                            <button
                              type="button"
                              onClick={() => refundOrder(order)}
                              disabled={refunding === order.id}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                            >
                              <RotateCcw
                                className={cn(
                                  "h-3 w-3",
                                  refunding === order.id && "animate-spin",
                                )}
                              />
                              Refund
                            </button>
                          ) : (
                            <span className="text-xs text-neutral-300">—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <p className="mt-3 text-xs text-neutral-400">
            Lifetime face value sold {formatMoney(summary?.lifetimeFaceValue ?? 0)} · fees{" "}
            {formatMoney(summary?.lifetimeFees ?? 0)} · profit{" "}
            {formatMoney(summary?.lifetimeProfit ?? 0)} after provider fees. Face value is money
            passing through the wallet, not revenue.
          </p>
        </div>
      </div>
    </AdminLayout>
  );
}

type FeeKey = "airtimeFeePercent" | "airtimeFeeFlat" | "techlinkFeePercent" | "techlinkFeeFlat";
type FeeSource = "admin" | "environment" | "none";

const FEE_FIELDS: { key: FeeKey; label: string; unit: string }[] = [
  { key: "airtimeFeePercent", label: "Your fee", unit: "%" },
  { key: "airtimeFeeFlat", label: "Your fee", unit: "GHS per top-up" },
  { key: "techlinkFeePercent", label: "Techlink's fee", unit: "%" },
  { key: "techlinkFeeFlat", label: "Techlink's fee", unit: "GHS per top-up" },
];

const SOURCE_NOTE: Record<FeeSource, string> = {
  admin: "Set here",
  environment: "From Render",
  none: "Not set",
};

/** One big number in the Pricing card. */
function WalletCard({ wallet, active }: { wallet: WalletBalance; active: boolean }) {
  const low = wallet.balance !== null && wallet.balance < LOW_WALLET;
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 rounded-xl border bg-white p-4",
        low ? "border-red-200" : "border-neutral-200",
      )}
    >
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-xs font-medium text-neutral-500">
          <Wallet className="h-4 w-4 shrink-0 text-neutral-400" />
          {wallet.label} wallet
          {active && (
            <span className="whitespace-nowrap rounded-full bg-neutral-900 px-2 py-0.5 text-[10px] font-semibold text-white">
              In use
            </span>
          )}
        </p>
        <p className="mt-1 text-[11px] text-neutral-400">
          {wallet.balance === null
            ? wallet.note || "Not available"
            : wallet.live
              ? "Live balance"
              : wallet.asOf
                ? `As of the last top-up, ${formatDateTime(wallet.asOf)}`
                : "As of the last top-up"}
        </p>
      </div>
      <div className="shrink-0 text-right">
        <p className={cn("text-xl font-bold tabular-nums", low ? "text-red-600" : "text-neutral-900")}>
          {wallet.balance === null ? "--" : formatMoney(wallet.balance)}
        </p>
        {low && <p className="text-[11px] font-semibold text-red-600">Low, top it up</p>}
      </div>
    </div>
  );
}

function PriceFigure({ label, value, tone }: { label: string; value: string; tone?: "good" | "bad" }) {
  return (
    <div className="rounded-lg bg-neutral-50 px-3 py-3">
      <p className="text-xs text-neutral-500">{label}</p>
      <p
        className={cn(
          "mt-1 text-lg font-bold tabular-nums text-neutral-900 sm:text-xl",
          tone === "good" && "text-emerald-700",
          tone === "bad" && "text-red-700",
        )}
      >
        {value}
      </p>
    </div>
  );
}

/** "1%", "1% + GHS 0.05", "Nothing", "-0.5%". */
function describeKeep(percent: number, flat: number) {
  const parts: string[] = [];
  if (percent !== 0) parts.push(`${percent}%`);
  if (flat !== 0) parts.push(`${flat < 0 ? "-" : ""}${formatMoney(Math.abs(flat))}`);
  return parts.length ? parts.join(" + ") : "Nothing";
}

/**
 * Edit the airtime fees, inside the Pricing card. A value saved here wins
 * over the Render variable; an emptied box goes back to the Render value.
 * The per-top-up (flat) boxes stay hidden unless one is in use.
 */
function AirtimeFeesEditor({ onSaved, onCancel }: { onSaved: () => void; onCancel: () => void }) {
  const [values, setValues] = useState<Record<FeeKey, string>>({
    airtimeFeePercent: "",
    airtimeFeeFlat: "",
    techlinkFeePercent: "",
    techlinkFeeFlat: "",
  });
  const [source, setSource] = useState<Record<FeeKey, FeeSource> | null>(null);
  const [showFlat, setShowFlat] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const response = await fetchWithSilentTokenRefresh(getApiUrl("/airtime/admin/fees"));
        const body = await response.json().catch(() => ({}));
        if (!response.ok || !body?.success) throw new Error(body?.error || "Could not load the fees.");
        const d = body.data;
        setValues({
          airtimeFeePercent: String(d.airtimeFeePercent),
          airtimeFeeFlat: String(d.airtimeFeeFlat),
          techlinkFeePercent: String(d.techlinkFeePercent),
          techlinkFeeFlat: String(d.techlinkFeeFlat),
        });
        setSource(d.source);
        setShowFlat(Number(d.airtimeFeeFlat) > 0 || Number(d.techlinkFeeFlat) > 0);
      } catch (e: any) {
        setError(e?.message || "Could not load the fees.");
      }
    })();
  }, []);

  const num = (k: FeeKey) => Math.max(0, Number(values[k]) || 0);
  const example = 20;
  const customerFee = (example * num("airtimeFeePercent")) / 100 + num("airtimeFeeFlat");
  const techlinkFee = (example * num("techlinkFeePercent")) / 100 + num("techlinkFeeFlat");
  const keep = customerFee - techlinkFee;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const payload = Object.fromEntries(
        FEE_FIELDS.map((f) => [f.key, values[f.key].trim() === "" ? null : Number(values[f.key])]),
      );
      const response = await fetchWithSilentTokenRefresh(getApiUrl("/airtime/admin/fees"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) throw new Error(body?.error || "Could not save the fees.");
      onSaved();
    } catch (e: any) {
      setError(e?.message || "Could not save the fees.");
    } finally {
      setSaving(false);
    }
  };

  const field = (f: (typeof FEE_FIELDS)[number]) => (
    <label key={f.key} className="grid gap-1 text-sm">
      <span className="flex items-center justify-between gap-2 text-neutral-700">
        <span>
          {f.label} <span className="text-neutral-400">({f.unit})</span>
        </span>
        {source && <span className="text-[11px] text-neutral-400">{SOURCE_NOTE[source[f.key]]}</span>}
      </span>
      <input
        type="number"
        inputMode="decimal"
        min={0}
        step="0.01"
        value={values[f.key]}
        onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
        className="h-11 rounded-lg border border-neutral-300 bg-neutral-50 px-3 text-base focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-900"
      />
    </label>
  );

  return (
    <div className="mt-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {FEE_FIELDS.filter((f) => f.unit === "%").map(field)}
        {showFlat && FEE_FIELDS.filter((f) => f.unit !== "%").map(field)}
      </div>
      {!showFlat && (
        <button
          type="button"
          onClick={() => setShowFlat(true)}
          className="mt-2 text-xs font-semibold text-neutral-600 underline-offset-2 hover:underline"
        >
          + Add a flat fee per top-up
        </button>
      )}
      <p className="mt-3 rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
        On a {formatMoney(example)} top-up: the customer pays {formatMoney(example + customerFee)}, Techlink takes{" "}
        {formatMoney(techlinkFee)}, you keep{" "}
        <strong className={keep >= 0 ? "text-emerald-700" : "text-red-700"}>{formatMoney(keep)}</strong>.
      </p>
      <p className="mt-2 text-xs text-neutral-400">Leave a box empty to use the value set on Render.</p>
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      <div className="mt-3 flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-50"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={save}
          disabled={saving || !source}
          className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800 disabled:opacity-50"
        >
          {saving ? "Saving..." : "Save fees"}
        </button>
      </div>
    </div>
  );
}
