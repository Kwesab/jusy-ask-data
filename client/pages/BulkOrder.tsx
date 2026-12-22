/**
 * Bulk Order — JEHUCAL E-Business Centre
 *
 * Agents paste multiple recipient numbers with data sizes,
 * see a full preview with validation, then confirm in one go.
 *
 * Route: /bulk-order
 */

import { useState, useCallback } from "react";
import Layout from "@/components/Layout";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { toast } from "react-toastify";
import { formatMoney } from "@/lib/format";
import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";
import { getSignedInUser } from "@/utils/session";
import { useWalletBalance } from "@/contexts/WalletBalanceContext";
import {
  CheckCircle, XCircle, AlertTriangle, RefreshCw,
  Upload, ClipboardList, Wifi, ArrowRight, Download,
  Info,
} from "lucide-react";
import { cn } from "@/lib/utils";

const NETWORKS = [
  { value: "mtn",         label: "MTN Normal",       color: "bg-yellow-400 text-yellow-900" },
  { value: "mtn-express", label: "MTN Express",       color: "bg-yellow-500 text-white" },
  { value: "telecel",     label: "Telecel",           color: "bg-red-500 text-white" },
  { value: "at",          label: "AirtelTigo",        color: "bg-blue-500 text-white" },
];

const STATUS_CONFIG: Record<string, { label: string; color: string; icon: any }> = {
  valid:             { label: "Valid",             color: "text-emerald-700 bg-emerald-50",  icon: CheckCircle },
  invalid:           { label: "Invalid",           color: "text-red-700 bg-red-50",          icon: XCircle },
  blocked:           { label: "Blocked",           color: "text-orange-700 bg-orange-50",    icon: AlertTriangle },
  insufficient_funds:{ label: "Insufficient",      color: "text-red-700 bg-red-50",          icon: XCircle },
};

const EXAMPLE = `0241234567 1
0551234567 2
0201234567 5
0271234567 10`;

export default function BulkOrder() {
  const user = getSignedInUser();
  const { balance, refreshBalance } = useWalletBalance();

  const [network, setNetwork]   = useState("mtn");
  const [lines, setLines]       = useState("");
  const [preview, setPreview]   = useState<any>(null);
  const [validating, setValidating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult]     = useState<any>(null);

  const authFetch = useCallback(async (url: string, opts: RequestInit = {}) =>
    fetchWithSilentTokenRefresh(url, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers || {}) } })
  , []);

  const handleValidate = async () => {
    if (!lines.trim()) { toast.error("Paste recipient numbers first"); return; }
    setValidating(true);
    setPreview(null);
    setResult(null);
    try {
      const r = await authFetch(getApiUrl("/bulk-orders/validate"), {
        method: "POST",
        body: JSON.stringify({ network, lines }),
      });
      const j = await r.json();
      if (j.success) {
        setPreview(j.data);
        const invalid = j.data.summary.invalidCount;
        if (invalid > 0) toast.warning(`${invalid} row${invalid > 1 ? "s" : ""} have issues — review before confirming`);
        else toast.success("All rows valid — review and confirm");
      } else {
        toast.error(j.error || "Validation failed");
      }
    } catch { toast.error("Could not reach server"); }
    finally { setValidating(false); }
  };

  const handleSubmit = async () => {
    if (!preview) return;
    const validRows = preview.rows.filter((r: any) => r.status === "valid");
    if (validRows.length === 0) { toast.error("No valid rows to submit"); return; }

    if (!confirm(`Confirm ${validRows.length} order${validRows.length > 1 ? "s" : ""} for ${formatMoney(preview.summary.totalPayable)}? This will deduct from your wallet.`))
      return;

    setSubmitting(true);
    try {
      const r = await authFetch(getApiUrl("/bulk-orders/submit"), {
        method: "POST",
        body: JSON.stringify({
          network,
          rows: validRows.map((row: any) => ({
            phone: row.phone,
            packageId: row.matchedPackage.id,
            price: row.price,
            requestedSize: row.requestedSize,
          })),
        }),
      });
      const j = await r.json();
      if (j.success) {
        setResult(j.data);
        setPreview(null);
        setLines("");
        refreshBalance();
        toast.success(`Batch submitted — ${j.data.submitted} orders created`);
      } else {
        toast.error(j.error || "Submission failed");
      }
    } catch { toast.error("Submission failed"); }
    finally { setSubmitting(false); }
  };

  const exportResultCsv = () => {
    if (!result) return;
    const header = "Phone,Status,Package,Amount,Order ID,Error";
    const rows = result.orders.map((r: any) =>
      [r.phone, r.status, r.package || "", r.amount ? formatMoney(r.amount) : "", r.orderId || "", r.error || ""]
        .map(v => `"${v}"`).join(",")
    );
    const csv = [header, ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `batch-${result.batchId}-results.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Layout user={user}>
      <div className="min-h-screen bg-neutral-50 pb-24">
        <div className="container mx-auto px-4 py-6 max-w-3xl space-y-6">

          {/* Header */}
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1 className="text-2xl font-black text-neutral-900">Bulk Order</h1>
              <p className="text-sm text-neutral-500 mt-1">
                Send data to multiple recipients at once — different sizes, one confirmation.
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs text-neutral-400">Wallet balance</p>
              <p className="text-lg font-black text-neutral-900">{formatMoney(balance ?? 0)}</p>
            </div>
          </div>

          {/* Result screen */}
          {result && (
            <div className="rounded-xl border-2 border-emerald-300 bg-emerald-50 p-5 space-y-4">
              <div className="flex items-center gap-2">
                <CheckCircle className="h-5 w-5 text-emerald-600" />
                <h2 className="text-base font-black text-neutral-900">Batch submitted</h2>
              </div>
              <div className="grid grid-cols-3 gap-3 text-center">
                {[
                  { label: "Submitted",  value: result.submitted, color: "text-emerald-700" },
                  { label: "Failed",     value: result.failed,    color: "text-red-600" },
                  { label: "Charged",    value: formatMoney(result.totalCharged), color: "text-neutral-900" },
                ].map(s => (
                  <div key={s.label} className="rounded-lg bg-white border border-neutral-100 p-3">
                    <p className={`text-xl font-black ${s.color}`}>{s.value}</p>
                    <p className="text-xs text-neutral-400">{s.label}</p>
                  </div>
                ))}
              </div>
              <p className="text-xs text-neutral-500 font-mono">Batch ID: {result.batchId}</p>
              <div className="flex gap-3">
                <Button size="sm" variant="outline" onClick={exportResultCsv} className="flex items-center gap-1.5">
                  <Download className="h-3.5 w-3.5" /> Download results CSV
                </Button>
                <Button size="sm" variant="outline" onClick={() => setResult(null)} className="flex items-center gap-1.5">
                  New batch
                </Button>
              </div>

              {/* Per-order results */}
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-emerald-200 text-left text-neutral-500">
                      <th className="pb-1 font-medium">Phone</th>
                      <th className="pb-1 font-medium">Package</th>
                      <th className="pb-1 font-medium text-right">Amount</th>
                      <th className="pb-1 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.orders.map((r: any, i: number) => (
                      <tr key={i} className="border-b border-emerald-100">
                        <td className="py-1 font-mono">{r.phone}</td>
                        <td className="py-1 text-neutral-500">{r.package || "—"}</td>
                        <td className="py-1 text-right">{r.amount ? formatMoney(r.amount) : "—"}</td>
                        <td className="py-1">
                          <span className={cn(
                            "inline-flex rounded-full px-1.5 py-0.5 text-xs font-semibold",
                            r.status === "submitted" ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"
                          )}>
                            {r.status}
                          </span>
                          {r.error && <span className="ml-1 text-red-600">{r.error}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {!result && (
            <>
              {/* Step 1 — Network */}
              <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
                <h2 className="text-sm font-black text-neutral-900 mb-3">1. Select network</h2>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {NETWORKS.map(n => (
                    <button key={n.value} onClick={() => { setNetwork(n.value); setPreview(null); }}
                      className={cn(
                        "rounded-lg border-2 py-2.5 text-sm font-bold transition-all",
                        network === n.value
                          ? "border-amber-400 bg-amber-50 text-amber-700"
                          : "border-neutral-200 text-neutral-600 hover:border-amber-200"
                      )}>
                      {n.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Step 2 — Input */}
              <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-sm font-black text-neutral-900">2. Paste recipients</h2>
                  <button onClick={() => setLines(EXAMPLE)}
                    className="text-xs text-amber-600 hover:text-amber-700 font-medium flex items-center gap-1">
                    <Info className="h-3 w-3" /> Load example
                  </button>
                </div>

                <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 mb-3 text-xs text-neutral-500 font-mono space-y-0.5">
                  <p className="font-semibold text-neutral-700 mb-1">Format: phone number, then data size in GB</p>
                  <p>0241234567 1</p>
                  <p>0551234567 2</p>
                  <p>0201234567 5</p>
                  <p className="text-neutral-400 mt-1">Also accepted: "0241234567,2" or "0241234567 2GB"</p>
                </div>

                <textarea
                  value={lines}
                  onChange={e => { setLines(e.target.value); setPreview(null); }}
                  placeholder={"0241234567 1\n0551234567 2\n0201234567 5"}
                  className="w-full rounded-lg border border-neutral-200 px-3 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-amber-400 resize-none bg-white"
                  rows={8}
                />
                <div className="flex items-center justify-between mt-2">
                  <p className="text-xs text-neutral-400">
                    {lines.trim().split("\n").filter(l => l.trim()).length} lines entered · max 100 recipients
                  </p>
                  <Button onClick={handleValidate} disabled={validating || !lines.trim()}
                    className="bg-neutral-900 hover:bg-neutral-800 text-white flex items-center gap-2">
                    {validating
                      ? <><RefreshCw className="h-4 w-4 animate-spin" /> Validating…</>
                      : <><ClipboardList className="h-4 w-4" /> Preview & validate</>}
                  </Button>
                </div>
              </div>

              {/* Step 3 — Preview */}
              {preview && (
                <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-sm font-black text-neutral-900">3. Review and confirm</h2>
                    <div className="flex gap-3 text-xs font-semibold">
                      <span className="text-emerald-700">{preview.summary.validCount} valid</span>
                      {preview.summary.invalidCount > 0 && (
                        <span className="text-red-600">{preview.summary.invalidCount} invalid</span>
                      )}
                    </div>
                  </div>

                  {/* Summary banner */}
                  <div className={cn(
                    "rounded-lg p-3 mb-4 text-sm",
                    preview.summary.canAfford ? "bg-emerald-50 border border-emerald-200" : "bg-red-50 border border-red-200"
                  )}>
                    <div className="flex flex-wrap gap-4">
                      <div>
                        <p className="text-xs text-neutral-500">Total payable</p>
                        <p className="font-black text-neutral-900">{formatMoney(preview.summary.totalPayable)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-neutral-500">Your balance</p>
                        <p className={cn("font-bold", preview.summary.canAfford ? "text-emerald-700" : "text-red-600")}>
                          {formatMoney(preview.summary.walletBalance)}
                        </p>
                      </div>
                      {!preview.summary.canAfford && (
                        <div className="flex items-center gap-1 text-red-600 text-xs font-medium">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Insufficient balance — top up your wallet first
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Per-row preview table */}
                  <div className="overflow-x-auto mb-4">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-neutral-100 text-left text-neutral-500 uppercase tracking-wide">
                          <th className="pb-2 font-medium">#</th>
                          <th className="pb-2 font-medium">Phone</th>
                          <th className="pb-2 font-medium">Size</th>
                          <th className="pb-2 font-medium">Package</th>
                          <th className="pb-2 font-medium text-right">Price</th>
                          <th className="pb-2 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.rows.map((row: any) => {
                          const sc = STATUS_CONFIG[row.status] || STATUS_CONFIG.invalid;
                          const Icon = sc.icon;
                          return (
                            <tr key={row.lineNumber} className="border-b border-neutral-50">
                              <td className="py-1.5 text-neutral-400">{row.lineNumber}</td>
                              <td className="py-1.5 font-mono font-medium">{row.phone || row.rawInput}</td>
                              <td className="py-1.5">{row.requestedSize}</td>
                              <td className="py-1.5 text-neutral-500">
                                {row.matchedPackage?.name || "—"}
                              </td>
                              <td className="py-1.5 text-right font-semibold">
                                {row.price !== null ? formatMoney(row.price) : "—"}
                              </td>
                              <td className="py-1.5">
                                <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold", sc.color)}>
                                  <Icon className="h-3 w-3" />
                                  {sc.label}
                                </span>
                                {row.issues.length > 0 && (
                                  <p className="text-red-500 text-xs mt-0.5">{row.issues.join("; ")}</p>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Confirm button */}
                  <div className="flex flex-col sm:flex-row gap-3">
                    <Button
                      onClick={handleSubmit}
                      disabled={submitting || !preview.summary.canAfford || preview.summary.validCount === 0}
                      className="flex-1 bg-amber-400 hover:bg-amber-300 text-neutral-900 font-black h-11 flex items-center justify-center gap-2"
                    >
                      {submitting
                        ? <><RefreshCw className="h-4 w-4 animate-spin" /> Processing…</>
                        : <><ArrowRight className="h-4 w-4" /> Confirm {preview.summary.validCount} order{preview.summary.validCount !== 1 ? "s" : ""} — {formatMoney(preview.summary.totalPayable)}</>}
                    </Button>
                    <Button variant="outline" onClick={() => setPreview(null)} className="sm:w-auto">
                      Edit
                    </Button>
                  </div>

                  {preview.summary.invalidCount > 0 && (
                    <p className="text-xs text-neutral-500 mt-2 text-center">
                      {preview.summary.invalidCount} invalid row{preview.summary.invalidCount > 1 ? "s" : ""} will be skipped — only valid rows are charged.
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </Layout>
  );
}
