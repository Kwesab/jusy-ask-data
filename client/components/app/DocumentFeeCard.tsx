/**
 * DocumentFeeCard — reusable fee configuration card for Admin System Config
 * Used for AFA pricing (and previously certificates/passports — now removed)
 */
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { getApiUrl } from "@/utils/api-config";
import { toast } from "react-toastify";
import { RefreshCw, CheckCircle } from "lucide-react";

export interface DocumentFeeItem {
  key:
    | "afaCustomerPrice"
    | "afaAgentPrice"
    | "birthCertificateFee"
    | "businessCertificateFee"
    | "passportFee"
    | "birthCertificateGuestFee"
    | "businessCertificateGuestFee"
    | "passportGuestFee";
  label: string;
  hint?: string;
  zeroLabel?: string;
}

interface Props {
  title: string;
  description?: string;
  items: DocumentFeeItem[];
  allowFree?: boolean;
  values?: Record<string, number>;
  onChange?: (key: string, value: number) => void;
  onSave?: (updates: Record<string, number>) => Promise<void>;
}

export default function DocumentFeeCard({
  title,
  description,
  items,
  allowFree = true,
  values = {},
  onChange,
  onSave,
}: Props) {
  const [localValues, setLocalValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(items.map(i => [i.key, String(values[i.key] ?? 0)]))
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const handleChange = (key: string, raw: string) => {
    setLocalValues(v => ({ ...v, [key]: raw }));
    const num = parseFloat(raw);
    if (!isNaN(num) && onChange) onChange(key, num);
  };

  const handleSave = async () => {
    const updates: Record<string, number> = {};
    for (const item of items) {
      const num = parseFloat(localValues[item.key] ?? "0");
      if (isNaN(num) || (!allowFree && num <= 0)) {
        toast.error(`${item.label}: enter a valid amount${!allowFree ? " greater than 0" : ""}`);
        return;
      }
      updates[item.key] = num;
    }
    setSaving(true);
    try {
      if (onSave) {
        await onSave(updates);
      } else {
        // Default: POST to system config
        const res = await fetch(getApiUrl("/admin/system-config"), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token") || ""}`,
          },
          body: JSON.stringify(updates),
        });
        const json = await res.json();
        if (!json.success) throw new Error(json.error || "Save failed");
      }
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err: any) {
      toast.error(err.message || "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-5 space-y-4">
      <div>
        <p className="font-semibold text-neutral-900">{title}</p>
        {description && <p className="text-xs text-neutral-500 mt-0.5">{description}</p>}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {items.map(item => (
          <div key={item.key}>
            <Label className="text-xs mb-1 block">{item.label}</Label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400 text-sm">GH₵</span>
              <Input
                type="number"
                min={allowFree ? 0 : 0.01}
                step="0.01"
                value={localValues[item.key] ?? ""}
                onChange={e => handleChange(item.key, e.target.value)}
                className="pl-9 h-9 text-sm"
              />
            </div>
            {item.hint && <p className="text-xs text-neutral-400 mt-0.5">{item.hint}</p>}
          </div>
        ))}
      </div>
      <div className="flex justify-end">
        <Button size="sm" onClick={handleSave} disabled={saving}
          className={saved ? "bg-emerald-600 text-white" : "bg-blue-600 hover:bg-blue-700 text-white"}>
          {saving
            ? <><RefreshCw className="h-3.5 w-3.5 animate-spin mr-1" /> Saving…</>
            : saved
            ? <><CheckCircle className="h-3.5 w-3.5 mr-1" /> Saved</>
            : "Save prices"}
        </Button>
      </div>
    </div>
  );
}
