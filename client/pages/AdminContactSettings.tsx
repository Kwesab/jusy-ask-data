/**
 * Super Admin — Contact & Payment Settings
 * Route: /admin/contact-settings
 *
 * Super Admin can configure:
 *   • Site name and company name
 *   • Email address and support email
 *   • WhatsApp number (shown to agents and customers)
 *   • Per-network MoMo payment receiving numbers:
 *       MTN MoMo, Telecel Cash, AT Money
 *   • General fallback MoMo number
 */

import { useState, useEffect, useCallback } from "react";
import AdminLayout from "@/components/AdminLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "react-toastify";
import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";
import {
  RefreshCw, Save, Building2, Mail, Phone,
  MessageCircle, Banknote, CheckCircle, AlertTriangle,
} from "lucide-react";

type Settings = {
  siteName: string;
  companyName: string;
  adminPhone: string;
  adminEmail: string;
  whatsappNumber: string;
  supportEmail: string;
  generalMomoNumber: string;
  generalMomoName: string;
  mtnMomoNumber: string;
  mtnMomoName: string;
  telecelMomoNumber: string;
  telecelMomoName: string;
  atMomoNumber: string;
  atMomoName: string;
};

const EMPTY: Settings = {
  siteName: "", companyName: "",
  adminPhone: "", adminEmail: "",
  whatsappNumber: "", supportEmail: "",
  generalMomoNumber: "", generalMomoName: "",
  mtnMomoNumber: "", mtnMomoName: "",
  telecelMomoNumber: "", telecelMomoName: "",
  atMomoNumber: "", atMomoName: "",
};

function Section({ title, icon: Icon, color, children }: {
  title: string; icon: any; color: string; children: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-neutral-200 bg-white shadow-sm overflow-hidden">
      <div className="flex items-center gap-3 px-6 py-4 border-b border-neutral-100"
        style={{ background: `${color}08` }}>
        <div className="flex h-9 w-9 items-center justify-center rounded-xl"
          style={{ background: `${color}18` }}>
          <Icon className="h-5 w-5" style={{ color }} />
        </div>
        <h2 className="text-base font-black text-neutral-900">{title}</h2>
      </div>
      <div className="p-6 space-y-4">{children}</div>
    </div>
  );
}

function Field({ label, hint, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <div>
      <Label className="text-sm font-semibold text-neutral-700 mb-1 block">{label}</Label>
      <Input {...props} className="h-10 text-sm" />
      {hint && <p className="text-xs text-neutral-400 mt-1">{hint}</p>}
    </div>
  );
}

function NetworkCard({ network, color, numberKey, nameKey, form, onChange }: {
  network: string; color: string;
  numberKey: keyof Settings; nameKey: keyof Settings;
  form: Settings; onChange: (k: keyof Settings, v: string) => void;
}) {
  return (
    <div className="rounded-xl border-2 p-4 space-y-3"
      style={{ borderColor: `${color}44` }}>
      <div className="flex items-center gap-2">
        <div className="h-3 w-3 rounded-full" style={{ background: color }} />
        <p className="text-sm font-black text-neutral-900">{network}</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <Label className="text-xs font-semibold text-neutral-500 mb-1 block">Receiving number</Label>
          <Input
            value={form[numberKey] as string}
            onChange={e => onChange(numberKey, e.target.value)}
            placeholder="e.g. 0241234567"
            className="h-9 text-sm font-mono"
          />
        </div>
        <div>
          <Label className="text-xs font-semibold text-neutral-500 mb-1 block">Account name</Label>
          <Input
            value={form[nameKey] as string}
            onChange={e => onChange(nameKey, e.target.value)}
            placeholder="e.g. Just Ask Data"
            className="h-9 text-sm"
          />
        </div>
      </div>
    </div>
  );
}

export default function AdminContactSettings() {
  const [form, setForm] = useState<Settings>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const authFetch = useCallback(async (url: string, opts: RequestInit = {}) =>
    fetchWithSilentTokenRefresh(url, {
      ...opts,
      headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    })
  , []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await authFetch(getApiUrl("/admin/contact-settings"));
      const j = await r.json();
      if (j.success) setForm({ ...EMPTY, ...j.data });
      else toast.error(j.error || "Failed to load");
    } catch { toast.error("Could not reach server"); }
    finally { setLoading(false); }
  }, [authFetch]);

  useEffect(() => { load(); }, []);

  const handleChange = (key: keyof Settings, value: string) => {
    setForm(f => ({ ...f, [key]: value }));
    setSaved(false);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const r = await authFetch(getApiUrl("/admin/contact-settings"), {
        method: "POST",
        body: JSON.stringify(form),
      });
      const j = await r.json();
      if (j.success) {
        setSaved(true);
        toast.success("Settings saved successfully");
        setTimeout(() => setSaved(false), 3000);
      } else {
        toast.error(j.error || "Failed to save");
      }
    } catch { toast.error("Save failed"); }
    finally { setSaving(false); }
  };

  return (
    <AdminLayout>
      <div className="min-h-screen bg-neutral-50">
        {/* Header */}
        <div className="border-b bg-white py-5">
          <div className="container mx-auto px-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-black text-amber-700 mb-2">
                👑 Super Admin Only
              </div>
              <h1 className="text-2xl font-black text-neutral-900">Contact & Payment Settings</h1>
              <p className="text-sm text-neutral-500 mt-1">
                Set the WhatsApp number, email and MoMo payment numbers agents and customers see.
              </p>
            </div>
            <div className="flex gap-3">
              <Button variant="outline" onClick={load} disabled={loading} className="flex items-center gap-2">
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Reload
              </Button>
              <Button
                onClick={handleSave}
                disabled={saving}
                className="flex items-center gap-2 font-black"
                style={{ background: saved ? "#16a34a" : "#0f1f3d", color: "white" }}>
                {saving
                  ? <><RefreshCw className="h-4 w-4 animate-spin" /> Saving…</>
                  : saved
                  ? <><CheckCircle className="h-4 w-4" /> Saved!</>
                  : <><Save className="h-4 w-4" /> Save all settings</>}
              </Button>
            </div>
          </div>
        </div>

        {loading ? (
          <div className="container mx-auto px-4 py-10">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {[...Array(4)].map((_, i) => (
                <div key={i} className="h-48 rounded-2xl bg-neutral-100 animate-pulse" />
              ))}
            </div>
          </div>
        ) : (
          <div className="container mx-auto px-4 py-6 max-w-4xl space-y-5">

            {/* Important note */}
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex gap-3">
              <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="text-sm text-amber-800">
                <p className="font-bold mb-1">These numbers are shown to agents and customers</p>
                <p>When an agent or customer wants to make a direct MoMo deposit, they will see the number for their chosen network.
                   Make sure each number is correct before saving. Wrong numbers will direct payments to the wrong account.</p>
              </div>
            </div>

            {/* Business info */}
            <Section title="Business Information" icon={Building2} color="#0f1f3d">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Site name" value={form.siteName}
                  onChange={e => handleChange("siteName", e.target.value)}
                  placeholder="Just Ask Data" />
                <Field label="Company / legal name" value={form.companyName}
                  onChange={e => handleChange("companyName", e.target.value)}
                  placeholder="JEHUCAL E-Business Centre" />
              </div>
            </Section>

            {/* Contact details */}
            <Section title="Contact Details" icon={Phone} color="#0f1f3d">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Admin phone" value={form.adminPhone}
                  onChange={e => handleChange("adminPhone", e.target.value)}
                  placeholder="0241234567" hint="Internal use — not shown publicly" />
                <Field label="Admin email" value={form.adminEmail}
                  onChange={e => handleChange("adminEmail", e.target.value)}
                  placeholder="admin@justaskdata.com" hint="Internal use — not shown publicly" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="WhatsApp support number" value={form.whatsappNumber}
                  onChange={e => handleChange("whatsappNumber", e.target.value)}
                  placeholder="233241234567"
                  hint="Shown on homepage and to agents. Must include country code (233 for Ghana, no +)" />
                <Field label="Support email (public)" value={form.supportEmail}
                  onChange={e => handleChange("supportEmail", e.target.value)}
                  placeholder="support@justaskdata.com"
                  hint="Shown to customers on the homepage" />
              </div>
            </Section>

            {/* Per-network MoMo numbers */}
            <Section title="Mobile Money Receiving Numbers (per network)" icon={Banknote} color="#f59e0b">
              <p className="text-sm text-neutral-500 -mt-2 mb-2">
                Agents see the correct number for their chosen network when making a direct MoMo deposit.
                If a network number is empty, the general fallback number is shown instead.
              </p>

              <div className="space-y-3">
                <NetworkCard
                  network="MTN Mobile Money"
                  color="#ffcb00"
                  numberKey="mtnMomoNumber"
                  nameKey="mtnMomoName"
                  form={form}
                  onChange={handleChange}
                />
                <NetworkCard
                  network="Telecel Cash"
                  color="#ef4444"
                  numberKey="telecelMomoNumber"
                  nameKey="telecelMomoName"
                  form={form}
                  onChange={handleChange}
                />
                <NetworkCard
                  network="AT Money (AirtelTigo)"
                  color="#3b82f6"
                  numberKey="atMomoNumber"
                  nameKey="atMomoName"
                  form={form}
                  onChange={handleChange}
                />
              </div>
            </Section>

            {/* General fallback */}
            <Section title="General Fallback MoMo Number" icon={Banknote} color="#6366f1">
              <p className="text-sm text-neutral-500 -mt-2 mb-2">
                Used when no network-specific number is set, or as a universal receiving number.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="General MoMo number" value={form.generalMomoNumber}
                  onChange={e => handleChange("generalMomoNumber", e.target.value)}
                  placeholder="0241234567" />
                <Field label="Account name" value={form.generalMomoName}
                  onChange={e => handleChange("generalMomoName", e.target.value)}
                  placeholder="Just Ask Data" />
              </div>
            </Section>

            {/* Save button at bottom too */}
            <div className="flex justify-end pb-6">
              <Button
                onClick={handleSave}
                disabled={saving}
                className="flex items-center gap-2 font-black px-8 py-3 text-base"
                style={{ background: saved ? "#16a34a" : "#0f1f3d", color: "white" }}>
                {saving
                  ? <><RefreshCw className="h-5 w-5 animate-spin" /> Saving…</>
                  : saved
                  ? <><CheckCircle className="h-5 w-5" /> All saved!</>
                  : <><Save className="h-5 w-5" /> Save all settings</>}
              </Button>
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
