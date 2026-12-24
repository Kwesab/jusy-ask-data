/**
 * Agent Dashboard — Just Ask Data
 * Shows full financial summary:
 *   Total deposited, balance left, total spent, total sales,
 *   overdraft, storefront commissions, referral commissions
 * Commission withdrawal to MoMo
 */
import { useState, useEffect, useCallback } from "react";
import { Link, useNavigate } from "react-router-dom";
import Layout from "@/components/Layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";
import { formatMoney, formatDate } from "@/lib/format";
import { toast } from "react-toastify";
import {
  Eye, EyeOff, RefreshCw, ArrowRight, ShoppingCart,
  Wallet, TrendingUp, Download, Upload, Users,
  DollarSign, Wifi, Smartphone, ShoppingBag,
  CheckCircle, Clock, AlertCircle, Send,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { OrderStatusPill } from "@/components/app/StatusPill";

const authHdr = () => ({
  "Content-Type": "application/json",
  Authorization: `Bearer ${localStorage.getItem("token") || ""}`,
});

// ── Big stat card ─────────────────────────────────────────────────────────────
function StatCard({
  label, value, sub, icon: Icon, color = "blue", onClick,
}: {
  label: string; value: string; sub?: string;
  icon: any; color?: string; onClick?: () => void;
}) {
  const colors: Record<string, string> = {
    blue:   "bg-blue-100 text-blue-700",
    green:  "bg-emerald-100 text-emerald-700",
    amber:  "bg-amber-100 text-amber-700",
    purple: "bg-purple-100 text-purple-700",
    red:    "bg-red-100 text-red-700",
    navy:   "bg-[#0f1f3d]/10 text-[#0f1f3d]",
  };
  return (
    <div
      onClick={onClick}
      className={cn(
        "rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm transition-all",
        onClick && "cursor-pointer hover:-translate-y-0.5 hover:shadow-md"
      )}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400 mb-1">{label}</p>
          <p className="text-xl font-black text-neutral-900 truncate">{value}</p>
          {sub && <p className="text-xs text-neutral-400 mt-0.5">{sub}</p>}
        </div>
        <div className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl", colors[color])}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}

// ── Network buttons ───────────────────────────────────────────────────────────
const NETWORK_BUTTONS = [
  { label: "MTN",        href: "/packages?network=mtn",        cls: "bg-amber-400 text-neutral-900" },
  { label: "AIRTELTIGO", href: "/packages?network=airteltigo", cls: "bg-blue-600 text-white" },
  { label: "TELECEL",    href: "/packages?network=telecel",     cls: "bg-red-600 text-white" },
];

export default function Dashboard() {
  const navigate = useNavigate();
  const [user, setUser]               = useState<any>(null);
  const [balanceVisible, setBalanceVisible] = useState(true);
  const [loading, setLoading]         = useState(true);
  const [recentOrders, setRecentOrders] = useState<any[]>([]);
  const [bulkText, setBulkText]       = useState("");

  // Financial summary
  const [stats, setStats] = useState({
    walletBalance:        0,
    commissionBalance:    0,
    overdraftLimit:       0,
    totalDeposited:       0,
    totalSpent:           0,
    totalSales:           0,
    storefrontCommissions:0,
    referralCommissions:  0,
    pendingOrdersCount:   0,
  });

  // Commission withdrawal
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [withdrawNetwork, setWithdrawNetwork] = useState("mtn");
  const [withdrawPhone, setWithdrawPhone] = useState("");
  const [withdrawing, setWithdrawing] = useState(false);
  const [pendingWithdrawals, setPendingWithdrawals] = useState<any[]>([]);

  const authFetch = useCallback(async (url: string, opts: RequestInit = {}) =>
    fetchWithSilentTokenRefresh(url, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers || {}) } })
  , []);

  useEffect(() => {
    const raw = localStorage.getItem("user");
    if (raw) try { setUser(JSON.parse(raw)); } catch { /* ignore */ }
    loadAll();
  }, []);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [userRes, ordRes, txRes, withdrawRes] = await Promise.all([
        authFetch(getApiUrl("/auth/verify")),
        authFetch(getApiUrl("/data-orders/user/me?limit=5")),
        authFetch(getApiUrl("/wallet/transactions?limit=200")),
        authFetch(getApiUrl("/withdrawals/my?limit=5")),
      ]);

      // User + balances
      const userJson = await userRes.json().catch(() => ({}));
      if (userJson.success && userJson.user) {
        const u = userJson.user;
        setUser(u);
        localStorage.setItem("user", JSON.stringify(u));

        // Calculate financial stats from transactions
        const txJson = await txRes.json().catch(() => ({}));
        const txs: any[] = txJson.success ? (txJson.data?.transactions ?? txJson.data ?? []) : [];

        const totalDeposited = txs
          .filter((t: any) => t.type === "credit" && !t.description?.toLowerCase().includes("commission") && !t.description?.toLowerCase().includes("refund"))
          .reduce((s: number, t: any) => s + Number(t.amount), 0);

        const totalSpent = txs
          .filter((t: any) => t.type === "debit")
          .reduce((s: number, t: any) => s + Number(t.amount), 0);

        const storefrontCommissions = txs
          .filter((t: any) => t.type === "credit" && (t.metadata?.kind === "qr_sale" || t.description?.toLowerCase().includes("storefront") || t.description?.toLowerCase().includes("qr")))
          .reduce((s: number, t: any) => s + Number(t.amount), 0);

        const referralCommissions = txs
          .filter((t: any) => t.type === "credit" && (t.metadata?.kind === "referral_fee" || t.description?.toLowerCase().includes("referral")))
          .reduce((s: number, t: any) => s + Number(t.amount), 0);

        setStats({
          walletBalance:        Number(u.walletBalance ?? 0),
          commissionBalance:    Number(u.commissionBalance ?? 0),
          overdraftLimit:       Number(u.overdraftLimit ?? 0),
          totalDeposited,
          totalSpent,
          totalSales:           totalSpent, // spent = sales for agents
          storefrontCommissions,
          referralCommissions,
          pendingOrdersCount:   0,
        });
      }

      // Recent orders
      const ordJson = await ordRes.json().catch(() => ({}));
      if (ordJson.success) setRecentOrders((ordJson.data?.orders ?? ordJson.data ?? []).slice(0, 5));

      // Pending withdrawals
      const wdJson = await withdrawRes.json().catch(() => ({}));
      if (wdJson.success) setPendingWithdrawals((wdJson.data ?? []).filter((w: any) => w.status === "pending" || w.status === "processing"));

    } catch (e) { /* silent */ }
    finally { setLoading(false); }
  };

  const handleBulkProcess = () => {
    if (!bulkText.trim()) { toast.error("Paste some orders first"); return; }
    navigate("/bulk-order", { state: { prefill: bulkText } });
  };

  const handleWithdraw = async () => {
    const amount = parseFloat(withdrawAmount);
    if (!amount || amount < 1) { toast.error("Enter a valid amount"); return; }
    if (!withdrawPhone.trim()) { toast.error("Enter your MoMo number"); return; }
    if (amount > stats.commissionBalance) {
      toast.error(`You only have ${formatMoney(stats.commissionBalance)} in commissions`);
      return;
    }
    setWithdrawing(true);
    try {
      const r = await authFetch(getApiUrl("/withdrawals/request"), {
        method: "POST",
        body: JSON.stringify({
          amount,
          network: withdrawNetwork,
          phoneNumber: withdrawPhone.trim(),
          note: "Commission withdrawal request",
        }),
      });
      const j = await r.json();
      if (j.success) {
        toast.success("Withdrawal request submitted — admin will approve and send");
        setShowWithdraw(false);
        setWithdrawAmount("");
        setWithdrawPhone("");
        loadAll();
      } else {
        toast.error(j.error || "Failed to submit request");
      }
    } catch { toast.error("Request failed"); }
    finally { setWithdrawing(false); }
  };

  const isAgent   = user?.role === "agent" || user?.role === "sub-agent";
  const firstName = user?.firstName || user?.first_name || "Agent";
  const lastName  = user?.lastName  || user?.last_name  || "";
  const agentCode = user?.username ? user.username.toUpperCase() : (user?.referral_code || "—");
  const pricingTier = user?.pricingTier || user?.pricing_tier || "Base";
  const totalCommissions = stats.storefrontCommissions + stats.referralCommissions + stats.commissionBalance;

  return (
    <Layout user={user}>
      <div className="min-h-screen bg-neutral-50">
        <div className="container mx-auto px-4 py-5 max-w-5xl space-y-5">

          {/* ── Header ── */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <h1 className="text-2xl font-black text-neutral-900">Dashboard</h1>
              <p className="text-sm text-neutral-500 mt-0.5">Welcome back, {firstName} {lastName}</p>
              {isAgent && (
                <p className="text-xs text-neutral-600 mt-0.5">
                  Agent Code: <span className="font-black tracking-wide text-neutral-900">{agentCode}</span>
                  <span className="ml-2 text-neutral-400">· Pricing: {pricingTier}</span>
                </p>
              )}
            </div>
            {isAgent && (
              <div className="flex gap-2">
                <Button variant="outline" size="sm" className="flex items-center gap-1.5 h-9"
                  onClick={() => {
                    const csv = "PhoneNumber,DataSizeGB\n0241234567,1\n0551234567,2";
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
                    a.download = "bulk-order-template.csv"; a.click();
                  }}>
                  <Download className="h-3.5 w-3.5" /> Template
                </Button>
                <Button size="sm" onClick={() => navigate("/bulk-order")}
                  className="flex items-center gap-1.5 h-9 bg-blue-600 hover:bg-blue-700 text-white">
                  <Upload className="h-3.5 w-3.5" /> Bulk Order
                </Button>
              </div>
            )}
          </div>

          {/* ── Full financial stats ── */}
          {loading ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[...Array(8)].map((_, i) => <div key={i} className="h-20 rounded-2xl bg-neutral-100 animate-pulse" />)}
            </div>
          ) : (
            <>
              {/* Row 1: Core wallet */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="col-span-2 md:col-span-1 rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between mb-1">
                    <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400">Wallet Balance</p>
                    <button onClick={() => setBalanceVisible(v => !v)} className="text-neutral-400 hover:text-neutral-600">
                      {balanceVisible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                  <p className="text-2xl font-black text-neutral-900">
                    {balanceVisible ? formatMoney(stats.walletBalance) : "••••"}
                  </p>
                  <Link to="/wallet" className="mt-1 inline-flex items-center gap-1 text-xs text-blue-600 font-semibold">
                    Top up <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>

                <StatCard label="Total Deposited"  value={formatMoney(stats.totalDeposited)}  icon={Wallet}      color="green" />
                <StatCard label="Total Spent"      value={formatMoney(stats.totalSpent)}      icon={ShoppingCart} color="amber" />
                <StatCard label="Balance Left"     value={formatMoney(Math.max(0, stats.walletBalance))}
                  sub={stats.overdraftLimit > 0 ? `+ GH₵${stats.overdraftLimit} overdraft` : undefined}
                  icon={DollarSign} color="blue" />
              </div>

              {/* Row 2: Sales & commissions */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <StatCard label="Total Sales"      value={formatMoney(stats.totalSales)}
                  sub="All completed orders"       icon={TrendingUp}  color="navy" />
                <StatCard label="Overdraft Limit"  value={formatMoney(stats.overdraftLimit)}
                  sub="Available credit"           icon={AlertCircle} color="red" />

                {/* Commission card — tappable to withdraw */}
                <div
                  className="col-span-2 rounded-2xl border-2 border-purple-200 bg-white p-4 shadow-sm cursor-pointer hover:-translate-y-0.5 hover:shadow-md transition-all"
                  onClick={() => setShowWithdraw(true)}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400 mb-1">Total Commissions</p>
                      <p className="text-2xl font-black text-purple-700">{formatMoney(stats.commissionBalance)}</p>
                      <div className="flex gap-3 mt-1">
                        <span className="text-xs text-neutral-400">Storefront: <strong>{formatMoney(stats.storefrontCommissions)}</strong></span>
                        <span className="text-xs text-neutral-400">Referrals: <strong>{formatMoney(stats.referralCommissions)}</strong></span>
                      </div>
                    </div>
                    <div className="flex flex-col items-center gap-1">
                      <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-purple-100">
                        <Users className="h-5 w-5 text-purple-700" />
                      </div>
                      <span className="text-[10px] font-bold text-purple-600">Withdraw →</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Pending withdrawal badge */}
              {pendingWithdrawals.length > 0 && (
                <div className="flex items-center gap-2 rounded-xl bg-amber-50 border border-amber-200 px-4 py-2.5">
                  <Clock className="h-4 w-4 text-amber-600 shrink-0" />
                  <p className="text-sm text-amber-800 font-medium">
                    {pendingWithdrawals.length} commission withdrawal{pendingWithdrawals.length > 1 ? "s" : ""} pending admin approval
                    {pendingWithdrawals[0] ? ` — ${formatMoney(pendingWithdrawals[0].amount)}` : ""}
                  </p>
                </div>
              )}
            </>
          )}

          {/* ── Bulk order textarea ── */}
          <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
            <p className="text-sm font-semibold text-neutral-700 mb-3">
              Place orders <span className="text-neutral-400 font-normal">(one per line: PhoneNumber DataSize)</span>
            </p>
            <textarea
              value={bulkText}
              onChange={e => setBulkText(e.target.value)}
              placeholder={"0244123456 1\n0245123456 2\n0246123456 5"}
              rows={4}
              className="w-full rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 font-mono text-sm text-neutral-700 placeholder:text-neutral-300 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
            />
            <div className="flex justify-end mt-3">
              <Button onClick={handleBulkProcess} disabled={!bulkText.trim()}
                className="flex items-center gap-2 bg-neutral-800 hover:bg-neutral-700 text-white h-9 text-sm">
                <Wifi className="h-3.5 w-3.5" /> Process Text Input
              </Button>
            </div>
          </div>

          {/* ── Network buttons ── */}
          <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
            <p className="text-base font-black text-neutral-900 mb-4">Data Topup</p>
            <div className="grid grid-cols-3 gap-3">
              {NETWORK_BUTTONS.map(n => (
                <Link key={n.label} to={n.href}
                  className={cn("flex items-center justify-center gap-2 rounded-xl py-5 text-base font-black transition-opacity hover:opacity-90", n.cls)}>
                  <Smartphone className="h-5 w-5" /> {n.label}
                </Link>
              ))}
            </div>
          </div>

          {/* ── Recent orders ── */}
          <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <p className="text-base font-black text-neutral-900">Recent Orders</p>
              <Link to="/orders" className="text-xs text-blue-600 font-semibold flex items-center gap-1">
                View all <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
            {loading ? (
              <div className="space-y-2">{[...Array(3)].map((_,i) => <div key={i} className="h-10 rounded-lg bg-neutral-100 animate-pulse" />)}</div>
            ) : recentOrders.length === 0 ? (
              <div className="py-8 text-center text-neutral-400">
                <ShoppingCart className="h-8 w-8 mx-auto mb-2 opacity-30" />
                <p className="text-sm">No orders yet.</p>
                <Link to="/packages" className="mt-2 inline-flex items-center gap-1 text-sm text-blue-600 font-semibold">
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

      {/* ── Commission withdrawal modal ── */}
      {showWithdraw && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl p-6 space-y-4">
            <div>
              <h2 className="text-lg font-black text-neutral-900">Withdraw Commission</h2>
              <p className="text-sm text-neutral-500 mt-1">
                Available: <strong className="text-purple-700">{formatMoney(stats.commissionBalance)}</strong>
              </p>
            </div>

            <div>
              <Label className="text-xs mb-1 block">Amount (GH₵)</Label>
              <Input type="number" value={withdrawAmount}
                onChange={e => setWithdrawAmount(e.target.value)}
                placeholder={`Max ${formatMoney(stats.commissionBalance)}`}
                className="h-10 text-sm" min="1" step="0.01" />
            </div>

            <div>
              <Label className="text-xs mb-1 block">MoMo Network</Label>
              <div className="grid grid-cols-3 gap-2">
                {[["mtn","MTN"],["telecel","Telecel"],["at","AT Money"]] .map(([val, label]) => (
                  <button key={val} onClick={() => setWithdrawNetwork(val)}
                    className={cn("rounded-lg border-2 py-2 text-xs font-bold transition-all",
                      withdrawNetwork === val ? "border-purple-500 bg-purple-50 text-purple-700" : "border-neutral-200 text-neutral-600 hover:border-purple-200")}>
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <Label className="text-xs mb-1 block">MoMo Phone Number</Label>
              <Input value={withdrawPhone}
                onChange={e => setWithdrawPhone(e.target.value)}
                placeholder="e.g. 0241234567"
                className="h-10 text-sm font-mono" />
              <p className="text-xs text-neutral-400 mt-1">The admin will send your commission to this number after approval.</p>
            </div>

            <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">
              ⏳ After submitting, the admin will review and approve. You'll receive the money on your MoMo once approved.
            </div>

            <div className="flex gap-3">
              <Button onClick={handleWithdraw} disabled={withdrawing || !withdrawAmount || !withdrawPhone}
                className="flex-1 bg-purple-700 hover:bg-purple-800 text-white font-bold">
                {withdrawing ? <><RefreshCw className="h-4 w-4 animate-spin mr-1" /> Submitting…</> : <><Send className="h-4 w-4 mr-1" /> Submit Request</>}
              </Button>
              <Button variant="outline" className="flex-1" onClick={() => setShowWithdraw(false)}>Cancel</Button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
