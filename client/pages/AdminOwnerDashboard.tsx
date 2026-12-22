/**
 * Super Admin Dashboard — JEHUCAL E-BUSINESS CENTRE
 *
 * A single page that shows the owner every KPI needed to monitor the business
 * without depending on the developer:
 *   • Financial snapshot (deposits, sales, profit, refunds)
 *   • Agent wallet & commission totals
 *   • Orders by status
 *   • Supplier / provider performance
 *   • Immutable activity audit trail
 *   • Financial reconciliation runner + history
 *   • Owner control & backup guidance panel
 */

import { useState, useEffect, useCallback } from "react";
import AdminLayout from "@/components/AdminLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "react-toastify";
import { formatMoney } from "@/lib/format";
import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";
import {
  RefreshCw,
  TrendingUp,
  DollarSign,
  Users,
  ShoppingCart,
  AlertTriangle,
  CheckCircle,
  Clock,
  ClipboardList,
  Shield,
  Server,
  HardDrive,
  Eye,
  ChevronDown,
  ChevronUp,
  Download,
  Play,
  Search,
} from "lucide-react";

// ── Helpers ───────────────────────────────────────────────────────────────────

function pct(value: number | null): string {
  if (value === null || value === undefined) return "—";
  return `${value}%`;
}

function fmtDate(iso: string): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    completed: "bg-emerald-100 text-emerald-700",
    failed: "bg-red-100 text-red-700",
    pending: "bg-yellow-100 text-yellow-700",
    processing: "bg-blue-100 text-blue-700",
    rejected: "bg-orange-100 text-orange-700",
    refunded: "bg-purple-100 text-purple-700",
  };
  const cls = map[status] ?? "bg-neutral-100 text-neutral-700";
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>
      {status}
    </span>
  );
}

function KpiCard({
  label,
  value,
  sub,
  icon: Icon,
  color = "amber",
}: {
  label: string;
  value: string;
  sub?: string;
  icon: any;
  color?: string;
}) {
  const colorMap: Record<string, string> = {
    amber: "bg-amber-100 text-amber-700",
    emerald: "bg-emerald-100 text-emerald-700",
    blue: "bg-blue-100 text-blue-700",
    red: "bg-red-100 text-red-700",
    purple: "bg-purple-100 text-purple-700",
    neutral: "bg-neutral-100 text-neutral-700",
  };
  const iconCls = colorMap[color] ?? colorMap.neutral;
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-neutral-500 mb-1">{label}</p>
          <p className="text-2xl font-extrabold text-neutral-900 truncate">{value}</p>
          {sub && <p className="text-xs text-neutral-400 mt-0.5 truncate">{sub}</p>}
        </div>
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${iconCls}`}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

type Period = "today" | "week" | "month" | "all";
const PERIODS: { value: Period; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "week", label: "Last 7 days" },
  { value: "month", label: "This month" },
  { value: "all", label: "All time" },
];

export default function AdminOwnerDashboard() {
  // ── Summary ─────────────────────────────────────────────────────────────────
  const [period, setPeriod] = useState<Period>("today");
  const [summary, setSummary] = useState<any>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);

  // ── Audit log ───────────────────────────────────────────────────────────────
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditLoading, setAuditLoading] = useState(true);
  const [auditFilter, setAuditFilter] = useState({
    action: "",
    from: "",
    to: "",
  });

  // ── Reconciliation ──────────────────────────────────────────────────────────
  const [reconciling, setReconciling] = useState(false);
  const [reconcileResult, setReconcileResult] = useState<any>(null);
  const [reconHistory, setReconHistory] = useState<any[]>([]);
  const [reconHistoryLoading, setReconHistoryLoading] = useState(true);
  const [showDiscrepancies, setShowDiscrepancies] = useState(false);

  // ── Agent balances ──────────────────────────────────────────────────────────
  const [agentBalances, setAgentBalances] = useState<any[]>([]);
  const [agentSearch, setAgentSearch] = useState("");
  const [agentPage, setAgentPage] = useState(1);
  const [agentTotal, setAgentTotal] = useState(0);
  const [agentLoading, setAgentLoading] = useState(true);

  // ── Supplier performance ────────────────────────────────────────────────────
  const [supplierFrom, setSupplierFrom] = useState(new Date().toISOString().slice(0, 10));
  const [supplierTo, setSupplierTo] = useState(new Date().toISOString().slice(0, 10));
  const [supplierData, setSupplierData] = useState<any>(null);
  const [supplierLoading, setSupplierLoading] = useState(true);

  // ── Fetch helpers ───────────────────────────────────────────────────────────

  const authFetch = useCallback(async (url: string, opts: RequestInit = {}) => {
    return fetchWithSilentTokenRefresh(url, {
      ...opts,
      headers: {
        "Content-Type": "application/json",
        ...(opts.headers || {}),
      },
    });
  }, []);

  const loadSummary = useCallback(
    async (p: Period) => {
      setSummaryLoading(true);
      try {
        const res = await authFetch(getApiUrl(`/admin/owner/summary?period=${p}`));
        const json = await res.json();
        if (json.success) setSummary(json.data);
        else toast.error(json.error || "Failed to load summary");
      } catch {
        toast.error("Could not reach the server");
      } finally {
        setSummaryLoading(false);
      }
    },
    [authFetch],
  );

  const loadAuditLog = useCallback(
    async (page = 1) => {
      setAuditLoading(true);
      try {
        const params = new URLSearchParams({
          page: String(page),
          limit: "50",
        });
        if (auditFilter.action) params.set("action", auditFilter.action);
        if (auditFilter.from) params.set("from", auditFilter.from);
        if (auditFilter.to) params.set("to", auditFilter.to);

        const res = await authFetch(getApiUrl(`/admin/audit-log?${params}`));
        const json = await res.json();
        if (json.success) {
          setAuditLogs(json.data);
          setAuditTotal(json.pagination.total);
        } else {
          toast.error(json.error || "Failed to load audit log");
        }
      } catch {
        toast.error("Could not load audit log");
      } finally {
        setAuditLoading(false);
      }
    },
    [authFetch, auditFilter],
  );

  const loadReconHistory = useCallback(async () => {
    setReconHistoryLoading(true);
    try {
      const res = await authFetch(getApiUrl("/admin/owner/reconciliation-history?limit=10"));
      const json = await res.json();
      if (json.success) setReconHistory(json.data);
    } catch {
      /* non-critical */
    } finally {
      setReconHistoryLoading(false);
    }
  }, [authFetch]);

  const loadAgentBalances = useCallback(
    async (page = 1, search = "") => {
      setAgentLoading(true);
      try {
        const params = new URLSearchParams({ page: String(page), limit: "20" });
        if (search) params.set("search", search);
        const res = await authFetch(getApiUrl(`/admin/owner/agent-balances?${params}`));
        const json = await res.json();
        if (json.success) {
          setAgentBalances(json.data);
          setAgentTotal(json.pagination.total);
        }
      } catch {
        /* non-critical */
      } finally {
        setAgentLoading(false);
      }
    },
    [authFetch],
  );

  const loadSupplierPerf = useCallback(
    async (from: string, to: string) => {
      setSupplierLoading(true);
      try {
        const res = await authFetch(
          getApiUrl(`/admin/owner/supplier-performance?from=${from}&to=${to}`),
        );
        const json = await res.json();
        if (json.success) setSupplierData(json.data);
      } catch {
        /* non-critical */
      } finally {
        setSupplierLoading(false);
      }
    },
    [authFetch],
  );

  // Initial load
  useEffect(() => {
    loadSummary(period);
    loadAuditLog(1);
    loadReconHistory();
    loadAgentBalances(1, "");
    loadSupplierPerf(supplierFrom, supplierTo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePeriodChange = (p: Period) => {
    setPeriod(p);
    loadSummary(p);
  };

  const handleAuditFilter = () => {
    setAuditPage(1);
    loadAuditLog(1);
  };

  const handleReconcile = async () => {
    if (!confirm("Run a full wallet reconciliation? This checks every agent's ledger balance against their wallet record."))
      return;
    setReconciling(true);
    try {
      const res = await authFetch(getApiUrl("/admin/owner/reconcile"), {
        method: "POST",
        body: JSON.stringify({ note: "Manual reconciliation from Super Admin Dashboard" }),
      });
      const json = await res.json();
      if (json.success) {
        setReconcileResult(json.data);
        setShowDiscrepancies(true);
        toast.success(
          `Reconciliation complete — ${json.data.discrepanciesFound} discrepanc${json.data.discrepanciesFound === 1 ? "y" : "ies"} found`,
        );
        loadReconHistory();
      } else {
        toast.error(json.error || "Reconciliation failed");
      }
    } catch {
      toast.error("Reconciliation request failed");
    } finally {
      setReconciling(false);
    }
  };

  const exportAuditCsv = () => {
    if (!auditLogs.length) return;
    const header = "Date,Admin,Admin Phone,Action,Target User,Target Phone,Amount,Reason,Note,IP";
    const rows = auditLogs.map((r) =>
      [
        fmtDate(r.createdAt),
        r.admin?.name ?? "",
        r.admin?.phone ?? "",
        r.action,
        r.targetUser?.name ?? "",
        r.targetUser?.phone ?? "",
        r.amount !== null ? r.amount : "",
        r.reasonCode ?? "",
        (r.note ?? "").replace(/,/g, ";"),
        r.ipAddress ?? "",
      ]
        .map((v) => `"${v}"`)
        .join(","),
    );
    const csv = [header, ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        {/* Header */}
        <div className="border-b border-neutral-200 bg-white py-4">
          <div className="container mx-auto px-4">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <div className="inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-700 mb-2">
                  Super Admin Control Centre
                </div>
                <h1 className="text-xl font-bold text-neutral-900">Super Admin Dashboard</h1>
                <p className="text-sm text-neutral-500 mt-1">
                  Full financial visibility and audit trail — independent of the developer
                </p>
              </div>
              <Button
                onClick={() => {
                  loadSummary(period);
                  loadAuditLog(auditPage);
                  loadReconHistory();
                }}
                variant="outline"
                className="flex items-center gap-2"
              >
                <RefreshCw className="h-4 w-4" />
                Refresh all
              </Button>
            </div>
          </div>
        </div>

        <div className="container mx-auto px-4 py-6 space-y-8">
          {/* ── Period selector ─────────────────────────────────────────────── */}
          <div className="flex flex-wrap gap-2">
            {PERIODS.map((p) => (
              <button
                key={p.value}
                onClick={() => handlePeriodChange(p.value)}
                className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                  period === p.value
                    ? "bg-neutral-900 text-white"
                    : "bg-white border border-neutral-200 text-neutral-600 hover:bg-neutral-50"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* ── KPI cards ───────────────────────────────────────────────────── */}
          {summaryLoading ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="h-24 rounded-xl bg-neutral-100 animate-pulse" />
              ))}
            </div>
          ) : summary ? (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <KpiCard
                  label="Total Deposits"
                  value={formatMoney(summary.deposits.total)}
                  sub={`${summary.deposits.count} transactions`}
                  icon={DollarSign}
                  color="emerald"
                />
                <KpiCard
                  label="Total Sales"
                  value={formatMoney(summary.sales.totalRevenue)}
                  sub={`${summary.sales.orderCount} orders`}
                  icon={ShoppingCart}
                  color="amber"
                />
                <KpiCard
                  label="Gross Profit"
                  value={formatMoney(summary.sales.grossProfit)}
                  sub={`Cost: ${formatMoney(summary.sales.totalCost)}`}
                  icon={TrendingUp}
                  color="blue"
                />
                <KpiCard
                  label="Refunds"
                  value={formatMoney(summary.refunds.total)}
                  sub={`${summary.refunds.count} refunds`}
                  icon={AlertTriangle}
                  color="red"
                />
                <KpiCard
                  label="Commissions Earned"
                  value={formatMoney(summary.commissions.totalEarned)}
                  sub={`${summary.commissions.count} entries`}
                  icon={TrendingUp}
                  color="purple"
                />
                <KpiCard
                  label="Agent Wallets"
                  value={formatMoney(summary.agentBalances.totalWalletBalance)}
                  sub={`${summary.agentBalances.activeAgentCount} active agents`}
                  icon={Users}
                  color="neutral"
                />
                <KpiCard
                  label="Commission Balances"
                  value={formatMoney(summary.agentBalances.totalCommissionBalance)}
                  sub="Owed to agents"
                  icon={DollarSign}
                  color="amber"
                />
                <KpiCard
                  label="Total Held by Agents"
                  value={formatMoney(summary.agentBalances.totalHeld)}
                  sub="Wallet + commission"
                  icon={Shield}
                  color="blue"
                />
              </div>

              {/* Deposit breakdown */}
              <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
                <h2 className="text-base font-semibold text-neutral-900 mb-3">
                  Deposit breakdown
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {[
                    {
                      label: "Paystack (card/MoMo)",
                      value: summary.deposits.byMethod.paystack,
                    },
                    {
                      label: "Direct Mobile Money",
                      value: summary.deposits.byMethod.mobileMoney,
                    },
                    { label: "Manual top-ups", value: summary.deposits.byMethod.manual },
                  ].map((m) => (
                    <div key={m.label} className="rounded-lg bg-neutral-50 p-4">
                      <p className="text-xs text-neutral-500 mb-1">{m.label}</p>
                      <p className="text-lg font-bold text-neutral-900">{formatMoney(m.value)}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Orders by status */}
              <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
                <h2 className="text-base font-semibold text-neutral-900 mb-3">Orders by status</h2>
                <div className="flex flex-wrap gap-3">
                  {Object.entries(summary.orders.byStatus).map(([status, info]: any) => (
                    <div key={status} className="rounded-lg border border-neutral-100 bg-neutral-50 px-4 py-3 min-w-[120px]">
                      <StatusBadge status={status} />
                      <p className="text-lg font-bold text-neutral-900 mt-1">{info.count}</p>
                      <p className="text-xs text-neutral-500">{formatMoney(info.total)}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Supplier performance summary */}
              {summary.supplierPerformance.length > 0 && (
                <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
                  <h2 className="text-base font-semibold text-neutral-900 mb-3">
                    Provider performance (this period)
                  </h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-neutral-100 text-left text-neutral-500">
                          <th className="pb-2 font-medium">Provider</th>
                          <th className="pb-2 font-medium text-right">Total</th>
                          <th className="pb-2 font-medium text-right">Success</th>
                          <th className="pb-2 font-medium text-right">Failed</th>
                          <th className="pb-2 font-medium text-right">Rate</th>
                        </tr>
                      </thead>
                      <tbody>
                        {summary.supplierPerformance.map((s: any) => (
                          <tr key={s.provider} className="border-b border-neutral-50">
                            <td className="py-2 font-medium">{s.provider || "unknown"}</td>
                            <td className="py-2 text-right">{s.total}</td>
                            <td className="py-2 text-right text-emerald-600">{s.succeeded}</td>
                            <td className="py-2 text-right text-red-600">{s.failed}</td>
                            <td className="py-2 text-right font-semibold">
                              {pct(s.successRate)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          ) : (
            <p className="text-neutral-500">No data available</p>
          )}

          {/* ── Detailed supplier performance ───────────────────────────────── */}
          <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
              <h2 className="text-base font-semibold text-neutral-900">
                Supplier performance (custom range)
              </h2>
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <Label className="text-xs mb-1 block">From</Label>
                  <Input
                    type="date"
                    value={supplierFrom}
                    onChange={(e) => setSupplierFrom(e.target.value)}
                    className="h-8 text-sm"
                  />
                </div>
                <div>
                  <Label className="text-xs mb-1 block">To</Label>
                  <Input
                    type="date"
                    value={supplierTo}
                    onChange={(e) => setSupplierTo(e.target.value)}
                    className="h-8 text-sm"
                  />
                </div>
                <Button
                  size="sm"
                  onClick={() => loadSupplierPerf(supplierFrom, supplierTo)}
                  disabled={supplierLoading}
                >
                  {supplierLoading ? <RefreshCw className="h-3 w-3 animate-spin" /> : "Apply"}
                </Button>
              </div>
            </div>
            {supplierData ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-neutral-100 text-left text-neutral-500 text-xs uppercase tracking-wide">
                      <th className="pb-2 font-medium">Provider</th>
                      <th className="pb-2 font-medium">Network</th>
                      <th className="pb-2 font-medium text-right">Total</th>
                      <th className="pb-2 font-medium text-right">Done</th>
                      <th className="pb-2 font-medium text-right">Failed</th>
                      <th className="pb-2 font-medium text-right">Rate</th>
                      <th className="pb-2 font-medium text-right">Revenue</th>
                      <th className="pb-2 font-medium text-right">Avg delivery</th>
                    </tr>
                  </thead>
                  <tbody>
                    {supplierData.byProvider.map((r: any, i: number) => (
                      <tr key={i} className="border-b border-neutral-50">
                        <td className="py-2 font-medium">{r.provider}</td>
                        <td className="py-2 text-neutral-500">{r.network}</td>
                        <td className="py-2 text-right">{r.totalOrders}</td>
                        <td className="py-2 text-right text-emerald-600">{r.completed}</td>
                        <td className="py-2 text-right text-red-600">{r.failed}</td>
                        <td className="py-2 text-right font-semibold">{pct(r.successRate)}</td>
                        <td className="py-2 text-right">{formatMoney(r.revenue)}</td>
                        <td className="py-2 text-right text-neutral-500">
                          {r.avgDeliverySeconds
                            ? `${Math.round(r.avgDeliverySeconds / 60)}m`
                            : "—"}
                        </td>
                      </tr>
                    ))}
                    {supplierData.byProvider.length === 0 && (
                      <tr>
                        <td colSpan={8} className="py-6 text-center text-neutral-400">
                          No orders in this range
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-neutral-400 text-sm">Select a date range and click Apply</p>
            )}
          </div>

          {/* ── Agent balances ───────────────────────────────────────────────── */}
          <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
              <h2 className="text-base font-semibold text-neutral-900">Agent wallet balances</h2>
              <div className="flex items-center gap-2">
                <Input
                  placeholder="Search name / phone / username"
                  value={agentSearch}
                  onChange={(e) => setAgentSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") loadAgentBalances(1, agentSearch);
                  }}
                  className="h-8 text-sm w-56"
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => loadAgentBalances(1, agentSearch)}
                >
                  <Search className="h-3 w-3" />
                </Button>
              </div>
            </div>
            {agentLoading ? (
              <div className="h-24 rounded bg-neutral-100 animate-pulse" />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-neutral-100 text-left text-neutral-500 text-xs uppercase tracking-wide">
                        <th className="pb-2 font-medium">Name</th>
                        <th className="pb-2 font-medium">Phone</th>
                        <th className="pb-2 font-medium">Role</th>
                        <th className="pb-2 font-medium text-right">Wallet</th>
                        <th className="pb-2 font-medium text-right">Commission</th>
                        <th className="pb-2 font-medium text-right">Total held</th>
                        <th className="pb-2 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {agentBalances.map((a: any) => (
                        <tr key={a.id} className="border-b border-neutral-50">
                          <td className="py-2 font-medium">{a.name || "—"}</td>
                          <td className="py-2 text-neutral-500">{a.phone}</td>
                          <td className="py-2 capitalize text-neutral-500">{a.role}</td>
                          <td className="py-2 text-right font-semibold">
                            {formatMoney(a.walletBalance)}
                          </td>
                          <td className="py-2 text-right text-purple-600">
                            {formatMoney(a.commissionBalance)}
                          </td>
                          <td className="py-2 text-right font-bold text-neutral-900">
                            {formatMoney(a.walletBalance + a.commissionBalance)}
                          </td>
                          <td className="py-2">
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                                a.isActive
                                  ? "bg-emerald-100 text-emerald-700"
                                  : "bg-red-100 text-red-700"
                              }`}
                            >
                              {a.isActive ? "Active" : "Inactive"}
                            </span>
                          </td>
                        </tr>
                      ))}
                      {agentBalances.length === 0 && (
                        <tr>
                          <td colSpan={7} className="py-6 text-center text-neutral-400">
                            No agents found
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {/* Pagination */}
                <div className="flex items-center justify-between mt-3">
                  <p className="text-xs text-neutral-500">
                    {agentTotal} agent{agentTotal !== 1 ? "s" : ""} total
                  </p>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={agentPage <= 1}
                      onClick={() => {
                        const p = agentPage - 1;
                        setAgentPage(p);
                        loadAgentBalances(p, agentSearch);
                      }}
                    >
                      Prev
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={agentBalances.length < 20}
                      onClick={() => {
                        const p = agentPage + 1;
                        setAgentPage(p);
                        loadAgentBalances(p, agentSearch);
                      }}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* ── Financial reconciliation ─────────────────────────────────────── */}
          <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 mb-4">
              <div>
                <h2 className="text-base font-semibold text-neutral-900">
                  Financial reconciliation
                </h2>
                <p className="text-xs text-neutral-500 mt-1">
                  Cross-checks every agent's wallet record against their transaction ledger.
                  Discrepancies are flagged but not auto-corrected — an authorised admin must
                  investigate and make any adjustments.
                </p>
              </div>
              <Button
                onClick={handleReconcile}
                disabled={reconciling}
                className="shrink-0 flex items-center gap-2 bg-neutral-900 hover:bg-neutral-800 text-white"
              >
                {reconciling ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                {reconciling ? "Running…" : "Run reconciliation"}
              </Button>
            </div>

            {/* Latest result */}
            {reconcileResult && (
              <div
                className={`rounded-lg border p-4 mb-4 ${
                  reconcileResult.discrepanciesFound > 0
                    ? "border-red-200 bg-red-50"
                    : "border-emerald-200 bg-emerald-50"
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    {reconcileResult.discrepanciesFound > 0 ? (
                      <AlertTriangle className="h-4 w-4 text-red-600" />
                    ) : (
                      <CheckCircle className="h-4 w-4 text-emerald-600" />
                    )}
                    <span className="text-sm font-semibold">
                      {reconcileResult.discrepanciesFound === 0
                        ? "All balances match the ledger"
                        : `${reconcileResult.discrepanciesFound} discrepanc${reconcileResult.discrepanciesFound === 1 ? "y" : "ies"} found (total: ${formatMoney(reconcileResult.totalDiscrepancyAmount)})`}
                    </span>
                  </div>
                  {reconcileResult.discrepanciesFound > 0 && (
                    <button
                      onClick={() => setShowDiscrepancies((v) => !v)}
                      className="flex items-center gap-1 text-xs text-neutral-600 hover:text-neutral-900"
                    >
                      {showDiscrepancies ? (
                        <>
                          <ChevronUp className="h-3 w-3" /> Hide
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-3 w-3" /> View
                        </>
                      )}
                    </button>
                  )}
                </div>

                {showDiscrepancies && reconcileResult.discrepancies.length > 0 && (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-red-200 text-left text-neutral-600">
                          <th className="pb-1 font-medium">Agent</th>
                          <th className="pb-1 font-medium">Phone</th>
                          <th className="pb-1 font-medium text-right">Recorded</th>
                          <th className="pb-1 font-medium text-right">Ledger</th>
                          <th className="pb-1 font-medium text-right">Diff</th>
                        </tr>
                      </thead>
                      <tbody>
                        {reconcileResult.discrepancies.map((d: any) => (
                          <tr key={d.userId} className="border-b border-red-100">
                            <td className="py-1">{d.name || "—"}</td>
                            <td className="py-1 text-neutral-500">{d.phone}</td>
                            <td className="py-1 text-right">{formatMoney(d.recordedBalance)}</td>
                            <td className="py-1 text-right">{formatMoney(d.ledgerBalance)}</td>
                            <td
                              className={`py-1 text-right font-semibold ${
                                d.difference > 0 ? "text-red-700" : "text-emerald-700"
                              }`}
                            >
                              {d.difference > 0 ? "+" : ""}
                              {formatMoney(d.difference)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* Reconciliation history */}
            <h3 className="text-sm font-semibold text-neutral-700 mb-2">
              Recent reconciliation runs
            </h3>
            {reconHistoryLoading ? (
              <div className="h-16 bg-neutral-100 rounded animate-pulse" />
            ) : reconHistory.length === 0 ? (
              <p className="text-xs text-neutral-400">No reconciliation runs yet</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-neutral-100 text-left text-neutral-500">
                      <th className="pb-1 font-medium">Run at</th>
                      <th className="pb-1 font-medium">Triggered by</th>
                      <th className="pb-1 font-medium text-right">Checked</th>
                      <th className="pb-1 font-medium text-right">Issues</th>
                      <th className="pb-1 font-medium text-right">Gap amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reconHistory.map((r: any) => (
                      <tr key={r.runId} className="border-b border-neutral-50">
                        <td className="py-1.5">{fmtDate(r.runAt)}</td>
                        <td className="py-1.5 text-neutral-500">
                          {r.triggeredBy}
                          {r.triggeredByPhone ? ` (${r.triggeredByPhone})` : ""}
                        </td>
                        <td className="py-1.5 text-right">{r.usersChecked}</td>
                        <td
                          className={`py-1.5 text-right font-semibold ${
                            r.discrepanciesFound > 0 ? "text-red-600" : "text-emerald-600"
                          }`}
                        >
                          {r.discrepanciesFound}
                        </td>
                        <td className="py-1.5 text-right">
                          {formatMoney(r.totalDiscrepancyAmount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* ── Audit trail ─────────────────────────────────────────────────── */}
          <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
              <div>
                <h2 className="text-base font-semibold text-neutral-900">Activity audit trail</h2>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Immutable log of every sensitive admin action — who did what and when.
                  History cannot be edited or deleted, even by an admin.
                </p>
              </div>
              <Button size="sm" variant="outline" onClick={exportAuditCsv} className="flex items-center gap-1.5 shrink-0">
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </Button>
            </div>

            {/* Filters */}
            <div className="flex flex-wrap gap-3 mb-4">
              <div>
                <Label className="text-xs mb-1 block">Action</Label>
                <select
                  value={auditFilter.action}
                  onChange={(e) => setAuditFilter((f) => ({ ...f, action: e.target.value }))}
                  className="h-8 rounded-md border border-neutral-200 bg-white px-2 text-sm text-neutral-700 focus:outline-none focus:ring-1 focus:ring-neutral-400"
                >
                  <option value="">All actions</option>
                  {[
                    "wallet_credit","wallet_debit","freeze","unfreeze",
                    "reconciliation","provider_key_change","provider_switch",
                    "package_create","package_edit","package_delete",
                    "user_create","user_edit","user_delete","user_activate","user_deactivate",
                    "order_approve","order_reject","order_refund",
                    "withdrawal_approve","withdrawal_reject",
                    "sms_toggle","system_config_change","audit_log_export",
                    "admin_login","backup_trigger",
                    "maintenance_on","maintenance_off","view_support",
                  ].map((a) => (
                    <option key={a} value={a}>
                      {a.replace(/_/g, " ")}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label className="text-xs mb-1 block">From</Label>
                <Input
                  type="date"
                  value={auditFilter.from}
                  onChange={(e) => setAuditFilter((f) => ({ ...f, from: e.target.value }))}
                  className="h-8 text-sm"
                />
              </div>
              <div>
                <Label className="text-xs mb-1 block">To</Label>
                <Input
                  type="date"
                  value={auditFilter.to}
                  onChange={(e) => setAuditFilter((f) => ({ ...f, to: e.target.value }))}
                  className="h-8 text-sm"
                />
              </div>
              <div className="flex items-end">
                <Button size="sm" onClick={handleAuditFilter} disabled={auditLoading}>
                  {auditLoading ? <RefreshCw className="h-3 w-3 animate-spin" /> : "Filter"}
                </Button>
              </div>
            </div>

            {/* Table */}
            {auditLoading ? (
              <div className="h-24 bg-neutral-100 rounded animate-pulse" />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-neutral-100 text-left text-neutral-500 text-xs uppercase tracking-wide">
                        <th className="pb-2 font-medium">Date / Time</th>
                        <th className="pb-2 font-medium">Admin</th>
                        <th className="pb-2 font-medium">Action</th>
                        <th className="pb-2 font-medium">Target</th>
                        <th className="pb-2 font-medium text-right">Amount</th>
                        <th className="pb-2 font-medium">Reason</th>
                        <th className="pb-2 font-medium">Note</th>
                        <th className="pb-2 font-medium">IP</th>
                      </tr>
                    </thead>
                    <tbody>
                      {auditLogs.map((entry: any) => (
                        <tr key={entry.id} className="border-b border-neutral-50">
                          <td className="py-2 whitespace-nowrap text-xs text-neutral-500">
                            {fmtDate(entry.createdAt)}
                          </td>
                          <td className="py-2">
                            <p className="font-medium text-xs">{entry.admin?.name || "—"}</p>
                            <p className="text-xs text-neutral-400">{entry.admin?.phone}</p>
                          </td>
                          <td className="py-2">
                            <span className="inline-flex rounded bg-neutral-100 px-1.5 py-0.5 text-xs font-mono text-neutral-700">
                              {entry.action}
                            </span>
                          </td>
                          <td className="py-2">
                            {entry.targetUser ? (
                              <div>
                                <p className="text-xs font-medium">{entry.targetUser.name}</p>
                                <p className="text-xs text-neutral-400">{entry.targetUser.phone}</p>
                              </div>
                            ) : (
                              <span className="text-neutral-300">—</span>
                            )}
                          </td>
                          <td className="py-2 text-right text-xs font-semibold">
                            {entry.amount !== null ? formatMoney(entry.amount) : "—"}
                          </td>
                          <td className="py-2 text-xs text-neutral-500">
                            {entry.reasonCode || "—"}
                          </td>
                          <td className="py-2 text-xs text-neutral-500 max-w-[180px] truncate">
                            {entry.note || "—"}
                          </td>
                          <td className="py-2 text-xs text-neutral-400 font-mono">
                            {entry.ipAddress || "—"}
                          </td>
                        </tr>
                      ))}
                      {auditLogs.length === 0 && (
                        <tr>
                          <td colSpan={8} className="py-8 text-center text-neutral-400">
                            No audit entries match your filter
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Audit pagination */}
                <div className="flex items-center justify-between mt-3">
                  <p className="text-xs text-neutral-500">
                    {auditTotal} entr{auditTotal !== 1 ? "ies" : "y"} total
                  </p>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={auditPage <= 1}
                      onClick={() => {
                        const p = auditPage - 1;
                        setAuditPage(p);
                        loadAuditLog(p);
                      }}
                    >
                      Prev
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={auditLogs.length < 50}
                      onClick={() => {
                        const p = auditPage + 1;
                        setAuditPage(p);
                        loadAuditLog(p);
                      }}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* ── Owner Control & Backup guidance ─────────────────────────────── */}
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
            <div className="flex items-start gap-3 mb-4">
              <HardDrive className="h-5 w-5 text-amber-600 mt-0.5 shrink-0" />
              <div>
                <h2 className="text-base font-semibold text-neutral-900">
                  System control & backup checklist
                </h2>
                <p className="text-xs text-neutral-600 mt-1">
                  Review this checklist to confirm JEHUCAL E-BUSINESS CENTRE retains full
                  control of its platform. These are items only the owner or a trusted
                  administrator can verify.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                {
                  icon: Server,
                  title: "Database backups (Neon)",
                  body: "Neon performs continuous write-ahead log backups and allows point-in-time restore. Verify your plan includes backup retention. Log in to console.neon.tech → your project → Branches to confirm.",
                },
                {
                  icon: HardDrive,
                  title: "Database credentials",
                  body: "The DATABASE_URL secret is set on your Render service under Environment. Only you should have access to Render. Rotate the Neon password if you suspect it was exposed.",
                },
                {
                  icon: Shield,
                  title: "API keys under your control",
                  body: "Paystack keys, SMS (Moolre), AFA Portal and DataBossHub keys are saved in Render environment variables. Change any key from Admin → System Config → API Keys whenever needed.",
                },
                {
                  icon: Eye,
                  title: "Source code",
                  body: "The source code repository should be in a GitHub/GitLab account you own or co-own. Confirm you have Owner or Maintainer access and can clone the repo independently.",
                },
                {
                  icon: ClipboardList,
                  title: "Manual DB export",
                  body: "You can export a full database dump from Neon at any time: console.neon.tech → your project → Tables → Export. Store a copy in a secure location monthly.",
                },
                {
                  icon: CheckCircle,
                  title: "Recovery test",
                  body: "At least once a quarter, restore a backup to a test database and verify the data is intact. Document the restoration steps so recovery is not blocked if the developer is unavailable.",
                },
              ].map((item) => (
                <div key={item.title} className="rounded-lg bg-white border border-amber-100 p-4">
                  <div className="flex items-center gap-2 mb-1">
                    <item.icon className="h-4 w-4 text-amber-600" />
                    <p className="text-sm font-semibold text-neutral-900">{item.title}</p>
                  </div>
                  <p className="text-xs text-neutral-600 leading-relaxed">{item.body}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
