import { useState, useEffect } from "react";
import AdminLayout from "@/components/AdminLayout";
import { getApiUrl } from "@/utils/api-config";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogDescription,
  DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { toast } from "react-toastify";
import {
  AlertCircle, CheckCircle2, Clock, RefreshCw,
  Trash2, MessageSquare, ChevronDown, ChevronUp,
  User, Filter,
} from "lucide-react";

// ── Types ─────────────────────────────────────────────────────────────────────

interface Issue {
  id: string;
  subject: string;
  category: string;
  description: string;
  status: "open" | "in_progress" | "resolved" | "closed";
  priority: "low" | "normal" | "high" | "urgent";
  admin_reply: string | null;
  replied_at: string | null;
  created_at: string;
  updated_at: string;
  user_name: string;
  user_phone: string;
  user_id: string;
}

interface Summary { open?: number; in_progress?: number; resolved?: number; closed?: number; }

// ── Constants ─────────────────────────────────────────────────────────────────

const STATUS_META: Record<string, { label: string; color: string; icon: any }> = {
  open:        { label: "Open",        color: "bg-blue-100 text-blue-800 border-blue-200",    icon: Clock },
  in_progress: { label: "In Progress", color: "bg-amber-100 text-amber-800 border-amber-200", icon: RefreshCw },
  resolved:    { label: "Resolved",    color: "bg-green-100 text-green-800 border-green-200", icon: CheckCircle2 },
  closed:      { label: "Closed",      color: "bg-neutral-100 text-neutral-600 border-neutral-200", icon: AlertCircle },
};

const PRIORITY_META: Record<string, string> = {
  urgent: "bg-red-100 text-red-800 border-red-200",
  high:   "bg-orange-100 text-orange-800 border-orange-200",
  normal: "bg-neutral-100 text-neutral-600 border-neutral-200",
  low:    "bg-neutral-50 text-neutral-400 border-neutral-200",
};

const CATEGORIES = ["order", "payment", "account", "technical", "other"];
const STATUSES   = ["open", "in_progress", "resolved", "closed"];

const authHdr = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}` });

// ── Component ─────────────────────────────────────────────────────────────────

export default function AdminIssues() {
  const [issues, setIssues]         = useState<Issue[]>([]);
  const [summary, setSummary]       = useState<Summary>({});
  const [loading, setLoading]       = useState(true);
  const [expanded, setExpanded]     = useState<string | null>(null);

  // Filters
  const [filterStatus,   setFilterStatus]   = useState("");
  const [filterCategory, setFilterCategory] = useState("");
  const [filterPriority, setFilterPriority] = useState("");

  // Reply dialog
  const [replyTarget, setReplyTarget]   = useState<Issue | null>(null);
  const [replyText, setReplyText]       = useState("");
  const [replyStatus, setReplyStatus]   = useState("resolved");
  const [replying, setReplying]         = useState(false);

  // Delete dialog
  const [deleteTarget, setDeleteTarget] = useState<Issue | null>(null);
  const [deleting, setDeleting]         = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (filterStatus)   params.set("status",   filterStatus);
      if (filterCategory) params.set("category", filterCategory);
      if (filterPriority) params.set("priority", filterPriority);

      const res  = await fetch(
        getApiUrl(`/issues/admin${params.toString() ? "?" + params : ""}`),
        { headers: authHdr() }
      );
      const data = await res.json();
      if (data.success) {
        setIssues(data.data.issues);
        setSummary(data.data.summary);
      } else {
        toast.error(data.error || "Failed to load issues");
      }
    } catch { toast.error("Network error"); }
    finally { setLoading(false); }
  };

  useEffect(() => { load(); }, [filterStatus, filterCategory, filterPriority]);

  // ── Quick status change (no reply) ──────────────────────────────────────────
  const handleQuickStatus = async (issue: Issue, status: string) => {
    try {
      const res  = await fetch(getApiUrl(`/issues/${issue.id}/status`), {
        method: "PATCH",
        headers: { ...authHdr(), "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const data = await res.json();
      if (data.success) { toast.success(`Marked as ${status.replace("_", " ")}`); load(); }
      else toast.error(data.error || "Failed to update");
    } catch { toast.error("Network error"); }
  };

  // ── Reply + status update ───────────────────────────────────────────────────
  const handleReply = async () => {
    if (!replyTarget) return;
    setReplying(true);
    try {
      const res  = await fetch(getApiUrl(`/issues/${replyTarget.id}/status`), {
        method: "PATCH",
        headers: { ...authHdr(), "Content-Type": "application/json" },
        body: JSON.stringify({ status: replyStatus, adminReply: replyText }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success("Reply sent");
        setReplyTarget(null);
        setReplyText("");
        load();
      } else {
        toast.error(data.error || "Failed to reply");
      }
    } catch { toast.error("Network error"); }
    finally { setReplying(false); }
  };

  // ── Delete ──────────────────────────────────────────────────────────────────
  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res  = await fetch(getApiUrl(`/issues/${deleteTarget.id}`), {
        method: "DELETE", headers: authHdr(),
      });
      const data = await res.json();
      if (data.success) { toast.success(data.message); setDeleteTarget(null); load(); }
      else toast.error(data.error || "Failed to delete");
    } catch { toast.error("Network error"); }
    finally { setDeleting(false); }
  };

  // ── Summary counts ──────────────────────────────────────────────────────────
  const totalOpen = (summary.open ?? 0) + (summary.in_progress ?? 0);

  return (
    <AdminLayout>
      <div className="max-w-4xl mx-auto space-y-6">

        {/* ── Header ─────────────────────────────────────────────────────────── */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl font-bold text-neutral-900 flex items-center gap-2">
              <MessageSquare className="w-6 h-6" /> Issue Reports
              {totalOpen > 0 && (
                <span className="bg-red-500 text-white text-xs font-bold px-2 py-0.5 rounded-full">
                  {totalOpen}
                </span>
              )}
            </h1>
            <p className="text-sm text-neutral-500 mt-1">
              Support tickets submitted by platform users.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={load} disabled={loading}
            className="h-8 gap-1.5 text-xs border-neutral-200">
            <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} /> Refresh
          </Button>
        </div>

        {/* ── Summary pills ───────────────────────────────────────────────────── */}
        <div className="flex flex-wrap gap-2">
          {STATUSES.map(s => {
            const meta  = STATUS_META[s];
            const count = (summary as any)[s] ?? 0;
            return (
              <button key={s}
                onClick={() => setFilterStatus(filterStatus === s ? "" : s)}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-all",
                  filterStatus === s
                    ? meta.color + " shadow-sm"
                    : "bg-white text-neutral-600 border-neutral-200 hover:border-neutral-300"
                )}>
                {meta.label}
                <span className={cn(
                  "rounded-full px-1.5 py-0.5 text-xs font-bold",
                  filterStatus === s ? "bg-white/50" : "bg-neutral-100"
                )}>{count}</span>
              </button>
            );
          })}
        </div>

        {/* ── Category + priority filters ─────────────────────────────────────── */}
        <div className="flex flex-wrap gap-2 items-center">
          <Filter className="w-3.5 h-3.5 text-neutral-400" />
          {CATEGORIES.map(c => (
            <button key={c}
              onClick={() => setFilterCategory(filterCategory === c ? "" : c)}
              className={cn(
                "px-2.5 py-1 rounded-full border text-xs font-medium transition-all capitalize",
                filterCategory === c
                  ? "bg-neutral-900 text-white border-neutral-900"
                  : "bg-white text-neutral-500 border-neutral-200 hover:border-neutral-300"
              )}>
              {c}
            </button>
          ))}
          <span className="w-px h-4 bg-neutral-200 mx-1" />
          {["urgent", "high"].map(p => (
            <button key={p}
              onClick={() => setFilterPriority(filterPriority === p ? "" : p)}
              className={cn(
                "px-2.5 py-1 rounded-full border text-xs font-medium transition-all capitalize",
                filterPriority === p
                  ? "bg-neutral-900 text-white border-neutral-900"
                  : "bg-white text-neutral-500 border-neutral-200 hover:border-neutral-300"
              )}>
              {p}
            </button>
          ))}
          {(filterStatus || filterCategory || filterPriority) && (
            <button onClick={() => { setFilterStatus(""); setFilterCategory(""); setFilterPriority(""); }}
              className="text-xs text-neutral-400 hover:text-neutral-700 underline ml-1">
              Clear all
            </button>
          )}
        </div>

        {/* ── Issues list ─────────────────────────────────────────────────────── */}
        {loading && (
          <div className="text-center py-14 text-neutral-400 text-sm">
            <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2" />
            Loading issues...
          </div>
        )}

        {!loading && issues.length === 0 && (
          <div className="bg-white rounded-2xl border border-dashed border-neutral-200 py-16 flex flex-col items-center text-center">
            <MessageSquare className="w-10 h-10 text-neutral-300 mb-3" />
            <p className="font-medium text-neutral-600">No issues found</p>
            <p className="text-sm text-neutral-400 mt-1">
              {filterStatus || filterCategory || filterPriority ? "Try clearing the filters." : "All clear. No reports yet."}
            </p>
          </div>
        )}

        <div className="space-y-3">
          {issues.map(issue => {
            const meta   = STATUS_META[issue.status] ?? STATUS_META.open;
            const Icon   = meta.icon;
            const isOpen = expanded === issue.id;

            return (
              <div key={issue.id}
                className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">

                {/* ── Collapsed header ── */}
                <div className="flex items-start gap-3 p-4">
                  <button
                    onClick={() => setExpanded(isOpen ? null : issue.id)}
                    className="flex-1 flex items-start gap-3 text-left min-w-0"
                  >
                    <Icon className={cn("w-4 h-4 mt-0.5 shrink-0",
                      issue.status === "resolved" ? "text-green-600" :
                      issue.status === "in_progress" ? "text-amber-600" :
                      issue.status === "closed" ? "text-neutral-400" : "text-blue-600"
                    )} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-neutral-900 text-sm">{issue.subject}</span>
                        <Badge className={cn("text-xs border", meta.color)}>{meta.label}</Badge>
                        {(issue.priority === "urgent" || issue.priority === "high") && (
                          <Badge className={cn("text-xs border capitalize", PRIORITY_META[issue.priority])}>
                            {issue.priority}
                          </Badge>
                        )}
                        <span className="text-xs text-neutral-400 capitalize">{issue.category}</span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 text-xs text-neutral-400">
                        <User className="w-3 h-3" />
                        <span>{issue.user_name}</span>
                        <span>·</span>
                        <span className="font-mono">{issue.user_phone}</span>
                        <span>·</span>
                        <span>{new Date(issue.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
                      </div>
                    </div>
                    {isOpen
                      ? <ChevronUp className="w-4 h-4 text-neutral-400 shrink-0 mt-0.5" />
                      : <ChevronDown className="w-4 h-4 text-neutral-400 shrink-0 mt-0.5" />}
                  </button>

                  {/* Quick actions */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    {issue.status === "open" && (
                      <button
                        onClick={() => handleQuickStatus(issue, "in_progress")}
                        className="text-xs px-2.5 py-1.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 transition-colors font-medium"
                      >
                        In progress
                      </button>
                    )}
                    <button
                      onClick={() => { setReplyTarget(issue); setReplyStatus(issue.status === "open" || issue.status === "in_progress" ? "resolved" : issue.status); setReplyText(issue.admin_reply ?? ""); }}
                      className="text-xs px-2.5 py-1.5 rounded-lg border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50 transition-colors font-medium"
                    >
                      Reply
                    </button>
                    <button
                      onClick={() => setDeleteTarget(issue)}
                      className="p-1.5 rounded-lg border border-neutral-200 text-neutral-400 hover:text-red-600 hover:border-red-200 hover:bg-red-50 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* ── Expanded body ── */}
                {isOpen && (
                  <div className="border-t border-neutral-100 p-4 space-y-4">
                    <div>
                      <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wider mb-1.5">Description</p>
                      <p className="text-sm text-neutral-700 whitespace-pre-wrap leading-relaxed">{issue.description}</p>
                    </div>

                    {issue.admin_reply && (
                      <div className="bg-green-50 border border-green-200 rounded-xl p-3.5 space-y-1">
                        <p className="text-xs font-semibold text-green-700 uppercase tracking-wider">Your reply</p>
                        <p className="text-sm text-green-900 whitespace-pre-wrap leading-relaxed">{issue.admin_reply}</p>
                        {issue.replied_at && (
                          <p className="text-xs text-green-600 pt-0.5">
                            Sent {new Date(issue.replied_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Inline status buttons */}
                    <div className="flex flex-wrap gap-2 pt-1">
                      {STATUSES.filter(s => s !== issue.status).map(s => (
                        <button key={s}
                          onClick={() => handleQuickStatus(issue, s)}
                          className="text-xs px-3 py-1.5 rounded-lg border border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50 transition-colors font-medium capitalize">
                          Mark {s.replace("_", " ")}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Reply Dialog ──────────────────────────────────────────────────────── */}
      <Dialog open={!!replyTarget} onOpenChange={v => { if (!v) setReplyTarget(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Reply to issue</DialogTitle>
            <DialogDescription className="truncate">
              {replyTarget?.subject}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {/* Status selector */}
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-neutral-700">Set status</label>
              <div className="flex flex-wrap gap-2">
                {STATUSES.map(s => {
                  const m = STATUS_META[s];
                  return (
                    <button key={s} type="button"
                      onClick={() => setReplyStatus(s)}
                      className={cn(
                        "px-3 py-1.5 rounded-lg border text-xs font-medium transition-all capitalize",
                        replyStatus === s
                          ? m.color + " shadow-sm"
                          : "bg-white text-neutral-500 border-neutral-200 hover:border-neutral-300"
                      )}>
                      {s.replace("_", " ")}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Reply text */}
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-neutral-700">Message to user</label>
              <textarea
                rows={5}
                value={replyText}
                onChange={e => setReplyText(e.target.value)}
                placeholder="Write your reply here. The user will see this in their report history."
                className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/10 transition-colors resize-none"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setReplyTarget(null)} className="border-neutral-300">
              Cancel
            </Button>
            <Button onClick={handleReply} disabled={replying}
              className="bg-neutral-900 hover:bg-neutral-800 text-white gap-2">
              {replying
                ? <><RefreshCw className="w-4 h-4 animate-spin" /> Sending...</>
                : <>Send reply</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Delete Confirm Dialog ─────────────────────────────────────────────── */}
      <Dialog open={!!deleteTarget} onOpenChange={v => { if (!v) setDeleteTarget(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete issue</DialogTitle>
            <DialogDescription>
              This permanently removes the report "<strong>{deleteTarget?.subject}</strong>". This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting ? <RefreshCw className="w-4 h-4 animate-spin mr-2" /> : <Trash2 className="w-4 h-4 mr-2" />}
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </AdminLayout>
  );
}
