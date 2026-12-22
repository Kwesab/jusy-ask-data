import { useEffect, useState } from "react";
import { KeyRound, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "react-toastify";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getApiUrl } from "@/utils/api-config";
import { formatDateTime } from "@/lib/format";

interface KeyField {
  name: string;
  label: string;
  source: "dashboard" | "environment" | "missing";
  last4: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

interface ProviderKeys {
  id: string;
  label: string;
  checkLabel: string | null;
  fields: KeyField[];
}

interface KeysData {
  canSave: boolean;
  loadError: string | null;
  providers: ProviderKeys[];
  recentChanges: { provider: string; action: string; at: string; by: string | null }[];
}

const authHeaders = () => ({
  "Content-Type": "application/json",
  Authorization: `Bearer ${localStorage.getItem("token")}`,
});

const SOURCE_LABEL: Record<KeyField["source"], { text: string; className: string }> = {
  dashboard: { text: "Set here", className: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  environment: { text: "From Render", className: "bg-neutral-50 text-neutral-700 border-neutral-200" },
  missing: { text: "Not set", className: "bg-red-50 text-red-700 border-red-200" },
};

/**
 * Replace provider API keys (AFA Portal, DataBossHub, Bisdel, SMS, XrayGH).
 * Keys are never shown again after saving: only the last 4 characters.
 * Saving or switching back asks for the admin's password and texts them.
 */
export default function ProviderKeysCard() {
  const [data, setData] = useState<KeysData | null>(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<ProviderKeys | null>(null);
  const [reverting, setReverting] = useState<ProviderKeys | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [checkFailed, setCheckFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch(getApiUrl("/admin/provider-keys"), { headers: authHeaders() });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.error || "Could not load the provider keys");
      setData(body.data);
    } catch (e: any) {
      toast.error(e?.message || "Could not load the provider keys");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const closeDialogs = () => {
    setEditing(null);
    setReverting(null);
    setValues({});
    setPassword("");
    setError(null);
    setCheckFailed(false);
  };

  const save = async (skipCheck = false) => {
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(getApiUrl(`/admin/provider-keys/${editing.id}`), {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({ values, password, skipCheck }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setCheckFailed(body?.code === "CHECK_FAILED");
        throw new Error(body?.error || "Could not save the key");
      }
      toast.success(body.message);
      closeDialogs();
      void load();
    } catch (e: any) {
      setError(e?.message || "Could not save the key");
    } finally {
      setBusy(false);
    }
  };

  const revert = async () => {
    if (!reverting) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(getApiUrl(`/admin/provider-keys/${reverting.id}`), {
        method: "DELETE",
        headers: authHeaders(),
        body: JSON.stringify({ password }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.error || "Could not switch back");
      toast.success(body.message);
      closeDialogs();
      void load();
    } catch (e: any) {
      setError(e?.message || "Could not switch back");
    } finally {
      setBusy(false);
    }
  };

  const checkCurrent = async (provider: ProviderKeys) => {
    setCheckingId(provider.id);
    try {
      const res = await fetch(getApiUrl(`/admin/provider-keys/${provider.id}/check`), {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({}),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.error || "Check failed");
      if (body.data.ok) toast.success(body.data.message);
      else toast.error(`${provider.label}: ${body.data.message}`);
    } catch (e: any) {
      toast.error(e?.message || "Check failed");
    } finally {
      setCheckingId(null);
    }
  };

  return (
    <div className="bg-white rounded-xl border border-neutral-200/60 p-4 sm:p-6 shadow-sm">
      <div className="flex items-start justify-between gap-3 mb-1">
        <div className="flex items-center gap-2">
          <KeyRound className="w-5 h-5 text-violet-600 shrink-0" />
          <h2 className="text-lg sm:text-xl font-bold text-neutral-900 leading-tight">API keys</h2>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>
      <p className="text-sm text-neutral-500 mb-4">
        Replace a provider key here without touching Render. A saved key is never shown again, only its last 4 characters.
        Changing one asks for your password and sends a text to your phone. Paystack stays on Render.
      </p>

      {data && !data.canSave && (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          Saving is off: the server has no encryption secret. Set PROVIDER_KEYS_SECRET on Render to turn it on.
        </p>
      )}

      <div className="grid gap-3">
        {(data?.providers ?? []).map((provider) => {
          const fromDashboard = provider.fields.some((f) => f.source === "dashboard");
          return (
            <div key={provider.id} className="rounded-lg border border-neutral-200 p-3 sm:p-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-neutral-900">{provider.label}</p>
                  {provider.fields.map((field) => (
                    <p key={field.name} className="mt-1 flex flex-wrap items-center gap-2 text-xs text-neutral-600">
                      <span>{field.label}:</span>
                      <span className="font-mono">{field.last4 ? `••••${field.last4}` : "none"}</span>
                      <Badge variant="outline" className={SOURCE_LABEL[field.source].className}>
                        {SOURCE_LABEL[field.source].text}
                      </Badge>
                      {field.updatedAt && (
                        <span className="text-neutral-400">
                          {formatDateTime(field.updatedAt)}
                          {field.updatedBy ? ` by ${field.updatedBy}` : ""}
                        </span>
                      )}
                    </p>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2 shrink-0">
                  {provider.checkLabel && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => checkCurrent(provider)}
                      disabled={checkingId === provider.id}
                      title={provider.checkLabel}
                    >
                      <ShieldCheck className="w-4 h-4 mr-1.5" />
                      {checkingId === provider.id ? "Checking..." : "Check"}
                    </Button>
                  )}
                  <Button size="sm" onClick={() => setEditing(provider)} disabled={!data?.canSave}>
                    Replace key
                  </Button>
                  {fromDashboard && (
                    <Button variant="outline" size="sm" onClick={() => setReverting(provider)}>
                      Use Render value
                    </Button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {data && data.recentChanges.length > 0 && (
        <div className="mt-5">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">Recent changes</p>
          <ul className="space-y-1 text-xs text-neutral-600">
            {data.recentChanges.map((c, i) => (
              <li key={i}>
                {formatDateTime(c.at)}: {c.provider} key {c.action === "set" ? "replaced" : "switched back to Render"}
                {c.by ? ` by ${c.by}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}

      <Dialog open={Boolean(editing)} onOpenChange={(open) => !open && closeDialogs()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Replace {editing?.label} key</DialogTitle>
            <DialogDescription>
              {editing?.checkLabel
                ? `We check the new key with ${editing.label} first (${editing.checkLabel.toLowerCase()}), so a wrong key never replaces a working one.`
                : "This provider has no automatic check. Send a test after saving."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            {editing?.fields.map((field) => (
              <div key={field.name} className="grid gap-1">
                <Label htmlFor={`key-${field.name}`}>New {field.label.toLowerCase()}</Label>
                <Input
                  id={`key-${field.name}`}
                  type="password"
                  autoComplete="off"
                  placeholder={editing.fields.length > 1 ? "Leave empty to keep the current one" : "Paste the key"}
                  value={values[field.name] ?? ""}
                  onChange={(e) => setValues((v) => ({ ...v, [field.name]: e.target.value }))}
                />
              </div>
            ))}
            <div className="grid gap-1">
              <Label htmlFor="key-admin-password">Your admin password</Label>
              <Input
                id="key-admin-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {error && <p className="rounded-md bg-red-50 p-2 text-sm text-red-700">{error}</p>}
          </div>
          <DialogFooter className="gap-2">
            {checkFailed && (
              <Button variant="outline" onClick={() => save(true)} disabled={busy}>
                Save without check
              </Button>
            )}
            <Button onClick={() => save(false)} disabled={busy || !password}>
              {busy ? "Saving..." : editing?.checkLabel ? "Check and save" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(reverting)} onOpenChange={(open) => !open && closeDialogs()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Use the Render value for {reverting?.label}?</DialogTitle>
            <DialogDescription>
              The key saved here is removed and the site goes back to the key set on Render.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1">
            <Label htmlFor="revert-admin-password">Your admin password</Label>
            <Input
              id="revert-admin-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          {error && <p className="rounded-md bg-red-50 p-2 text-sm text-red-700">{error}</p>}
          <DialogFooter>
            <Button onClick={revert} disabled={busy || !password}>
              {busy ? "Switching..." : "Switch back"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
