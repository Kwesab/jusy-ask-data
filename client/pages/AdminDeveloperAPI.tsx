import { useState, useEffect, useRef } from "react";
import { formatMoney, formatDate } from "@/lib/format";
import AdminLayout from "@/components/AdminLayout";
import { getApiUrl } from "@/utils/api-config";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogDescription,
  DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Key, Plus, Trash2, RefreshCw, Copy, Check, Eye, EyeOff,
  Code2, AlertTriangle, Activity, ExternalLink, Search, User,
} from "lucide-react";
import { toast } from "react-toastify";
import { cn } from "@/lib/utils";
import type { DeveloperApiKey } from "@shared/api";

const ALL_NETWORKS = ["mtn", "telecel", "at-ishare", "at-bigtime"] as const;

const NETWORK_COLORS: Record<string, string> = {
  mtn: "bg-yellow-100 text-yellow-800 border-yellow-200",
  telecel: "bg-red-100 text-red-800 border-red-200",
  "at-ishare": "bg-blue-100 text-blue-800 border-blue-200",
  "at-bigtime": "bg-indigo-100 text-indigo-800 border-indigo-200",
};

const authHdr = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}` });

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => { navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); }}
      className="ml-1.5 text-neutral-400 hover:text-neutral-700 transition-colors"
      title="Copy"
    >
      {copied ? <Check className="w-3.5 h-3.5 text-green-600" /> : <Copy className="w-3.5 h-3.5" />}
    </button>
  );
}

export default function AdminDeveloperAPI() {
  const [keys, setKeys] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  // Issue dialog state
  const [showIssue, setShowIssue]   = useState(false);
  const [newKey, setNewKey]         = useState<string | null>(null);
  const [showNewKey, setShowNewKey] = useState(true);
  const [issuing, setIssuing]       = useState(false);

  // Form fields
  const [formName, setFormName]           = useState("");
  const [formNotes, setFormNotes]         = useState("");
  const [formNetworks, setFormNetworks]   = useState<string[]>([...ALL_NETWORKS]);
  const [formDaily, setFormDaily]         = useState(500);
  const [formMonthly, setFormMonthly]     = useState(5000);

  // User search
  const [userQuery, setUserQuery]           = useState("");
  const [userResults, setUserResults]       = useState<any[]>([]);
  const [userSearching, setUserSearching]   = useState(false);
  const [selectedUser, setSelectedUser]     = useState<any | null>(null);
  const searchDebounce                      = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Revoke dialog
  const [revokeTarget, setRevokeTarget] = useState<any | null>(null);
  const [revoking, setRevoking]         = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res  = await fetch(getApiUrl("/admin/developer-keys"), { headers: authHdr() });
      const data = await res.json();
      if (data.success) setKeys(data.data.keys);
    } catch { toast.error("Failed to load API keys"); }
    finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  // Debounced user search
  useEffect(() => {
    if (searchDebounce.current) clearTimeout(searchDebounce.current);
    if (userQuery.trim().length < 2) { setUserResults([]); return; }
    searchDebounce.current = setTimeout(async () => {
      setUserSearching(true);
      try {
        const res  = await fetch(getApiUrl(`/admin/developer-keys/users/search?q=${encodeURIComponent(userQuery)}`), { headers: authHdr() });
        const data = await res.json();
        if (data.success) setUserResults(data.data);
      } catch {}
      finally { setUserSearching(false); }
    }, 300);
  }, [userQuery]);

  const toggleNetwork = (n: string) =>
    setFormNetworks(prev => prev.includes(n) ? prev.filter(x => x !== n) : [...prev, n]);

  const resetForm = () => {
    setFormName(""); setFormNotes(""); setFormNetworks([...ALL_NETWORKS]);
    setFormDaily(500); setFormMonthly(5000);
    setSelectedUser(null); setUserQuery(""); setUserResults([]);
  };

  const handleIssue = async () => {
    if (!formName.trim())    { toast.error("Key name is required"); return; }
    if (!selectedUser)       { toast.error("Select a platform user to bind this key to"); return; }
    if (!formNetworks.length){ toast.error("Select at least one network"); return; }
    setIssuing(true);
    try {
      const res  = await fetch(getApiUrl("/admin/developer-keys"), {
        method: "POST",
        headers: { ...authHdr(), "Content-Type": "application/json" },
        body: JSON.stringify({
          name: formName.trim(),
          userId: selectedUser.id,
          allowedNetworks: formNetworks,
          dailyLimit: formDaily,
          monthlyLimit: formMonthly,
          notes: formNotes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setNewKey(data.data.apiKey);
        setShowNewKey(true);
        load();
        resetForm();
      } else {
        toast.error(data.error || "Failed to issue key");
      }
    } catch { toast.error("Network error"); }
    finally { setIssuing(false); }
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      const res  = await fetch(getApiUrl(`/admin/developer-keys/${revokeTarget.id}`), { method: "DELETE", headers: authHdr() });
      const data = await res.json();
      if (data.success) { toast.success(data.message); setRevokeTarget(null); load(); }
      else toast.error(data.error || "Failed to revoke");
    } catch { toast.error("Network error"); }
    finally { setRevoking(false); }
  };

  const handleResetUsage = async (k: any) => {
    try {
      const res  = await fetch(getApiUrl(`/admin/developer-keys/${k.id}/reset-usage`), { method: "POST", headers: authHdr() });
      const data = await res.json();
      if (data.success) { toast.success(data.message); load(); }
      else toast.error(data.error || "Failed to reset");
    } catch { toast.error("Network error"); }
  };

  return (
    <AdminLayout>
      <div className="max-w-4xl mx-auto space-y-6">

        {/* ── Header ───────────────────────────────────────────────────────── */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl font-bold text-neutral-900 flex items-center gap-2">
              <Code2 className="w-6 h-6" /> Developer API
            </h1>
            <p className="text-sm text-neutral-500 mt-1">
              Issue API keys that let platform users build their own sites on top of this platform.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="/developer"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 text-sm text-neutral-500 hover:text-neutral-900 border border-neutral-200 rounded-lg px-3 py-2 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Public docs
            </a>
            <Button onClick={() => { setShowIssue(true); setNewKey(null); resetForm(); }}
              className="bg-neutral-900 hover:bg-neutral-800 text-white h-10 gap-2">
              <Plus className="w-4 h-4" /> Issue key
            </Button>
          </div>
        </div>

        {/* ── How it works callout ─────────────────────────────────────────── */}
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 text-sm text-blue-800 space-y-1">
          <p className="font-semibold">How it works</p>
          <p>Each API key is tied to a funded platform account. When a developer places an order via the API, the cost is deducted from that account's wallet. The developer manages their own customer payments separately. Share the <a href="/developer" target="_blank" className="underline font-medium">public docs</a> with the developer after issuing their key.</p>
        </div>

        {/* ── Keys list ────────────────────────────────────────────────────── */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm text-neutral-500">{keys.length} key{keys.length !== 1 ? "s" : ""} issued</p>
            <Button variant="outline" size="sm" onClick={load} disabled={loading} className="h-8 gap-1.5 text-xs">
              <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} /> Refresh
            </Button>
          </div>

          {keys.length === 0 && !loading && (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center justify-center py-14 text-center">
                <Key className="w-10 h-10 text-neutral-300 mb-3" />
                <p className="font-medium text-neutral-600">No API keys yet</p>
                <p className="text-sm text-neutral-400 mt-1">Issue a key to a platform user to get started.</p>
              </CardContent>
            </Card>
          )}

          {keys.map((k: any) => (
            <Card key={k.id} className={cn("border", !k.is_active && "opacity-55")}>
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="space-y-1.5 min-w-0">
                    {/* Name + status */}
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-neutral-900">{k.name}</span>
                      <Badge className={k.is_active
                        ? "bg-green-100 text-green-800 border-green-200"
                        : "bg-neutral-100 text-neutral-500 border-neutral-200"}>
                        {k.is_active ? "Active" : "Revoked"}
                      </Badge>
                    </div>
                    {/* Key prefix */}
                    <div className="flex items-center gap-0.5 text-xs font-mono text-neutral-400">
                      <span>{k.key_prefix}••••••••••••••••</span>
                      <CopyButton text={k.key_prefix} />
                    </div>
                    {/* Bound user */}
                    {k.user_name && (
                      <div className="flex items-center gap-1.5 text-xs text-neutral-600">
                        <User className="w-3 h-3 text-neutral-400" />
                        <span className="font-medium">{k.user_name}</span>
                        <span className="text-neutral-400">·</span>
                        <span className="font-mono">{k.user_phone}</span>
                        <span className="text-neutral-400">·</span>
                        <span className="capitalize text-neutral-400">{k.user_role}</span>
                        {k.user_wallet_balance != null && (
                          <>
                            <span className="text-neutral-400">·</span>
                            <span className="text-emerald-600 font-medium">{formatMoney(Number(k.user_wallet_balance))}</span>
                          </>
                        )}
                      </div>
                    )}
                    {/* Networks */}
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {k.allowed_networks?.map((n: string) => (
                        <span key={n} className={cn("text-xs px-2 py-0.5 rounded-full border font-medium", NETWORK_COLORS[n] ?? "bg-neutral-100 text-neutral-600 border-neutral-200")}>
                          {n}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Actions */}
                  {k.is_active && (
                    <div className="flex items-center gap-2 shrink-0">
                      <Button variant="outline" size="sm" onClick={() => handleResetUsage(k)} className="h-8 text-xs gap-1">
                        <Activity className="w-3 h-3" /> Reset usage
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => setRevokeTarget(k)}
                        className="h-8 text-xs gap-1 text-red-600 border-red-200 hover:bg-red-50">
                        <Trash2 className="w-3 h-3" /> Revoke
                      </Button>
                    </div>
                  )}
                </div>

                {/* Usage bars */}
                <div className="mt-3 pt-3 border-t border-neutral-100 grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[["Today", k.requests_today, k.daily_limit], ["This Month", k.requests_month, k.monthly_limit]].map(([label, used, limit]) => (
                    <div key={label as string}>
                      <p className="text-xs text-neutral-400 mb-1">{label as string}</p>
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1.5 bg-neutral-100 rounded-full overflow-hidden">
                          <div className="h-full bg-neutral-800 rounded-full transition-all"
                            style={{ width: `${Math.min(100, ((used as number) / (limit as number)) * 100)}%` }} />
                        </div>
                        <span className="text-xs font-mono text-neutral-500 shrink-0">{used as number}/{limit as number}</span>
                      </div>
                    </div>
                  ))}
                  <div>
                    <p className="text-xs text-neutral-400">Last used</p>
                    <p className="text-xs font-medium text-neutral-700 mt-0.5">
                      {k.last_used_at ? formatDate(k.last_used_at) : "Never"}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-neutral-400">Issued</p>
                    <p className="text-xs font-medium text-neutral-700 mt-0.5">
                      {formatDate(k.created_at)}
                    </p>
                  </div>
                </div>

                {k.notes && (
                  <p className="mt-2 text-xs text-neutral-400 italic border-t border-neutral-100 pt-2">{k.notes}</p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      {/* ── Issue Key Dialog ──────────────────────────────────────────────────── */}
      <Dialog open={showIssue} onOpenChange={v => { if (!v) { setShowIssue(false); setNewKey(null); } }}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{newKey ? "API Key Created" : "Issue New API Key"}</DialogTitle>
            <DialogDescription>
              {newKey
                ? "Copy the key now. It will never be shown again."
                : "The key will be bound to the selected user. Orders deduct from their wallet."}
            </DialogDescription>
          </DialogHeader>

          {/* ── Show new key ── */}
          {newKey ? (
            <div className="space-y-3">
              <div className="bg-neutral-900 rounded-lg p-4">
                <p className="text-xs text-neutral-400 mb-2">Your API key</p>
                <div className="flex items-start gap-2">
                  <code className="text-green-300 text-xs font-mono break-all flex-1 leading-relaxed">
                    {showNewKey ? newKey : "•".repeat(Math.min(newKey.length, 52))}
                  </code>
                  <div className="flex flex-col gap-1.5 shrink-0">
                    <button onClick={() => setShowNewKey(v => !v)} className="text-neutral-400 hover:text-white transition-colors">
                      {showNewKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                    <button onClick={() => { navigator.clipboard.writeText(newKey); toast.success("Key copied!"); }}
                      className="text-neutral-400 hover:text-white transition-colors">
                      <Copy className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
              <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-lg p-3">
                <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
                <p className="text-xs text-amber-800">
                  Store this safely. It can't be shown again. You can only revoke it and issue a new one.
                  Send it to the developer along with a link to the <a href="/developer" target="_blank" className="underline">public docs</a>.
                </p>
              </div>
              <DialogFooter>
                <Button onClick={() => { setShowIssue(false); setNewKey(null); }} className="w-full">Done</Button>
              </DialogFooter>
            </div>

          ) : (
            /* ── Issue form ── */
            <div className="space-y-5">

              {/* Key name */}
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-neutral-400 uppercase tracking-wider">Key identity</p>
                <Label htmlFor="key-name" className="text-sm font-medium text-neutral-700">
                  Key name <span className="text-red-500">*</span>
                </Label>
                <input
                  id="key-name"
                  placeholder="e.g. John's Data Store"
                  value={formName}
                  onChange={e => setFormName(e.target.value)}
                  className="w-full h-10 rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/10 transition-colors"
                />
              </div>

              {/* Bind to user */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-neutral-400 uppercase tracking-wider">Bound user <span className="text-red-500">*</span></p>
                <p className="text-xs text-neutral-500">Orders placed via this key deduct from this user's wallet.</p>

                {selectedUser ? (
                  <div className="flex items-center justify-between gap-2 bg-neutral-50 border border-neutral-200 rounded-lg px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <User className="w-4 h-4 text-neutral-400 shrink-0" />
                      <div>
                        <p className="text-sm font-medium text-neutral-900">{selectedUser.name}</p>
                        <p className="text-xs text-neutral-500 font-mono">{selectedUser.phone} · {selectedUser.role} · {formatMoney(selectedUser.walletBalance ?? 0)}</p>
                      </div>
                    </div>
                    <button
                      onClick={() => { setSelectedUser(null); setUserQuery(""); }}
                      className="text-xs text-neutral-400 hover:text-red-600 transition-colors shrink-0"
                    >
                      Change
                    </button>
                  </div>
                ) : (
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400 pointer-events-none" />
                    <input
                      placeholder="Search by name or phone..."
                      value={userQuery}
                      onChange={e => setUserQuery(e.target.value)}
                      className="w-full h-10 rounded-lg border border-neutral-300 bg-white pl-9 pr-3 text-sm text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/10 transition-colors"
                    />
                    {(userSearching || userResults.length > 0) && (
                      <div className="absolute z-10 top-full mt-1 left-0 right-0 bg-white border border-neutral-200 rounded-lg shadow-lg overflow-hidden">
                        {userSearching && (
                          <div className="flex items-center gap-2 px-3 py-2.5 text-sm text-neutral-400">
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Searching...
                          </div>
                        )}
                        {!userSearching && userResults.map(u => (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() => { setSelectedUser(u); setUserQuery(""); setUserResults([]); }}
                            className="w-full flex items-center gap-3 px-3 py-2.5 hover:bg-neutral-50 transition-colors text-left border-b border-neutral-100 last:border-0"
                          >
                            <User className="w-4 h-4 text-neutral-400 shrink-0" />
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-neutral-900 truncate">{u.name}</p>
                              <p className="text-xs text-neutral-500 font-mono">{u.phone} · {u.role} · {formatMoney(u.walletBalance ?? 0)}</p>
                            </div>
                          </button>
                        ))}
                        {!userSearching && userResults.length === 0 && userQuery.trim().length >= 2 && (
                          <p className="px-3 py-2.5 text-sm text-neutral-400">No users found.</p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Networks */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-neutral-400 uppercase tracking-wider">Allowed networks</p>
                  <span className="text-xs text-neutral-400">{formNetworks.length} selected</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {ALL_NETWORKS.map(n => {
                    const active = formNetworks.includes(n);
                    return (
                      <button key={n} type="button" onClick={() => toggleNetwork(n)}
                        className={cn(
                          "flex items-center gap-2 px-3 py-2.5 rounded-lg border text-sm font-medium transition-all",
                          active
                            ? "bg-neutral-900 text-white border-neutral-900"
                            : "bg-white text-neutral-600 border-neutral-300 hover:border-neutral-400 hover:bg-neutral-50"
                        )}>
                        <span className={cn("w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0",
                          active ? "border-white" : "border-neutral-300")}>
                          {active && <span className="w-2 h-2 rounded-full bg-white" />}
                        </span>
                        <span className="uppercase text-xs tracking-wide">{n}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Rate limits */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-neutral-400 uppercase tracking-wider">Rate limits</p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="daily" className="text-sm font-medium text-neutral-700">Daily requests</Label>
                    <input id="daily" type="number" min={1} value={formDaily}
                      onChange={e => setFormDaily(Number(e.target.value))}
                      className="w-full h-10 rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-900 focus:outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/10 transition-colors" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="monthly" className="text-sm font-medium text-neutral-700">Monthly requests</Label>
                    <input id="monthly" type="number" min={1} value={formMonthly}
                      onChange={e => setFormMonthly(Number(e.target.value))}
                      className="w-full h-10 rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-900 focus:outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/10 transition-colors" />
                  </div>
                </div>
                <p className="text-xs text-neutral-400">Daily resets at midnight UTC · Monthly resets on the 1st</p>
              </div>

              {/* Notes */}
              <div className="space-y-1.5">
                <Label htmlFor="notes" className="text-sm font-medium text-neutral-700">Internal notes</Label>
                <textarea id="notes" rows={2} value={formNotes}
                  placeholder="Optional, e.g. 'Reseller in Kumasi, agreed price GHS 5/GB'"
                  onChange={e => setFormNotes(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/10 transition-colors resize-none" />
              </div>

              <DialogFooter className="gap-2 pt-1">
                <Button variant="outline" onClick={() => setShowIssue(false)} className="border-neutral-300">Cancel</Button>
                <Button onClick={handleIssue} disabled={issuing} className="bg-neutral-900 hover:bg-neutral-800 text-white gap-2">
                  {issuing ? <><RefreshCw className="w-4 h-4 animate-spin" /> Issuing...</> : <><Key className="w-4 h-4" /> Issue key</>}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ── Revoke Confirm Dialog ─────────────────────────────────────────────── */}
      <Dialog open={!!revokeTarget} onOpenChange={v => { if (!v) setRevokeTarget(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Revoke API key</DialogTitle>
            <DialogDescription>
              This will permanently disable <strong>{revokeTarget?.name}</strong> ({revokeTarget?.key_prefix}…).
              Any site using it will stop working immediately.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setRevokeTarget(null)}>Cancel</Button>
            <Button variant="destructive" onClick={handleRevoke} disabled={revoking}>
              {revoking ? <RefreshCw className="w-4 h-4 animate-spin mr-2" /> : <Trash2 className="w-4 h-4 mr-2" />}
              Revoke key
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </AdminLayout>
  );
}
