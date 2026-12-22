import { useEffect, useState } from "react";
import AdminLayout from "@/components/AdminLayout";
import { getApiUrl } from "@/utils/api-config";
import { notify } from "@/components/app/notify";
import { useConfirm } from "@/components/app/ConfirmDialog";
import { StatusPill } from "@/components/app/StatusPill";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { formatDateTime } from "@/lib/format";
import { phoneNumberProblem } from "@shared/phone";
import { MessageSquareText, RefreshCw, Send, AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight } from "lucide-react";

interface SmsSetup {
  provider: "moolre" | "smsnotifygh" | null;
  keySet: boolean;
  senderId: string | null;
  phoneFormat: string;
  enabled: boolean;
  balance: number | null;
  balanceError: string | null;
  last24h: Record<string, number>;
}

interface SmsLogRow {
  id: number;
  created_at: string;
  phone: string;
  event: string;
  message: string;
  provider: string | null;
  status: "sent" | "failed" | "skipped";
  detail: string | null;
}

/** What each automatic text is for — mirrors server/services/sms-messages.ts. */
const EVENTS: [string, string][] = [
  ["order_placed", "Wallet data order received"],
  ["qr_purchase", "QR purchase paid, or cash sale approved by the agent"],
  ["order_refunded", "Order rejected and refunded to the wallet"],
  ["wallet_topup", "Wallet topped up"],
  ["account_approved", "Account approved by an admin"],
  ["withdrawal_sent", "Withdrawal approved"],
  ["withdrawal_paid", "Withdrawal paid out"],
  ["withdrawal_rejected", "Withdrawal rejected"],
  ["withdrawal_failed", "Withdrawal failed and returned"],
  ["checker_voucher", "Result checker serial & PIN"],
  ["afa_approved", "AFA registration approved"],
  ["afa_rejected", "AFA registration rejected (with refund)"],
  ["application_update", "Certificate / passport status changed"],
  ["password_reset", "Password reset code (always sent, even when texts are off)"],
  ["password_changed", "Password changed (always sent)"],
];
const EVENT_LABEL: Record<string, string> = Object.fromEntries([...EVENTS, ["test", "Test message"]]);

const PROVIDER_NAME: Record<string, string> = { moolre: "Moolre", smsnotifygh: "SMSNotifyGH" };
const PAGE_SIZE = 20;
const authHeaders = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}` });

export default function AdminSMS() {
  const confirm = useConfirm();
  const [setup, setSetup] = useState<SmsSetup | null>(null);
  const [log, setLog] = useState<SmsLogRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<"" | "sent" | "failed" | "skipped">("");
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState(false);
  const [testPhone, setTestPhone] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const load = async (status = filter, pageNo = page) => {
    setLoading(true);
    try {
      const offset = (pageNo - 1) * PAGE_SIZE;
      const [s, l] = await Promise.all([
        fetch(getApiUrl("/admin/sms"), { headers: authHeaders() }).then((r) => r.json()),
        fetch(getApiUrl(`/admin/sms/log?limit=${PAGE_SIZE}&offset=${offset}${status ? `&status=${status}` : ""}`), { headers: authHeaders() }).then((r) => r.json()),
      ]);
      if (s?.success) setSetup(s.data);
      if (l?.success) {
        setLog(l.data);
        setTotal(Number(l.total) || l.data.length);
        setPage(pageNo);
      }
    } catch {
      notify.error("Couldn't load the SMS settings.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = async (enabled: boolean) => {
    const ok = await confirm({
      title: enabled ? "Turn customer texts on?" : "Turn customer texts off?",
      description: enabled
        ? "Customers will get a text for each event listed below. Send yourself a test first."
        : "No customer texts will be sent. Test messages still work, and skipped texts are listed in the log.",
      confirmLabel: enabled ? "Turn on" : "Turn off",
    });
    if (!ok) return;
    setSwitching(true);
    try {
      const res = await fetch(getApiUrl("/admin/sms/enabled"), {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`);
      setSetup((s) => (s ? { ...s, enabled } : s));
      notify.success(enabled ? "Customer texts are on." : "Customer texts are off.");
    } catch (error: any) {
      notify.error(`Couldn't change it: ${error.message}`);
    } finally {
      setSwitching(false);
    }
  };

  const sendTest = async () => {
    const problem = phoneNumberProblem(testPhone);
    if (problem) {
      setTestResult({ ok: false, text: problem });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch(getApiUrl("/admin/sms/test"), {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ phone: testPhone }),
      });
      const data = await res.json().catch(() => ({}));
      setTestResult(
        data.success
          ? { ok: true, text: `Accepted by the provider for ${data.data?.sentTo}. It should arrive within a minute.` }
          : { ok: false, text: data.error || `HTTP ${res.status}` },
      );
      load();
    } catch (error: any) {
      setTestResult({ ok: false, text: error.message });
    } finally {
      setTesting(false);
    }
  };

  const ready = Boolean(setup?.provider && setup.keySet && setup.senderId);

  return (
    <AdminLayout>
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:py-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-neutral-900">SMS</h1>
            <p className="text-sm text-neutral-500">
              Texts to customers about their orders, payments and applications.
            </p>
          </div>
          <Button variant="outline" onClick={() => load()} disabled={loading} className="w-full sm:w-auto">
            <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
          </Button>
        </div>

        {/* Setup + switch */}
        <div className="grid gap-4 md:grid-cols-3">
          <Card className="border-neutral-200 md:col-span-2">
            <CardContent className="space-y-4 p-5">
              <div className="flex items-start gap-4">
                <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${setup?.enabled ? "bg-emerald-100 text-emerald-700" : "bg-neutral-100 text-neutral-500"}`}>
                  <MessageSquareText className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-neutral-900">
                    Customer texts: {setup ? (setup.enabled ? "On" : "Off") : "…"}
                  </p>
                  <p className="text-sm text-neutral-500">
                    {setup?.enabled
                      ? "Customers get a text for each event below."
                      : "Nothing goes to customers. Send yourself a test, then turn it on."}
                  </p>
                </div>
                <Switch
                  checked={Boolean(setup?.enabled)}
                  onCheckedChange={toggle}
                  disabled={!setup || switching || (!ready && !setup.enabled)}
                  aria-label="Send customer texts"
                  className="data-[state=unchecked]:bg-neutral-300 data-[state=checked]:bg-emerald-600"
                />
              </div>

              <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div>
                  <dt className="text-xs text-neutral-500">Provider</dt>
                  <dd className="font-medium text-neutral-900">{setup?.provider ? PROVIDER_NAME[setup.provider] : "Not set"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-neutral-500">Sender ID</dt>
                  <dd className="font-medium text-neutral-900">{setup?.senderId || "Not set"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-neutral-500">Credit</dt>
                  <dd className="font-medium text-neutral-900">
                    {setup?.balance != null ? setup.balance.toLocaleString("en-GB") : "-"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-neutral-500">Last 24 hours</dt>
                  <dd className="font-medium text-neutral-900">
                    {setup ? `${setup.last24h.sent ?? 0} sent · ${setup.last24h.failed ?? 0} failed` : "-"}
                  </dd>
                </div>
              </dl>

              {setup && !ready && (
                <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Not set up yet. On Render, add <code className="font-mono">MOOLRE_SMS_VASKEY</code> (your Moolre SMS key)
                    and <code className="font-mono">SMS_SENDER_ID</code> (your approved sender name), then redeploy.
                  </span>
                </p>
              )}
              {setup?.balanceError && (
                <p className="text-sm text-red-700">Couldn't read the credit balance: {setup.balanceError}</p>
              )}
            </CardContent>
          </Card>

          <Card className="border-neutral-200">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Send a test</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <Input
                type="tel"
                inputMode="tel"
                placeholder="0241234567"
                value={testPhone}
                onChange={(e) => {
                  setTestPhone(e.target.value);
                  setTestResult(null);
                }}
              />
              <Button onClick={sendTest} disabled={testing || !ready} className="w-full">
                <Send className="mr-2 h-4 w-4" /> {testing ? "Sending…" : "Send test SMS"}
              </Button>
              {testResult && (
                <p className={`flex items-start gap-2 text-sm ${testResult.ok ? "text-emerald-700" : "text-red-700"}`}>
                  {testResult.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />}
                  {testResult.text}
                </p>
              )}
              <p className="text-xs text-neutral-500">Works even while customer texts are off. Try one number on each network.</p>
            </CardContent>
          </Card>
        </div>

        {/* What gets sent */}
        <Card className="border-neutral-200">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Text alerts</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-x-6 gap-y-1.5 text-sm text-neutral-700 sm:grid-cols-2">
              {EVENTS.map(([key, label]) => (
                <li key={key} className="flex items-center gap-2">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                  {label}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        {/* Log */}
        <Card className="border-neutral-200">
          <CardHeader className="flex flex-col gap-3 pb-2 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="text-base">Recent texts</CardTitle>
            <div className="flex gap-1.5">
              {(["", "sent", "failed", "skipped"] as const).map((s) => (
                <Button
                  key={s || "all"}
                  size="sm"
                  variant={filter === s ? "default" : "outline"}
                  onClick={() => {
                    setFilter(s);
                    load(s, 1);
                  }}
                >
                  {s ? s[0].toUpperCase() + s.slice(1) : "All"}
                </Button>
              ))}
            </div>
          </CardHeader>
          <CardContent>
            {log.length === 0 ? (
              <p className="py-6 text-center text-sm text-neutral-500">No texts yet.</p>
            ) : (
              <ul className="divide-y divide-neutral-100">
                {log.map((row) => (
                  <li key={row.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:gap-4">
                    <div className="w-40 shrink-0 text-xs text-neutral-500">
                      {formatDateTime(row.created_at)}
                      <div className="font-mono text-neutral-700">{row.phone}</div>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-neutral-500">{EVENT_LABEL[row.event] ?? row.event}</p>
                      <p className="break-words text-sm text-neutral-800">{row.message}</p>
                      {row.detail && <p className="mt-0.5 text-xs text-red-700">{row.detail}</p>}
                    </div>
                    <StatusPill tone={row.status === "sent" ? "success" : row.status === "failed" ? "danger" : "neutral"}>
                      {row.status === "skipped" ? "Not sent (off)" : row.status === "sent" ? "Sent" : "Failed"}
                    </StatusPill>
                  </li>
                ))}
              </ul>
            )}
            {total > PAGE_SIZE && (
              <div className="mt-2 flex items-center justify-between gap-3 border-t border-neutral-100 pt-3">
                <p className="text-xs text-neutral-500">
                  {(page - 1) * PAGE_SIZE + 1} to {Math.min(page * PAGE_SIZE, total)} of {total}
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={loading || page <= 1}
                    onClick={() => load(filter, page - 1)}
                  >
                    <ChevronLeft className="mr-1 h-4 w-4" />
                    Previous
                  </Button>
                  <span className="text-xs text-neutral-600">
                    Page {page} of {Math.ceil(total / PAGE_SIZE)}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={loading || page >= Math.ceil(total / PAGE_SIZE)}
                    onClick={() => load(filter, page + 1)}
                  >
                    Next
                    <ChevronRight className="ml-1 h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AdminLayout>
  );
}
