import { useCallback, useEffect, useState } from "react";
import Layout from "@/components/Layout";
import { getApiUrl } from "@/utils/api-config";
import { formatMoney } from "@/lib/format";
import {
  Ban,
  CheckCircle2,
  Clock,
  DollarSign,
  Plus,
  RefreshCw,
  TrendingUp,
} from "lucide-react";

interface ClientTransactionStats {
  todayTopups: number;
  todaySales: number;
  todaySalesCount: number;
  lifetimeSales: number;
  averageDailySales: number;
  refundsToday: number;
}

/** Server wordings that mean "the money is already in the wallet". */
function isAlreadyProcessedMessage(message: unknown): boolean {
  return /alread.*(process|credit)|duplicate/i.test(String(message || ""));
}

/**
 * Agent console: today's top-ups and sales, lifetime sales, average daily
 * sales and refunds. Every figure is a server-side SQL aggregate over the
 * full tables — nothing is reduced from a capped list here.
 */
export default function ClientTransactions() {
  const [user, setUser] = useState<any>(null);
  const [stats, setStats] = useState<ClientTransactionStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [reference, setReference] = useState("");
  const [recovering, setRecovering] = useState(false);
  const [recoverMessage, setRecoverMessage] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(getApiUrl("/dashboard/summary"), {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) {
        throw new Error(body?.error || "Could not load your transactions.");
      }
      const data = body.data || {};
      const agent = data.agent || {};
      setStats({
        todayTopups: Number(agent.todayTopups) || 0,
        todaySales: Number(agent.todaySales) || 0,
        todaySalesCount: Number(agent.todaySalesCount) || 0,
        lifetimeSales: Number(data.totalSpent) || 0,
        averageDailySales: Number(agent.averageDailySales) || 0,
        refundsToday: Number(agent.refundsToday) || 0,
      });
    } catch (e: any) {
      setError(e?.message || "Could not load your transactions.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const raw = localStorage.getItem("user");
    if (raw) {
      try {
        setUser(JSON.parse(raw));
      } catch {
        /* the page still renders; Layout falls back gracefully */
      }
    }
    load();
  }, [load]);

  const cards = [
    {
      label: "Total top-ups today",
      value: formatMoney(stats?.todayTopups ?? 0),
      note: "Wallet funding",
      icon: Plus,
    },
    {
      label: "Total sales today",
      value: formatMoney(stats?.todaySales ?? 0),
      note: `${stats?.todaySalesCount ?? 0} completed order${(stats?.todaySalesCount ?? 0) === 1 ? "" : "s"}`,
      icon: DollarSign,
    },
    {
      label: "Lifetime sales",
      value: formatMoney(stats?.lifetimeSales ?? 0),
      note: "Completed orders, all time",
      icon: TrendingUp,
    },
    {
      label: "Average daily sales",
      value: formatMoney(stats?.averageDailySales ?? 0),
      note: "Since your first sale",
      icon: Clock,
    },
    {
      label: "Refunds today",
      value: formatMoney(stats?.refundsToday ?? 0),
      note: "Back to your wallet",
      icon: Ban,
    },
  ];

  const handleRecover = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleaned = reference.trim();
    setRecoverMessage(null);

    // Letters, numbers, dots, dashes and underscores only — the server also
    // checks this, but catching it here saves a round trip.
    if (!/^[A-Za-z0-9._-]{3,100}$/.test(cleaned)) {
      setRecoverMessage({
        tone: "error",
        text: "That does not look like a Paystack reference. Use letters, numbers, dots, dashes and underscores only.",
      });
      return;
    }

    setRecovering(true);
    try {
      const response = await fetch(
        getApiUrl(`/paystack/verify-topup/${encodeURIComponent(cleaned)}`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
        },
      );
      const body = await response.json().catch(() => ({}));

      if (body?.success) {
        setRecoverMessage({
          tone: "success",
          text: body.message || "Payment verified. Your wallet has been credited.",
        });
        setReference("");
        await load();
      } else if (isAlreadyProcessedMessage(body?.error)) {
        setRecoverMessage({
          tone: "success",
          text: "Payment confirmed. Your wallet was already credited for this reference.",
        });
        setReference("");
        await load();
      } else {
        setRecoverMessage({
          tone: "error",
          text: body?.error || "We could not verify that reference. Check it and try again.",
        });
      }
    } catch {
      setRecoverMessage({
        tone: "error",
        text: "Could not reach the server. Check your connection and try again.",
      });
    } finally {
      setRecovering(false);
    }
  };

  return (
    <Layout user={user}>
      <div className="min-h-screen bg-neutral-50">
        <div className="border-b border-neutral-200 bg-white">
          <div className="container mx-auto max-w-3xl px-4 py-5 sm:px-6 sm:py-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400">
                  Agent console
                </p>
                <h1 className="mt-1 text-xl font-bold text-neutral-900 sm:text-2xl">
                  Client transactions
                </h1>
                <p className="mt-1 text-sm text-neutral-500">
                  Your top-ups, sales and refunds in one place.
                </p>
              </div>
              <button
                type="button"
                onClick={load}
                disabled={loading}
                className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
                {loading ? "Checking…" : "Refresh"}
              </button>
            </div>
          </div>
        </div>

        <div className="container mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
          {error && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4">
              <p className="text-sm text-red-800">{error}</p>
              <button
                type="button"
                onClick={load}
                className="mt-2 text-sm font-semibold text-red-700 underline hover:text-red-900"
              >
                Try again
              </button>
            </div>
          )}

          <div className="space-y-3">
            {loading && !stats
              ? Array.from({ length: 5 }).map((_, index) => (
                  <div
                    key={index}
                    className="flex items-start justify-between gap-4 rounded-xl border border-neutral-200 bg-white p-5"
                  >
                    <div className="w-full">
                      <div className="h-8 w-32 animate-pulse rounded bg-neutral-100" />
                      <div className="mt-2 h-4 w-24 animate-pulse rounded bg-neutral-100" />
                    </div>
                    <div className="h-11 w-11 shrink-0 animate-pulse rounded-full bg-neutral-100" />
                  </div>
                ))
              : cards.map((card) => {
                  const Icon = card.icon;
                  return (
                    <div
                      key={card.label}
                      className="flex items-start justify-between gap-4 rounded-xl border border-neutral-200 bg-white p-5"
                    >
                      <div className="min-w-0">
                        <p className="text-2xl font-bold tracking-tight text-neutral-900 tabular-nums sm:text-3xl">
                          {card.value}
                        </p>
                        <p className="mt-2 text-sm text-neutral-500">{card.label}</p>
                        <p className="mt-1 text-xs text-neutral-400">{card.note}</p>
                      </div>
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-neutral-200 bg-neutral-50 text-neutral-800">
                        <Icon className="h-5 w-5" />
                      </div>
                    </div>
                  );
                })}
          </div>

          {/* Recover a top-up whose webhook never arrived. */}
          <section className="mt-6 rounded-xl border border-neutral-200 bg-white p-5">
            <h2 className="text-base font-bold text-neutral-900">
              Recover payment (Paystack reference)
            </h2>
            <p className="mt-1 text-sm text-neutral-500">
              Use this if money left your account but your order or wallet did not update.
              Letters, numbers, dots, dashes, and underscores only.
            </p>
            <form onSubmit={handleRecover} className="mt-4 space-y-3">
              <label htmlFor="paystack-reference" className="block text-sm font-medium text-neutral-700">
                Paystack reference
              </label>
              <input
                id="paystack-reference"
                type="text"
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                placeholder="e.g. T1234567890"
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={recovering || !reference.trim()}
                className="inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-800 disabled:opacity-50"
              >
                {recovering ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                {recovering ? "Checking…" : "Recover payment"}
              </button>
              {recoverMessage && (
                <p
                  role="status"
                  className={
                    recoverMessage.tone === "success"
                      ? "rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
                      : "rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
                  }
                >
                  {recoverMessage.text}
                </p>
              )}
            </form>
          </section>
        </div>
      </div>
    </Layout>
  );
}
