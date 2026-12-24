/**
 * Admin — Phone Blocking
 * Route: /admin/phone-blocking
 */
import { useState, useEffect, useCallback } from "react";
import AdminLayout from "@/components/AdminLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "react-toastify";
import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";
import { Ban, RefreshCw, Search, Trash2, Plus, Upload } from "lucide-react";
import { cn } from "@/lib/utils";

function fmtDate(iso: string) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export default function AdminPhoneBlocking() {
  const [phones, setPhones]   = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch]   = useState("");
  const [page, setPage]       = useState(1);
  const [total, setTotal]     = useState(0);

  // Single block form
  const [newPhone, setNewPhone]   = useState("");
  const [newReason, setNewReason] = useState("");
  const [blocking, setBlocking]   = useState(false);

  // Bulk block
  const [bulkText, setBulkText]       = useState("");
  const [bulkReason, setBulkReason]   = useState("");
  const [bulkBlocking, setBulkBlocking] = useState(false);
  const [showBulk, setShowBulk]       = useState(false);

  const authFetch = useCallback(async (url: string, opts: RequestInit = {}) =>
    fetchWithSilentTokenRefresh(url, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers || {}) } })
  , []);

  const load = useCallback(async (p = 1) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(p), limit: "50", ...(search ? { search } : {}) });
      const r = await authFetch(getApiUrl(`/admin/blocked-phones?${params}`));
      const j = await r.json();
      if (j.success) { setPhones(j.data); setTotal(j.pagination.total); }
    } catch { toast.error("Could not load"); }
    finally { setLoading(false); }
  }, [authFetch, search]);

  useEffect(() => { load(1); setPage(1); }, [search]);

  const handleBlock = async () => {
    if (!newPhone.trim()) { toast.error("Enter a phone number"); return; }
    setBlocking(true);
    try {
      const r = await authFetch(getApiUrl("/admin/blocked-phones"), {
        method: "POST", body: JSON.stringify({ phoneNumber: newPhone.trim(), reason: newReason.trim() }),
      });
      const j = await r.json();
      if (j.success) { toast.success(j.message); setNewPhone(""); setNewReason(""); load(1); }
      else toast.error(j.error || "Failed");
    } catch { toast.error("Request failed"); }
    finally { setBlocking(false); }
  };

  const handleBulkBlock = async () => {
    const phones = bulkText.split(/[\n,]+/).map(p => p.trim()).filter(Boolean);
    if (phones.length === 0) { toast.error("Paste phone numbers first"); return; }
    if (phones.length > 500) { toast.error("Max 500 numbers at once"); return; }
    setBulkBlocking(true);
    try {
      const r = await authFetch(getApiUrl("/admin/blocked-phones/bulk"), {
        method: "POST", body: JSON.stringify({ phones, reason: bulkReason.trim() }),
      });
      const j = await r.json();
      if (j.success) { toast.success(j.message); setBulkText(""); setBulkReason(""); setShowBulk(false); load(1); }
      else toast.error(j.error || "Failed");
    } catch { toast.error("Request failed"); }
    finally { setBulkBlocking(false); }
  };

  const handleUnblock = async (phone: string) => {
    if (!confirm(`Unblock ${phone}?`)) return;
    try {
      const r = await authFetch(getApiUrl(`/admin/blocked-phones/${encodeURIComponent(phone)}`), { method: "DELETE" });
      const j = await r.json();
      if (j.success) { toast.success(j.message); load(page); }
      else toast.error(j.error || "Failed");
    } catch { toast.error("Request failed"); }
  };

  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        <div className="border-b bg-white py-4">
          <div className="container mx-auto px-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-1.5 rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-red-700 mb-1">
                <Ban className="h-3.5 w-3.5" /> Phone Blocking
              </div>
              <h1 className="text-xl font-black text-neutral-900">Blocked Phone Numbers</h1>
              <p className="text-sm text-neutral-500">Blocked numbers cannot receive data orders or use the storefront</p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => load(page)} className="flex items-center gap-1.5">
                <RefreshCw className="h-3.5 w-3.5" /> Refresh
              </Button>
              <Button size="sm" onClick={() => setShowBulk(v => !v)}
                className="flex items-center gap-1.5 bg-red-600 hover:bg-red-700 text-white">
                <Upload className="h-3.5 w-3.5" /> Bulk Block
              </Button>
            </div>
          </div>
        </div>

        <div className="container mx-auto px-4 py-6 max-w-4xl space-y-5">

          {/* Single block */}
          <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-black text-neutral-900 mb-3">Block a phone number</h2>
            <div className="flex flex-wrap gap-3">
              <Input value={newPhone} onChange={e => setNewPhone(e.target.value)}
                placeholder="e.g. 0241234567" className="h-9 text-sm w-40 font-mono" />
              <Input value={newReason} onChange={e => setNewReason(e.target.value)}
                placeholder="Reason (optional)" className="h-9 text-sm flex-1 min-w-[160px]" />
              <Button onClick={handleBlock} disabled={blocking || !newPhone.trim()}
                className="bg-red-600 hover:bg-red-700 text-white h-9 flex items-center gap-1.5">
                {blocking ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                Block
              </Button>
            </div>
          </div>

          {/* Bulk block */}
          {showBulk && (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-5 shadow-sm">
              <h2 className="text-sm font-black text-red-900 mb-3">Bulk block (up to 500 numbers)</h2>
              <textarea value={bulkText} onChange={e => setBulkText(e.target.value)}
                className="w-full rounded-lg border border-red-200 bg-white px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-red-400 resize-none mb-3"
                rows={5} placeholder={"0241234567\n0551234567\n0271234567\n..."} />
              <div className="flex gap-3">
                <Input value={bulkReason} onChange={e => setBulkReason(e.target.value)}
                  placeholder="Reason for blocking (optional)" className="h-9 text-sm flex-1" />
                <Button onClick={handleBulkBlock} disabled={bulkBlocking || !bulkText.trim()}
                  className="bg-red-600 hover:bg-red-700 text-white h-9">
                  {bulkBlocking ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : "Block all"}
                </Button>
                <Button variant="outline" onClick={() => setShowBulk(false)} className="h-9">Cancel</Button>
              </div>
            </div>
          )}

          {/* Search + list */}
          <div className="rounded-2xl border border-neutral-200 bg-white shadow-sm overflow-hidden">
            <div className="flex items-center gap-3 px-5 py-3 border-b border-neutral-100">
              <Search className="h-4 w-4 text-neutral-400" />
              <Input value={search} onChange={e => setSearch(e.target.value)}
                placeholder="Search phone numbers…" className="h-8 text-sm border-0 shadow-none focus-visible:ring-0 p-0" />
              <span className="ml-auto text-xs text-neutral-400 shrink-0">{total} total</span>
            </div>

            {loading ? (
              <div className="p-8 text-center text-neutral-400">Loading…</div>
            ) : phones.length === 0 ? (
              <div className="p-8 text-center text-neutral-400">
                <Ban className="h-8 w-8 mx-auto mb-2 opacity-30" />
                No blocked numbers {search && `matching "${search}"`}
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-neutral-100 text-left text-xs uppercase tracking-wide text-neutral-400">
                    <th className="px-5 py-3 font-medium">Phone</th>
                    <th className="px-5 py-3 font-medium">Reason</th>
                    <th className="px-5 py-3 font-medium">Blocked by</th>
                    <th className="px-5 py-3 font-medium">Date</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 font-medium"></th>
                  </tr>
                </thead>
                <tbody>
                  {phones.map(p => (
                    <tr key={p.phone} className="border-b border-neutral-50 hover:bg-neutral-50">
                      <td className="px-5 py-3 font-mono font-semibold">{p.phone}</td>
                      <td className="px-5 py-3 text-neutral-500">{p.reason || "—"}</td>
                      <td className="px-5 py-3 text-neutral-500">{p.blocked_by_name || "Admin"}</td>
                      <td className="px-5 py-3 text-neutral-400">{fmtDate(p.created_at)}</td>
                      <td className="px-5 py-3">
                        <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-semibold",
                          p.is_blocked ? "bg-red-100 text-red-700" : "bg-neutral-100 text-neutral-500")}>
                          {p.is_blocked ? "Blocked" : "Unblocked"}
                        </span>
                      </td>
                      <td className="px-5 py-3">
                        {p.is_blocked && (
                          <Button size="sm" variant="outline"
                            className="h-7 px-2 text-xs border-neutral-200 text-neutral-600 hover:bg-red-50 hover:text-red-600 hover:border-red-200"
                            onClick={() => handleUnblock(p.phone)}>
                            <Trash2 className="h-3 w-3 mr-1" /> Unblock
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {total > 50 && (
              <div className="flex items-center justify-between px-5 py-3 border-t border-neutral-100">
                <span className="text-xs text-neutral-500">{total} numbers</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={page <= 1}
                    onClick={() => { const p = page - 1; setPage(p); load(p); }}>Prev</Button>
                  <Button size="sm" variant="outline" disabled={phones.length < 50}
                    onClick={() => { const p = page + 1; setPage(p); load(p); }}>Next</Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
