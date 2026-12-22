/**
 * Business Reports — JEHUCAL E-Business Centre
 * Route: /admin/reports
 *
 * Unified reporting dashboard:
 *   - Daily / Weekly / Monthly summary
 *   - Agent performance report
 *   - Package & network report
 *   - Wallet report
 *   - Referral & commission report
 *   CSV export for all
 */
import { useState, useCallback } from "react";
import AdminLayout from "@/components/AdminLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "react-toastify";
import { formatMoney } from "@/lib/format";
import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";
import { Download, RefreshCw, TrendingUp, Users, Wifi, Wallet, Gift } from "lucide-react";
import { cn } from "@/lib/utils";

const REPORT_TABS = [
  { id: "summary",    label: "Summary",     icon: TrendingUp },
  { id: "agents",     label: "Agents",      icon: Users },
  { id: "packages",   label: "Packages",    icon: Wifi },
  { id: "wallet",     label: "Wallet",      icon: Wallet },
  { id: "commissions",label: "Commissions", icon: Gift },
];

function today() { return new Date().toISOString().slice(0, 10); }
function daysAgo(n: number) {
  const d = new Date(); d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

function downloadCsv(data: any[], filename: string) {
  if (!data.length) { toast.error("No data to export"); return; }
  const headers = Object.keys(data[0]);
  const rows = data.map(r => headers.map(h => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(","));
  const csv = [headers.join(","), ...rows].join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

function StatBox({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-neutral-100 bg-neutral-50 p-4">
      <p className="text-xs text-neutral-500 uppercase tracking-wide mb-1">{label}</p>
      <p className="text-2xl font-black text-neutral-900">{value}</p>
      {sub && <p className="text-xs text-neutral-400 mt-0.5">{sub}</p>}
    </div>
  );
}

export default function AdminReports() {
  const [tab, setTab]     = useState("summary");
  const [from, setFrom]   = useState(daysAgo(30));
  const [to, setTo]       = useState(today());
  const [data, setData]   = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const authFetch = useCallback(async (url: string) =>
    fetchWithSilentTokenRefresh(url, { headers: { "Content-Type": "application/json" } })
  , []);

  const run = useCallback(async () => {
    setLoading(true); setData(null);
    try {
      let url = "";
      if (tab === "summary")     url = getApiUrl(`/admin/revenue-analytics?startDate=${from}&endDate=${to}`);
      else if (tab === "agents") url = getApiUrl(`/admin/owner/agent-balances?limit=200`);
      else if (tab === "packages") url = getApiUrl(`/admin/profit?from=${from}&to=${to}`);
      else if (tab === "wallet") url = getApiUrl(`/admin/owner/summary?period=all`);
      else if (tab === "commissions") url = getApiUrl(`/admin/commission-analytics?startDate=${from}&endDate=${to}`);

      const r = await authFetch(url);
      const j = await r.json();
      if (j.success) setData(j.data || j);
      else toast.error(j.error || "Failed to load");
    } catch { toast.error("Could not reach server"); }
    finally { setLoading(false); }
  }, [authFetch, tab, from, to]);

  const exportCsv = () => {
    if (!data) { toast.error("Run the report first"); return; }
    if (tab === "summary" && data.dailyBreakdown) {
      downloadCsv(data.dailyBreakdown.map((d: any) => ({
        Date: d.date, Revenue: d.revenue, Orders: d.orderCount
      })), `summary-${from}-${to}.csv`);
    } else if (tab === "agents" && Array.isArray(data)) {
      downloadCsv(data.map((a: any) => ({
        Name: a.name, Phone: a.phone, Role: a.role, Tier: a.tier,
        WalletBalance: a.walletBalance, CommissionBalance: a.commissionBalance,
      })), `agent-balances-${today()}.csv`);
    } else if (tab === "packages" && data.rows) {
      downloadCsv(data.rows.map((r: any) => ({
        Date: r.date, Network: r.network, Bundle: r.bundle,
        Sales: r.sales, Cost: r.providerCost, Profit: r.profit,
      })), `packages-${from}-${to}.csv`);
    } else if (tab === "commissions" && data.daily) {
      downloadCsv(data.daily.map((d: any) => ({
        Date: d.date, Earned: d.earned, PaidOut: d.paidOut
      })), `commissions-${from}-${to}.csv`);
    } else {
      toast.error("Export not available for this report type");
    }
  };

  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        <div className="border-b bg-white py-4">
          <div className="container mx-auto px-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div>
              <div className="inline-block rounded-full bg-purple-100 px-3 py-1 text-xs font-semibold text-purple-700 mb-1">Reports</div>
              <h1 className="text-xl font-black text-neutral-900">Business Reports</h1>
              <p className="text-sm text-neutral-500">Export daily, weekly and monthly reports for all business activities</p>
            </div>
          </div>
        </div>

        <div className="container mx-auto px-4 py-6 max-w-5xl space-y-6">
          {/* Tab selector */}
          <div className="flex flex-wrap gap-2">
            {REPORT_TABS.map(t => (
              <button key={t.id} onClick={() => { setTab(t.id); setData(null); }}
                className={cn(
                  "flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-semibold transition-all",
                  tab === t.id
                    ? "bg-[#0f1f3d] text-white"
                    : "bg-white border border-neutral-200 text-neutral-600 hover:border-[#0f1f3d]"
                )}>
                <t.icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            ))}
          </div>

          {/* Date range + run */}
          <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
            <div className="flex flex-wrap items-end gap-4">
              <div>
                <Label className="text-xs mb-1 block">From</Label>
                <Input type="date" value={from} onChange={e => setFrom(e.target.value)} className="h-9 text-sm w-40" />
              </div>
              <div>
                <Label className="text-xs mb-1 block">To</Label>
                <Input type="date" value={to} onChange={e => setTo(e.target.value)} className="h-9 text-sm w-40" />
              </div>
              <div className="flex gap-2">
                {[
                  { label: "Today",    fn: () => { setFrom(today()); setTo(today()); } },
                  { label: "7 days",   fn: () => { setFrom(daysAgo(7)); setTo(today()); } },
                  { label: "30 days",  fn: () => { setFrom(daysAgo(30)); setTo(today()); } },
                  { label: "90 days",  fn: () => { setFrom(daysAgo(90)); setTo(today()); } },
                ].map(p => (
                  <button key={p.label} onClick={p.fn}
                    className="rounded-md border border-neutral-200 px-2.5 py-1 text-xs text-neutral-600 hover:border-amber-400 transition-colors">
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="flex gap-2 ml-auto">
                <Button onClick={run} disabled={loading} className="bg-amber-400 hover:bg-amber-300 text-[#0f1f3d] font-bold flex items-center gap-2">
                  {loading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <TrendingUp className="h-4 w-4" />}
                  {loading ? "Loading…" : "Run report"}
                </Button>
                <Button variant="outline" onClick={exportCsv} className="flex items-center gap-1.5">
                  <Download className="h-4 w-4" /> CSV
                </Button>
              </div>
            </div>
          </div>

          {/* Results */}
          {!data && !loading && (
            <div className="rounded-xl border border-neutral-100 bg-white p-12 text-center text-neutral-400">
              <TrendingUp className="h-10 w-10 mx-auto mb-3 opacity-20" />
              <p>Select a date range and click Run report</p>
            </div>
          )}

          {loading && (
            <div className="rounded-xl border border-neutral-100 bg-white p-12 text-center">
              <RefreshCw className="h-8 w-8 mx-auto mb-3 text-amber-400 animate-spin" />
              <p className="text-neutral-500">Building report…</p>
            </div>
          )}

          {/* Summary report */}
          {!loading && data && tab === "summary" && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <StatBox label="Total revenue"   value={formatMoney(data.totalRevenue || 0)} />
                <StatBox label="Order revenue"   value={formatMoney(data.orderRevenue || 0)} />
                <StatBox label="AFA revenue"     value={formatMoney((data.afaRegistrationRevenue || 0) + (data.afaMinutesRevenue || 0))} />
                <StatBox label="AT Fuse revenue" value={formatMoney(data.atFuseRevenue || 0)} />
              </div>
              {data.dailyBreakdown?.length > 0 && (
                <div className="rounded-xl border border-neutral-100 bg-white overflow-hidden">
                  <div className="px-5 py-3 border-b border-neutral-100">
                    <p className="text-sm font-black text-neutral-900">Daily breakdown</p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead><tr className="border-b border-neutral-50 text-left text-xs uppercase tracking-wide text-neutral-500">
                        <th className="px-5 py-2 font-medium">Date</th>
                        <th className="px-5 py-2 font-medium text-right">Revenue</th>
                        <th className="px-5 py-2 font-medium text-right">Orders</th>
                      </tr></thead>
                      <tbody>
                        {data.dailyBreakdown.map((d: any) => (
                          <tr key={d.date} className="border-b border-neutral-50">
                            <td className="px-5 py-2.5 font-mono text-xs">{d.date}</td>
                            <td className="px-5 py-2.5 text-right font-semibold">{formatMoney(d.revenue)}</td>
                            <td className="px-5 py-2.5 text-right">{d.orderCount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Agent balances report */}
          {!loading && data && tab === "agents" && Array.isArray(data) && (
            <div className="rounded-xl border border-neutral-100 bg-white overflow-hidden">
              <div className="px-5 py-3 border-b border-neutral-100 flex justify-between">
                <p className="text-sm font-black text-neutral-900">{data.length} agents</p>
                <p className="text-sm font-semibold text-neutral-500">
                  Total wallet: {formatMoney(data.reduce((s: number, a: any) => s + a.walletBalance, 0))}
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="border-b border-neutral-50 text-left text-xs uppercase tracking-wide text-neutral-500">
                    <th className="px-5 py-2 font-medium">Name</th>
                    <th className="px-5 py-2 font-medium">Phone</th>
                    <th className="px-5 py-2 font-medium">Role / Tier</th>
                    <th className="px-5 py-2 font-medium text-right">Wallet</th>
                    <th className="px-5 py-2 font-medium text-right">Commission</th>
                  </tr></thead>
                  <tbody>
                    {data.map((a: any) => (
                      <tr key={a.id} className="border-b border-neutral-50">
                        <td className="px-5 py-2.5 font-medium">{a.name}</td>
                        <td className="px-5 py-2.5 text-neutral-500">{a.phone}</td>
                        <td className="px-5 py-2.5 text-neutral-500 capitalize">{a.role} · {a.tier}</td>
                        <td className="px-5 py-2.5 text-right font-semibold">{formatMoney(a.walletBalance)}</td>
                        <td className="px-5 py-2.5 text-right text-purple-600">{formatMoney(a.commissionBalance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Packages / profit report */}
          {!loading && data && tab === "packages" && data.rows && (
            <div className="space-y-4">
              {data.summary && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <StatBox label="Total sales"   value={formatMoney(data.summary.totalSales || 0)} />
                  <StatBox label="Provider cost" value={formatMoney(data.summary.totalCost || 0)} />
                  <StatBox label="Gross profit"  value={formatMoney(data.summary.totalProfit || 0)} />
                  <StatBox label="Orders"        value={String(data.summary.totalOrders || 0)} />
                </div>
              )}
              <div className="rounded-xl border border-neutral-100 bg-white overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="border-b border-neutral-50 text-left text-xs uppercase tracking-wide text-neutral-500">
                      <th className="px-5 py-2 font-medium">Date</th>
                      <th className="px-5 py-2 font-medium">Network</th>
                      <th className="px-5 py-2 font-medium">Bundle</th>
                      <th className="px-5 py-2 font-medium text-right">Sales</th>
                      <th className="px-5 py-2 font-medium text-right">Cost</th>
                      <th className="px-5 py-2 font-medium text-right">Profit</th>
                    </tr></thead>
                    <tbody>
                      {data.rows.slice(0, 100).map((r: any, i: number) => (
                        <tr key={i} className="border-b border-neutral-50">
                          <td className="px-5 py-2 font-mono text-xs">{r.date || ""}</td>
                          <td className="px-5 py-2 uppercase text-xs">{r.network}</td>
                          <td className="px-5 py-2">{r.bundle || r.packageSize}</td>
                          <td className="px-5 py-2 text-right">{formatMoney(r.sales)}</td>
                          <td className="px-5 py-2 text-right text-neutral-500">{formatMoney(r.providerCost)}</td>
                          <td className="px-5 py-2 text-right font-semibold text-emerald-600">{formatMoney(r.profit)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Wallet report */}
          {!loading && data && tab === "wallet" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                <StatBox label="Total deposited"  value={formatMoney(data.deposits?.total || 0)} sub={`${data.deposits?.count || 0} transactions`} />
                <StatBox label="Total sales"      value={formatMoney(data.sales?.totalRevenue || 0)} sub={`${data.sales?.orderCount || 0} orders`} />
                <StatBox label="Refunds"          value={formatMoney(data.refunds?.total || 0)} sub={`${data.refunds?.count || 0} refunds`} />
                <StatBox label="Paystack"         value={formatMoney(data.deposits?.byMethod?.paystack || 0)} />
                <StatBox label="Direct MoMo"      value={formatMoney(data.deposits?.byMethod?.mobileMoney || 0)} />
                <StatBox label="Agent wallets"    value={formatMoney(data.agentBalances?.totalWalletBalance || 0)} sub={`${data.agentBalances?.activeAgentCount || 0} agents`} />
              </div>
            </div>
          )}

          {/* Commission report */}
          {!loading && data && tab === "commissions" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                <StatBox label="Total earned"  value={formatMoney(data.earned || 0)} sub={`${data.earnedCount || 0} entries`} />
                <StatBox label="Paid out"      value={formatMoney(data.paidOut || 0)} sub={`${data.paidOutCount || 0} withdrawals`} />
                <StatBox label="Outstanding"   value={formatMoney(data.owedNow || 0)} sub="Currently owed" />
              </div>
              {data.daily?.length > 0 && (
                <div className="rounded-xl border border-neutral-100 bg-white overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead><tr className="border-b border-neutral-50 text-left text-xs uppercase tracking-wide text-neutral-500">
                        <th className="px-5 py-2 font-medium">Date</th>
                        <th className="px-5 py-2 font-medium text-right">Earned</th>
                        <th className="px-5 py-2 font-medium text-right">Paid out</th>
                      </tr></thead>
                      <tbody>
                        {data.daily.map((d: any) => (
                          <tr key={d.date} className="border-b border-neutral-50">
                            <td className="px-5 py-2.5 font-mono text-xs">{d.date}</td>
                            <td className="px-5 py-2.5 text-right">{formatMoney(d.earned)}</td>
                            <td className="px-5 py-2.5 text-right text-purple-600">{formatMoney(d.paidOut)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </AdminLayout>
  );
}
