import { useEffect, useState } from "react";
import { getApiUrl } from "@/utils/api-config";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

interface Totals {
  key?: string;
  orders: number;
  revenue: number;
  cost: number;
  commission: number;
  profit: number;
  unknownCost: number;
  estimated: number;
}

interface ProfitData {
  total: Totals;
  byDay: Totals[];
  byBundle: Totals[];
}

/**
 * Profit on data for the chosen days, kept simple: profit, sales, bundles
 * sold, profit per day and the best-selling bundles. Profit is what
 * customers paid minus what the provider charged and agent commission.
 * The full breakdown (cost, commission, per network) is in the Excel file.
 */
export default function DataProfitPanel({ startDate, endDate, reloadKey }: { startDate: string; endDate: string; reloadKey: number }) {
  const [data, setData] = useState<ProfitData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // The list is short on purpose, but hiding bundles made delivered 6GB/3GB
  // sales look like they were never counted. Show all on request.
  const [showAllBundles, setShowAllBundles] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(getApiUrl(`/admin/profit?from=${startDate}&to=${endDate}`), {
      headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
    })
      .then((r) => r.json())
      .then((body) => {
        if (cancelled) return;
        if (!body?.success) throw new Error(body?.error || "Could not load profit");
        setData(body.data);
      })
      .catch((e) => !cancelled && setError(e?.message || "Could not load profit"))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [startDate, endDate, reloadKey]);

  const t = data?.total;

  return (
    <div className="bg-white rounded-xl border border-neutral-200 p-4 sm:p-6 shadow-sm space-y-5">
      <div>
        <h2 className="text-lg font-bold text-neutral-900">Profit</h2>
        <p className="mt-1 text-xs text-neutral-500">
          By delivery date. Sales minus provider cost and agent commission.
        </p>
      </div>

      {loading && <p className="text-sm text-neutral-400">Loading...</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}

      {t && !loading && (
        <>
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            {/* Nothing priced yet: say so instead of a misleading GHS 0.00. */}
            {t.orders > 0 && t.unknownCost === t.orders ? (
              <Tile label="Profit" value="Pricing..." />
            ) : (
              <Tile label="Profit" value={formatMoney(t.profit)} tone={t.profit >= 0 ? "good" : "bad"} />
            )}
            <Tile label="Sales" value={formatMoney(t.revenue)} tone="amber" />
            <Tile label="Bundles sold" value={String(t.orders)} />
          </div>

          {t.unknownCost > 0 && (
            <p className="text-xs text-neutral-500">
              {t.unknownCost} delivered bundle{t.unknownCost === 1 ? " has" : "s have"} no provider cost recorded.
              Their sales are counted, but they are left out of profit until the cost is known.
            </p>
          )}

          <p className="text-xs text-neutral-500 tabular-nums">
            {formatMoney(t.revenue)} sales − {formatMoney(t.cost)} cost − {formatMoney(t.commission)} commission
            {" = "}
            <span className="font-semibold text-neutral-800">{formatMoney(t.profit)}</span>
          </p>

          {data!.byDay.length > 0 && (
            <List title="Each day" rows={[...data!.byDay].reverse().map((d) => ({ ...d, key: formatDate(`${d.key}T12:00:00Z`) }))} />
          )}
          {data!.byBundle.length > 0 && (
            <div>
              <List
                title="Bundles sold"
                rows={showAllBundles ? data!.byBundle : data!.byBundle.slice(0, 5)}
              />
              {data!.byBundle.length > 5 && (
                <button
                  type="button"
                  onClick={() => setShowAllBundles((v) => !v)}
                  className="mt-2 text-xs font-semibold text-amber-700 hover:text-amber-800"
                >
                  {showAllBundles
                    ? "Show top 5"
                    : `Show all ${data!.byBundle.length} bundles`}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: "good" | "bad" | "amber" }) {
  return (
    <div className="rounded-lg border border-neutral-200 p-2.5 sm:p-3">
      <p className="text-[11px] sm:text-xs leading-tight text-neutral-500">{label}</p>
      <p
        className={cn(
          "mt-1 whitespace-nowrap text-[13px] sm:text-xl font-bold text-neutral-900 tabular-nums",
          tone === "good" && "text-emerald-700",
          tone === "bad" && "text-red-700",
          tone === "amber" && "text-amber-700",
        )}
      >
        {value}
      </p>
    </div>
  );
}

/** One line per day or bundle: name, how many sold, profit. */
function List({ title, rows }: { title: string; rows: Totals[] }) {
  return (
    <div>
      <p className="mb-2 text-sm font-semibold text-neutral-900">{title}</p>
      <div className="mb-1 flex items-center justify-end gap-4 pr-3 text-[11px] font-medium uppercase tracking-wide text-neutral-400">
        <span>Commission</span>
        <span className="w-24 text-right">Profit</span>
      </div>
      <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <span className="font-medium text-neutral-900">{r.key}</span>
            <span className="flex items-center gap-4">
              <span className="text-neutral-500">{r.orders} sold</span>
              <span className="w-14 text-right text-xs tabular-nums text-neutral-500">
                {r.commission > 0 ? formatMoney(r.commission) : "—"}
              </span>
              {r.unknownCost === r.orders ? (
                <span className="w-24 text-right text-neutral-400">Pricing...</span>
              ) : (
                <span className={cn("w-24 text-right font-semibold tabular-nums", r.profit >= 0 ? "text-emerald-700" : "text-red-700")}>
                  {formatMoney(r.profit)}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
