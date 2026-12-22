import { useState } from "react";
import { cn } from "@/lib/utils";
import { checkOrderOnMtn } from "@/utils/mtn-check";

interface Props {
  orderId: string;
  /** The last saved answer, so it shows again after a reload. */
  lastResult?: string | null;
  lastMessage?: string | null;
  /** Called with the order's status after a check (completed when MTN confirmed it). */
  onChecked?: (status: string | undefined) => void;
  className?: string;
}

/**
 * "Check on MTN" with MTN's answer underneath, the same as on AFA Portal:
 *   green  "MTN confirms a 2GB bundle was delivered to 0246713546 on 22 Nov 2026, 10:22 PM."
 *   amber  "MTN does not show a 1GB bundle for 0550356817 since the order was placed. ..."
 * The button always reads "Check on MTN".
 */
export default function MtnCheckPanel({ orderId, lastResult, lastMessage, onChecked, className }: Props) {
  const [result, setResult] = useState<string | null>(lastResult ?? null);
  const [message, setMessage] = useState<string | null>(lastMessage ?? null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const check = async () => {
    setChecking(true);
    setError(null);
    const outcome = await checkOrderOnMtn(orderId);
    setChecking(false);
    if (!outcome.ok) {
      setError(outcome.message);
      return;
    }
    setResult(outcome.result ?? null);
    setMessage(outcome.message);
    onChecked?.(outcome.status);
  };

  return (
    <div className={cn("space-y-3", className)} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={check}
        disabled={checking}
        className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-amber-400 px-5 py-2 text-sm font-bold text-neutral-900 transition hover:bg-amber-300 disabled:opacity-60"
      >
        {checking ? "Checking MTN..." : "Check on MTN"}
      </button>
      {error ? (
        <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">{error}</p>
      ) : message ? (
        <p
          className={cn(
            "rounded-2xl px-4 py-3 text-sm font-semibold leading-relaxed",
            result === "found" ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900",
          )}
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}
