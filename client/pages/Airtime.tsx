import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Layout from "@/components/Layout";
import NetworkLogo from "@/components/NetworkLogo";
import ReceiptDownloadButton from "@/components/receipt/ReceiptDownloadButton";
import { useWalletBalance } from "@/contexts/WalletBalanceContext";
import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";
import { detectNetworkFromPhone } from "@/utils/phone-validation";
import { normalizeGhanaPhone, phoneNumberProblem } from "@shared/phone";
import { formatMoney, formatDateTime } from "@/lib/format";
import { networkColors } from "@/utils/network-colors";
import { cn } from "@/lib/utils";
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Clock,
  Loader2,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wallet,
} from "lucide-react";

type NetworkName = "MTN" | "Telecel" | "AirtelTigo";
type Phase = "idle" | "submitting" | "pending" | "delivered" | "failed";

interface NetworkRule {
  network: NetworkName;
  label: string;
  min: number;
  max: number;
  fixedAmounts: number[] | null;
  currency: string;
}

interface Catalog {
  available: boolean;
  reason: string | null;
  stale: boolean;
  networks: NetworkRule[];
  fee: { percent: number; flat: number };
  walletBalance: number | null;
}

interface AirtimeOrderView {
  id: string;
  network: string;
  phoneNumber: string;
  recipient: string | null;
  faceValue: number;
  fee: number;
  amountCharged: number;
  status: "pending" | "processing" | "delivered" | "failed" | "refunded";
  paymentMethod?: string;
  paidAmount?: number | null;
  providerStatus: string | null;
  providerOrderId: string | null;
  isRefunded: boolean;
  failureReason: string | null;
  needsReview: boolean;
  createdAt: string;
  completedAt: string | null;
  refundedAt: string | null;
}

const NETWORKS: NetworkName[] = ["MTN", "Telecel", "AirtelTigo"];
const QUICK_AMOUNTS = [5, 10, 20, 50, 100, 200];

const DETECTED_TO_NETWORK: Record<string, NetworkName> = {
  mtn: "MTN",
  telecel: "Telecel",
  at: "AirtelTigo",
};

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function statusTone(status: string) {
  if (status === "delivered")
    return "border-emerald-200 bg-emerald-50 text-emerald-800";
  if (status === "refunded" || status === "failed")
    return "border-red-200 bg-red-50 text-red-800";
  return "border-amber-200 bg-amber-50 text-amber-900";
}

function statusLabel(status: string) {
  if (status === "delivered") return "Delivered";
  if (status === "refunded") return "Refunded";
  if (status === "failed") return "Failed";
  return "Confirming";
}

export default function Airtime() {
  const navigate = useNavigate();
  const { balance, refresh: refreshBalance } = useWalletBalance();

  const [user, setUser] = useState<any>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [network, setNetwork] = useState<NetworkName>("MTN");
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState("");

  const [phase, setPhase] = useState<Phase>("idle");
  const [slow, setSlow] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [order, setOrder] = useState<AirtimeOrderView | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [recent, setRecent] = useState<AirtimeOrderView[]>([]);

  const idempotencyKeyRef = useRef<string | null>(null);

  const detected = useMemo(() => detectNetworkFromPhone(phone), [phone]);
  const detectedName = detected ? DETECTED_TO_NETWORK[detected] : null;

  // A valid number picks its own network — that is what the person means.
  useEffect(() => {
    if (detectedName) setNetwork(detectedName);
  }, [detectedName]);

  const loadCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    setCatalogError(null);
    try {
      const response = await fetchWithSilentTokenRefresh(getApiUrl("/airtime/catalog"));
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) {
        throw new Error(body?.error || "Could not load airtime right now.");
      }
      setCatalog(body.data);
      if (body.data?.walletBalance != null) refreshBalance();
    } catch (error: any) {
      setCatalogError(error?.message || "Could not load airtime right now.");
    } finally {
      setLoadingCatalog(false);
    }
  }, [refreshBalance]);

  const loadRecent = useCallback(async () => {
    try {
      const response = await fetchWithSilentTokenRefresh(getApiUrl("/airtime/orders"));
      const body = await response.json().catch(() => ({}));
      if (response.ok && body?.success) {
        setRecent((body.data?.orders || []).slice(0, 5));
      }
    } catch {
      /* history is optional */
    }
  }, []);

  useEffect(() => {
    const raw = localStorage.getItem("user");
    if (raw) {
      try {
        setUser(JSON.parse(raw));
      } catch {
        /* Layout falls back to its own read */
      }
    }
    loadCatalog();
    loadRecent();
  }, [loadCatalog, loadRecent]);

  // Show "this is taking a while" without cancelling the request.
  useEffect(() => {
    if (phase !== "submitting") {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), 10_000);
    return () => clearTimeout(timer);
  }, [phase]);

  /** Poll a 202 order until it settles. The order id never changes. */
  useEffect(() => {
    if (phase !== "pending" || !order?.id) return;
    let stopped = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const tick = async () => {
      if (stopped) return;
      attempts += 1;
      try {
        const response = await fetchWithSilentTokenRefresh(
          getApiUrl(`/airtime/orders/${order.id}`),
        );
        const body = await response.json().catch(() => ({}));
        if (stopped) return;
        if (response.ok && body?.success) {
          const fresh: AirtimeOrderView = body.data.order;
          setOrder(fresh);
          if (fresh.status === "delivered") {
            setPhase("delivered");
            setMessage(`${fresh.network} airtime sent to ${fresh.phoneNumber}.`);
            refreshBalance();
            loadRecent();
            return;
          }
          if (fresh.status === "refunded" || fresh.status === "failed") {
            setPhase("failed");
            setMessage(
              "That top-up could not be completed. The money is back in your wallet.",
            );
            refreshBalance();
            loadRecent();
            return;
          }
        }
      } catch {
        /* keep trying quietly */
      }
      if (!stopped && attempts < 18) timer = setTimeout(tick, 5_000);
    };

    timer = setTimeout(tick, 4_000);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [phase, order?.id, refreshBalance, loadRecent]);

  const rule = catalog?.networks.find((item) => item.network === network) || null;
  const amountNumber = Number(amount);
  const validAmount =
    Number.isFinite(amountNumber) &&
    amountNumber > 0 &&
    Math.abs(amountNumber * 100 - Math.round(amountNumber * 100)) < 1e-6;
  const faceValue = validAmount ? round2(amountNumber) : 0;
  const feePercent = catalog?.fee.percent ?? 0;
  const feeFlat = catalog?.fee.flat ?? 0;
  const fee = faceValue > 0 ? round2((faceValue * feePercent) / 100 + feeFlat) : 0;
  const total = round2(faceValue + fee);

  const amountProblem = useMemo(() => {
    if (!amount.trim()) return null;
    if (!validAmount) return "Enter an amount with at most 2 decimal places.";
    if (!rule) return "That network is not available right now.";
    if (rule.fixedAmounts?.length) {
      return rule.fixedAmounts.includes(faceValue)
        ? null
        : `Choose ${rule.fixedAmounts.map((value) => formatMoney(value)).join(", ")}.`;
    }
    if (faceValue < rule.min || faceValue > rule.max) {
      return `Enter between ${formatMoney(rule.min)} and ${formatMoney(rule.max)}.`;
    }
    return null;
  }, [amount, validAmount, rule, faceValue]);

  const phoneProblem = phoneNumberProblem(phone);

  const liveBalance = typeof balance === "number" ? balance : null;
  const insufficient =
    liveBalance !== null && total > 0 && total > liveBalance + 1e-9;
  const unavailable = catalog?.available === false;

  const quickAmounts = useMemo(() => {
    if (!rule) return QUICK_AMOUNTS;
    const allowed = rule.fixedAmounts?.length ? rule.fixedAmounts : QUICK_AMOUNTS;
    return allowed
      .filter((value) => value >= rule.min && value <= rule.max)
      .slice(0, 6);
  }, [rule]);

  const checkOrder = useCallback(
    async (orderId: string) => {
      try {
        const response = await fetchWithSilentTokenRefresh(
          getApiUrl(`/airtime/orders/${orderId}`),
        );
        const body = await response.json().catch(() => ({}));
        if (!body?.success) return;
        const fresh: AirtimeOrderView = body.data.order;
        setOrder(fresh);
        if (fresh.status === "delivered") {
          setPhase("delivered");
          setMessage(`${fresh.network} airtime sent to ${fresh.phoneNumber}.`);
          refreshBalance();
          loadRecent();
        } else if (fresh.status === "refunded" || fresh.status === "failed") {
          setPhase("failed");
          setMessage(
            fresh.paymentMethod === "paystack"
              ? "That top-up could not be completed. Your card payment will be refunded."
              : "That top-up could not be completed. The money is back in your wallet.",
          );
          refreshBalance();
          loadRecent();
        } else {
          setPhase("pending");
          setMessage("Still confirming this top-up with the network.");
        }
      } catch {
        /* the poller will catch up */
      }
    },
    [loadRecent, refreshBalance],
  );

  const submitPurchase = useCallback(
    async (retry: boolean) => {
      setFormError(null);
      setMessage(null);

      if (!retry) {
        if (phoneProblem) {
          setFormError(phoneProblem);
          return;
        }
        if (!validAmount || !amount.trim()) {
          setFormError("Enter the amount to top up.");
          return;
        }
        if (amountProblem) {
          setFormError(amountProblem);
          return;
        }
        if (!catalog?.available) {
          setFormError(catalog?.reason || "Airtime is switched off right now.");
          return;
        }
        if (insufficient) {
          setFormError("Not enough wallet balance. Top up your wallet to buy airtime.");
          return;
        }
        // One logical purchase = one key. Reusing it on retry makes the
        // server replay instead of debiting twice.
        idempotencyKeyRef.current =
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `airtime-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        setOrder(null);
      }

      const key = idempotencyKeyRef.current;
      if (!key) return;

      setPhase("submitting");
      try {
        const response = await fetchWithSilentTokenRefresh(getApiUrl("/airtime/purchase"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            network,
            phone: normalizeGhanaPhone(phone),
            amount: round2(Number(amount)),
            idempotencyKey: key,
          }),
        });
        const body = await response.json().catch(() => ({}));

        if (body?.data?.order) setOrder(body.data.order);

        if (body?.success) {
          const fresh: AirtimeOrderView = body.data.order;
          if (fresh.status === "delivered") {
            setPhase("delivered");
            setMessage(body.data.message || "Airtime delivered.");
            loadRecent();
          } else {
            setPhase("pending");
            setMessage(
              body.data.message ||
                "We are confirming this top-up with the network. Do not buy it again.",
            );
          }
          refreshBalance();
          return;
        }

        if (body?.data?.order) {
          setPhase("failed");
          setMessage(
            body.error ||
              "That top-up could not be completed. The money is back in your wallet.",
          );
          refreshBalance();
          loadRecent();
          return;
        }

        setPhase("idle");
        setFormError(body?.error || "Could not start the top-up. Try again.");
      } catch {
        // The request may have reached the server. Keep the same key and let
        // the person check, rather than starting a second purchase.
        setPhase("pending");
        setMessage(
          "We could not confirm the request. Tap Check status — do not buy again.",
        );
      }
    },
    [
      amount,
      amountProblem,
      catalog,
      insufficient,
      loadRecent,
      network,
      phone,
      phoneProblem,
      refreshBalance,
      validAmount,
    ],
  );

  const resetForAnother = () => {
    idempotencyKeyRef.current = null;
    setPhase("idle");
    setOrder(null);
    setMessage(null);
    setFormError(null);
    setAmount("");
  };

  const busy = phase === "submitting";
  const pending = phase === "pending";
  const done = phase === "delivered" || phase === "failed";

  return (
    <Layout user={user}>
      <div className="min-h-screen bg-neutral-50 pb-16">
        <div className="container mx-auto max-w-xl px-4 py-6 sm:py-8">
          <div className="mb-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400">
              Airtime
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-neutral-900">
              Top up any Ghana number
            </h1>
            <p className="mt-1 text-sm text-neutral-500">
              MTN, Telecel and AirtelTigo. The amount you choose is the airtime
              they receive.
            </p>
          </div>

          {/* Wallet */}
          <div className="mb-5 flex items-center justify-between gap-4 rounded-2xl bg-neutral-900 p-5 text-white">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-medium text-neutral-400">
                <Wallet className="h-3.5 w-3.5" />
                Wallet balance
              </p>
              <p className="mt-1 text-2xl font-bold tabular-nums">
                {liveBalance === null ? "…" : formatMoney(liveBalance)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate("/wallet")}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-3 py-2 text-sm font-semibold text-neutral-900 hover:bg-amber-300"
            >
              Top up
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {/* Network */}
          <section className="rounded-2xl border border-neutral-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-neutral-900">Network</h2>
              {loadingCatalog && (
                <span className="flex items-center gap-1.5 text-xs text-neutral-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Checking rates
                </span>
              )}
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {NETWORKS.map((item) => {
                const available = catalog?.networks.some((n) => n.network === item);
                const selected = network === item;
                const colors = networkColors(item);
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setNetwork(item)}
                    disabled={!available && Boolean(catalog)}
                    aria-pressed={selected}
                    className={cn(
                      "flex min-h-[84px] flex-col items-center justify-center gap-1.5 rounded-xl border px-2 py-3 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                      selected ? colors.selected : colors.idle,
                      selected && "ring-2 ring-neutral-900/10",
                    )}
                  >
                    <NetworkLogo network={item} className="h-8 w-8" />
                    <span>{item}</span>
                  </button>
                );
              })}
            </div>
            {unavailable && (
              <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                {catalog?.reason || "Airtime is switched off right now."}
              </p>
            )}
            {catalogError && (
              <button
                type="button"
                onClick={loadCatalog}
                className="mt-3 flex w-full items-center justify-between rounded-lg border border-red-200 bg-red-50 p-3 text-left text-sm text-red-800"
              >
                <span>{catalogError}</span>
                <RefreshCw className="h-4 w-4 shrink-0" />
              </button>
            )}
          </section>

          {/* Number + amount */}
          <section className="mt-4 rounded-2xl border border-neutral-200 bg-white p-5">
            <label
              htmlFor="airtime-phone"
              className="block text-sm font-semibold text-neutral-900"
            >
              Recipient number
            </label>
            <div className="relative mt-2">
              <Smartphone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
              <input
                id="airtime-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="024 123 4567"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                className="h-12 w-full rounded-xl border border-neutral-300 bg-white pl-10 pr-3 text-base text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-500 focus:outline-none focus:ring-2 focus:ring-neutral-900/10"
              />
            </div>
            <div className="mt-2 min-h-[20px] text-xs">
              {detectedName ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {detectedName} number detected
                </span>
              ) : phone && phoneProblem ? (
                <span className="text-red-600">{phoneProblem}</span>
              ) : (
                <span className="text-neutral-400">
                  We detect the network from the number.
                </span>
              )}
            </div>

            <div className="mt-4 flex items-center justify-between">
              <label
                htmlFor="airtime-amount"
                className="block text-sm font-semibold text-neutral-900"
              >
                Amount
              </label>
              {rule && !rule.fixedAmounts?.length && (
                <span className="text-xs text-neutral-400">
                  {formatMoney(rule.min)} – {formatMoney(rule.max)}
                </span>
              )}
            </div>
            <div className="relative mt-2">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-semibold text-neutral-500">
                GHS
              </span>
              <input
                id="airtime-amount"
                type="text"
                inputMode="decimal"
                placeholder="0.00"
                value={amount}
                onChange={(event) => {
                  const next = event.target.value;
                  if (/^\d*\.?\d{0,2}$/.test(next)) setAmount(next);
                }}
                className="h-12 w-full rounded-xl border border-neutral-300 bg-white pl-12 pr-3 text-base font-semibold tabular-nums text-neutral-900 placeholder:font-normal placeholder:text-neutral-400 focus:border-neutral-500 focus:outline-none focus:ring-2 focus:ring-neutral-900/10"
              />
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {quickAmounts.map((value) => {
                const selected = validAmount && faceValue === value;
                return (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setAmount(String(value))}
                    className={cn(
                      "rounded-full border px-4 py-2 text-sm font-semibold tabular-nums transition-colors",
                      selected
                        ? "border-neutral-900 bg-neutral-900 text-white"
                        : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50",
                    )}
                  >
                    {value}
                  </button>
                );
              })}
            </div>

            {amountProblem && (
              <p className="mt-2 text-xs text-red-600">{amountProblem}</p>
            )}

            {/* What the buyer will actually pay */}
            <dl className="mt-4 space-y-1.5 border-t border-neutral-100 pt-3 text-sm">
              <div className="flex items-center justify-between">
                <dt className="text-neutral-500">Airtime value</dt>
                <dd className="font-medium tabular-nums text-neutral-900">
                  {formatMoney(faceValue)}
                </dd>
              </div>
              {fee > 0 && (
                <div className="flex items-center justify-between">
                  <dt className="text-neutral-500">Service fee</dt>
                  <dd className="font-medium tabular-nums text-neutral-900">
                    {formatMoney(fee)}
                  </dd>
                </div>
              )}
              <div className="flex items-center justify-between border-t border-neutral-100 pt-1.5">
                <dt className="font-semibold text-neutral-900">You pay</dt>
                <dd className="text-base font-bold tabular-nums text-neutral-900">
                  {formatMoney(total)}
                </dd>
              </div>
            </dl>
          </section>

          {/* Result / slow connection */}
          {message && (
            <div
              role="status"
              className={cn(
                "mt-4 rounded-xl border p-4 text-sm",
                done
                  ? statusTone(order?.status || phase)
                  : "border-amber-200 bg-amber-50 text-amber-900",
              )}
            >
              <div className="flex items-start gap-2">
                {done && order?.status === "delivered" ? (
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
                ) : done ? (
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
                ) : (
                  <Clock className="mt-0.5 h-5 w-5 shrink-0" />
                )}
                <div className="min-w-0">
                  <p className="font-semibold">{message}</p>
                  {order?.providerOrderId && (
                    <p className="mt-1 text-xs opacity-80">
                      Reference {order.providerOrderId}
                    </p>
                  )}
                  {order?.needsReview && (
                    <p className="mt-1 text-xs opacity-80">
                      Support is checking this one. Your money is safe.
                    </p>
                  )}
                  {order?.id && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Link
                        to={`/receipt/airtime/${order.id}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-black/10 bg-white/70 px-2.5 py-1.5 text-xs font-semibold hover:bg-white"
                      >
                        <ReceiptText className="h-3.5 w-3.5" />
                        View receipt
                      </Link>
                      <ReceiptDownloadButton
                        kind="airtime"
                        orderId={order.id}
                        label="Download PDF"
                        className="border-black/10 bg-white/70 py-1.5 hover:bg-white"
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {slow && busy && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <p className="font-semibold">The network is taking a while.</p>
              <p className="mt-1">
                Keep this page open. We will not charge you twice — a second
                tap rechecks the same order.
              </p>
            </div>
          )}

          {formError && (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              {formError}
            </div>
          )}

          {/* Primary action */}
          <div className="mt-4">
            {done ? (
              <button
                type="button"
                onClick={resetForAnother}
                className="h-12 w-full rounded-xl bg-neutral-900 text-sm font-semibold text-white hover:bg-neutral-800"
              >
                Buy another top-up
              </button>
            ) : pending ? (
              <button
                type="button"
                onClick={() =>
                  order?.id ? checkOrder(order.id) : submitPurchase(true)
                }
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-neutral-900 bg-white text-sm font-semibold text-neutral-900 hover:bg-neutral-50"
              >
                <RefreshCw className="h-4 w-4" />
                Check status
              </button>
            ) : insufficient ? (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => navigate("/wallet")}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-neutral-900 text-sm font-semibold text-white hover:bg-neutral-800"
                >
                  <Wallet className="h-4 w-4" />
                  Top up wallet — {formatMoney(Math.max(0, total - (liveBalance ?? 0)))} short
                </button>
                <p className="text-center text-xs text-neutral-500">
                  Wallet balance {formatMoney(liveBalance)} · this top-up costs{" "}
                  {formatMoney(total)}
                </p>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => submitPurchase(false)}
                disabled={busy || unavailable || !catalog}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-neutral-900 text-sm font-semibold text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Buying airtime…
                  </>
                ) : (
                  <>Buy airtime{total > 0 ? ` · ${formatMoney(total)}` : ""}</>
                )}
              </button>
            )}
            {!done && !pending && !insufficient && (
              <p className="mt-2 flex items-center justify-center gap-1.5 text-xs text-neutral-400">
                <ShieldCheck className="h-3.5 w-3.5" />
                Charged from your wallet. Refunded automatically if it fails.
              </p>
            )}
          </div>

          {/* Recent airtime */}
          {recent.length > 0 && (
            <section className="mt-8">
              <h2 className="text-sm font-semibold text-neutral-900">
                Recent airtime
              </h2>
              <div className="mt-2 divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white">
                {recent.map((item) => {
                  const isOpen =
                    item.status === "pending" || item.status === "processing";
                  const hasReceipt = item.status === "delivered";
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 px-4 py-3"
                    >
                      <button
                        type="button"
                        onClick={() => isOpen && checkOrder(item.id)}
                        disabled={!isOpen}
                        className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left transition-colors enabled:hover:opacity-80 disabled:cursor-default"
                      >
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-neutral-900">
                            {formatMoney(item.faceValue)} {item.network}
                          </span>
                          <span className="block truncate text-xs text-neutral-500">
                            {item.phoneNumber} · {formatDateTime(item.createdAt)}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span
                            className={cn(
                              "rounded-full border px-2.5 py-1 text-[11px] font-semibold",
                              statusTone(item.status),
                            )}
                          >
                            {statusLabel(item.status)}
                          </span>
                          {isOpen && (
                            <ChevronRight className="h-4 w-4 text-neutral-400" />
                          )}
                        </span>
                      </button>
                      {hasReceipt && (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <ReceiptDownloadButton
                            kind="airtime"
                            orderId={item.id}
                            variant="icon"
                          />
                          <Link
                            to={`/receipt/airtime/${item.id}`}
                            aria-label={`View receipt for ${formatMoney(item.faceValue)} ${item.network} airtime`}
                            className="shrink-0 rounded-lg border border-neutral-200 p-2 text-neutral-500 transition-colors hover:bg-neutral-50 hover:text-neutral-900"
                          >
                            <ReceiptText className="h-4 w-4" />
                          </Link>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>
    </Layout>
  );
}
