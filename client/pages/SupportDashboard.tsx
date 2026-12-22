/**
 * Customer Support Dashboard — JEHUCAL E-Business Centre
 *
 * Accessible to: super-admin, admin, support
 * Route: /admin/support
 */

import { useState, useEffect, useCallback } from "react";
import AdminLayout from "@/components/AdminLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "react-toastify";
import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";
import { formatMoney } from "@/lib/format";
import {
  MessageSquare, Clock, CheckCircle, AlertTriangle,
  RefreshCw, ChevronDown, ChevronUp, ArrowUpCircle,
  Search, User,
} from "lucide-react";
import { cn } from "@/lib/utils";

const CATEGORIES: Record<string, string> = {
  failed_order: "Failed Order",
  delivered_not_received: "Not Received",
  wallet_funding: "Wallet Funding",
  cashout: "Cashout",
  refund: "Refund",
  account: "Account",
  technical: "Technical",
  other: "Other",
};

const STATUS_META: Record<string, { label: string; color: string; icon: any }> = {
  open:        { label: "Open",        color: "bg-blue-100 text-blue-800",    icon: Clock },
  in_progress: { label: "In Progress", color: "bg-amber-100 text-amber-800",  icon: RefreshCw },
  resolved:    { label: "Resolved",    color: "bg-emerald-100 text-emerald-800", icon: CheckCircle },
  closed:      { label: "Closed",      color: "bg-neutral-100 text-neutral-600", icon: CheckCircle },
  escalated:   { label: "Escalated",   color: "bg-red-100 text-red-700",      icon: AlertTriangle },
};

const PRIORITY_COLOR: Record<string, string> = {
  urgent: "text-red-600 font-bold",
  high:   "text-orange-600 font-semibold",
  normal: "text-neutral-600",
  low:    "text-neutral-400",
};

function fmtDate(iso: string) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export default function SupportDashboard() {
  const [issues, setIssues]     = useState<any[]>([]);
  const [summary, setSummary]   = useState<any>({});
  const [loading, setLoading]   = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);

  const [statusFilter,   setStatusFilter]   = useState("open");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [search,         setSearch]         = useState("");

  const [replying,     setReplying]   = useState<string | null>(null);
  const [replyText,    setReplyText]  = useState("");
  const [replyStatus,  setReplyStatus] = useState("in_progress");
  const [replySaving,  setReplySaving] = useState(false);

  const [escalating,     setEscalating]     = useState<string | null>(null);
  const [escalateReason, setEscalateReason] = useState("");
  const [escalateSaving, setEscalateSaving] = useState(false);

  const authFetch = useCallback(async (url: string, opts: RequestInit = {}) =>
    fetchWithSilentTokenRefresh(url, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers || {}) } })
  , []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (categoryFilter) params.set("category", categoryFilter);
      if (search) params.set("search", search);

      const r  = await authFetch(getApiUrl(`/issues/admin?${params}`));
      const j  = await r.json();
      if (j.success) {
        setIssues(j.data.issues);
        setSummary(j.data.summary);
      } else toast.error(j.error || "Failed to load");
    } catch { toast.error("Could not reach server"); }
    finally { setLoading(false); }
  }, [authFetch, statusFilter, categoryFilter, search]);

  useEffect(() => { load(); }, [statusFilter, categoryFilter]);

  const handleReply = async (id: string) => {
    if (!replyText.trim()) { toast.error("Enter a reply first"); return; }
    setReplySaving(true);
    try {
      const r = await authFetch(getApiUrl(`/issues/${id}/status`), {
        method: "PATCH",
        body: JSON.stringify({ status: replyStatus, adminReply: replyText.trim() }),
      });
      const j = await r.json();
      if (j.success) {
        toast.success("Reply sent");
        setReplying(null); setReplyText("");
        load();
      } else toast.error(j.error || "Failed to reply");
    } catch { toast.error("Reply failed"); }
    finally { setReplySaving(false); }
  };

  const handleEscalate = async (id: string) => {
    if (!escalateReason.trim()) { toast.error("Enter a reason"); return; }
    setEscalateSaving(true);
    try {
      const r = await authFetch(getApiUrl(`/issues/${id}/escalate`), {
        method: "PATCH",
        body: JSON.stringify({ reason: escalateReason.trim() }),
      });
      const j = await r.json();
      if (j.success) {
        toast.success("Escalated to admin");
        setEscalating(null); setEscalateReason("");
        load();
      } else toast.error(j.error || "Failed to escalate");
    } catch { toast.error("Escalation failed"); }
    finally { setEscalateSaving(false); }
  };

  const totalOpen = (summary.open || 0) + (summary.escalated || 0);

  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        {/* Header */}
        <div className="border-b bg-white py-4">
          <div className="container mx-auto px-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div>
              <div className="inline-block rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold text-blue-700 mb-1">Customer Support</div>
              <h1 className="text-xl font-black text-neutral-900">Complaints & Support</h1>
              <p className="text-sm text-neutral-500">Investigate, reply and resolve agent complaints</p>
            </div>
            <Button variant="outline" onClick={load} className="flex items-center gap-2">
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
          </div>
        </div>

        <div className="container mx-auto px-4 py-6 space-y-6">
          {/* KPI bar */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {[
              { label: "Open",        value: summary.open        || 0, color: "text-blue-600" },
              { label: "In Progress", value: summary.in_progress || 0, color: "text-amber-600" },
              { label: "Escalated",   value: summary.escalated   || 0, color: "text-red-600" },
              { label: "Resolved",    value: summary.resolved    || 0, color: "text-emerald-600" },
              { label: "Closed",      value: summary.closed      || 0, color: "text-neutral-500" },
            ].map(k => (
              <button key={k.label}
                onClick={() => setStatusFilter(k.label.toLowerCase().replace(" ", "_"))}
                className={cn(
                  "rounded-xl border bg-white p-3 text-center shadow-sm hover:border-amber-300 transition-all",
                  statusFilter === k.label.toLowerCase().replace(" ", "_") && "border-amber-400"
                )}>
                <p className={`text-2xl font-black ${k.color}`}>{k.value}</p>
                <p className="text-xs text-neutral-500">{k.label}</p>
              </button>
            ))}
          </div>

          {/* Filters */}
          <div className="flex flex-wrap gap-3">
            <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
              className="h-9 rounded-md border border-neutral-200 bg-white px-2 text-sm">
              <option value="all">All statuses</option>
              <option value="open">Open</option>
              <option value="in_progress">In Progress</option>
              <option value="escalated">Escalated</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
            <select value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}
              className="h-9 rounded-md border border-neutral-200 bg-white px-2 text-sm">
              <option value="">All categories</option>
              {Object.entries(CATEGORIES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <div className="flex items-center gap-2">
              <Input placeholder="Search name or phone" value={search}
                onChange={e => setSearch(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") load(); }}
                className="h-9 text-sm w-48" />
              <Button size="sm" variant="outline" onClick={load}><Search className="h-3.5 w-3.5" /></Button>
            </div>
          </div>

          {/* Complaints list */}
          {loading ? (
            <div className="space-y-3">
              {[...Array(4)].map((_,i) => <div key={i} className="h-20 rounded-xl bg-neutral-100 animate-pulse" />)}
            </div>
          ) : issues.length === 0 ? (
            <div className="rounded-xl border bg-white p-12 text-center text-neutral-400">
              <MessageSquare className="h-8 w-8 mx-auto mb-2 opacity-30" />
              No complaints found
            </div>
          ) : (
            <div className="space-y-3">
              {issues.map(issue => {
                const sm = STATUS_META[issue.status] || STATUS_META.open;
                const Icon = sm.icon;
                const isExp = expanded === issue.id;

                return (
                  <div key={issue.id} className={cn(
                    "rounded-xl border bg-white shadow-sm overflow-hidden",
                    issue.status === "escalated" && "border-red-300"
                  )}>
                    {/* Row header */}
                    <div className="flex items-start gap-3 p-4 cursor-pointer"
                      onClick={() => setExpanded(isExp ? null : issue.id)}>
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold", sm.color)}>
                            <Icon className="h-3 w-3" />{sm.label}
                          </span>
                          <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-600">
                            {CATEGORIES[issue.category] || issue.category}
                          </span>
                          <span className={cn("text-xs", PRIORITY_COLOR[issue.priority] || "text-neutral-500")}>
                            {issue.priority}
                          </span>
                        </div>
                        <p className="font-semibold text-neutral-900 truncate">{issue.subject}</p>
                        <div className="flex gap-3 mt-1 text-xs text-neutral-500">
                          <span className="flex items-center gap-1">
                            <User className="h-3 w-3" />{issue.user_name} · {issue.user_phone}
                          </span>
                          <span>{fmtDate(issue.created_at)}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {replying === issue.id || escalating === issue.id ? null : (
                          <>
                            <Button size="sm" variant="outline"
                              className="h-7 px-2 text-xs"
                              onClick={e => { e.stopPropagation(); setReplying(issue.id); setReplyText(""); setEscalating(null); }}>
                              Reply
                            </Button>
                            {issue.status !== "escalated" && (
                              <Button size="sm" variant="outline"
                                className="h-7 px-2 text-xs border-red-200 text-red-600 hover:bg-red-50"
                                onClick={e => { e.stopPropagation(); setEscalating(issue.id); setEscalateReason(""); setReplying(null); }}>
                                <ArrowUpCircle className="h-3 w-3 mr-1" />Escalate
                              </Button>
                            )}
                          </>
                        )}
                        {isExp ? <ChevronUp className="h-4 w-4 text-neutral-400" /> : <ChevronDown className="h-4 w-4 text-neutral-400" />}
                      </div>
                    </div>

                    {/* Expanded detail */}
                    {isExp && (
                      <div className="border-t border-neutral-100 px-4 pb-4 pt-3 space-y-3">
                        <div>
                          <p className="text-xs font-semibold text-neutral-500 mb-1">Description</p>
                          <p className="text-sm text-neutral-700 leading-relaxed whitespace-pre-wrap">{issue.description}</p>
                        </div>
                        {issue.related_order_id && (
                          <p className="text-xs text-neutral-500">Related order: <span className="font-mono">{issue.related_order_id}</span></p>
                        )}
                        {issue.admin_reply && (
                          <div className="rounded-lg bg-amber-50 border border-amber-100 p-3">
                            <p className="text-xs font-semibold text-amber-700 mb-1">Staff reply · {fmtDate(issue.replied_at)}</p>
                            <p className="text-sm text-neutral-700 whitespace-pre-wrap">{issue.admin_reply}</p>
                          </div>
                        )}
                        {issue.escalated_at && (
                          <div className="rounded-lg bg-red-50 border border-red-100 p-3">
                            <p className="text-xs font-semibold text-red-700">Escalated {fmtDate(issue.escalated_at)}</p>
                            {issue.escalation_reason && <p className="text-xs text-neutral-600 mt-0.5">{issue.escalation_reason}</p>}
                          </div>
                        )}

                        {/* Reply form */}
                        {replying === issue.id && (
                          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 space-y-2">
                            <p className="text-xs font-semibold text-blue-800">Reply to agent</p>
                            <textarea value={replyText} onChange={e => setReplyText(e.target.value)}
                              className="w-full rounded border border-neutral-200 px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white"
                              rows={3} placeholder="Type your response…" />
                            <div className="flex items-center gap-3">
                              <select value={replyStatus} onChange={e => setReplyStatus(e.target.value)}
                                className="h-8 rounded border border-neutral-200 px-2 text-sm bg-white">
                                <option value="in_progress">Keep In Progress</option>
                                <option value="resolved">Mark Resolved</option>
                                <option value="closed">Close</option>
                              </select>
                              <Button size="sm" onClick={() => handleReply(issue.id)} disabled={replySaving}
                                className="bg-blue-600 hover:bg-blue-700 text-white">
                                {replySaving ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : "Send reply"}
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => setReplying(null)}>Cancel</Button>
                            </div>
                          </div>
                        )}

                        {/* Escalate form */}
                        {escalating === issue.id && (
                          <div className="rounded-lg border border-red-200 bg-red-50 p-3 space-y-2">
                            <p className="text-xs font-semibold text-red-700">Escalate to admin — Support cannot handle this without further authorization</p>
                            <Input value={escalateReason} onChange={e => setEscalateReason(e.target.value)}
                              className="h-8 text-sm bg-white" placeholder="Reason for escalation…" />
                            <div className="flex gap-2">
                              <Button size="sm" onClick={() => handleEscalate(issue.id)} disabled={escalateSaving}
                                className="bg-red-600 hover:bg-red-700 text-white">
                                {escalateSaving ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : "Confirm escalate"}
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => setEscalating(null)}>Cancel</Button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </AdminLayout>
  );
}
