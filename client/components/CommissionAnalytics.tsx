import { useEffect, useState } from "react";
import { Download, HandCoins, RefreshCw, Users, Wallet } from "lucide-react";
import { getApiUrl } from "@/utils/api-config";
import { formatDate, formatMoney } from "@/lib/format";

interface CommissionAnalyticsData {
  startDate: string;
  endDate: string;
  earned: number;
  earnedCount: number;
  paidOut: number;
  paidOutCount: number;
  owedNow: number;
  byKind: { kind: string; total: number; count: number }[];
  daily: { date: string; earned: number; count: number; paidOut: number }[];
  topEarners: { id: string; name: string; username: string | null; role: string; total: number; count: number }[];
}

const KIND_LABEL: Record<string, string> = {
  qr_sale: "QR sales (agent or sub-agent's own link)",
  referrer: "Referrer agents (profit from their sub-agents)",
  customer_referral: "Customer referrals",
  other: "Other",
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const authHeaders = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}` });

/** Commission earned, paid out and owed, by day, for the analytics date range. */
export default function CommissionAnalytics({ startDate, endDate, reloadKey }: { startDate: string; endDate: string; reloadKey: number }) {
  const [data, setData] = useState<CommissionAnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (window.location.hash === "#commissions") {
      document.getElementById("commissions")?.scrollIntoView({ block: "start" });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(getApiUrl(`/admin/commission-analytics?startDate=${startDate}&endDate=${endDate}`), { headers: authHeaders() })
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        if (d?.success) setData(d.data);
        else setError(d?.error || "Couldn't load commissions.");
      })
      .catch(() => !cancelled && setError("Couldn't load commissions. Check your connection."))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // Reload only when the page applies its filter, not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  const exportCsv = () => {
    if (!data) return;
    const rows = ["Date,Commission earned,Commission payments,Paid out (withdrawals)"];
    for (const d of data.daily) rows.push(`${d.date},${d.earned.toFixed(2)},${d.count},${d.paidOut.toFixed(2)}`);
    const url = URL.createObjectURL(new Blob([rows.join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `commissions-${data.startDate}-to-${data.endDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section id="commissions" className="mb-6 scroll-mt-24 rounded-xl border border-neutral-200/60 bg-white p-6 shadow-sm">
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-neutral-900">Commissions</h2>
          <p className="text-sm text-neutral-500">How much commission agents earned, and how much was paid out, each day.</p>
        </div>
        <button
          type="button"
          onClick={exportCsv}
          disabled={!data || loading}
          className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
        >
          <Download className="h-4 w-4" /> Export commissions CSV
        </button>
      </div>

      {loading ? (
        <div className="flex justify-center py-10">
          <RefreshCw className="h-6 w-6 animate-spin text-neutral-400" />
        </div>
      ) : error ? (
        <p className="py-6 text-center text-sm text-red-700">{error}</p>
      ) : data ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {[
              { icon: HandCoins, tint: "bg-emerald-100 text-emerald-700", label: "Earned in this period", value: data.earned, note: plural(data.earnedCount, "commission payment", "commission payments") },
              { icon: Wallet, tint: "bg-amber-100 text-amber-700", label: "Paid out (withdrawals)", value: data.paidOut, note: plural(data.paidOutCount, "withdrawal", "withdrawals") },
              { icon: Users, tint: "bg-indigo-100 text-indigo-700", label: "Owed to agents now", value: data.owedNow, note: "Commission balances today" },
            ].map(({ icon: Icon, tint, label, value, note }) => (
              <div key={label} className="rounded-xl border border-neutral-200 p-4">
                <div className={`mb-3 flex h-8 w-8 items-center justify-center rounded-lg ${tint}`}>
                  <Icon className="h-4 w-4" />
                </div>
                <p className="text-xs font-medium uppercase tracking-wide text-neutral-600">{label}</p>
                <p className="mt-1 text-2xl font-extrabold text-neutral-900">{formatMoney(value)}</p>
                <p className="mt-1 text-xs text-neutral-500">{note}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div>
              <h3 className="mb-2 text-sm font-semibold text-neutral-900">Sources</h3>
              {data.byKind.length === 0 ? (
                <p className="text-sm text-neutral-500">No commission in this period.</p>
              ) : (
                <ul className="divide-y divide-neutral-100 text-sm">
                  {data.byKind.map((k) => (
                    <li key={k.kind} className="flex items-center justify-between gap-3 py-2">
                      <span className="text-neutral-700">
                        {KIND_LABEL[k.kind] ?? k.kind} <span className="text-neutral-400">({k.count})</span>
                      </span>
                      <span className="font-semibold text-neutral-900">{formatMoney(k.total)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold text-neutral-900">Top earners</h3>
              {data.topEarners.length === 0 ? (
                <p className="text-sm text-neutral-500">No commission in this period.</p>
              ) : (
                <ol className="divide-y divide-neutral-100 text-sm">
                  {data.topEarners.map((u, i) => (
                    <li key={u.id} className="flex items-center justify-between gap-3 py-2">
                      <span className="min-w-0 truncate text-neutral-700">
                        {i + 1}. {u.name}
                        {u.username && <span className="text-neutral-400"> @{u.username}</span>}
                        <span className="text-neutral-400"> · {u.role}</span>
                      </span>
                      <span className="shrink-0 font-semibold text-neutral-900">
                        {formatMoney(u.total)} <span className="font-normal text-neutral-400">({u.count})</span>
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>

          <div>
            <h3 className="mb-2 text-sm font-semibold text-neutral-900">By day</h3>
            {data.daily.length === 0 ? (
              <p className="text-sm text-neutral-500">No commission in this period.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-neutral-200 text-neutral-700">
                      <th className="px-3 py-2 text-left font-semibold">Date</th>
                      <th className="px-3 py-2 text-right font-semibold">Earned</th>
                      <th className="px-3 py-2 text-right font-semibold">Payments</th>
                      <th className="px-3 py-2 text-right font-semibold">Paid out</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...data.daily].reverse().map((d) => (
                      <tr key={d.date} className="border-b border-neutral-100">
                        <td className="px-3 py-2">{formatDate(d.date)}</td>
                        <td className="px-3 py-2 text-right font-semibold text-emerald-700">{formatMoney(d.earned)}</td>
                        <td className="px-3 py-2 text-right text-neutral-600">{d.count}</td>
                        <td className="px-3 py-2 text-right text-neutral-700">{formatMoney(d.paidOut)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
