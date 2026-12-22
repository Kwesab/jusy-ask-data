import { useState, useEffect } from "react";
import Layout from "@/components/Layout";
import { getApiUrl } from "@/utils/api-config";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { toast } from "react-toastify";
import {
  AlertCircle, CheckCircle2, Clock, MessageSquare,
  Plus, RefreshCw, ChevronDown, ChevronUp, Send,
} from "lucide-react";

// ── Types ─────────────────────────────────────────────────────────────────────

interface Issue {
  id: string;
  subject: string;
  category: string;
  description: string;
  status: "open" | "in_progress" | "resolved" | "closed";
  priority: string;
  admin_reply: string | null;
  replied_at: string | null;
  created_at: string;
  updated_at: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const CATEGORIES = [
  { value: "order",     label: "Order Problem" },
  { value: "payment",   label: "Payment / Wallet" },
  { value: "account",   label: "Account Issue" },
  { value: "technical", label: "Technical Problem" },
  { value: "other",     label: "Other" },
];

const STATUS_META: Record<string, { label: string; color: string; icon: any }> = {
  open:        { label: "Open",        color: "bg-blue-100 text-blue-800 border-blue-200",   icon: Clock },
  in_progress: { label: "In Progress", color: "bg-amber-100 text-amber-800 border-amber-200", icon: RefreshCw },
  resolved:    { label: "Resolved",    color: "bg-green-100 text-green-800 border-green-200", icon: CheckCircle2 },
  closed:      { label: "Closed",      color: "bg-neutral-100 text-neutral-600 border-neutral-200", icon: AlertCircle },
};

const authHdr = () => ({
  "Content-Type": "application/json",
  Authorization: `Bearer ${localStorage.getItem("token")}`,
});

// ── Component ─────────────────────────────────────────────────────────────────

export default function ReportIssue() {
  const [user, setUser] = useState<any>(null);

  // Form
  const [showForm, setShowForm]         = useState(false);
  const [subject, setSubject]           = useState("");
  const [category, setCategory]         = useState("other");
  const [description, setDescription]   = useState("");
  const [submitting, setSubmitting]     = useState(false);

  // History
  const [issues, setIssues]     = useState<Issue[]>([]);
  const [loading, setLoading]   = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => {
    const data = localStorage.getItem("user");
    if (data) setUser(JSON.parse(data));
    fetchIssues();
  }, []);

  const fetchIssues = async () => {
    setLoading(true);
    try {
      const res  = await fetch(getApiUrl("/issues/mine"), { headers: authHdr() });
      const data = await res.json();
      if (data.success) setIssues(data.data);
    } catch { /* silent */ }
    finally { setLoading(false); }
  };

  const handleSubmit = async () => {
    if (!subject.trim())      { toast.error("Please enter a subject");     return; }
    if (!description.trim())  { toast.error("Please describe your issue"); return; }
    setSubmitting(true);
    try {
      const res  = await fetch(getApiUrl("/issues"), {
        method: "POST",
        headers: authHdr(),
        body: JSON.stringify({ subject, category, description }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message || "Issue submitted!");
        setShowForm(false);
        setSubject(""); setCategory("other"); setDescription("");
        fetchIssues();
      } else {
        toast.error(data.error || "Failed to submit");
      }
    } catch { toast.error("Network error"); }
    finally { setSubmitting(false); }
  };

  return (
    <Layout user={user}>
      <div className="min-h-screen bg-neutral-50">

        {/* Hero */}
        <div className="border-b border-neutral-200 bg-white py-4">
          <div className="container mx-auto px-4">
            <div className="flex items-center justify-between flex-wrap gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-neutral-400 mb-1">Support</p>
                <h1 className="text-2xl md:text-3xl font-extrabold">Report an issue</h1>
                <p className="text-neutral-400 text-sm mt-1">
                  Ran into a problem? Let us know and we'll sort it out.
                </p>
              </div>
              <Button
                onClick={() => setShowForm(v => !v)}
                className="bg-white text-neutral-900 hover:bg-neutral-100 h-10 gap-2 font-semibold"
              >
                <Plus className="w-4 h-4" />
                {showForm ? "Cancel" : "New report"}
              </Button>
            </div>
          </div>
        </div>

        <div className="container mx-auto px-4 py-8 max-w-2xl space-y-6">

          {/* ── Submit form ────────────────────────────────────────────────── */}
          {showForm && (
            <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-5 space-y-4">
              <h2 className="font-bold text-neutral-900 text-lg">New report</h2>

              {/* Subject */}
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-neutral-700">
                  Subject <span className="text-red-500">*</span>
                </label>
                <input
                  value={subject}
                  onChange={e => setSubject(e.target.value)}
                  placeholder="e.g. Data not delivered after payment"
                  className="w-full h-10 rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/10 transition-colors"
                />
              </div>

              {/* Category */}
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-neutral-700">Category</label>
                <div className="flex flex-wrap gap-2">
                  {CATEGORIES.map(c => (
                    <button
                      key={c.value}
                      type="button"
                      onClick={() => setCategory(c.value)}
                      className={cn(
                        "px-3 py-1.5 rounded-full border text-xs font-medium transition-all",
                        category === c.value
                          ? "bg-neutral-900 text-white border-neutral-900"
                          : "bg-white text-neutral-600 border-neutral-300 hover:border-neutral-400"
                      )}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Description */}
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-neutral-700">
                  Description <span className="text-red-500">*</span>
                </label>
                <textarea
                  rows={5}
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  placeholder="Describe your issue in detail. Include order references, amounts, or error messages if relevant."
                  className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/10 transition-colors resize-none"
                />
                <p className="text-xs text-neutral-400">{description.length} / 2000 characters</p>
              </div>

              <Button
                onClick={handleSubmit}
                disabled={submitting}
                className="w-full bg-neutral-900 hover:bg-neutral-800 text-white h-11 gap-2"
              >
                {submitting
                  ? <><RefreshCw className="w-4 h-4 animate-spin" /> Submitting...</>
                  : <><Send className="w-4 h-4" /> Submit report</>}
              </Button>
            </div>
          )}

          {/* ── My reports ─────────────────────────────────────────────────── */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-neutral-900">My reports</h2>
              <Button variant="outline" size="sm" onClick={fetchIssues} disabled={loading}
                className="h-8 gap-1.5 text-xs border-neutral-200">
                <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} /> Refresh
              </Button>
            </div>

            {loading && (
              <div className="text-center py-10 text-neutral-400 text-sm">
                <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2" />
                Loading your reports...
              </div>
            )}

            {!loading && issues.length === 0 && (
              <div className="bg-white rounded-2xl border border-dashed border-neutral-200 py-12 flex flex-col items-center text-center">
                <MessageSquare className="w-10 h-10 text-neutral-300 mb-3" />
                <p className="font-medium text-neutral-600">No reports yet</p>
                <p className="text-sm text-neutral-400 mt-1">
                  Tap "New report" if you need help with anything.
                </p>
              </div>
            )}

            {issues.map(issue => {
              const meta    = STATUS_META[issue.status] ?? STATUS_META.open;
              const Icon    = meta.icon;
              const isOpen  = expanded === issue.id;

              return (
                <div key={issue.id}
                  className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
                  {/* Header row */}
                  <button
                    onClick={() => setExpanded(isOpen ? null : issue.id)}
                    className="w-full flex items-start gap-3 p-4 text-left hover:bg-neutral-50 transition-colors"
                  >
                    <Icon className={cn("w-4 h-4 mt-0.5 shrink-0",
                      issue.status === "resolved" ? "text-green-600" :
                      issue.status === "in_progress" ? "text-amber-600" :
                      issue.status === "closed" ? "text-neutral-400" : "text-blue-600"
                    )} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-neutral-900 text-sm truncate">{issue.subject}</span>
                        <Badge className={cn("text-xs border", meta.color)}>{meta.label}</Badge>
                        <span className="text-xs text-neutral-400 capitalize">{issue.category}</span>
                      </div>
                      <p className="text-xs text-neutral-400 mt-0.5">
                        {new Date(issue.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
                        {issue.admin_reply && " · Reply received"}
                      </p>
                    </div>
                    {isOpen
                      ? <ChevronUp className="w-4 h-4 text-neutral-400 shrink-0 mt-0.5" />
                      : <ChevronDown className="w-4 h-4 text-neutral-400 shrink-0 mt-0.5" />}
                  </button>

                  {/* Expanded body */}
                  {isOpen && (
                    <div className="border-t border-neutral-100 p-4 space-y-4">
                      <div>
                        <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wider mb-1">Your description</p>
                        <p className="text-sm text-neutral-700 whitespace-pre-wrap leading-relaxed">{issue.description}</p>
                      </div>

                      {issue.admin_reply && (
                        <div className="bg-green-50 border border-green-200 rounded-xl p-3.5 space-y-1">
                          <p className="text-xs font-semibold text-green-700 uppercase tracking-wider">Reply from support</p>
                          <p className="text-sm text-green-900 whitespace-pre-wrap leading-relaxed">{issue.admin_reply}</p>
                          {issue.replied_at && (
                            <p className="text-xs text-green-600 pt-0.5">
                              {new Date(issue.replied_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}
                            </p>
                          )}
                        </div>
                      )}

                      {!issue.admin_reply && issue.status === "open" && (
                        <p className="text-xs text-neutral-400 italic">Awaiting response from the support team.</p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </Layout>
  );
}
