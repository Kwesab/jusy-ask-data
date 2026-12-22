import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { formatMoney } from "@/lib/format";
import { useSearchParams } from "react-router-dom";
import AdminLayout from "@/components/AdminLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  Search,
  Wallet,
  History,
  Loader2,
  Phone,
  Copy,
  CheckCircle,
  AlertTriangle,
  ShoppingCart,
  ArrowDownLeft,
  ArrowUpRight,
  X,
  ClipboardCheck,
} from "lucide-react";
import { toast } from "react-toastify";
import { getApiUrl } from "@/utils/api-config";

// ── Formatting helpers ─────────────────────────────────────────────────────
const ghs = (n: any) => `${formatMoney(Number(n || 0))}`;
const shortDate = (d: any) =>
  d ? new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "-";
const initialsOf = (name?: string, phone?: string) => (name?.trim()?.[0] || phone?.[0] || "?").toUpperCase();

function StatusBadge({ status }: { status?: string }) {
  const s = String(status || "").toLowerCase();
  const cls =
    s === "completed"
      ? "bg-emerald-100 text-emerald-700 border-emerald-200"
      : s === "failed" || s === "rejected"
      ? "bg-red-100 text-red-700 border-red-200"
      : s === "pending"
      ? "bg-amber-100 text-amber-700 border-amber-200"
      : "bg-neutral-100 text-neutral-600 border-neutral-200";
  return <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border capitalize ${cls}`}>{s || "-"}</span>;
}

const REASONS = ["Refund", "System Error", "Promotional Bonus", "Fraud Recovery"];

export default function AdminUserLookup() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [query, setQuery] = useState(searchParams.get("phone") || searchParams.get("q") || "");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [ambiguous, setAmbiguous] = useState<any[]>([]);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Autocomplete (meets the admin halfway while typing)
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const suggestReqId = useRef(0);
  const lastSearched = useRef("");

  // Wallet adjust
  const [amount, setAmount] = useState("");
  const [reasonCode, setReasonCode] = useState("Refund");
  const [note, setNote] = useState("");
  const [allowOverdraft, setAllowOverdraft] = useState(false);
  const [adjusting, setAdjusting] = useState(false);

  // Freeze
  const [freezeReason, setFreezeReason] = useState("");
  const [freezing, setFreezing] = useState(false);

  // Audit
  const [audit, setAudit] = useState<any[]>([]);

  const authHeaders = () => ({
    "Content-Type": "application/json",
    Authorization: `Bearer ${localStorage.getItem("token")}`,
  });

  const [copied, setCopied] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "add" | "remove" | "freeze" | "unfreeze">(null);

  const openDialog = (type: "add" | "remove" | "freeze" | "unfreeze") => {
    setAmount("");
    setNote("");
    setAllowOverdraft(false);
    setFreezeReason("");
    setReasonCode("Refund");
    setDialog(type);
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1200);
    } catch {
      toast.error("Copy failed");
    }
  };

  const doSearch = useCallback(
    async (q?: string) => {
      const term = (q ?? query).trim();
      if (term.length < 3) {
        toast.error("Enter at least 3 characters");
        return;
      }
      lastSearched.current = term;
      setLoading(true);
      setAmbiguous([]);
      try {
        const res = await fetch(getApiUrl(`/admin/support-view?query=${encodeURIComponent(term)}`), {
          headers: authHeaders(),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`);
        if (data.ambiguous) {
          setAmbiguous(data.data);
          setResult(null);
        } else {
          setResult(data.data);
          setAmbiguous([]);
          setQuery(term);
          // load audit for this user
          const aRes = await fetch(getApiUrl(`/admin/audit-logs?targetUserId=${data.data.user.id}&limit=20`), {
            headers: authHeaders(),
          });
          const aData = await aRes.json().catch(() => ({}));
          if (aRes.ok && aData.success) setAudit(aData.data);
        }
      } catch (e: any) {
        toast.error(e.message);
        setResult(null);
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query],
  );

  // Auto-search when opened with ?phone= (e.g. tapped from the Users page)
  const autoRan = useRef(false);
  useEffect(() => {
    const initial = (searchParams.get("phone") || searchParams.get("q") || "").trim();
    if (initial && initial.length >= 3 && !autoRan.current) {
      autoRan.current = true;
      doSearch(initial);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clearSearch = () => {
    setQuery("");
    setResult(null);
    setAmbiguous([]);
    setAudit([]);
    setSuggestions([]);
    setSuggestOpen(false);
    lastSearched.current = "";
    setSearchParams({});
    searchInputRef.current?.focus();
  };

  // Debounced autocomplete — suggest users from 2 characters, no need to type it all
  useEffect(() => {
    const term = query.trim();
    if (term.length < 2 || term === lastSearched.current) {
      setSuggestions([]);
      setSuggestOpen(false);
      setHighlighted(-1);
      return;
    }
    const reqId = ++suggestReqId.current;
    setSuggestLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(getApiUrl(`/admin/user-suggest?q=${encodeURIComponent(term)}`), {
          headers: authHeaders(),
        });
        const data = await res.json().catch(() => ({}));
        if (reqId !== suggestReqId.current) return; // a newer keystroke superseded this response
        if (data.success) {
          setSuggestions(data.data || []);
          setHighlighted(-1);
          setSuggestOpen(true);
        } else {
          setSuggestions([]);
          setSuggestOpen(false);
        }
      } catch {
        // suggestions are best-effort; stay quiet
      } finally {
        if (reqId === suggestReqId.current) setSuggestLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query]);

  const pickSuggestion = (s: any) => {
    setSuggestOpen(false);
    setSuggestions([]);
    setHighlighted(-1);
    doSearch(s.phone);
    setQuery(s.phone);
  };

  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && suggestOpen && suggestions.length > 0) {
      e.preventDefault();
      setHighlighted((h) => (h + 1) % suggestions.length);
    } else if (e.key === "ArrowUp" && suggestOpen && suggestions.length > 0) {
      e.preventDefault();
      setHighlighted((h) => (h - 1 + suggestions.length) % suggestions.length);
    } else if (e.key === "Enter") {
      if (suggestOpen && highlighted >= 0 && suggestions[highlighted]) {
        e.preventDefault();
        pickSuggestion(suggestions[highlighted]);
      } else {
        doSearch();
      }
    } else if (e.key === "Escape") {
      setSuggestOpen(false);
      setHighlighted(-1);
    }
  };

  const doAdjust = async () => {
    if (!result || (dialog !== "add" && dialog !== "remove")) return;
    const num = Math.abs(Number(amount) || 0);
    if (!num || num > 50000) {
      toast.error("Enter an amount between 0.01 and 50,000");
      return;
    }
    if (note.trim().length < 10) {
      toast.error("Add a note of at least 10 characters");
      return;
    }
    const signed = dialog === "remove" ? -num : num;
    setAdjusting(true);
    try {
      const res = await fetch(getApiUrl("/admin/wallet-adjust"), {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ userId: result.user.id, amount: signed, reasonCode, note: note.trim(), allowOverdraft }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Failed");
      toast.success(data.message);
      setDialog(null);
      doSearch(result.user.phone);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setAdjusting(false);
    }
  };

  const doFreeze = async (freeze: boolean) => {
    if (!result) return;
    if (freeze && freezeReason.trim().length < 10) {
      toast.error("Freeze reason must be at least 10 characters");
      return;
    }
    setFreezing(true);
    try {
      const url = getApiUrl(`/admin/users/${result.user.id}/${freeze ? "freeze" : "unfreeze"}`);
      const res = await fetch(url, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ reason: freeze ? freezeReason.trim() : `Unfrozen by admin` }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Failed");
      toast.success(data.message);
      setFreezeReason("");
      setDialog(null);
      doSearch(result.user.phone);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setFreezing(false);
    }
  };

  const u = result?.user;

  return (
    <AdminLayout>
      <div className="max-w-3xl mx-auto">
        {/* Header */}
        <div className="mb-5">
          <h1 className="text-xl font-bold text-neutral-900">User lookup</h1>
          <p className="text-sm text-neutral-500 mt-0.5">Find a customer and see their account, wallet and activity.</p>
        </div>

        {/* Search */}
        <Card className="mb-4">
          <CardContent className="p-3">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
                <Input
                  ref={searchInputRef}
                  placeholder="Phone number, name, @username, or email"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={onSearchKeyDown}
                  onBlur={() => setTimeout(() => setSuggestOpen(false), 120)}
                  className="pl-9 pr-8 h-11 bg-white border-neutral-300"
                  role="combobox"
                  aria-expanded={suggestOpen}
                  aria-controls="user-lookup-suggestions"
                  aria-autocomplete="list"
                  autoFocus
                />
                {query && (
                  <button
                    onClick={clearSearch}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded hover:bg-neutral-100"
                    aria-label="Clear search"
                  >
                    <X className="w-4 h-4 text-neutral-400" />
                  </button>
                )}
                {suggestOpen && (
                  <div
                    id="user-lookup-suggestions"
                    className="absolute left-0 right-0 top-full z-40 mt-1 bg-white border border-neutral-200 rounded-lg shadow-lg overflow-y-auto max-h-72"
                  >
                    {suggestLoading && suggestions.length === 0 ? (
                      <div className="flex items-center gap-2 px-3 py-2.5 text-xs text-neutral-400">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Searching…
                      </div>
                    ) : suggestions.length === 0 ? (
                      <div className="px-3 py-2.5 text-xs text-neutral-400">No matches. Press Search for a full lookup</div>
                    ) : (
                      <ul role="listbox">
                        {suggestions.map((s: any, i: number) => (
                          <li key={s.id} role="option" aria-selected={i === highlighted}>
                            <button
                              type="button"
                              tabIndex={-1}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => pickSuggestion(s)}
                              onMouseEnter={() => setHighlighted(i)}
                              className={`w-full flex items-center gap-3 px-3 py-2.5 text-left transition-colors ${
                                i === highlighted ? "bg-neutral-100" : "hover:bg-neutral-50"
                              }`}
                            >
                              <div className="w-8 h-8 rounded-full bg-neutral-200 text-neutral-700 flex items-center justify-center text-xs font-bold shrink-0">
                                {initialsOf(s.name, s.phone)}
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium truncate">{s.name || "Unnamed"}</p>
                                <p className="text-xs text-neutral-500 font-mono truncate">
                                  {s.phone}
                                  {s.username ? ` • @${s.username}` : ""}
                                </p>
                              </div>
                              {s.frozen ? (
                                <Badge variant="destructive" className="shrink-0 text-[10px]">Frozen</Badge>
                              ) : (
                                <Badge variant="secondary" className="shrink-0 capitalize text-[10px]">{s.role}</Badge>
                              )}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
              <Button onClick={() => doSearch()} disabled={loading} className="h-11 px-5 font-semibold">
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Search"}
              </Button>
            </div>
            <p className="text-xs text-neutral-400 mt-2 px-1">Suggestions appear as you type. A name, number, or username is enough.</p>
          </CardContent>
        </Card>

        {/* Multiple matches */}
        {ambiguous.length > 0 && (
          <Card className="mb-4 border-amber-200 bg-amber-50/50">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <AlertTriangle className="w-4 h-4 text-amber-500" /> Multiple matches. Pick one
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0 space-y-2">
              {ambiguous.map((a: any) => (
                <button
                  key={a.id}
                  onClick={() => {
                    setQuery(a.phone);
                    doSearch(a.phone);
                  }}
                  className="w-full text-left p-3 bg-white border rounded-lg hover:border-amber-400 hover:shadow-sm transition-all flex items-center gap-3"
                >
                  <div className="w-9 h-9 rounded-full bg-neutral-900 text-white flex items-center justify-center text-sm font-bold shrink-0">
                    {initialsOf(a.name, a.phone)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-sm truncate">{a.name || "Unnamed"}</p>
                    <p className="text-xs text-neutral-500 font-mono">{a.phone}</p>
                  </div>
                  <Badge variant="secondary" className="capitalize">{a.role}</Badge>
                </button>
              ))}
            </CardContent>
          </Card>
        )}

        {/* Empty state */}
        {!result && ambiguous.length === 0 && !loading && (
          <div className="text-center py-16">
            <div className="w-12 h-12 rounded-full bg-neutral-100 flex items-center justify-center mx-auto mb-3">
              <Search className="w-5 h-5 text-neutral-400" />
            </div>
            <p className="text-sm font-medium text-neutral-700">Search for a customer</p>
            <p className="text-xs text-neutral-400 mt-1">
              You'll see their account, wallet balance, recent orders and admin actions.
            </p>
          </div>
        )}

        {loading && !result && (
          <div className="text-center py-16">
            <Loader2 className="w-6 h-6 animate-spin text-neutral-300 mx-auto" />
          </div>
        )}

        {/* Result */}
        {result && u && (
          <div className="space-y-4">
            {/* Account */}
            <Card>
              <CardContent className="p-5">
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 rounded-full bg-neutral-900 text-white flex items-center justify-center font-bold text-lg shrink-0">
                    {initialsOf(u.name, u.phone)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-bold truncate">{u.name || "Unnamed"}</h2>
                      <Badge variant="secondary" className="capitalize">{u.role}</Badge>
                      {u.tier && <Badge variant="outline" className="capitalize">{u.tier}</Badge>}
                      {u.isActive ? (
                        <Badge className="bg-emerald-100 text-emerald-700 border border-emerald-200 hover:bg-emerald-100">Active</Badge>
                      ) : (
                        <Badge variant="destructive">Frozen</Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500 mt-1.5">
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Phone className="w-3 h-3" /> {u.phone}
                        <button onClick={() => copyText("phone", u.phone)} className="p-0.5 rounded hover:bg-neutral-100" aria-label="Copy phone">
                          {copied === "phone" ? <CheckCircle className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                        </button>
                      </span>
                      {u.username && <span className="font-mono">@{u.username}</span>}
                      <span>Joined {shortDate(u.createdAt)}</span>
                    </div>
                    {u.frozenReason && (
                      <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1 mt-2">
                        Frozen: {u.frozenReason}
                      </p>
                    )}
                  </div>
                </div>

                {/* Balances */}
                <div className="grid grid-cols-2 gap-3 mt-4">
                  <div className="bg-neutral-50 border rounded-lg p-3">
                    <p className="text-xs text-neutral-500">Wallet balance</p>
                    <p className="text-2xl font-bold mt-0.5">{ghs(u.walletBalance)}</p>
                  </div>
                  <div className="bg-neutral-50 border rounded-lg p-3">
                    <p className="text-xs text-neutral-500">Commission balance</p>
                    <p className="text-2xl font-bold mt-0.5">{ghs(u.commissionBalance)}</p>
                  </div>
                </div>

                {/* Actions */}
                <div className="grid grid-cols-3 gap-2 mt-4">
                  <Button className="h-11 font-semibold bg-emerald-600 hover:bg-emerald-700 text-white" onClick={() => openDialog("add")}>
                    Add funds
                  </Button>
                  <Button variant="outline" className="h-11 font-semibold border-amber-300 text-amber-700 hover:bg-amber-50" onClick={() => openDialog("remove")}>
                    Remove funds
                  </Button>
                  {u.isActive ? (
                    <Button variant="destructive" className="h-11 font-semibold" onClick={() => openDialog("freeze")}>
                      Freeze
                    </Button>
                  ) : (
                    <Button className="h-11 font-semibold bg-emerald-600 hover:bg-emerald-700 text-white" onClick={() => openDialog("unfreeze")}>
                      Unfreeze
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Recent orders */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <ShoppingCart className="w-4 h-4 text-neutral-500" /> Recent orders
                  <span className="text-xs font-normal text-neutral-400 ml-auto">last 10</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                {result.recentOrders.length === 0 ? (
                  <div className="text-center py-8">
                    <ShoppingCart className="w-8 h-8 text-neutral-200 mx-auto mb-2" />
                    <p className="text-sm text-neutral-400">No orders yet</p>
                  </div>
                ) : (
                  <ul>
                    {result.recentOrders.map((o: any) => (
                      <li key={o.id} className="flex items-center gap-3 py-2.5 border-b last:border-0">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold truncate">
                            {o.package_name}
                            <span className="text-neutral-400 font-normal"> → {o.phone_number}</span>
                          </p>
                          <p className="text-xs text-neutral-400">
                            {shortDate(o.created_at)}
                            {o.is_refunded ? " • refunded" : ""}
                          </p>
                        </div>
                        <div className="text-right shrink-0 space-y-1">
                          <p className="text-sm font-bold">{ghs(o.amount)}</p>
                          <StatusBadge status={o.status} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            {/* Recent wallet transactions */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-neutral-500" /> Wallet activity
                  <span className="text-xs font-normal text-neutral-400 ml-auto">last 10</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                {result.recentWalletTransactions.length === 0 ? (
                  <div className="text-center py-8">
                    <Wallet className="w-8 h-8 text-neutral-200 mx-auto mb-2" />
                    <p className="text-sm text-neutral-400">No transactions yet</p>
                  </div>
                ) : (
                  <ul>
                    {result.recentWalletTransactions.map((t: any) => (
                      <li key={t.id} className="flex items-center gap-3 py-2.5 border-b last:border-0">
                        <div
                          className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                            t.type === "credit" ? "bg-emerald-100 text-emerald-600" : "bg-red-100 text-red-600"
                          }`}
                        >
                          {t.type === "credit" ? <ArrowDownLeft className="w-4 h-4" /> : <ArrowUpRight className="w-4 h-4" />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm truncate">{t.description}</p>
                          <p className="text-xs text-neutral-400">{shortDate(t.created_at)}</p>
                        </div>
                        <p className={`text-sm font-bold shrink-0 ${t.type === "credit" ? "text-emerald-600" : "text-red-600"}`}>
                          {t.type === "credit" ? "+" : "−"}
                          {ghs(t.amount)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            {/* Admin audit timeline */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <History className="w-4 h-4 text-neutral-500" /> Admin actions
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                {audit.length === 0 ? (
                  <div className="text-center py-8">
                    <History className="w-8 h-8 text-neutral-200 mx-auto mb-2" />
                    <p className="text-sm text-neutral-400">No admin actions for this user yet</p>
                  </div>
                ) : (
                  <div className="relative pl-6 border-l border-neutral-200 space-y-4 py-1">
                    {audit.map((a: any) => (
                      <div key={a.id} className="relative">
                        <div
                          className={`absolute -left-[29px] top-1 h-3 w-3 rounded-full border-2 bg-white ${
                            a.action?.includes("freeze") ? "border-red-500" : a.action?.includes("wallet") ? "border-amber-500" : "border-neutral-400"
                          }`}
                        />
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <Badge
                            variant={a.action?.includes("debit") || a.action?.includes("freeze") ? "destructive" : a.action?.includes("credit") ? "default" : "secondary"}
                            className="text-[11px]"
                          >
                            {a.action}
                          </Badge>
                          {a.reason_code && <span className="px-2 py-0.5 rounded-full bg-neutral-100 border text-[11px]">{a.reason_code}</span>}
                          {a.amount != null && <span className="font-bold">{ghs(a.amount)}</span>}
                          <span className="text-neutral-400 ml-auto">{shortDate(a.created_at)}</span>
                        </div>
                        {a.note && <p className="text-xs bg-neutral-50 border rounded p-2 mt-1">{a.note}</p>}
                        <p className="text-[11px] text-neutral-400 mt-1">
                          by {a.admin_phone || "-"} • IP {a.ip_address || "-"}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Action dialog */}
            <Dialog open={dialog !== null} onOpenChange={(o: boolean) => !o && setDialog(null)}>
              <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-md p-0 overflow-hidden bg-white text-neutral-900 border-neutral-200 gap-0 max-h-[85vh] flex flex-col">
                {dialog && result && (
                  <>
                    {/* Header — always shows who this action is on */}
                    <div className={`px-5 py-4 border-b ${dialog === "remove" || dialog === "freeze" ? "bg-red-50 border-red-100" : "bg-neutral-50 border-neutral-200"}`}>
                      <DialogHeader className="space-y-1">
                        <DialogTitle className="text-base font-bold text-neutral-900">
                          {dialog === "add" && "Add funds to wallet"}
                          {dialog === "remove" && "Remove funds from wallet"}
                          {dialog === "freeze" && "Freeze account"}
                          {dialog === "unfreeze" && "Unfreeze account"}
                        </DialogTitle>
                        <p className="text-xs text-neutral-500 truncate">
                          {result.user.name || "Unnamed"} • <span className="font-mono">{result.user.phone}</span>
                        </p>
                      </DialogHeader>
                    </div>

                    {/* Scrollable body — nothing is ever pushed out of reach */}
                    <div className="px-5 py-4 overflow-y-auto space-y-4 min-h-0">
                      {(dialog === "add" || dialog === "remove") && (
                        <>
                          <div>
                            <Label className="mb-1.5 block text-xs font-semibold text-neutral-700 uppercase tracking-wide">Amount (GHS)</Label>
                            <div className="relative">
                              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400 font-bold">₵</span>
                              <input
                                type="number"
                                inputMode="decimal"
                                step="0.01"
                                min="0"
                                placeholder="0.00"
                                value={amount}
                                onChange={(e) => setAmount(e.target.value)}
                                className="w-full h-14 pl-9 pr-3 text-2xl font-bold text-neutral-900 bg-white border-2 border-neutral-300 rounded-lg placeholder:text-neutral-300 focus:outline-none focus:border-neutral-900 transition-colors"
                                autoFocus
                              />
                            </div>
                            <p className="text-xs text-neutral-500 mt-2">
                              Current balance: <b className="text-neutral-700">{ghs(result.user.walletBalance)}</b>
                              {Number(amount) > 0 && (
                                <>
                                  {" → after: "}
                                  <b className={dialog === "remove" ? "text-red-600" : "text-emerald-600"}>
                                    {ghs(
                                      Number(result.user.walletBalance) +
                                        (dialog === "remove" ? -Math.abs(Number(amount) || 0) : Math.abs(Number(amount) || 0)),
                                    )}
                                  </b>
                                </>
                              )}
                            </p>
                          </div>

                          <div>
                            <Label className="mb-1.5 block text-xs font-semibold text-neutral-700 uppercase tracking-wide">Reason</Label>
                            <div className="flex flex-wrap gap-2">
                              {REASONS.map((r) => (
                                <button
                                  key={r}
                                  type="button"
                                  onClick={() => setReasonCode(r)}
                                  className={`px-3 py-2 rounded-full text-xs font-semibold border-2 transition-colors ${
                                    reasonCode === r
                                      ? "bg-neutral-900 text-white border-neutral-900"
                                      : "bg-white text-neutral-700 border-neutral-300 hover:border-neutral-500"
                                  }`}
                                >
                                  {reasonCode === r && "✓ "}
                                  {r}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div>
                            <Label className="mb-1.5 block text-xs font-semibold text-neutral-700 uppercase tracking-wide">
                              Note <span className="font-normal normal-case text-neutral-400">({note.trim().length}/10 min)</span>
                            </Label>
                            <Textarea
                              rows={3}
                              placeholder="Why is this being done? e.g. Refund for failed order #1234"
                              value={note}
                              onChange={(e) => setNote(e.target.value)}
                              className="bg-white border-2 border-neutral-300 focus-visible:border-neutral-900 focus-visible:ring-0 rounded-lg"
                            />
                          </div>

                          {dialog === "remove" && (
                            <label className="flex items-start justify-between gap-3 rounded-lg border-2 border-amber-300 bg-amber-50 p-3.5 cursor-pointer select-none">
                              <span className="pr-1">
                                <span className="block text-sm font-bold text-neutral-900">Allow overdraft</span>
                                <span className="block text-xs text-neutral-600 mt-0.5">Fraud Recovery only. Balance may go below zero</span>
                              </span>
                              <Switch
                                checked={allowOverdraft}
                                onCheckedChange={setAllowOverdraft}
                                className="data-[state=unchecked]:bg-neutral-300 data-[state=checked]:bg-amber-500 shrink-0 mt-0.5"
                              />
                            </label>
                          )}
                        </>
                      )}

                      {dialog === "freeze" && (
                        <>
                          <p className="text-sm text-neutral-700">
                            The user is logged out <b>immediately</b> and cannot log back in until unfrozen.
                          </p>
                          <div>
                            <Label className="mb-1.5 block text-xs font-semibold text-neutral-700 uppercase tracking-wide">
                              Reason <span className="font-normal normal-case text-neutral-400">({freezeReason.trim().length}/10 min)</span>
                            </Label>
                            <Textarea
                              rows={3}
                              placeholder="Why is this account being frozen? e.g. Suspected fraudulent orders"
                              value={freezeReason}
                              onChange={(e) => setFreezeReason(e.target.value)}
                              className="bg-white border-2 border-neutral-300 focus-visible:border-red-600 focus-visible:ring-0 rounded-lg"
                              autoFocus
                            />
                          </div>
                        </>
                      )}

                      {dialog === "unfreeze" && (
                        <p className="text-sm text-neutral-700">
                          The user can log in again <b>right away</b>. Their wallet and orders are untouched.
                        </p>
                      )}
                    </div>

                    {/* Sticky footer — the action button is always visible */}
                    <div className="px-5 py-4 border-t border-neutral-200 bg-white">
                      {(dialog === "add" || dialog === "remove") && (
                        <Button
                          className={`w-full h-12 font-bold text-base text-white ${dialog === "remove" ? "bg-red-600 hover:bg-red-700" : "bg-emerald-600 hover:bg-emerald-700"}`}
                          onClick={doAdjust}
                          disabled={adjusting || !Number(amount) || Number(amount) > 50000 || note.trim().length < 10}
                        >
                          {adjusting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                          {Number(amount) > 0
                            ? `${dialog === "remove" ? "Remove" : "Add"} ${ghs(Math.abs(Number(amount) || 0))}`
                            : "Enter an amount to continue"}
                        </Button>
                      )}
                      {dialog === "freeze" && (
                        <Button variant="destructive" className="w-full h-12 font-bold text-base" onClick={() => doFreeze(true)} disabled={freezing || freezeReason.trim().length < 10}>
                          {freezing && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                          {freezeReason.trim().length < 10 ? "Write a reason to continue" : "Freeze account"}
                        </Button>
                      )}
                      {dialog === "unfreeze" && (
                        <Button className="w-full h-12 font-bold text-base bg-emerald-600 hover:bg-emerald-700 text-white" onClick={() => doFreeze(false)} disabled={freezing}>
                          {freezing && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                          Unfreeze account
                        </Button>
                      )}
                    </div>
                  </>
                )}
              </DialogContent>
            </Dialog>

            {result.recentVerifications?.length > 0 && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <ClipboardCheck className="w-4 h-4 text-neutral-500" /> Recent verification attempts
                  </CardTitle>
                </CardHeader>
                <CardContent className="pt-0">
                  <ul>
                    {result.recentVerifications.slice(0, 5).map((v: any, i: number) => (
                      <li key={i} className="flex items-center justify-between gap-2 py-2 border-b last:border-0 text-xs">
                        <span className="font-mono truncate min-w-0">{v.reference}</span>
                        <span className="text-neutral-400 shrink-0">{shortDate(v.created_at)}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            )}
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
