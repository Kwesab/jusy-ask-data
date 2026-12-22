/**
 * Internal Messaging — JEHUCAL E-Business Centre
 * Route: /messages  (agents + staff)
 */
import { useState, useEffect, useCallback, useRef } from "react";
import Layout from "@/components/Layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "react-toastify";
import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";
import { getSignedInUser } from "@/utils/session";
import { MessageSquare, Send, RefreshCw, Plus, User } from "lucide-react";
import { cn } from "@/lib/utils";

function fmtTime(iso: string) {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

export default function Messages() {
  const user = getSignedInUser();
  const [threads, setThreads]       = useState<any[]>([]);
  const [activeThread, setActiveThread] = useState<string | null>(null);
  const [threadData, setThreadData] = useState<any>(null);
  const [loading, setLoading]       = useState(true);
  const [sending, setSending]       = useState(false);
  const [replyText, setReplyText]   = useState("");
  const [showNew, setShowNew]       = useState(false);
  const [newRecipientId, setNewRecipientId] = useState("");
  const [newMessage, setNewMessage] = useState("");
  const [newSubject, setNewSubject] = useState("");
  const [newSending, setNewSending] = useState(false);
  const [adminSearch, setAdminSearch] = useState("");
  const [adminResults, setAdminResults] = useState<any[]>([]);
  const bottomRef = useRef<HTMLDivElement>(null);

  const authFetch = useCallback(async (url: string, opts: RequestInit = {}) =>
    fetchWithSilentTokenRefresh(url, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers || {}) } })
  , []);

  const loadThreads = useCallback(async () => {
    setLoading(true);
    try {
      const r = await authFetch(getApiUrl("/messages/threads"));
      const j = await r.json();
      if (j.success) setThreads(j.data);
    } catch { toast.error("Could not load messages"); }
    finally { setLoading(false); }
  }, [authFetch]);

  const openThread = useCallback(async (threadId: string) => {
    setActiveThread(threadId);
    try {
      const r = await authFetch(getApiUrl(`/messages/threads/${threadId}`));
      const j = await r.json();
      if (j.success) {
        setThreadData(j.data);
        setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }), 100);
        // Update unread count in thread list
        setThreads(ts => ts.map(t => t.id === threadId ? { ...t, unreadCount: 0 } : t));
      }
    } catch { toast.error("Could not load thread"); }
  }, [authFetch]);

  const handleReply = async () => {
    if (!replyText.trim() || !activeThread) return;
    setSending(true);
    try {
      const r = await authFetch(getApiUrl(`/messages/threads/${activeThread}`), {
        method: "POST", body: JSON.stringify({ message: replyText }),
      });
      const j = await r.json();
      if (j.success) {
        setReplyText("");
        openThread(activeThread);
        loadThreads();
      } else toast.error(j.error || "Failed to send");
    } catch { toast.error("Send failed"); }
    finally { setSending(false); }
  };

  const searchAdmins = async (q: string) => {
    if (q.length < 2) { setAdminResults([]); return; }
    try {
      const r = await authFetch(getApiUrl(`/users?search=${encodeURIComponent(q)}&role=admin&limit=10`));
      const j = await r.json();
      if (j.success) setAdminResults(j.data || []);
    } catch { /* non-critical */ }
  };

  const handleNewThread = async () => {
    if (!newRecipientId || !newMessage.trim()) { toast.error("Select a recipient and enter a message"); return; }
    setNewSending(true);
    try {
      const r = await authFetch(getApiUrl("/messages/threads"), {
        method: "POST",
        body: JSON.stringify({ recipientId: newRecipientId, subject: newSubject, message: newMessage }),
      });
      const j = await r.json();
      if (j.success) {
        toast.success("Message sent");
        setShowNew(false); setNewMessage(""); setNewSubject(""); setNewRecipientId(""); setAdminResults([]);
        loadThreads();
        openThread(j.data.threadId);
      } else toast.error(j.error || "Failed to send");
    } catch { toast.error("Send failed"); }
    finally { setNewSending(false); }
  };

  useEffect(() => { loadThreads(); }, []);

  const totalUnread = threads.reduce((s, t) => s + (t.unreadCount || 0), 0);

  return (
    <Layout user={user}>
      <div className="min-h-screen bg-neutral-50 pb-20">
        <div className="container mx-auto px-4 py-6 max-w-4xl">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h1 className="text-2xl font-black text-neutral-900 flex items-center gap-2">
                <MessageSquare className="h-6 w-6" />
                Messages
                {totalUnread > 0 && (
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-amber-400 text-xs font-black text-[#0f1f3d]">{totalUnread}</span>
                )}
              </h1>
              <p className="text-sm text-neutral-500">Direct messages with JEHUCAL support</p>
            </div>
            <Button onClick={() => setShowNew(true)} className="bg-[#0f1f3d] text-white hover:bg-[#162547] flex items-center gap-2">
              <Plus className="h-4 w-4" /> New message
            </Button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4" style={{ minHeight: "60vh" }}>
            {/* Thread list */}
            <div className="rounded-xl border border-neutral-200 bg-white shadow-sm overflow-hidden">
              <div className="border-b border-neutral-100 px-4 py-3">
                <p className="text-sm font-bold text-neutral-700">Conversations</p>
              </div>
              {loading ? (
                <div className="p-6 text-center text-neutral-400 text-sm">Loading…</div>
              ) : threads.length === 0 ? (
                <div className="p-6 text-center text-neutral-400 text-sm">
                  <MessageSquare className="h-6 w-6 mx-auto mb-2 opacity-30" />
                  No messages yet
                </div>
              ) : (
                <div className="divide-y divide-neutral-50">
                  {threads.map(t => (
                    <button key={t.id}
                      onClick={() => openThread(t.id)}
                      className={cn(
                        "w-full text-left px-4 py-3 hover:bg-neutral-50 transition-colors",
                        activeThread === t.id && "bg-amber-50 border-l-2 border-amber-400"
                      )}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-neutral-200 text-xs font-bold text-neutral-600">
                            {(t.other?.name || "?")[0].toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-neutral-900 truncate">{t.other?.name || "Support"}</p>
                            <p className="text-xs text-neutral-400 truncate">{t.lastMessage || t.subject}</p>
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-xs text-neutral-400">{fmtTime(t.lastMessageAt || t.updatedAt)}</p>
                          {t.unreadCount > 0 && (
                            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-amber-400 text-xs font-black text-[#0f1f3d]">{t.unreadCount}</span>
                          )}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Message view */}
            <div className="md:col-span-2 rounded-xl border border-neutral-200 bg-white shadow-sm flex flex-col overflow-hidden" style={{ minHeight: "50vh" }}>
              {!activeThread || !threadData ? (
                <div className="flex-1 flex items-center justify-center text-neutral-400">
                  <div className="text-center">
                    <MessageSquare className="h-10 w-10 mx-auto mb-3 opacity-20" />
                    <p className="text-sm">Select a conversation or start a new one</p>
                  </div>
                </div>
              ) : (
                <>
                  {/* Thread header */}
                  <div className="border-b border-neutral-100 px-5 py-3 flex items-center gap-3">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-neutral-200 text-xs font-bold text-neutral-600">
                      {(threadData.thread?.subject || "M")[0].toUpperCase()}
                    </div>
                    <div>
                      <p className="font-semibold text-sm text-neutral-900">{threadData.thread?.subject || "Message"}</p>
                    </div>
                  </div>

                  {/* Messages */}
                  <div className="flex-1 overflow-y-auto p-4 space-y-3">
                    {threadData.messages?.map((m: any) => {
                      const isMe = m.sender_id === user?.id;
                      return (
                        <div key={m.id} className={cn("flex", isMe ? "justify-end" : "justify-start")}>
                          <div className={cn(
                            "max-w-[75%] rounded-2xl px-4 py-2.5 text-sm",
                            isMe ? "bg-[#0f1f3d] text-white rounded-tr-sm" : "bg-neutral-100 text-neutral-900 rounded-tl-sm"
                          )}>
                            {!isMe && <p className="text-xs font-semibold opacity-60 mb-1">{m.sender_name}</p>}
                            <p className="leading-relaxed">{m.content}</p>
                            <p className={cn("text-xs mt-1 opacity-50 text-right", isMe ? "text-white" : "text-neutral-500")}>{fmtTime(m.created_at)}</p>
                          </div>
                        </div>
                      );
                    })}
                    <div ref={bottomRef} />
                  </div>

                  {/* Reply box */}
                  <div className="border-t border-neutral-100 px-4 py-3 flex gap-2">
                    <Input value={replyText} onChange={e => setReplyText(e.target.value)}
                      onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleReply(); } }}
                      placeholder="Type a message… (Enter to send)"
                      className="flex-1 h-9 text-sm" />
                    <Button onClick={handleReply} disabled={sending || !replyText.trim()}
                      className="bg-amber-400 hover:bg-amber-300 text-[#0f1f3d]">
                      {sending ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    </Button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* New message modal */}
        {showNew && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl p-6 space-y-4">
              <h2 className="text-lg font-black text-neutral-900">New message</h2>

              <div>
                <Label className="text-xs mb-1 block">Search for recipient (admin/support)</Label>
                <Input value={adminSearch}
                  onChange={e => { setAdminSearch(e.target.value); searchAdmins(e.target.value); }}
                  placeholder="Name or phone…" className="h-9 text-sm" />
                {adminResults.length > 0 && (
                  <div className="mt-1 rounded-lg border border-neutral-200 bg-white shadow-sm overflow-hidden">
                    {adminResults.map((u: any) => (
                      <button key={u.id}
                        onClick={() => { setNewRecipientId(u.id); setAdminSearch(`${u.firstName} ${u.lastName} (${u.phone})`); setAdminResults([]); }}
                        className="w-full text-left px-3 py-2 text-sm hover:bg-neutral-50 flex items-center gap-2">
                        <User className="h-3.5 w-3.5 text-neutral-400" />
                        {u.firstName} {u.lastName} · {u.phone} · <span className="text-neutral-400">{u.role}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <Label className="text-xs mb-1 block">Subject (optional)</Label>
                <Input value={newSubject} onChange={e => setNewSubject(e.target.value)}
                  placeholder="e.g. Question about my order" className="h-9 text-sm" />
              </div>

              <div>
                <Label className="text-xs mb-1 block">Message</Label>
                <textarea value={newMessage} onChange={e => setNewMessage(e.target.value)}
                  className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 resize-none"
                  rows={4} placeholder="Type your message…" />
              </div>

              <div className="flex gap-3">
                <Button onClick={handleNewThread} disabled={newSending || !newRecipientId || !newMessage.trim()}
                  className="flex-1 bg-[#0f1f3d] text-white hover:bg-[#162547]">
                  {newSending ? <RefreshCw className="h-4 w-4 animate-spin" /> : "Send"}
                </Button>
                <Button variant="outline" className="flex-1" onClick={() => setShowNew(false)}>Cancel</Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
}
