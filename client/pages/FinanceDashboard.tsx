/**
 * Finance Officer Dashboard — JEHUCAL E-Business Centre
 * 
 * Accessible only to roles: super-admin, admin, finance
 * 
 * Shows:
 * - Pending MoMo funding requests (approve / reject)
 * - Today's deposit summary
 * - Unmatched / expired requests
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
  CheckCircle,
  XCircle,
  Clock,
  Banknote,
  Phone,
  Search,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
} from "lucide-react";

function fmtDate(iso: string) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-GB", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

const NETWORK_LABELS: Record<string, string> = {
  mtn: "MTN MoMo",
  telecel: "Telecel Cash",
  at: "AT Money",
};

const STATUS_STYLES: Record<string, string> = {
  pending:  "bg-yellow-100 text-yellow-700",
  approved: "bg-emerald-100 text-emerald-700",
  rejected: "bg-red-100 text-red-700",
  expired:  "bg-neutral-100 text-neutral-500",
};

export default function FinanceDashboard() {
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading]   = useState(true);
  const [statusFilter, setStatusFilter] = useState("pending");
  const [networkFilter, setNetworkFilter] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);

  // Approve dialog
  const [approving, setApproving]       = useState<any | null>(null);
  const [approvedAmount, setApprovedAmount] = useState("");
  const [approveNote, setApproveNote]   = useState("");
  const [approveLoading, setApproveLoading] = useState(false);

  // Reject dialog
  const [rejecting, setRejecting]     = useState<any | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectLoading, setRejectLoading] = useState(false);

  // Summary stats
  const [summary, setSummary] = useState({ pendingCount: 0, pendingAmount: 0, todayApproved: 0, todayAmount: 0 });

  const authFetch = useCallback(async (url: string, opts: RequestInit = {}) =>
    fetchWithSilentTokenRefresh(url, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers || {}) } }),
  []);

  const load = useCallback(async (p = 1) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(p), limit: "30", status: statusFilter });
      if (networkFilter) params.set("network", networkFilter);
      const res  = await authFetch(getApiUrl(`/finance/momo-requests?${params}`));
      const json = await res.json();
      if (json.success) {
        setRequests(json.data);
        setTotal(json.pagination.total);
      } else toast.error(json.error || "Failed to load requests");
    } catch { toast.error("Could not reach server"); }
    finally { setLoading(false); }
  }, [authFetch, statusFilter, networkFilter]);

  const loadSummary = useCallback(async () => {
    try {
      const [pendRes, todayRes] = await Promise.all([
        authFetch(getApiUrl("/finance/momo-requests?status=pending&limit=1")),
        authFetch(getApiUrl("/finance/momo-requests?status=approved&limit=200")),
      ]);
      const pend  = await pendRes.json();
      const today = await todayRes.json();

      const todayStart = new Date(); todayStart.setHours(0,0,0,0);
      const todayApproved = (today.data || []).filter((r: any) =>
        r.resolvedAt && new Date(r.resolvedAt) >= todayStart
      );

      setSummary({
        pendingCount:  pend.pagination?.total ?? 0,
        pendingAmount: (pend.data || []).reduce((s: number, r: any) => s + Number(r.amount), 0),
        todayApproved: todayApproved.length,
        todayAmount:   todayApproved.reduce((s: number, r: any) => s + Number(r.approvedAmount || r.amount), 0),
      });
    } catch { /* non-critical */ }
  }, [authFetch]);

  useEffect(() => { load(1); setPage(1); }, [statusFilter, networkFilter]);
  useEffect(() => { loadSummary(); }, []);

  const handleApprove = async () => {
    if (!approving) return;
    setApproveLoading(true);
    try {
      const res  = await authFetch(getApiUrl(`/finance/momo-requests/${approving.id}/approve`), {
        method: "POST",
        body: JSON.stringify({ approvedAmount: approvedAmount || approving.amount, note: approveNote }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success(json.message);
        setApproving(null); setApprovedAmount(""); setApproveNote("");
        load(page); loadSummary();
      } else toast.error(json.error || "Failed to approve");
    } catch { toast.error("Request failed"); }
    finally { setApproveLoading(false); }
  };

  const handleReject = async () => {
    if (!rejecting) return;
    setRejectLoading(true);
    try {
      const res  = await authFetch(getApiUrl(`/finance/momo-requests/${rejecting.id}/reject`), {
        method: "POST",
        body: JSON.stringify({ reason: rejectReason }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success("Request rejected");
        setRejecting(null); setRejectReason("");
        load(page); loadSummary();
      } else toast.error(json.error || "Failed to reject");
    } catch { toast.error("Request failed"); }
    finally { setRejectLoading(false); }
  };

  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        {/* Header */}
        <div className="border-b bg-white py-4">
          <div className="container mx-auto px-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div>
              <div className="inline-block rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-700 mb-1">Finance Officer</div>
              <h1 className="text-xl font-black text-neutral-900">Mobile Money Verification</h1>
              <p className="text-sm text-neutral-500">Review and approve direct MoMo deposit requests</p>
            </div>
            <Button variant="outline" onClick={() => { load(page); loadSummary(); }} className="flex items-center gap-2">
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
          </div>
        </div>

        <div className="container mx-auto px-4 py-6 space-y-6">
          {/* KPI cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[
              { label: "Pending requests",   value: String(summary.pendingCount),          sub: `${formatMoney(summary.pendingAmount)} total`,   icon: Clock,       color: "bg-yellow-100 text-yellow-700" },
              { label: "Approved today",      value: String(summary.todayApproved),         sub: formatMoney(summary.todayAmount) + " credited",  icon: CheckCircle, color: "bg-emerald-100 text-emerald-700" },
              { label: "Total shown",         value: String(total),                         sub: `Filtered: ${statusFilter}`,                     icon: Banknote,    color: "bg-blue-100 text-blue-700" },
              { label: "Networks supported",  value: "3",                                   sub: "MTN · Telecel · AT",                            icon: Phone,       color: "bg-purple-100 text-purple-700" },
            ].map(k => (
              <div key={k.label} className="rounded-xl border bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-neutral-500 uppercase tracking-wide mb-1">{k.label}</p>
                    <p className="text-2xl font-black text-neutral-900">{k.value}</p>
                    <p className="text-xs text-neutral-400 mt-0.5">{k.sub}</p>
                  </div>
                  <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${k.color}`}>
                    <k.icon className="h-5 w-5" />
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Important note */}
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-sm text-amber-800">
              <p className="font-semibold mb-1">Verification rules</p>
              <p>Approve only after independently confirming the transaction in your MoMo account or Harpoon SMS dashboard. A transaction ID submitted by an agent is a reference only — not proof of payment. Never approve based on screenshots alone.</p>
            </div>
          </div>

          {/* Filters */}
          <div className="flex flex-wrap gap-3 items-end">
            <div>
              <Label className="text-xs mb-1 block">Status</Label>
              <select value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setPage(1); }}
                className="h-9 rounded-md border border-neutral-200 bg-white px-2 text-sm focus:outline-none focus:ring-1 focus:ring-amber-400">
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
                <option value="all">All</option>
              </select>
            </div>
            <div>
              <Label className="text-xs mb-1 block">Network</Label>
              <select value={networkFilter} onChange={e => setNetworkFilter(e.target.value)}
                className="h-9 rounded-md border border-neutral-200 bg-white px-2 text-sm focus:outline-none focus:ring-1 focus:ring-amber-400">
                <option value="">All networks</option>
                <option value="mtn">MTN MoMo</option>
                <option value="telecel">Telecel Cash</option>
                <option value="at">AT Money</option>
              </select>
            </div>
          </div>

          {/* Table */}
          <div className="rounded-xl border bg-white shadow-sm overflow-hidden">
            {loading ? (
              <div className="p-8 text-center text-neutral-400">Loading…</div>
            ) : requests.length === 0 ? (
              <div className="p-8 text-center text-neutral-400">No {statusFilter} requests</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-neutral-100 text-left text-xs uppercase tracking-wide text-neutral-500">
                      <th className="px-4 py-3 font-medium">Agent</th>
                      <th className="px-4 py-3 font-medium">Network</th>
                      <th className="px-4 py-3 font-medium text-right">Amount</th>
                      <th className="px-4 py-3 font-medium">Transaction ID</th>
                      <th className="px-4 py-3 font-medium">Submitted</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      {statusFilter === "pending" && <th className="px-4 py-3 font-medium">Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {requests.map(r => (
                      <tr key={r.id} className="border-b border-neutral-50 hover:bg-neutral-50">
                        <td className="px-4 py-3">
                          <p className="font-medium text-neutral-900">{r.agent?.name || "—"}</p>
                          <p className="text-xs text-neutral-400">{r.agent?.phone}</p>
                          <p className="text-xs text-neutral-400">Bal: {formatMoney(r.agent?.walletBalance)}</p>
                        </td>
                        <td className="px-4 py-3 font-medium">{NETWORK_LABELS[r.network] || r.network}</td>
                        <td className="px-4 py-3 text-right font-black text-neutral-900">{formatMoney(r.amount)}</td>
                        <td className="px-4 py-3 font-mono text-xs text-neutral-700">{r.transactionId}</td>
                        <td className="px-4 py-3 text-xs text-neutral-500 whitespace-nowrap">{fmtDate(r.createdAt)}</td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLES[r.status] || ""}`}>
                            {r.status}
                          </span>
                          {r.rejectionReason && (
                            <p className="text-xs text-red-600 mt-0.5 max-w-[160px] truncate" title={r.rejectionReason}>
                              {r.rejectionReason}
                            </p>
                          )}
                        </td>
                        {statusFilter === "pending" && (
                          <td className="px-4 py-3">
                            <div className="flex gap-2">
                              <Button size="sm"
                                className="bg-emerald-600 hover:bg-emerald-700 text-white h-7 px-2 text-xs"
                                onClick={() => { setApproving(r); setApprovedAmount(String(r.amount)); }}>
                                <CheckCircle className="h-3 w-3 mr-1" /> Approve
                              </Button>
                              <Button size="sm" variant="outline"
                                className="border-red-200 text-red-600 hover:bg-red-50 h-7 px-2 text-xs"
                                onClick={() => { setRejecting(r); setRejectReason(""); }}>
                                <XCircle className="h-3 w-3 mr-1" /> Reject
                              </Button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination */}
            {total > 30 && (
              <div className="flex items-center justify-between px-4 py-3 border-t border-neutral-100">
                <p className="text-xs text-neutral-500">{total} total</p>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={page <= 1}
                    onClick={() => { const p = page - 1; setPage(p); load(p); }}>Prev</Button>
                  <Button size="sm" variant="outline" disabled={requests.length < 30}
                    onClick={() => { const p = page + 1; setPage(p); load(p); }}>Next</Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Approve dialog */}
      {approving && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl p-6">
            <h2 className="text-lg font-black text-neutral-900 mb-1">Approve deposit</h2>
            <p className="text-sm text-neutral-500 mb-4">
              Agent: <strong>{approving.agent?.name}</strong> ({approving.agent?.phone})<br />
              Network: <strong>{NETWORK_LABELS[approving.network]}</strong><br />
              Transaction ID: <strong className="font-mono">{approving.transactionId}</strong>
            </p>
            <div className="space-y-3">
              <div>
                <Label className="text-xs mb-1 block">Amount to credit (GH₵)</Label>
                <Input type="number" value={approvedAmount}
                  onChange={e => setApprovedAmount(e.target.value)}
                  className="h-9 text-sm" min="0.01" step="0.01" />
                <p className="text-xs text-neutral-400 mt-1">Default is the requested amount. Change only if the actual received amount differs.</p>
              </div>
              <div>
                <Label className="text-xs mb-1 block">Note (optional)</Label>
                <Input value={approveNote} onChange={e => setApproveNote(e.target.value)}
                  className="h-9 text-sm" placeholder="e.g. Verified in Harpoon dashboard" />
              </div>
            </div>
            <div className="flex gap-3 mt-5">
              <Button className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                onClick={handleApprove} disabled={approveLoading}>
                {approveLoading ? <RefreshCw className="h-4 w-4 animate-spin" /> : "Confirm approval"}
              </Button>
              <Button variant="outline" className="flex-1" onClick={() => setApproving(null)}>Cancel</Button>
            </div>
          </div>
        </div>
      )}

      {/* Reject dialog */}
      {rejecting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl p-6">
            <h2 className="text-lg font-black text-neutral-900 mb-1">Reject deposit request</h2>
            <p className="text-sm text-neutral-500 mb-4">
              Agent: <strong>{rejecting.agent?.name}</strong><br />
              Amount: <strong>{formatMoney(rejecting.amount)}</strong> via <strong>{NETWORK_LABELS[rejecting.network]}</strong>
            </p>
            <div>
              <Label className="text-xs mb-1 block">Reason for rejection *</Label>
              <textarea value={rejectReason} onChange={e => setRejectReason(e.target.value)}
                className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 resize-none"
                rows={3} placeholder="e.g. Transaction ID not found in MoMo statement" />
            </div>
            <div className="flex gap-3 mt-4">
              <Button className="flex-1 bg-red-600 hover:bg-red-700 text-white"
                onClick={handleReject} disabled={rejectLoading || rejectReason.trim().length < 5}>
                {rejectLoading ? <RefreshCw className="h-4 w-4 animate-spin" /> : "Confirm rejection"}
              </Button>
              <Button variant="outline" className="flex-1" onClick={() => setRejecting(null)}>Cancel</Button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
