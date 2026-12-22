import { useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, HelpCircle, Loader2, Search, ShieldCheck, XCircle } from "lucide-react";
import type { MtnCheckResult } from "@shared/api";
import StorefrontLayout from "@/components/StorefrontLayout";
import { Button } from "@/components/ui/button";
import { getApiUrl } from "@/utils/api-config";
import { buyDataPathFor, getSignedInUser } from "@/utils/session";
import { cn } from "@/lib/utils";

const RESULT_TEXT = {
  verified: {
    label: "Verified",
    detail: "This number can get normal MTN data bundles.",
    icon: CheckCircle2,
    tone: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  unverified: {
    label: "Not verified",
    detail: "This number is not on MTN's list for normal bundles. Ask us before you buy.",
    icon: XCircle,
    tone: "border-red-200 bg-red-50 text-red-800",
  },
  unknown: {
    label: "No answer",
    detail: "We couldn't get an answer for this number. Try again.",
    icon: HelpCircle,
    tone: "border-neutral-200 bg-neutral-50 text-neutral-700",
  },
} as const;

/**
 * Public MTN number check. People type one or more numbers and see which
 * can get normal data bundles before they pay.
 */
export default function StoreMtnCheck() {
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<MtnCheckResult[] | null>(null);

  const check = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setResults(null);
    try {
      const res = await fetch(getApiUrl("/mtn-check"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phones: input }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setError(body?.message || "We couldn't check right now. Try again in a minute.");
        return;
      }
      setResults(body.data);
    } catch {
      setError("We couldn't check right now. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <StorefrontLayout
      productName="MTN number check"
      nav={[
        { label: "Data bundles", href: buyDataPathFor(getSignedInUser()) },
        { label: "My purchase", href: "/check-order" },
      ]}
    >
      <section className="bg-gradient-to-br from-neutral-900 via-neutral-900 to-neutral-950 text-white">
        <div className="container mx-auto max-w-2xl px-4 py-12 text-center sm:py-16">
          <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold">
            <ShieldCheck className="h-4 w-4" />
            MTN number check
          </span>
          <h1 className="mt-4 text-3xl font-extrabold leading-tight sm:text-4xl">
            Check the number before you buy.
          </h1>
          <p className="mt-3 text-white/70">
            Some MTN numbers can't get normal data bundles. Check yours first. It's free.
          </p>
        </div>
      </section>

      <section className="container mx-auto max-w-2xl px-4 py-8 sm:py-12">
        <form onSubmit={check} className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
          <label htmlFor="mtn-numbers" className="text-sm font-semibold text-neutral-700">
            MTN numbers
          </label>
          <textarea
            id="mtn-numbers"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            rows={3}
            inputMode="tel"
            placeholder={"0241234567\n0551234567"}
            className="mt-2 w-full rounded-xl border border-neutral-400 bg-neutral-100 px-4 py-3 font-mono text-base focus:bg-white focus:outline-none focus:ring-2 focus:ring-neutral-900"
          />
          <p className="mt-1 text-xs text-neutral-500">One number per line, up to 10.</p>
          <Button type="submit" disabled={loading || !input.trim()} className="mt-4 h-11 w-full sm:w-40">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            Check
          </Button>

          {error && (
            <div className="mt-4 flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
              {error}
            </div>
          )}
        </form>

        {results && (
          <ul className="mt-6 space-y-3">
            {results.map((r) => {
              const t = RESULT_TEXT[r.verified === true ? "verified" : r.verified === false ? "unverified" : "unknown"];
              const Icon = t.icon;
              return (
                <li key={r.phone} className={cn("flex items-start gap-3 rounded-2xl border p-4", t.tone)}>
                  <Icon className="mt-0.5 h-5 w-5 shrink-0" />
                  <div className="min-w-0">
                    <p className="font-mono text-base font-semibold">{r.phone}</p>
                    <p className="text-sm font-semibold">{t.label}</p>
                    <p className="text-sm">{t.detail}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {results?.some((r) => r.verified === true) && (
          <Button asChild className="mt-6 h-11 w-full">
            <Link to={buyDataPathFor(getSignedInUser())}>Buy data</Link>
          </Button>
        )}
      </section>
    </StorefrontLayout>
  );
}
