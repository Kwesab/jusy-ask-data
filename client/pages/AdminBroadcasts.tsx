/**
 * SMS Broadcasts — JEHUCAL E-Business Centre
 * Route: /admin/broadcasts
 */
import { useState, useEffect, useCallback } from "react";
import AdminLayout from "@/components/AdminLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "react-toastify";
import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";
import { RefreshCw, Send, MessageSquareText, CheckCircle, XCircle, Users, ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";

const AUDIENCE_OPTIONS = [
  { value: "all",      label: "All active users",   hasValue: false },
  { value: "role",     label: "By role",             hasValue: true,  placeholder: "agent / sub-agent / customer" },
  { value: "tier",     label: "By tier",             hasValue: true,  placeholder: "regular / vip / premium" },
  { value: "network",  label: "By network ordered",  hasValue: true,  placeholder: "mtn / telecel / at-ishare" },
  { value: "specific", label: "Specific phones",     hasValue: true,  placeholder: "0241234567, 0551234567, …" },
];

function fmtDate(iso: string) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export default function AdminBroadcasts() {
  const [broadcasts, setBroadcasts] = useState<any[]>([]);
  const [loading, setLoading]       = useState(true);
  const [expanded, setExpanded]     = useState<string | null>(null);
  const [detail, setDetail]         = useState<Record<string, any>>({});

  // Compose form
  const [audience,      setAudience]      = useState("all");
  const [audienceValue, setAudienceValue] = useState("");
  const [subject,       setSubject]       = useState("");
  const [message,       setMessage]       = useState("");
  const [sending,       setSending]       = useState(false);
  const [charCount,     setCharCount]     = useState(0);

  const authFetch = useCallback(async (url: string, opts: RequestInit = {}) =>
    fetchWithSilentTokenRefresh(url, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers || {}) } })
  , []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await authFetch(getApiUrl("/admin/broadcasts"));
      const j = await r.json();
      if (j.success) setBroadcasts(j.data);
      else toast.error(j.error || "Failed to load");
    } catch { toast.error("Could not reach server"); }
    finally { setLoading(false); }
  }, [authFetch]);

  const loadDetail = async (id: string) => {
    if (detail[id]) return;
    try {
      const r = await authFetch(getApiUrl(`/admin/broadcasts/${id}`));
      const j = await r.json();
      if (j.success) setDetail(d => ({ ...d, [id]: j.data }));
    } catch { /* non-critical */ }
  };

  useEffect(() => { load(); }, []);

  const handleSend = async () => {
    if (!message.trim()) { toast.error("Enter a message"); return; }
    setSending(true);
    try {
      const r = await authFetch(getApiUrl("/admin/broadcasts"), {
        method: "POST",
        body: JSON.stringify({ audience, audienceValue: audienceValue || undefined, subject, message }),
      });
      const j = await r.json();
      if (j.success) {
        toast.success(j.message || "Broadcast queued");
        setMessage(""); setSubject(""); setAudienceValue("");
        setTimeout(load, 2000);
      } else toast.error(j.error || "Failed to send");
    } catch { toast.error("Send failed"); }
    finally { setSending(false); }
  };

  const selectedAudience = AUDIENCE_OPTIONS.find(a => a.value === audience);

  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        <div className="border-b bg-white py-4">
          <div className="container mx-auto px-4">
            <div className="inline-block rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold text-blue-700 mb-1">SMS</div>
            <h1 className="text-xl font-black text-neutral-900">SMS Broadcasts</h1>
            <p className="text-sm text-neutral-500">Send bulk SMS messages to agents, by tier, role or specific numbers</p>
          </div>
        </div>

        <div className="container mx-auto px-4 py-6 max-w-4xl space-y-6">
          {/* Compose */}
          <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
            <h2 className="text-base font-black text-neutral-900 mb-4">Compose broadcast</h2>
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label className="text-xs mb-1 block">Audience</Label>
                  <select value={audience} onChange={e => { setAudience(e.target.value); setAudienceValue(""); }}
                    className="w-full h-9 rounded-md border border-neutral-200 bg-white px-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400">
                    {AUDIENCE_OPTIONS.map(a => <option key={a.value} value={a.value}>{a.label}</option>)}
                  </select>
                </div>
                {selectedAudience?.hasValue && (
                  <div>
                    <Label className="text-xs mb-1 block">Value</Label>
                    <Input value={audienceValue} onChange={e => setAudienceValue(e.target.value)}
                      placeholder={selectedAudience.placeholder} className="h-9 text-sm" />
                  </div>
                )}
              </div>
              <div>
                <Label className="text-xs mb-1 block">Subject (optional — not sent, for your records)</Label>
                <Input value={subject} onChange={e => setSubject(e.target.value)}
                  placeholder="e.g. New package announcement" className="h-9 text-sm" maxLength={200} />
              </div>
              <div>
                <Label className="text-xs mb-1 block flex items-center justify-between">
                  <span>Message</span>
                  <span className={cn("text-xs", charCount > 160 ? "text-orange-500" : "text-neutral-400")}>
                    {charCount}/160 {charCount > 160 ? "(multi-part SMS)" : ""}
                  </span>
                </Label>
                <textarea value={message}
                  onChange={e => { setMessage(e.target.value); setCharCount(e.target.value.length); }}
                  className="w-full rounded-lg border border-neutral-200 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 resize-none"
                  rows={4} placeholder="Type your broadcast message here…" maxLength={480} />
              </div>
              <Button onClick={handleSend} disabled={sending || !message.trim()}
                className="w-full sm:w-auto bg-[#0f1f3d] hover:bg-[#162547] text-white flex items-center gap-2">
                {sending
                  ? <><RefreshCw className="h-4 w-4 animate-spin" /> Sending…</>
                  : <><Send className="h-4 w-4" /> Send broadcast</>}
              </Button>
            </div>
          </div>

          {/* History */}
          <div className="rounded-xl border border-neutral-200 bg-white shadow-sm overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-100">
              <h2 className="text-base font-black text-neutral-900">Broadcast history</h2>
              <Button size="sm" variant="outline" onClick={load} className="flex items-center gap-1.5">
                <RefreshCw className="h-3.5 w-3.5" /> Refresh
              </Button>
            </div>

            {loading ? (
              <div className="p-8 text-center text-neutral-400">Loading…</div>
            ) : broadcasts.length === 0 ? (
              <div className="p-8 text-center text-neutral-400">
                <MessageSquareText className="h-8 w-8 mx-auto mb-2 opacity-30" />
                No broadcasts yet
              </div>
            ) : (
              <div>
                {broadcasts.map(b => {
                  const isExp = expanded === b.id;
                  const successRate = b.total_recipients > 0
                    ? Math.round((b.sent_count / b.total_recipients) * 100) : null;

                  return (
                    <div key={b.id} className="border-b border-neutral-50 last:border-0">
                      <div className="flex items-start gap-3 px-5 py-4 cursor-pointer hover:bg-neutral-50"
                        onClick={() => { setExpanded(isExp ? null : b.id); if (!isExp) loadDetail(b.id); }}>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1">
                            <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-semibold",
                              b.status === "completed" ? "bg-emerald-100 text-emerald-700" :
                              b.status === "sending"   ? "bg-blue-100 text-blue-700" :
                              "bg-neutral-100 text-neutral-500"
                            )}>{b.status}</span>
                            <span className="text-xs text-neutral-400">{fmtDate(b.created_at)}</span>
                            {b.created_by_name && <span className="text-xs text-neutral-400">by {b.created_by_name}</span>}
                          </div>
                          <p className="font-medium text-neutral-900 truncate">{b.subject || b.message.slice(0, 60)}</p>
                          <div className="flex gap-4 mt-1 text-xs text-neutral-500">
                            <span className="flex items-center gap-1"><Users className="h-3 w-3" />{b.total_recipients} recipients</span>
                            <span className="flex items-center gap-1 text-emerald-600"><CheckCircle className="h-3 w-3" />{b.sent_count} sent</span>
                            {b.failed_count > 0 && <span className="flex items-center gap-1 text-red-500"><XCircle className="h-3 w-3" />{b.failed_count} failed</span>}
                            {successRate !== null && <span>{successRate}% success</span>}
                          </div>
                        </div>
                        {isExp ? <ChevronUp className="h-4 w-4 text-neutral-400 shrink-0" /> : <ChevronDown className="h-4 w-4 text-neutral-400 shrink-0" />}
                      </div>

                      {isExp && detail[b.id] && (
                        <div className="bg-neutral-50 px-5 pb-4 space-y-3">
                          <div className="rounded-lg bg-white border border-neutral-100 p-3 text-sm text-neutral-700 whitespace-pre-wrap">
                            {detail[b.id].message}
                          </div>
                          <p className="text-xs text-neutral-500">Audience: <strong>{detail[b.id].audience}</strong>{detail[b.id].audience_value ? ` → ${detail[b.id].audience_value}` : ""}</p>
                          {detail[b.id].deliveries && detail[b.id].deliveries.length > 0 && (
                            <div className="overflow-x-auto">
                              <table className="w-full text-xs">
                                <thead><tr className="border-b border-neutral-100 text-left text-neutral-400">
                                  <th className="pb-1 font-medium">Name</th>
                                  <th className="pb-1 font-medium">Phone</th>
                                  <th className="pb-1 font-medium">Status</th>
                                  <th className="pb-1 font-medium">Error</th>
                                </tr></thead>
                                <tbody>
                                  {detail[b.id].deliveries.slice(0, 50).map((d: any) => (
                                    <tr key={d.phone} className="border-b border-neutral-50">
                                      <td className="py-1">{d.first_name} {d.last_name}</td>
                                      <td className="py-1 font-mono">{d.phone}</td>
                                      <td className="py-1">
                                        <span className={cn("inline-flex rounded-full px-1.5 py-0.5 font-semibold",
                                          d.status === "sent" ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"
                                        )}>{d.status}</span>
                                      </td>
                                      <td className="py-1 text-red-500">{d.error || ""}</td>
                                    </tr>
                                  ))}
                                  {detail[b.id].deliveries.length > 50 && (
                                    <tr><td colSpan={4} className="py-1 text-neutral-400">…and {detail[b.id].deliveries.length - 50} more</td></tr>
                                  )}
                                </tbody>
                              </table>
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
      </div>
    </AdminLayout>
  );
}
