/**
 * Agent Storefront Management — JEHUCAL E-Business Centre
 *
 * Agents configure their storefront and see their referral stats.
 * Route: /storefront
 */

import { useState, useEffect, useCallback } from "react";
import Layout from "@/components/Layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "react-toastify";
import { formatMoney } from "@/lib/format";
import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";
import { getSignedInUser } from "@/utils/session";
import {
  Copy, ExternalLink, QrCode, Users, TrendingUp,
  RefreshCw, CheckCircle, Palette, Globe, Pencil,
  ShoppingCart, DollarSign,
} from "lucide-react";

const SITE_BASE = typeof window !== "undefined" ? window.location.origin : "";

function copyText(text: string, label: string) {
  navigator.clipboard.writeText(text).then(() => toast.success(`${label} copied`)).catch(() => toast.error("Copy failed"));
}

function StatCard({ label, value, sub, icon: Icon, color = "amber" }: { label: string; value: string; sub?: string; icon: any; color?: string }) {
  const colors: Record<string, string> = {
    amber:   "bg-amber-100 text-amber-700",
    emerald: "bg-emerald-100 text-emerald-700",
    blue:    "bg-blue-100 text-blue-700",
    purple:  "bg-purple-100 text-purple-700",
  };
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500 mb-1">{label}</p>
          <p className="text-2xl font-black text-neutral-900 truncate">{value}</p>
          {sub && <p className="text-xs text-neutral-400 mt-0.5">{sub}</p>}
        </div>
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${colors[color]}`}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}

export default function AgentStorefront() {
  const user = getSignedInUser();

  // Config
  const [config, setConfig] = useState<any>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ displayName: "", tagline: "", accentColor: "#f59e0b", welcomeMessage: "", showWhatsapp: false });
  const [saving, setSaving] = useState(false);

  // Stats
  const [stats, setStats] = useState<any>(null);
  const [statsLoading, setStatsLoading] = useState(true);

  // Referrals
  const [referrals, setReferrals] = useState<any>(null);
  const [referralsLoading, setReferralsLoading] = useState(true);

  const authFetch = useCallback(async (url: string, opts: RequestInit = {}) =>
    fetchWithSilentTokenRefresh(url, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers || {}) } })
  , []);

  const loadConfig = useCallback(async () => {
    setConfigLoading(true);
    try {
      const r = await authFetch(getApiUrl("/storefront/my/config"));
      const j = await r.json();
      if (j.success) {
        setConfig(j.data);
        setForm({
          displayName: j.data.displayName || "",
          tagline: j.data.tagline || "",
          accentColor: j.data.accentColor || "#f59e0b",
          welcomeMessage: j.data.welcomeMessage || "",
          showWhatsapp: j.data.showWhatsapp || false,
        });
      }
    } catch { toast.error("Could not load storefront config"); }
    finally { setConfigLoading(false); }
  }, [authFetch]);

  const loadStats = useCallback(async () => {
    setStatsLoading(true);
    try {
      const r = await authFetch(getApiUrl("/storefront/my/stats"));
      const j = await r.json();
      if (j.success) setStats(j.data);
    } catch { /* non-critical */ }
    finally { setStatsLoading(false); }
  }, [authFetch]);

  const loadReferrals = useCallback(async () => {
    setReferralsLoading(true);
    try {
      const r = await authFetch(getApiUrl("/storefront/my/referrals"));
      const j = await r.json();
      if (j.success) setReferrals(j.data);
    } catch { /* non-critical */ }
    finally { setReferralsLoading(false); }
  }, [authFetch]);

  useEffect(() => {
    loadConfig();
    loadStats();
    loadReferrals();
  }, []);

  const handleSave = async () => {
    setSaving(true);
    try {
      const r = await authFetch(getApiUrl("/storefront/my/config"), {
        method: "PUT",
        body: JSON.stringify(form),
      });
      const j = await r.json();
      if (j.success) {
        toast.success("Storefront updated");
        setEditing(false);
        loadConfig();
      } else {
        toast.error(j.error || "Failed to save");
      }
    } catch { toast.error("Save failed"); }
    finally { setSaving(false); }
  };

  const storefrontUrl = config?.username ? `${SITE_BASE}/buy/${config.username}` : null;
  const referralUrl   = config?.referralCode ? `${SITE_BASE}/signup?ref=${config.referralCode}` : null;

  return (
    <Layout user={user}>
      <div className="min-h-screen bg-neutral-50 pb-20">
        <div className="container mx-auto px-4 py-6 max-w-3xl space-y-6">

          {/* Header */}
          <div>
            <h1 className="text-2xl font-black text-neutral-900">My Storefront</h1>
            <p className="text-sm text-neutral-500 mt-1">
              Share your storefront link — customers order and pay directly, no account needed.
            </p>
          </div>

          {/* Sales stats */}
          {statsLoading ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[...Array(4)].map((_,i) => <div key={i} className="h-20 rounded-xl bg-neutral-100 animate-pulse" />)}
            </div>
          ) : stats && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <StatCard label="Total sales"    value={String(stats.totalSales)}    sub={formatMoney(stats.totalRevenue)}   icon={ShoppingCart} color="amber" />
              <StatCard label="Today"          value={String(stats.todaySales)}    sub={formatMoney(stats.todayRevenue)}   icon={TrendingUp}   color="emerald" />
              <StatCard label="This month"     value={String(stats.monthSales)}    sub={formatMoney(stats.monthRevenue)}   icon={DollarSign}   color="blue" />
              <StatCard label="Agents referred" value={String(referrals?.totalReferred ?? 0)} sub={`${referrals?.activeReferred ?? 0} active`} icon={Users} color="purple" />
            </div>
          )}

          {/* Storefront link card */}
          <div className="rounded-xl border-2 border-amber-300 bg-white shadow-sm p-5">
            <div className="flex items-center gap-2 mb-4">
              <Globe className="h-5 w-5 text-amber-600" />
              <h2 className="text-base font-black text-neutral-900">Your storefront link</h2>
            </div>

            {configLoading ? (
              <div className="h-12 bg-neutral-100 rounded-lg animate-pulse" />
            ) : storefrontUrl ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2">
                  <span className="flex-1 text-sm font-mono text-neutral-700 truncate">{storefrontUrl}</span>
                  <button onClick={() => copyText(storefrontUrl, "Link")} className="shrink-0 text-amber-600 hover:text-amber-700">
                    <Copy className="h-4 w-4" />
                  </button>
                  <a href={storefrontUrl} target="_blank" rel="noopener noreferrer" className="shrink-0 text-amber-600 hover:text-amber-700">
                    <ExternalLink className="h-4 w-4" />
                  </a>
                </div>
                <p className="text-xs text-neutral-500">
                  Share this link with anyone — they can buy data without creating an account. You earn commission on every sale.
                </p>
              </div>
            ) : (
              <p className="text-sm text-neutral-500">Your storefront link will appear here once your account has a username set by an admin.</p>
            )}
          </div>

          {/* Referral link card */}
          <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
            <div className="flex items-center gap-2 mb-4">
              <Users className="h-5 w-5 text-purple-600" />
              <h2 className="text-base font-black text-neutral-900">Your referral link</h2>
            </div>

            {configLoading ? (
              <div className="h-12 bg-neutral-100 rounded-lg animate-pulse" />
            ) : referralUrl ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2">
                  <span className="flex-1 text-sm font-mono text-neutral-700 truncate">{referralUrl}</span>
                  <button onClick={() => copyText(referralUrl, "Referral link")} className="shrink-0 text-purple-600 hover:text-purple-700">
                    <Copy className="h-4 w-4" />
                  </button>
                </div>
                <div className="rounded-lg bg-purple-50 border border-purple-100 p-3 text-xs text-purple-800">
                  <strong>Earn GH₵30</strong> for every agent you refer who gets approved.
                  Share this link with people who want to become resellers.
                  {referrals && (
                    <span className="ml-1 font-semibold">
                      Total earned: {formatMoney(referrals.totalEarned)}
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-sm text-neutral-500">Your referral code is being assigned. Check back soon.</p>
            )}
          </div>

          {/* Storefront branding */}
          <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Palette className="h-5 w-5 text-neutral-500" />
                <h2 className="text-base font-black text-neutral-900">Storefront branding</h2>
              </div>
              {!editing && (
                <Button size="sm" variant="outline" onClick={() => setEditing(true)} className="flex items-center gap-1.5">
                  <Pencil className="h-3.5 w-3.5" /> Edit
                </Button>
              )}
            </div>

            {!editing ? (
              <div className="space-y-2 text-sm">
                <div className="flex gap-3">
                  <span className="w-28 text-neutral-400 shrink-0">Display name</span>
                  <span className="font-medium">{config?.displayName || "—"}</span>
                </div>
                <div className="flex gap-3">
                  <span className="w-28 text-neutral-400 shrink-0">Tagline</span>
                  <span>{config?.tagline || "—"}</span>
                </div>
                <div className="flex gap-3 items-center">
                  <span className="w-28 text-neutral-400 shrink-0">Accent colour</span>
                  <div className="flex items-center gap-2">
                    <div className="h-5 w-5 rounded-full border border-neutral-200" style={{ background: config?.accentColor || "#f59e0b" }} />
                    <span className="font-mono text-xs">{config?.accentColor || "#f59e0b"}</span>
                  </div>
                </div>
                <div className="flex gap-3">
                  <span className="w-28 text-neutral-400 shrink-0">Welcome message</span>
                  <span className="text-neutral-600">{config?.welcomeMessage || "—"}</span>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <Label className="text-xs mb-1 block">Display name</Label>
                  <Input value={form.displayName} onChange={e => setForm(f => ({ ...f, displayName: e.target.value }))}
                    placeholder="e.g. Kwame Data Hub" className="h-9 text-sm" maxLength={80} />
                </div>
                <div>
                  <Label className="text-xs mb-1 block">Tagline</Label>
                  <Input value={form.tagline} onChange={e => setForm(f => ({ ...f, tagline: e.target.value }))}
                    placeholder="e.g. Fast data bundles, always available" className="h-9 text-sm" maxLength={120} />
                </div>
                <div>
                  <Label className="text-xs mb-1 block">Accent colour (hex)</Label>
                  <div className="flex items-center gap-2">
                    <input type="color" value={form.accentColor}
                      onChange={e => setForm(f => ({ ...f, accentColor: e.target.value }))}
                      className="h-9 w-9 rounded border border-neutral-200 cursor-pointer p-0.5" />
                    <Input value={form.accentColor} onChange={e => setForm(f => ({ ...f, accentColor: e.target.value }))}
                      placeholder="#f59e0b" className="h-9 text-sm w-32 font-mono" />
                  </div>
                </div>
                <div>
                  <Label className="text-xs mb-1 block">Welcome message (shown on your storefront)</Label>
                  <textarea value={form.welcomeMessage} onChange={e => setForm(f => ({ ...f, welcomeMessage: e.target.value }))}
                    placeholder="e.g. Welcome! I offer the best data deals in town. Order any time."
                    className="w-full rounded-lg border border-neutral-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400 resize-none"
                    rows={3} maxLength={300} />
                </div>
                <div className="flex items-center gap-2">
                  <input type="checkbox" id="showWhatsapp" checked={form.showWhatsapp}
                    onChange={e => setForm(f => ({ ...f, showWhatsapp: e.target.checked }))}
                    className="rounded" />
                  <Label htmlFor="showWhatsapp" className="text-sm cursor-pointer">Show WhatsApp contact on storefront</Label>
                </div>
                <div className="flex gap-3">
                  <Button onClick={handleSave} disabled={saving}
                    className="flex-1 bg-amber-400 hover:bg-amber-300 text-neutral-900 font-bold">
                    {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <><CheckCircle className="h-4 w-4 mr-1.5" />Save changes</>}
                  </Button>
                  <Button variant="outline" className="flex-1" onClick={() => setEditing(false)}>Cancel</Button>
                </div>
              </div>
            )}
          </div>

          {/* Referrals list */}
          <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
            <div className="flex items-center gap-2 mb-4">
              <Users className="h-5 w-5 text-neutral-500" />
              <h2 className="text-base font-black text-neutral-900">People you referred</h2>
              {referrals && (
                <span className="ml-auto text-sm font-semibold text-purple-700">
                  Total earned: {formatMoney(referrals.totalEarned)}
                </span>
              )}
            </div>

            {referralsLoading ? (
              <div className="h-16 bg-neutral-100 rounded animate-pulse" />
            ) : referrals?.referred.length === 0 ? (
              <div className="text-center py-6">
                <p className="text-neutral-500 text-sm">No referrals yet.</p>
                <p className="text-xs text-neutral-400 mt-1">Share your referral link to earn GH₵30 per approved agent.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-neutral-100 text-left text-xs uppercase tracking-wide text-neutral-500">
                      <th className="pb-2 font-medium">Name</th>
                      <th className="pb-2 font-medium">Phone</th>
                      <th className="pb-2 font-medium">Username</th>
                      <th className="pb-2 font-medium">Status</th>
                      <th className="pb-2 font-medium">Joined</th>
                    </tr>
                  </thead>
                  <tbody>
                    {referrals.referred.map((r: any) => (
                      <tr key={r.id} className="border-b border-neutral-50">
                        <td className="py-2 font-medium">{r.name}</td>
                        <td className="py-2 text-neutral-500">{r.phone}</td>
                        <td className="py-2 text-neutral-500">{r.username || "—"}</td>
                        <td className="py-2">
                          <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${r.isActive ? "bg-emerald-100 text-emerald-700" : "bg-yellow-100 text-yellow-700"}`}>
                            {r.isActive ? "Active" : "Pending approval"}
                          </span>
                        </td>
                        <td className="py-2 text-xs text-neutral-400 whitespace-nowrap">
                          {new Date(r.joinedAt).toLocaleDateString("en-GB", { day:"2-digit", month:"short", year:"numeric" })}
                        </td>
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
