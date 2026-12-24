/**
 * Admin — Commission Payout Requests
 * Route: /admin/commission-payouts
 */
import { useState, useEffect, useCallback } from "react";
import AdminLayout from "@/components/AdminLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "react-toastify";
import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";
import { formatMoney } from "@/lib/format";
import { RefreshCw, CheckCircle, XCircle, DollarSign, Clock } from "lucide-react";
import { cn } from "@/lib/utils";

const NET_LABELS: Record<string, string> = { mtn: "MTN MoMo", telecel: "Telecel Cash", at: "AT Money" };

function fmtDate(iso: string) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export default function AdminCommissionPayouts() {
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading]   = useState(true);
  const [statusFilter, setStatusFilter] = useState("pending");

  const [approving, setApproving]       = useState<string | null>(null);
  const [approveNote, setApproveNote]   = useState("");
  const [approveSaving, setApproveSaving] = useState(false);

  const [rejecting, setRejecting]       = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectSaving, setRejectSaving] = useState(false);

  const authFetch = useCallback(async (url: string, opts: RequestInit = {}) =>
    fetchWithSilentTokenRefresh(url, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers || {}) } })
  , []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await authFetch(getApiUrl(`/admin/commission/admin/payouts?status=${statusFilter}`));
      const j = await r.json();
      if (j.success) setRequests(j.data);
      else toast.error(j.error || "Failed to load");
    } catch { toast.error("Could not reach server"); }
    finally { setLoading(false); }
  }, [authFetch, statusFilter]);

  useEffect(() => { load(); }, [statusFilter]);

  const handleApprove = async (id: string) => {
    setApproveSaving(true);
    try {
      const r = await authFetch(getApiUrl(`/admin/commission/admin/payouts/${id}/approve`), {
        method: "POST", body: JSON.stringify({ note: approveNote }),
      });
      const j = await r.json();
      if (j.success) { toast.success(j.message); setApproving(null); setApproveNote(""); load(); }
      else toast.error(j.error || "Failed");
    } catch { toast.error("Request failed"); }
    finally { setApproveSaving(false); }
  };

  const handleReject = async (id: string) => {
    if (!rejectReason.trim()) { toast.error("Enter a rejection reason"); return; }
    setRejectSaving(true);
    try {
      const r = await authFetch(getApiUrl(`/admin/commission/admin/payouts/${id}/reject`), {
        method: "POST", body: JSON.stringify({ reason: rejectReason }),
      });
      const j = await r.json();
      if (j.success) { toast.success("Request rejected"); setRejecting(null); setRejectReason(""); load(); }
      else toast.error(j.error || "Failed");
    } catch { toast.error("Request failed"); }
    finally { setRejectSaving(false); }
  };

  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        <div className="border-b bg-white py-4">
          <div className="container mx-auto px-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-1.5 rounded-full bg-purple-100 px-3 py-1 text-xs font-semibold text-purple-700 mb-1">
                <DollarSign className="h-3.5 w-3.5" /> Commission Payouts
              </div>
              <h1 className="text-xl font-black text-neutral-900">Commission Payout Requests</h1>
              <p className="text-sm text-neutral-500">Review and approve agent commission withdrawal requests</p>
            </div>
            <Button variant="outline" size="sm" onClick={load} className="flex items-center gap-1.5">
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </Button>
          </div>
        </div>

        <div className="container mx-auto px-4 py-6 max-w-5xl space-y-5">

          {/* Important note */}
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            <p className="font-bold mb-1">⚠️ Manual transfer required</p>
            <p>Approving a request deducts from the agent's commission balance but does NOT automatically send money.
               You must manually send the payment to the agent's MoMo number after approving.</p>
          </div>

          {/* Filter */}
          <div className="flex gap-2">
            {["pending","approved","rejected","all"].map(s => (
              <button key={s} onClick={() => setStatusFilter(s)}
                className={cn("rounded-full px-4 py-1.5 text-sm font-semibold transition-all capitalize",
                  statusFilter === s ? "bg-neutral-900 text-white" : "bg-white border border-neutral-200 text-neutral-600 hover:border-neutral-400")}>
                {s}
              </button>
            ))}
          </div>

          {/* List */}
          <div className="rounded-2xl border border-neutral-200 bg-white shadow-sm overflow-hidden">
            {loading ? (
              <div className="p-8 text-center text-neutral-400">Loading…</div>
            ) : requests.length === 0 ? (
              <div className="p-8 text-center text-neutral-400">
                <Clock className="h-8 w-8 mx-auto mb-2 opacity-30" />
                No {statusFilter} payout requests
              </div>
            ) : (
              <div className="divide-y divide-neutral-50">
                {requests.map(r => (
                  <div key={r.id} className="p-5">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-semibold",
                            r.status === "pending" ? "bg-yellow-100 text-yellow-700" :
                            r.status === "approved" ? "bg-emerald-100 text-emerald-700" :
                            "bg-red-100 text-red-700"
                          )}>{r.status}</span>
                          <span className="font-black text-lg text-neutral-900">{formatMoney(r.amount)}</span>
                          <span className="text-sm text-neutral-500">via {NET_LABELS[r.network] || r.network}</span>
                        </div>
                        <p className="text-sm font-mono font-semibold text-neutral-900">{r.phoneNumber}</p>
                        <div className="flex gap-3 text-xs text-neutral-400">
                          <span>Agent: <strong className="text-neutral-700">{r.agent?.name}</strong> ({r.agent?.phone})</span>
                          <span>Commission balance: <strong>{formatMoney(r.agent?.currentCommission)}</strong></span>
                        </div>
                        {r.note && <p className="text-xs text-neutral-500 italic">"{r.note}"</p>}
                        {r.rejectionReason && <p className="text-xs text-red-600">Rejected: {r.rejectionReason}</p>}
                        <p className="text-xs text-neutral-400">{fmtDate(r.createdAt)}</p>
                      </div>

                      {r.status === "pending" && (
                        <div className="flex gap-2 shrink-0">
                          <Button size="sm"
                            className="bg-emerald-600 hover:bg-emerald-700 text-white h-8 px-3 text-xs"
                            onClick={() => { setApproving(r.id); setApproveNote(""); setRejecting(null); }}>
                            <CheckCircle className="h-3.5 w-3.5 mr-1" /> Approve
                          </Button>
                          <Button size="sm" variant="outline"
                            className="border-red-200 text-red-600 hover:bg-red-50 h-8 px-3 text-xs"
                            onClick={() => { setRejecting(r.id); setRejectReason(""); setApproving(null); }}>
                            <XCircle className="h-3.5 w-3.5 mr-1" /> Reject
                          </Button>
                        </div>
                      )}
                    </div>

                    {/* Approve form */}
                    {approving === r.id && (
                      <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 space-y-2">
                        <p className="text-xs font-semibold text-emerald-800">
                          Send <strong>{formatMoney(r.amount)}</strong> to {r.phoneNumber} ({NET_LABELS[r.network]}) then click Confirm.
                        </p>
                        <Input value={approveNote} onChange={e => setApproveNote(e.target.value)}
                          placeholder="Optional note (e.g. Sent via MTN Shortcode)" className="h-8 text-xs" />
                        <div className="flex gap-2">
                          <Button size="sm" onClick={() => handleApprove(r.id)} disabled={approveSaving}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white h-8">
                            {approveSaving ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : "Confirm approval"}
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => setApproving(null)} className="h-8">Cancel</Button>
                        </div>
                      </div>
                    )}

                    {/* Reject form */}
                    {rejecting === r.id && (
                      <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 space-y-2">
                        <Input value={rejectReason} onChange={e => setRejectReason(e.target.value)}
                          placeholder="Reason for rejection *" className="h-8 text-xs" />
                        <div className="flex gap-2">
                          <Button size="sm" onClick={() => handleReject(r.id)} disabled={rejectSaving}
                            className="bg-red-600 hover:bg-red-700 text-white h-8">
                            {rejectSaving ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : "Confirm rejection"}
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => setRejecting(null)} className="h-8">Cancel</Button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
