/**
 * Agent Dashboard — Just Ask Data
 * Design inspired by jehucale-business.com/agent/dashboard
 *
 * Layout:
 *   - Header: "Dashboard", welcome name, agent code, current pricing, action buttons
 *   - Bulk order textarea with "Process Text Input" button
 *   - "Data Topup" section: big colored network buttons (MTN yellow, AIRTELTIGO blue, TELECEL red)
 *   - Wallet balance card + recent orders
 */
import { useState, useEffect, useCallback, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import Layout from "@/components/Layout";
import { Button } from "@/components/ui/button";
import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";
import { formatMoney, formatDate } from "@/lib/format";
import { toast } from "react-toastify";
import {
  Download, Upload, Wifi, Phone, Smartphone, Eye, EyeOff,
  RefreshCw, ArrowRight, TrendingUp, Wallet, ShoppingCart,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { OrderStatusPill } from "@/components/app/StatusPill";

const authHdr = () => ({
  "Content-Type": "application/json",
  Authorization: `Bearer ${localStorage.getItem("token") || ""}`,
});

// ── Big network buttons matching the reference ──────────────────────────────
const NETWORK_BUTTONS = [
  { label: "MTN",       href: "/packages?network=mtn",         cls: "bg-amber-400 text-neutral-900",  icon: <span className="text-lg">📶</span> },
  { label: "AIRTELTIGO",href: "/packages?network=airteltigo",  cls: "bg-blue-600 text-white",          icon: <Smartphone className="h-5 w-5" /> },
  { label: "TELECEL",   href: "/packages?network=telecel",     cls: "bg-red-600 text-white",           icon: <Wifi className="h-5 w-5" /> },
];

export default function Dashboard() {
  const navigate = useNavigate();
  const [user, setUser]               = useState<any>(null);
  const [balance, setBalance]         = useState<number>(0);
  const [balanceVisible, setBalanceVisible] = useState(true);
  const [recentOrders, setRecentOrders] = useState<any[]>([]);
  const [loading, setLoading]         = useState(true);

  // Bulk order state (matches the textarea in the reference)
  const [bulkText, setBulkText]       = useState("");
  const [processing, setProcessing]   = useState(false);
  const [previewResult, setPreviewResult] = useState<any>(null);

  const authFetch = useCallback(async (url: string, opts: RequestInit = {}) =>
    fetchWithSilentTokenRefresh(url, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers || {}) } })
  , []);

  // ── Load user + balance ──────────────────────────────────────────────────
  useEffect(() => {
    const raw = localStorage.getItem("user");
    if (raw) try { setUser(JSON.parse(raw)); } catch { /* ignore */ }
    loadData();
  }, []);

  const loadData = async () => {
    setLoading(true);
    try {
      const [balRes, ordRes] = await Promise.all([
        authFetch(getApiUrl("/wallet/balance")),
        authFetch(getApiUrl("/data-orders/user/me?limit=5")),
      ]);
      const balJson = await balRes.json().catch(() => ({}));
      if (balJson.success) setBalance(Number(balJson.data?.balance ?? balJson.balance ?? 0));

      const ordJson = await ordRes.json().catch(() => ({}));
      if (ordJson.success) setRecentOrders((ordJson.data?.orders ?? ordJson.data ?? []).slice(0, 5));
    } catch { /* silent */ }
    finally { setLoading(false); }
  };

  // ── Bulk order processing ────────────────────────────────────────────────
  const handleBulkProcess = async () => {
    if (!bulkText.trim()) { toast.error("Paste some orders first"); return; }

    // Detect network from first line or ask user to select
    // For now navigate to bulk-order page with prefilled text
    navigate("/bulk-order", { state: { prefill: bulkText } });
  };

  const isAgent = user?.role === "agent" || user?.role === "sub-agent";
  const agentCode = user?.username ? user.username.toUpperCase() : (user?.referral_code || "—");
  const pricingTier = user?.pricingTier || user?.pricing_tier || "Base";
  const firstName = user?.firstName || user?.first_name || "Agent";
  const lastName  = user?.lastName  || user?.last_name  || "";

  return (
    <Layout user={user}>
      <div className="min-h-screen bg-neutral-50">
        <div className="container mx-auto px-4 py-6 max-w-5xl space-y-6">

          {/* ── Header ── */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div>
              <h1 className="text-2xl font-black text-neutral-900">Dashboard</h1>
              <p className="text-sm text-neutral-500 mt-0.5">
                Welcome back, {firstName} {lastName}
              </p>
              {isAgent && (
                <p className="text-sm text-neutral-700 mt-1">
                  AGENT CODE: <span className="font-black tracking-wide">{agentCode}</span>
                </p>
              )}
              <p className="text-xs text-neutral-400 mt-0.5">
                Current pricing: <span className="font-semibold text-neutral-700">{pricingTier}</span>
              </p>
            </div>

            {/* Action buttons (match reference: Download Template + Bulk Upload) */}
            {isAgent && (
              <div className="flex gap-2">
                <Button variant="outline" size="sm" className="flex items-center gap-1.5 h-9"
                  onClick={() => {
                    const csv = "PhoneNumber,DataSizeGB\n0241234567,1\n0551234567,2";
                    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
                    a.download = "bulk-order-template.csv"; a.click();
                  }}>
                  <Download className="h-3.5 w-3.5" /> Download Template
                </Button>
                <Button size="sm" className="flex items-center gap-1.5 h-9 bg-blue-600 hover:bg-blue-700 text-white"
                  onClick={() => navigate("/bulk-order")}>
                  <Upload className="h-3.5 w-3.5" /> Bulk Upload
                </Button>
              </div>
            )}
          </div>

          {/* ── Wallet balance card ── */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between mb-1">
                <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400">Wallet Balance</p>
                <button onClick={() => setBalanceVisible(v => !v)} className="text-neutral-400 hover:text-neutral-600">
                  {balanceVisible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                </button>
              </div>
              <p className="text-2xl font-black text-neutral-900">
                {loading ? "—" : balanceVisible ? formatMoney(balance) : "••••••"}
              </p>
              <Link to="/wallet" className="mt-2 inline-flex items-center gap-1 text-xs text-blue-600 font-semibold hover:text-blue-700">
                Top up <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
            <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400 mb-1">Total Orders</p>
              <p className="text-2xl font-black text-neutral-900">{loading ? "—" : recentOrders.length}</p>
              <Link to="/orders" className="mt-2 inline-flex items-center gap-1 text-xs text-blue-600 font-semibold hover:text-blue-700">
                View all <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
            <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400 mb-1">Role / Tier</p>
              <p className="text-lg font-black text-neutral-900 capitalize">{user?.role || "—"}</p>
              <p className="text-xs text-neutral-400 capitalize">{user?.tier || "regular"} tier</p>
            </div>
          </div>

          {/* ── Bulk order textarea (matches reference exactly) ── */}
          <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
            <p className="text-sm font-semibold text-neutral-700 mb-3">
              Place orders <span className="text-neutral-400 font-normal">(one entry per line: PhoneNumber DataSize)</span>
            </p>
            <textarea
              value={bulkText}
              onChange={e => setBulkText(e.target.value)}
              placeholder={"0244123456 1\n0245123456 2\n0246123456 5"}
              rows={5}
              className="w-full rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 font-mono text-sm text-neutral-700 placeholder:text-neutral-300 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent resize-none"
            />
            <div className="flex justify-end mt-3">
              <Button
                onClick={handleBulkProcess}
                disabled={!bulkText.trim() || processing}
                className="flex items-center gap-2 bg-neutral-800 hover:bg-neutral-700 text-white h-9 text-sm"
              >
                {processing ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Wifi className="h-3.5 w-3.5" />}
                Process Text Input
              </Button>
            </div>
          </div>

          {/* ── Data Topup network buttons (matches reference) ── */}
          <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
            <p className="text-base font-black text-neutral-900 mb-4">Data Topup</p>
            <div className="grid grid-cols-3 gap-3">
              {NETWORK_BUTTONS.map(n => (
                <Link key={n.label} to={n.href}
                  className={cn(
                    "flex items-center justify-center gap-2 rounded-xl py-5 text-base font-black transition-opacity hover:opacity-90",
                    n.cls
                  )}>
                  {n.icon}
                  {n.label}
                </Link>
              ))}
            </div>
          </div>

          {/* ── Recent orders ── */}
          <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <p className="text-base font-black text-neutral-900">Recent Orders</p>
              <Link to="/orders" className="text-xs text-blue-600 font-semibold hover:text-blue-700 flex items-center gap-1">
                View all <ArrowRight className="h-3 w-3" />
              </Link>
            </div>

            {loading ? (
              <div className="space-y-2">
                {[...Array(3)].map((_,i) => <div key={i} className="h-10 rounded-lg bg-neutral-100 animate-pulse" />)}
              </div>
            ) : recentOrders.length === 0 ? (
              <div className="py-8 text-center text-neutral-400">
                <ShoppingCart className="h-8 w-8 mx-auto mb-2 opacity-30" />
                <p className="text-sm">No orders yet. Place your first order above.</p>
                <Link to="/packages" className="mt-2 inline-flex items-center gap-1 text-sm text-blue-600 font-semibold hover:text-blue-700">
                  Browse packages <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-neutral-100 text-left text-xs uppercase tracking-wide text-neutral-400">
                      <th className="pb-2 font-medium">Recipient</th>
                      <th className="pb-2 font-medium">Package</th>
                      <th className="pb-2 font-medium text-right">Amount</th>
                      <th className="pb-2 font-medium">Status</th>
                      <th className="pb-2 font-medium">Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentOrders.map((o: any) => (
                      <tr key={o.id} className="border-b border-neutral-50 hover:bg-neutral-50 cursor-pointer"
                        onClick={() => navigate(`/orders/${o.id}`)}>
                        <td className="py-2.5 font-mono text-xs">{o.phone_number || o.phoneNumber}</td>
                        <td className="py-2.5 text-neutral-600">{o.package_name || o.packageName} · {o.package_size || o.packageSize}</td>
                        <td className="py-2.5 text-right font-semibold">{formatMoney(o.amount)}</td>
                        <td className="py-2.5"><OrderStatusPill status={o.status} /></td>
                        <td className="py-2.5 text-neutral-400 text-xs whitespace-nowrap">{formatDate(o.created_at || o.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

        </div>
      </div>
    </Layout>
  );
}
