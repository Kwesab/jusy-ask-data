import { useState, useEffect } from "react";
import { formatMoney } from "@/lib/format";
import { notify } from "@/components/app/notify";
import { useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import AdminLayout from "@/components/AdminLayout";
import ProviderKeysCard from "@/components/app/ProviderKeysCard";

/** Saved by the Pricing tab, one at a time. Never sent with the page Save. */
import { getApiUrl } from "@/utils/api-config";
import { toast } from "react-toastify";
import {
  DollarSign,
  Shield,
  Globe,
  Save,
  RefreshCw,
  CheckCircle,
  AlertTriangle,
  Zap,
  WifiOff,
  Activity,
  Wrench,
  Power,
  PowerOff,
  Loader2,
  Wallet,
} from "lucide-react";

interface SystemConfig {
  // Platform Settings
  siteName: string;
  companyName: string;
  adminPhone: string;
  adminEmail: string;
  adminMoMoNumber: string;
  adminMoMoName: string;

  // Sunday Pricing
  sundayPricingEnabled: boolean;
  sundayDiscountPercentage: number;
  sundayStartTime: string;
  sundayEndTime: string;


  // Order Processing
  defaultDeliveryTime: number;
  orderCooldownPeriod: number;
  autoCompletionEnabled: boolean;

  // SMS Configuration
  smsApiKey: string;
  smsSenderId: string;
  smsEnabled: boolean;
  smsBalance: number;

  // Tier Configuration
  tierUpgradeThresholds: {
    vip: number;
    premium: number;
    diamond: number;
  };

  // Security Settings
  maxLoginAttempts: number;
  sessionTimeout: number;
  passwordMinLength: number;

  // Database Settings
  autoBackupEnabled: boolean;
  backupFrequency: string;
  lastBackup: string;

  // Notification Settings
  emailNotifications: boolean;
  smsNotifications: boolean;
  adminAlerts: boolean;

  // Data Provider
  mtnProvider: "bisdel-gh" | "databosshub";
}

export default function AdminSystemConfig() {
  const [user, setUser] = useState<any>(null);
  const [config, setConfig] = useState<SystemConfig>({
    siteName: "JEHUCAL E-Business Centre",
    companyName: "JEHUCAL E-Business Centre",
    adminPhone: "0200000000",
    adminEmail: "admin@justaskdata.com",
    adminMoMoNumber: "0200000000",
    adminMoMoName: "JEHUCAL E-Business Centre",
    sundayPricingEnabled: true,
    sundayDiscountPercentage: 15,
    sundayStartTime: "00:00",
    sundayEndTime: "23:59",
    defaultDeliveryTime: 60,
    orderCooldownPeriod: 5,
    autoCompletionEnabled: true,
    smsApiKey: "",
    smsSenderId: "BILLIONTECH",
    smsEnabled: false,
    smsBalance: 0,
    tierUpgradeThresholds: {
      vip: 100,
      premium: 500,
      diamond: 2000,
    },
    maxLoginAttempts: 5,
    sessionTimeout: 24,
    passwordMinLength: 6,
    autoBackupEnabled: true,
    backupFrequency: "daily",
    lastBackup: new Date().toISOString(),
    emailNotifications: true,
    smsNotifications: true,
    adminAlerts: true,
    mtnProvider: "bisdel-gh",
  });

  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [activeTab, setActiveTab] = useState("platform");


  // ── Maintenance Mode (Site Kill Switch) ──
  const [maint, setMaint] = useState<{ enabled: boolean; message: string }>({ enabled: false, message: "" });
  const [maintMessage, setMaintMessage] = useState("");
  const [maintLoading, setMaintLoading] = useState(true);
  const [maintSaving, setMaintSaving] = useState(false);
  const [maintConfirmOpen, setMaintConfirmOpen] = useState(false);
  const [maintReason, setMaintReason] = useState("");

  const [searchParams] = useSearchParams();

  useEffect(() => {
    const userData = localStorage.getItem("user");
    if (userData) {
      setUser(JSON.parse(userData));
    }
    // Honour ?tab= URL param (e.g. from sidebar "Data Providers" link)
    const tabParam = searchParams.get("tab");
    if (tabParam) {
      setActiveTab(tabParam);
      if (tabParam === "providers") {
        // Eagerly load balances when arriving directly on the Providers tab
        setTimeout(() => loadProviderBalances(), 300);
      }
    }
    loadSystemConfig();
    loadMaintenance();
  }, []);

  const loadSystemConfig = async () => {
    setIsLoading(true);
    try {
      console.log("🔄 Loading system configuration...");

      const response = await fetch(getApiUrl("/system/config"), {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      });

      console.log("📡 System config API response status:", response.status);

      if (response.ok) {
        // Check if response is JSON
        const contentType = response.headers.get("content-type");
        if (contentType && contentType.includes("application/json")) {
          const data = await response.json();
          if (data.success) {
            // Secret hygiene: the server never returns the SMS key value
            // (only smsApiKeySet). Never populate the field from responses or
            // stale caches — an empty field means "keep existing" on save.
            const { smsApiKey: _ignored, ...safeData } = data.data || {};
            try {
              const scrubbed = { ...(JSON.parse(localStorage.getItem("systemConfig") || "{}")) };
              delete (scrubbed as any).smsApiKey;
              localStorage.setItem("systemConfig", JSON.stringify(scrubbed));
            } catch {}
            setConfig({ ...config, ...safeData, smsApiKey: "" });
            console.log("✅ System config loaded from API");
            return;
          }
        }
      }

      notify.error("Couldn't load the live settings. Refresh to try again. Don't save until they load.");
    } catch {
      notify.error("Couldn't load the live settings. Refresh to try again. Don't save until they load.");
    } finally {
      setIsLoading(false);
    }
  };

  // ── Maintenance mode controls ──
  const loadMaintenance = async () => {
    try {
      const res = await fetch(getApiUrl("/system/status"), { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (json?.success) {
        setMaint({ enabled: !!json.data?.maintenance, message: json.data?.message || "" });
        setMaintMessage(json.data?.message || "");
      }
    } catch {
      // Status endpoint unavailable — keep last known state
    } finally {
      setMaintLoading(false);
    }
  };

  const toggleMaintenance = async (enabled: boolean) => {
    setMaintSaving(true);
    try {
      const res = await fetch(getApiUrl("/admin/maintenance-mode"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({
          enabled,
          reason: maintReason.trim(),
          ...(enabled && maintMessage.trim() ? { message: maintMessage.trim() } : {}),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error(json?.error || `HTTP ${res.status}`);
      setMaint({ enabled: !!json.data?.maintenance, message: json.data?.message || "" });
      setMaintConfirmOpen(false);
      setMaintReason("");
      toast.success(enabled ? "Site is now in maintenance mode" : "Site is back online");
    } catch (e: any) {
      toast.error(e.message || "Failed to update maintenance mode");
    } finally {
      setMaintSaving(false);
    }
  };

  const saveMaintenanceMessage = async () => {
    setMaintSaving(true);
    try {
      const res = await fetch(getApiUrl("/admin/maintenance-mode"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({
          enabled: maint.enabled,
          message: maintMessage.trim(),
          reason: `update maintenance message: ${maintMessage.trim().slice(0, 60)}`,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error(json?.error || `HTTP ${res.status}`);
      setMaint({ enabled: !!json.data?.maintenance, message: json.data?.message || maintMessage.trim() });
      toast.success("Maintenance message updated");
    } catch (e: any) {
      toast.error(e.message || "Failed to update message");
    } finally {
      setMaintSaving(false);
    }
  };

  const saveSystemConfig = async () => {
    setIsSaving(true);
    try {
      // The server is the source of truth — only report "saved" once it confirms.
      // An empty SMS key is omitted so the server keeps the existing one.
      // Prices are left out: the Pricing tab saves each one on its own, and
      // sending the copy loaded with this page could undo a newer price.
      const settings: Record<string, unknown> = { ...config };
      for (const key of PRICE_KEYS) delete settings[key];
      if (!config.smsApiKey) delete settings.smsApiKey;
      const response = await fetch(getApiUrl("/system/config"), {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify(settings),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) {
        notify.error(data?.error, "Settings were not saved. Please try again.");
        return;
      }
      // Header/brand details are read from this cache on other admin screens.
      const platformSettings = JSON.parse(localStorage.getItem("platformSettings") || "{}");
      Object.assign(platformSettings, {
        adminMoMoNumber: config.adminMoMoNumber,
        adminMoMoName: config.adminMoMoName,
        siteName: config.siteName,
        companyName: config.companyName,
        adminPhone: config.adminPhone,
      });
      localStorage.setItem("platformSettings", JSON.stringify(platformSettings));
      notify.success("Settings saved. Customers see the new values now.");
    } catch {
      notify.network();
    } finally {
      setIsSaving(false);
    }
  };



  const updateConfig = (updates: Partial<SystemConfig>) => {
    setConfig({ ...config, ...updates });
  };

  // ── Data Provider State ──────────────────────────────────────────────────────
  interface ProviderInfo {
    provider: string;
    name: string;
    balance: number | null;
    currency: string;
    status: "ok" | "error" | "loading" | "idle";
    error?: string;
    /** Shown instead of a balance. */
    note?: string;
    /** Something the admin should fix (e.g. a test key). */
    warning?: string;
  }

  const [providerBalances, setProviderBalances] = useState<ProviderInfo[]>([
    { provider: "afaportal", name: "AFA Portal", balance: null, currency: "GHS", status: "idle" },
    { provider: "databosshub", name: "DataBossHub", balance: null, currency: "GHS", status: "idle" },
  ]);
  // Main data provider: takes every order it can. The other one is the backup.
  const [mainProvider, setMainProvider] = useState<"afaportal" | "databosshub">("afaportal");
  const [switchingProvider, setSwitchingProvider] = useState(false);
  const [testingProvider, setTestingProvider] = useState<string | null>(null);

  const loadProviderBalances = async () => {
    setProviderBalances((prev) => prev.map((p) => ({ ...p, status: "loading" as const })));
    try {
      const response = await fetch(getApiUrl("/admin/provider-balances"), {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      if (response.ok) {
        const data = await response.json();
        if (data.success) {
          setProviderBalances(
            data.data.providers.map((p: any) => ({
              ...p,
              status: p.status === "ok" ? "ok" : "error",
            }))
          );
          if (data.data.mainDataProvider) setMainProvider(data.data.mainDataProvider);
          return;
        }
      }
    } catch {
      // silent
    }
    setProviderBalances((prev) =>
      prev.map((p) => ({ ...p, status: "error", error: "Could not reach server" }))
    );
  };

  const handleSwitchProvider = async (provider: "afaportal" | "databosshub") => {
    if (provider === mainProvider) return;
    setSwitchingProvider(true);
    try {
      const response = await fetch(getApiUrl("/admin/main-data-provider"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({ provider }),
      });
      const data = await response.json();
      if (data.success) {
        setMainProvider(provider);
        notify.success(data.message);
      } else {
        notify.error(`Switch failed: ${data.error}`);
      }
    } catch {
      notify.error("Failed to switch provider");
    } finally {
      setSwitchingProvider(false);
    }
  };

  const handleTestProvider = async (provider: string) => {
    setTestingProvider(provider);
    try {
      const response = await fetch(getApiUrl("/admin/test-provider"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({ provider }),
      });
      const data = await response.json();
      if (data.success) {
        notify.success(data.message);
        // Refresh balances after a successful test
        loadProviderBalances();
      } else {
        notify.error(`Test failed: ${data.error}`);
      }
    } catch {
      notify.error("Test failed");
    } finally {
      setTestingProvider(null);
    }
  };

  // Tier Management Functions



  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        {/* Hero Header */}
        <div className="border-b border-neutral-200 bg-white py-4">
          <div className="container mx-auto px-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-5 md:gap-0">
              <div>
                <div className="inline-block rounded-full bg-neutral-100 px-3 py-1 text-xs font-semibold text-neutral-600 mb-2">
                  System configuration
                </div>
                <h1 className="text-xl font-bold text-neutral-900">
                  Platform settings
                </h1>
                <p className="text-sm text-neutral-500 mt-1">
                  Business details, data providers and AFA pricing
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2 sm:gap-3 w-full md:w-auto">
                <Button
                  variant="outline"
                  onClick={loadSystemConfig}
                  disabled={isLoading}
                  className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 h-11 sm:h-10 w-full sm:w-auto"
                >
                  <RefreshCw
                    className={`w-4 h-4 mr-2 shrink-0 ${isLoading ? "animate-spin" : ""}`}
                  />
                  Reload
                </Button>
                <Button
                  onClick={saveSystemConfig}
                  disabled={isSaving}
                  className="bg-amber-400 text-neutral-900 hover:bg-amber-300 font-bold h-11 sm:h-10 w-full sm:w-auto"
                >
                  <Save
                    className={`w-4 h-4 mr-2 shrink-0 ${isSaving ? "animate-spin" : ""}`}
                  />
                  {isSaving ? "Saving..." : "Save All"}
                </Button>
              </div>
            </div>
          </div>
        </div>

        <div className="container mx-auto px-4 py-8">

          {/* ── Site Kill Switch (Maintenance Mode) ── */}
          <div
            className={`rounded-2xl border-2 p-5 md:p-6 mb-8 ${
              maint.enabled ? "border-red-300 bg-red-50" : "border-emerald-200 bg-emerald-50"
            }`}
          >
            <div className="flex flex-col lg:flex-row lg:items-center gap-5">
              <div className="flex items-start gap-4 flex-1 min-w-0">
                <div
                  className={`w-14 h-14 shrink-0 rounded-2xl flex items-center justify-center ${
                    maint.enabled ? "bg-red-100 text-red-600" : "bg-emerald-100 text-emerald-600"
                  }`}
                >
                  {maint.enabled ? <Wrench className="w-7 h-7" /> : <Shield className="w-7 h-7" />}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <h2 className="font-extrabold text-lg text-neutral-900">Site kill switch</h2>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-wide text-white ${
                        maint.enabled ? "bg-red-600" : "bg-emerald-600"
                      }`}
                    >
                      {maintLoading ? "CHECKING…" : maint.enabled ? "MAINTENANCE MODE ACTIVE" : "SITE LIVE"}
                    </span>
                  </div>
                  <p className="text-sm text-neutral-600">
                    Blocks all customer-facing APIs (orders, purchases, wallets, signups). Admins keep full access.
                  </p>
                </div>
              </div>
              <Button
                onClick={() => setMaintConfirmOpen(true)}
                disabled={maintLoading || maintSaving}
                className={`h-16 px-8 text-base md:text-lg font-extrabold rounded-xl w-full lg:w-auto shrink-0 text-white shadow-lg ${
                  maint.enabled
                    ? "bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-600 hover:to-green-700"
                    : "bg-gradient-to-r from-red-500 to-rose-600 hover:from-red-600 hover:to-rose-700"
                }`}
              >
                {maintSaving ? (
                  <>
                    <Loader2 className="w-5 h-5 mr-2 animate-spin" /> Working…
                  </>
                ) : maint.enabled ? (
                  <>
                    <Power className="w-6 h-6 mr-2" /> Turn site back on
                  </>
                ) : (
                  <>
                    <PowerOff className="w-6 h-6 mr-2" /> Turn off site
                  </>
                )}
              </Button>
            </div>

            {maint.enabled && (
              <div className="mt-5 pt-5 border-t border-red-200">
                <Label className="text-neutral-800 font-semibold mb-2 block">Message shown to visitors</Label>
                <Textarea
                  value={maintMessage}
                  onChange={(e) => setMaintMessage(e.target.value)}
                  placeholder="We are performing scheduled maintenance. Please check back shortly."
                  className="bg-white mb-3"
                  rows={2}
                  maxLength={500}
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={saveMaintenanceMessage}
                  disabled={maintSaving || !maintMessage.trim()}
                  className="bg-white"
                >
                  <Save className="w-4 h-4 mr-1.5" /> Update message
                </Button>
              </div>
            )}

            {/* Toggle confirmation */}
            <Dialog open={maintConfirmOpen} onOpenChange={setMaintConfirmOpen}>
              <DialogContent className="sm:max-w-md">
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2">
                    <AlertTriangle className={`w-5 h-5 ${maint.enabled ? "text-emerald-600" : "text-red-600"}`} />
                    {maint.enabled ? "Turn site back on?" : "Turn off the whole site?"}
                  </DialogTitle>
                </DialogHeader>
                <div className="space-y-4">
                  {!maint.enabled && (
                    <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-800">
                      <p className="font-semibold mb-1">While maintenance mode is active:</p>
                      <ul className="list-disc list-inside space-y-0.5">
                        <li>Customers cannot buy data, register AFA, or buy checkers</li>
                        <li>Wallet topups, orders and all public APIs return 503</li>
                        <li>Signups are blocked; Paystack webhooks pause and retry</li>
                        <li>Admins keep full access to this panel</li>
                      </ul>
                    </div>
                  )}
                  {maint.enabled && (
                    <p className="text-sm text-neutral-600">
                      Customers will immediately regain access to the site and all services.
                    </p>
                  )}
                  <div>
                    <Label className="font-semibold mb-1.5 block">Reason (recorded in the audit log, min 10 characters)</Label>
                    <Textarea
                      value={maintReason}
                      onChange={(e) => setMaintReason(e.target.value)}
                      placeholder={maint.enabled ? "e.g. Maintenance completed, migrations verified" : "e.g. Database migration and provider maintenance"}
                      rows={2}
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setMaintConfirmOpen(false)} disabled={maintSaving}>
                      Cancel
                    </Button>
                    <Button
                      onClick={() => toggleMaintenance(!maint.enabled)}
                      disabled={maintSaving || maintReason.trim().length < 10}
                      className={
                        maint.enabled
                          ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                          : "bg-red-600 hover:bg-red-700 text-white"
                      }
                    >
                      {maintSaving ? (
                        <>
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Applying…
                        </>
                      ) : maint.enabled ? (
                        "Yes, bring site online"
                      ) : (
                        "Yes, take site offline"
                      )}
                    </Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
          </div>


          {/* Configuration Tabs */}
          <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
            <TabsList className="bg-white border border-neutral-200 rounded-xl p-1.5 w-full overflow-x-auto">
              <TabsTrigger value="platform" className="data-[state=active]:bg-neutral-900 data-[state=active]:text-white text-xs sm:text-sm">
                <Globe className="w-3 h-3 sm:w-4 sm:h-4 mr-1.5" />
                Platform
              </TabsTrigger>
              <TabsTrigger
                value="providers"
                onClick={() => { if (providerBalances.every(p => p.status === 'idle')) loadProviderBalances(); }}
                className="data-[state=active]:bg-violet-600 data-[state=active]:text-white text-xs sm:text-sm"
              >
                <Zap className="w-3 h-3 sm:w-4 sm:h-4 mr-1.5" />
                Providers
              </TabsTrigger>
              <TabsTrigger value="pricing" className="data-[state=active]:bg-neutral-900 data-[state=active]:text-white text-xs sm:text-sm">
                <DollarSign className="w-3 h-3 sm:w-4 sm:h-4 mr-1.5" />
                Pricing
              </TabsTrigger>
            </TabsList>

            {/* Platform Settings */}
            <TabsContent value="platform" className="space-y-4 sm:space-y-6">
              <div className="bg-white rounded-xl border border-neutral-200/60 p-4 sm:p-6 shadow-sm">
                <div className="flex items-center gap-2 mb-4 sm:mb-6">
                  <Globe className="w-5 h-5 text-blue-600 shrink-0" />
                  <h2 className="text-lg sm:text-xl font-bold text-neutral-900 leading-tight">Platform information</h2>
                </div>
                
                <div className="space-y-5 sm:space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
                    <div className="space-y-2">
                      <Label htmlFor="siteName" className="text-sm font-semibold">Site name</Label>
                      <Input
                        id="siteName"
                        value={config.siteName}
                        onChange={(e) =>
                          updateConfig({ siteName: e.target.value })
                        }
                        className="border-neutral-300"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="companyName" className="text-sm font-semibold">Company name</Label>
                      <Input
                        id="companyName"
                        value={config.companyName}
                        onChange={(e) =>
                          updateConfig({ companyName: e.target.value })
                        }
                        className="border-neutral-300"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="adminPhone" className="text-sm font-semibold">Admin phone</Label>
                      <Input
                        id="adminPhone"
                        value={config.adminPhone}
                        onChange={(e) =>
                          updateConfig({ adminPhone: e.target.value })
                        }
                        className="border-neutral-300"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="adminEmail" className="text-sm font-semibold">Admin email</Label>
                      <Input
                        id="adminEmail"
                        type="email"
                        value={config.adminEmail}
                        onChange={(e) =>
                          updateConfig({ adminEmail: e.target.value })
                        }
                        className="border-neutral-300"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="adminMoMoNumber" className="text-sm font-semibold">Top-up MoMo number</Label>
                      <Input
                        id="adminMoMoNumber"
                        value={config.adminMoMoNumber || ""}
                        onChange={(e) =>
                          updateConfig({ adminMoMoNumber: e.target.value })
                        }
                        placeholder="e.g. 0200000000"
                        className="border-neutral-300"
                      />
                      <p className="text-xs text-neutral-500">Number users send manual wallet top-ups to</p>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="adminMoMoName" className="text-sm font-semibold">Payment recipient name</Label>
                      <Input
                        id="adminMoMoName"
                        value={config.adminMoMoName || ""}
                        onChange={(e) =>
                          updateConfig({ adminMoMoName: e.target.value })
                        }
                        placeholder="e.g. JEHUCAL E-Business Centre"
                        className="border-neutral-300"
                      />
                      <p className="text-xs text-neutral-500">Name users will see when making payment (MoMo prompt)</p>
                    </div>
                  </div>

                  <div className="pt-5 sm:pt-6 border-t border-neutral-200">
                    <Button
                      onClick={saveSystemConfig}
                      disabled={isSaving}
                      className="bg-amber-400 text-neutral-900 hover:bg-amber-300 font-bold w-full sm:w-auto h-11 sm:h-10"
                    >
                      <Save className={`w-4 h-4 mr-2 shrink-0 ${isSaving ? "animate-spin" : ""}`} />
                      {isSaving ? "Saving…" : "Save platform settings"}
                    </Button>
                    <p className="text-xs text-neutral-500 mt-2 leading-relaxed">
                      Saved to the server. Customers see the MoMo details on the Wallet page straight away.
                    </p>
                  </div>
                </div>
              </div>

              {/* Provider API keys: replace them here instead of on Render. */}
              <ProviderKeysCard />
            </TabsContent>

            {/* Pricing: AFA price configuration. Each row saves on its own. */}
            <TabsContent value="pricing" className="space-y-4 sm:space-y-6">
              <p className="text-sm text-neutral-500 leading-relaxed">
                All service prices live here. Each price saves on its own when you press Save next to it.
                Signed-in users pay from their wallet. Guests pay by Mobile Money or card. Rejecting an
                application refunds what was paid. Data bundle prices are set on the Packages page.
              </p>

              <DocumentFeeCard
                title="AFA registration"
                description="Must be above 0."
                allowFree={false}
                items={[
                  { key: "afaCustomerPrice", label: "Customers and guests", hint: "Paid from the wallet, or by Mobile Money or card as a guest." },
                  { key: "afaAgentPrice", label: "Agents and sub-agents", hint: "Paid from the wallet." },
                ]}
              />
            </TabsContent>

            {/* ── Data Providers Tab ─────────────────────────────────────────────── */}
            <TabsContent value="providers" className="space-y-4 sm:space-y-6">

              {/* Header */}
              <div className="bg-gradient-to-br from-violet-600 to-indigo-600 rounded-2xl p-5 sm:p-6 text-white shadow-lg">
                <div className="flex items-start gap-3 mb-2">
                  <Zap className="w-5 h-5 sm:w-6 sm:h-6 mt-0.5 shrink-0" />
                  <h2 className="text-lg sm:text-xl font-bold leading-tight">Data providers</h2>
                </div>
                <p className="text-violet-100 text-sm leading-relaxed pl-0 sm:pl-8">
                  The main provider takes every order it can. Bundles it does not sell go to the backup. If the main
                  provider is down, make the other one main here. Only new orders are affected.
                </p>
                <div className="mt-4 pl-0 sm:pl-8 flex flex-wrap items-center gap-2">
                  <span className="text-xs text-violet-200 font-medium whitespace-nowrap">Main provider:</span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-400/20 text-emerald-100 border border-emerald-400/30">
                    <Activity className="w-3 h-3 shrink-0" />
                    {mainProvider === "afaportal" ? "AFA Portal" : "DataBossHub"}
                  </span>
                  <span className="text-xs text-violet-200 font-medium whitespace-nowrap">Backup:</span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-white/10 text-white border border-white/20">
                    {mainProvider === "afaportal" ? "DataBossHub" : "AFA Portal"}
                  </span>
                </div>
              </div>

              {/* Provider cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
                {[
                  {
                    id: "afaportal" as const,
                    name: "AFA Portal",
                    description: "afaportal.com · MTN, MTN Unverified, Telecel, AirtelTigo",
                    color: "amber",
                  },
                  {
                    id: "databosshub" as const,
                    name: "DataBossHub",
                    description: "bbhubportal.com · MTN, Telecel, AirtelTigo, BigTime",
                    color: "violet",
                  },
                ].map((provider) => {
                  const info = providerBalances.find((p) => p.provider === provider.id);
                  const isActive = mainProvider === provider.id;
                  const colorMap: Record<string, { card: string; balanceBg: string; balanceBorder: string; btn: string; activeBorder: string }> = {
                    amber: {
                      card: "border-amber-200 bg-amber-50/40",
                      balanceBg: "bg-amber-50",
                      balanceBorder: "border-amber-200",
                      btn: "bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-white",
                      activeBorder: "ring-2 ring-amber-400",
                    },
                    violet: {
                      card: "border-violet-200 bg-violet-50/40",
                      balanceBg: "bg-violet-50",
                      balanceBorder: "border-violet-200",
                      btn: "bg-violet-600 hover:bg-violet-700 active:bg-violet-800 text-white",
                      activeBorder: "ring-2 ring-violet-400",
                    },
                  };
                  const colors = colorMap[provider.color];

                  return (
                    <div
                      key={provider.id}
                      className={`bg-white rounded-2xl border p-4 sm:p-6 shadow-sm transition-all ${colors.card} ${isActive ? colors.activeBorder : ""}`}
                    >
                      {/* Card Header */}
                      <div className="flex items-start justify-between mb-4 gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 mb-1">
                            <h3 className="text-base sm:text-lg font-bold text-neutral-900">{provider.name}</h3>
                            {isActive ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-xs font-bold whitespace-nowrap">
                                <CheckCircle className="w-3 h-3 shrink-0" /> MAIN
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-600 text-xs font-bold whitespace-nowrap">
                                BACKUP
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-neutral-500 break-words">{provider.description}</p>
                        </div>
                      </div>

                      {/* Balance Display */}
                      <div className={`rounded-xl p-3 sm:p-4 mb-4 ${colors.balanceBg} border ${colors.balanceBorder}`}>
                        <p className="text-xs font-semibold text-neutral-500 mb-1">Wallet balance</p>
                        {info?.status === "loading" && (
                          <div className="flex items-center gap-2 text-neutral-400">
                            <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                            <span className="text-sm">Loading...</span>
                          </div>
                        )}
                        {info?.status === "idle" && (
                          <p className="text-sm text-neutral-400 italic">Tap refresh to load</p>
                        )}
                        {info?.status === "ok" && info.balance === null && (
                          <p className="text-sm font-medium text-emerald-700">{info.note ?? "Connected"}</p>
                        )}
                        {info?.status === "ok" && info.balance !== null && (
                          <p className="text-xl sm:text-2xl font-extrabold text-neutral-900">
                            {formatMoney(info.balance ?? 0)}
                          </p>
                        )}
                        {info?.warning && (
                          <p className="mt-2 text-xs font-semibold text-amber-800">{info.warning}</p>
                        )}
                        {info?.status === "error" && (
                          <div className="flex items-center gap-2 text-red-600">
                            <WifiOff className="w-4 h-4 shrink-0" />
                            <span className="text-sm font-medium break-words">{info.error ?? "Connection failed"}</span>
                          </div>
                        )}
                      </div>

                      {/* Actions */}
                      <div className="flex flex-col sm:flex-row gap-2">
                        {/* Set active */}
                        <Button
                          id={`set-provider-${provider.id}`}
                          onClick={() => handleSwitchProvider(provider.id)}
                          disabled={isActive || switchingProvider}
                          className={`flex-1 h-11 text-sm font-semibold ${isActive ? "bg-neutral-100 text-neutral-400 cursor-default" : colors.btn}`}
                          variant={isActive ? "outline" : "default"}
                        >
                          {isActive ? (
                            <><CheckCircle className="w-4 h-4 mr-1.5 shrink-0" /> Main provider</>
                          ) : switchingProvider ? (
                            <><RefreshCw className="w-4 h-4 mr-1.5 animate-spin shrink-0" /> Switching...</>
                          ) : (
                            <><Zap className="w-4 h-4 mr-1.5 shrink-0" /> Make main</>
                          )}
                        </Button>

                        {/* Test connection */}
                        <Button
                          id={`test-provider-${provider.id}`}
                          variant="outline"
                          onClick={() => handleTestProvider(provider.id)}
                          disabled={testingProvider === provider.id}
                          className="h-11 sm:w-11 sm:px-0 px-4 border-neutral-300 text-neutral-700 hover:bg-neutral-50 active:bg-neutral-100 flex items-center justify-center gap-1.5"
                        >
                          {testingProvider === provider.id ? (
                            <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                          ) : (
                            <Activity className="w-4 h-4 shrink-0" />
                          )}
                          {/* Show label on mobile only (hidden on sm+ where button is square) */}
                          <span className="sm:hidden text-sm">
                            {testingProvider === provider.id ? "Testing..." : "Test Connection"}
                          </span>
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Refresh balances */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white border border-neutral-200 rounded-xl p-4 shadow-sm">
                <div>
                  <p className="font-semibold text-neutral-900 text-sm">Provider balances</p>
                  <p className="text-xs text-neutral-500 mt-0.5">Fetched live from each API. Balances are shown in GHS.</p>
                </div>
                <Button
                  id="refresh-provider-balances"
                  variant="outline"
                  onClick={loadProviderBalances}
                  disabled={providerBalances.some((p) => p.status === "loading")}
                  className="h-11 w-full sm:w-auto border-neutral-300 shrink-0"
                >
                  <RefreshCw
                    className={`w-4 h-4 mr-2 shrink-0 ${providerBalances.some((p) => p.status === "loading") ? "animate-spin" : ""}`}
                  />
                  Refresh balances
                </Button>
              </div>

              {/* Network Routing Info */}
              <div className="bg-white border border-neutral-200 rounded-xl p-4 sm:p-6 shadow-sm">
                <div className="flex items-center gap-2 mb-4">
                  <Activity className="w-5 h-5 text-indigo-600 shrink-0" />
                  <h3 className="font-bold text-neutral-900">Network routing</h3>
                </div>
                <div className="space-y-2 sm:space-y-3">
                  {(mainProvider === "afaportal"
                    ? [
                        { network: "MTN (verified numbers)", route: "AFA Portal", color: "text-yellow-700 bg-yellow-50 border-yellow-200" },
                        { network: "MTN (unverified numbers)", route: "AFA Portal (MTN Unverified)", color: "text-yellow-700 bg-yellow-50 border-yellow-200" },
                        { network: "MTN Express", route: "AFA Portal", color: "text-yellow-700 bg-yellow-50 border-yellow-200" },
                        { network: "Telecel", route: "AFA Portal", color: "text-blue-600 bg-blue-50 border-blue-200" },
                        { network: "AirtelTigo", route: "AFA Portal", color: "text-red-600 bg-red-50 border-red-200" },
                        { network: "BigTime", route: "DataBossHub", color: "text-green-600 bg-green-50 border-green-200" },
                      ]
                    : [
                        { network: "MTN (verified numbers)", route: "DataBossHub", color: "text-yellow-700 bg-yellow-50 border-yellow-200" },
                        { network: "MTN (unverified numbers)", route: "AFA Portal (MTN Unverified)", color: "text-yellow-700 bg-yellow-50 border-yellow-200" },
                        { network: "MTN Express", route: "AFA Portal", color: "text-yellow-700 bg-yellow-50 border-yellow-200" },
                        { network: "Telecel", route: "DataBossHub", color: "text-blue-600 bg-blue-50 border-blue-200" },
                        { network: "AirtelTigo", route: "DataBossHub", color: "text-red-600 bg-red-50 border-red-200" },
                        { network: "BigTime", route: "DataBossHub (as AirtelTigo)", color: "text-green-600 bg-green-50 border-green-200" },
                      ]
                  ).map((row) => (
                    <div key={row.network} className={`flex items-center justify-between gap-2 p-2.5 sm:p-3 rounded-lg border ${row.color}`}>
                      <span className="text-sm font-semibold truncate">{row.network}</span>
                      <span className="text-xs font-bold whitespace-nowrap shrink-0">{row.route}</span>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-neutral-400 mt-4 leading-relaxed">
                  {mainProvider === "afaportal"
                    ? "Any bundle AFA Portal does not sell goes to DataBossHub automatically. If AFA Portal fails an order, it is not retried at DataBossHub: it shows in Failed orders."
                    : "Unverified MTN numbers still go to AFA Portal, because DataBossHub cannot deliver to them."}{" "}
                  Changes take effect immediately for new orders only.
                </p>
              </div>

            </TabsContent>





        </Tabs>
        </div>
      </div>
    </AdminLayout>
  );
}
