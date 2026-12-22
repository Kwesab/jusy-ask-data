import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, RefreshCw, XCircle } from "lucide-react";
import { normalizeGhanaPhone, isFullGhanaPhone } from "@shared/phone";
import { detectNetworkFromPhone } from "@/utils/phone-validation";
import { getApiUrl } from "@/utils/api-config";
import { cn } from "@/lib/utils";

type CheckState = "checking" | "verified" | "unverified" | "error";

// One answer per number for this visit, so retyping a number doesn't ask again.
const answers = new Map<string, boolean>();

async function checkNumber(phone: string): Promise<boolean> {
  const res = await fetch(getApiUrl("/mtn-check"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phones: [phone] }),
  });
  const body = await res.json().catch(() => null);
  const verified = body?.success ? body.data?.[0]?.verified : null;
  if (typeof verified !== "boolean") throw new Error(body?.message || "No answer");
  answers.set(phone, verified);
  return verified;
}

const TONES = {
  light: {
    checking: "border-neutral-200 bg-neutral-50 text-neutral-600",
    verified: "border-emerald-200 bg-emerald-50 text-emerald-800",
    unverified: "border-red-200 bg-red-50 text-red-800",
    error: "border-neutral-200 bg-neutral-50 text-neutral-700",
  },
  dark: {
    checking: "border-neutral-700 bg-neutral-800/60 text-neutral-300",
    verified: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    unverified: "border-red-500/40 bg-red-500/10 text-red-300",
    error: "border-neutral-700 bg-neutral-800/60 text-neutral-300",
  },
} as const;

/**
 * Checks a full MTN number as soon as it is typed and says whether it can
 * get normal data bundles, so people know before they pay. Shows nothing
 * for other networks or half-typed numbers.
 */
export default function MtnNumberCheck({ phone, tone = "light", className }: { phone: string; tone?: "light" | "dark"; className?: string }) {
  const number = normalizeGhanaPhone(phone);
  const isMtn = isFullGhanaPhone(phone) && detectNetworkFromPhone(number) === "mtn";
  const [state, setState] = useState<CheckState>("checking");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!isMtn) return;
    const known = answers.get(number);
    if (known !== undefined) {
      setState(known ? "verified" : "unverified");
      return;
    }
    setState("checking");
    let cancelled = false;
    const timer = window.setTimeout(() => {
      checkNumber(number)
        .then((verified) => !cancelled && setState(verified ? "verified" : "unverified"))
        .catch(() => !cancelled && setState("error"));
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isMtn, number, attempt]);

  if (!isMtn) return null;

  const box = cn("flex items-start gap-2 rounded-lg border p-3 text-sm", TONES[tone][state], className);

  if (state === "checking") {
    return (
      <div className={box} role="status">
        <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />
        <p>Checking this MTN number…</p>
      </div>
    );
  }
  if (state === "verified") {
    return (
      <div className={box} role="status">
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
        <p><span className="font-semibold">Number verified.</span> It can get MTN data bundles.</p>
      </div>
    );
  }
  if (state === "unverified") {
    return (
      <div className={box} role="alert">
        <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          <span className="font-semibold">Number not verified.</span> MTN may not deliver normal
          bundles to this number. Contact us before you buy.
        </p>
      </div>
    );
  }
  return (
    <div className={box} role="status">
      <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <p className="flex-1">We couldn't check this number.</p>
      <button
        type="button"
        onClick={() => setAttempt((n) => n + 1)}
        className="inline-flex shrink-0 items-center gap-1 font-semibold underline underline-offset-2"
      >
        <RefreshCw className="h-3.5 w-3.5" />
        Try again
      </button>
    </div>
  );
}
