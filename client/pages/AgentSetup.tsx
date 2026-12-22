import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { toast } from "react-toastify";
import Layout from "@/components/Layout";
import NetworkLogo from "@/components/NetworkLogo";
import { Input } from "@/components/ui/input";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { networkColors } from "@/utils/network-colors";
import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";

/**
 * "My prices": the one page where agents and sub-agents set what they charge.
 *
 * - Agents set a customer price and a sub-agent price per package; their cost
 *   is the platform price.
 * - Sub-agents set a customer price only; their cost is what their agent
 *   charges them (packages their agent hasn't priced are hidden).
 * Each price shows what the seller earns per sale as they type, and problems
 * show under the box. One Save bar saves every changed package.
 */

type Pkg = { id: string; name: string; size: string; network: string; base_price: number };

const NETWORKS: { key: string; label: string; match: (n: string) => boolean }[] = [
  { key: "mtn", label: "MTN", match: (n) => n === "mtn" },
  { key: "mtn-express", label: "MTN Express", match: (n) => n === "mtn-express" },
  { key: "telecel", label: "Telecel", match: (n) => n === "telecel" },
  { key: "at", label: "AirtelTigo", match: (n) => n.startsWith("at") || n.includes("airtel") },
];

const sizeValue = (size: string) => {
  const n = parseFloat(String(size));
  return /mb/i.test(size) ? n / 1024 : n;
};

export default function AgentSetup() {
  const navigate = useNavigate();
  const [user] = useState<any>(() => {
    try {
      return JSON.parse(localStorage.getItem("user") || "null");
    } catch {
      return null;
    }
  });
  const isSubAgent = user?.role === "sub-agent";
  const [packages, setPackages] = useState<Pkg[]>([]);
  // What is saved on the server, and what is in the boxes now.
  const [saved, setSaved] = useState<Record<string, { guest: string; sub: string }>>({});
  const [guest, setGuest] = useState<Record<string, string>>({});
  const [sub, setSub] = useState<Record<string, string>>({});
  // Sub-agents: what their agent charges them per package (their cost).
  const [referrerCost, setReferrerCost] = useState<Record<string, number>>({});
  const [network, setNetwork] = useState("mtn");
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const sessionExpired = () => {
    for (const k of ["token", "user", "refreshToken"]) localStorage.removeItem(k);
    toast.error("Your session ended. Please sign in again.");
    navigate("/login", { replace: true });
  };

  const load = async () => {
    if (!user?.id) return;
    setIsLoading(true);
    try {
      const res = await fetch(getApiUrl("/packages?active=true"));
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Couldn't load packages");
      setPackages(
        (data.data || []).map((p: any) => ({
          id: p.id,
          name: p.name,
          size: p.size,
          network: String(p.network || "").toLowerCase(),
          base_price: Number(p.base_price || p.basePrice || 0),
        })),
      );

      const audience = isSubAgent ? "guest" : "agent";
      const pr = await fetchWithSilentTokenRefresh(
        getApiUrl(`/agent/${user.id}/packages-with-prices?audience=${audience}${isSubAgent ? "&includeUnset=1" : ""}`),
      );
      if (pr.status === 401) return sessionExpired();
      const prices = await pr.json().catch(() => ({}));
      const nextSaved: Record<string, { guest: string; sub: string }> = {};
      const costs: Record<string, number> = {};
      for (const p of prices?.data || []) {
        nextSaved[p.id] = {
          guest: p.guest_price != null ? String(Number(p.guest_price)) : "",
          sub: !isSubAgent && p.sub_agent_price != null ? String(Number(p.sub_agent_price)) : "",
        };
        if (isSubAgent && p.referrer_sub_agent_price != null) costs[p.id] = Number(p.referrer_sub_agent_price);
      }
      setSaved(nextSaved);
      setGuest(Object.fromEntries(Object.entries(nextSaved).map(([id, v]) => [id, v.guest])));
      setSub(Object.fromEntries(Object.entries(nextSaved).map(([id, v]) => [id, v.sub])));
      setReferrerCost(costs);
    } catch (e: any) {
      toast.error(e?.message || "Couldn't load your prices. Check your connection.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!user?.id) {
      navigate("/login", { replace: true });
      return;
    }
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const costOf = (p: Pkg) => (isSubAgent ? referrerCost[p.id] : p.base_price);

  // Sub-agents can only sell what their agent has priced for them.
  const sellable = useMemo(
    () => packages.filter((p) => !isSubAgent || (referrerCost[p.id] ?? 0) > 0),
    [packages, referrerCost, isSubAgent],
  );
  const hiddenCount = packages.length - sellable.length;

  /** The problem with a package's prices, or null if they're fine (or untouched). */
  const problemFor = (p: Pkg): { guest?: string; sub?: string } => {
    const g = (guest[p.id] ?? "").trim();
    const s = (sub[p.id] ?? "").trim();
    const cost = costOf(p) ?? 0;
    const out: { guest?: string; sub?: string } = {};
    if (isSubAgent) {
      if (g && !(Number(g) >= cost)) out.guest = `At least ${formatMoney(cost)}`;
      return out;
    }
    if (!g && !s) return out;
    if (!g) out.guest = "Set a customer price too";
    else if (!(Number(g) > cost)) out.guest = `Must be more than ${formatMoney(cost)}`;
    if (!s) out.sub = "Set a sub-agent price too";
    else if (!(Number(s) > cost)) out.sub = `Must be more than ${formatMoney(cost)}`;
    if (!out.guest && !out.sub && Number(g) < Number(s)) out.guest = "Can't be lower than the sub-agent price";
    return out;
  };

  const changed = sellable.filter((p) => {
    const was = saved[p.id] ?? { guest: "", sub: "" };
    return (guest[p.id] ?? "") !== was.guest || (!isSubAgent && (sub[p.id] ?? "") !== was.sub);
  });
  const blocking = changed.filter((p) => {
    const pr = problemFor(p);
    return pr.guest || pr.sub;
  });

  const save = async () => {
    if (blocking.length) {
      const first = blocking[0];
      setNetwork(NETWORKS.find((n) => n.match(first.network))?.key || "mtn");
      toast.error(`Check the price for ${first.name}.`);
      return;
    }
    const prices = changed
      .filter((p) => (guest[p.id] ?? "").trim())
      .map((p) => ({
        packageId: p.id,
        guestPrice: Number(guest[p.id]),
        subAgentPrice: isSubAgent ? 0 : Number(sub[p.id]),
      }));
    if (!prices.length) return;
    setIsSaving(true);
    try {
      const res = await fetchWithSilentTokenRefresh(getApiUrl(`/agent/${user.id}/pricing/bulk`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prices }),
      });
      if (res.status === 401) return sessionExpired();
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Couldn't save your prices");
      // Every package priced: the server marks setup complete. Remember it
      // here too, or the app keeps sending the agent back to setup.
      if (data.setupComplete && !user.is_setup_complete) {
        localStorage.setItem("user", JSON.stringify({ ...user, is_setup_complete: true }));
      }
      toast.success(`${prices.length} ${prices.length === 1 ? "price" : "prices"} saved.`);
      await load();
    } catch (e: any) {
      toast.error(e?.message || "Couldn't save. Check your connection and try again.");
    } finally {
      setIsSaving(false);
    }
  };

  const shown = sellable
    .filter((p) => NETWORKS.find((n) => n.key === network)?.match(p.network))
    .sort((a, b) => a.network.localeCompare(b.network) || sizeValue(a.size) - sizeValue(b.size));

  const earn = (price: string, cost: number | undefined) => {
    const v = Number(price);
    if (!price.trim() || !Number.isFinite(v) || cost === undefined) return null;
    const profit = v - cost;
    return profit > 0 ? profit : null;
  };

  return (
    <Layout user={user}>
      <div className="mx-auto max-w-2xl px-4 pb-32 pt-5 sm:pt-8">
        <h1 className="text-2xl font-bold text-neutral-900">My prices</h1>
        <p className="mt-1 text-sm text-neutral-600">
          {isSubAgent
            ? "Set what your customers pay on your link. You keep the difference between your cost and your price."
            : "Set what your customers and your sub-agents pay. You keep the difference between your cost and your price."}
        </p>

        {!isSubAgent && user?.is_setup_complete === false && (
          <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            Set a price for every package to finish setting up your account.
          </p>
        )}
        {isSubAgent && hiddenCount > 0 && (
          <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            {hiddenCount} {hiddenCount === 1 ? "package isn't" : "packages aren't"} shown because your agent hasn't
            priced {hiddenCount === 1 ? "it" : "them"} for you yet.
          </p>
        )}

        {/* Network picker */}
        <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4" role="tablist" aria-label="Network">
          {NETWORKS.map((n) => (
            <button
              key={n.key}
              role="tab"
              aria-selected={network === n.key}
              onClick={() => setNetwork(n.key)}
              className={cn(
                "flex min-h-[44px] items-center justify-center gap-2 rounded-xl border text-sm font-semibold",
                network === n.key ? networkColors(n.key).selected : networkColors(n.key).idle,
              )}
            >
              {n.label}
            </button>
          ))}
        </div>

        {isLoading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-6 w-6 animate-spin text-neutral-400" />
          </div>
        ) : shown.length === 0 ? (
          <p className="py-12 text-center text-sm text-neutral-500">
            {isSubAgent ? "Your agent hasn't priced any packages on this network for you yet." : "No packages on this network yet."}
          </p>
        ) : (
          <ul className="mt-4 space-y-3">
            {shown.map((p) => {
              const cost = costOf(p);
              const problem = problemFor(p);
              const gEarn = earn(guest[p.id] ?? "", cost);
              const sEarn = earn(sub[p.id] ?? "", cost);
              return (
                <li key={p.id} className="rounded-2xl border border-neutral-200 bg-white p-4">
                  <div className="flex items-center gap-3">
                    <NetworkLogo network={p.network} className="h-8 w-8 shrink-0" />
                    <p className="flex-1 font-semibold text-neutral-900">{p.name}</p>
                    <p className="text-sm text-neutral-500">
                      Your cost <span className="font-semibold text-neutral-900">{formatMoney(cost ?? 0)}</span>
                    </p>
                  </div>

                  <div className={cn("mt-3 grid gap-3", !isSubAgent && "sm:grid-cols-2")}>
                    <PriceBox
                      id={`g-${p.id}`}
                      label="Customer price"
                      value={guest[p.id] ?? ""}
                      onChange={(v) => setGuest((x) => ({ ...x, [p.id]: v }))}
                      problem={problem.guest}
                      earn={gEarn}
                      earnLabel="per sale"
                    />
                    {!isSubAgent && (
                      <PriceBox
                        id={`s-${p.id}`}
                        label="Sub-agent price"
                        value={sub[p.id] ?? ""}
                        onChange={(v) => setSub((x) => ({ ...x, [p.id]: v }))}
                        problem={problem.sub}
                        earn={sEarn}
                        earnLabel="per sub-agent sale"
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* One save for everything that changed, always in reach */}
      {changed.length > 0 && (
        <div className="fixed inset-x-0 bottom-[76px] z-[60] px-4 md:bottom-4">
          <div className="mx-auto flex max-w-2xl items-center gap-3 rounded-2xl bg-neutral-900 p-3 pl-4 text-white shadow-2xl">
            <p className="flex-1 text-sm">
              {changed.length} {changed.length === 1 ? "price" : "prices"} changed
              {blocking.length > 0 && <span className="block text-xs text-amber-300">{blocking.length} to fix first</span>}
            </p>
            <button
              type="button"
              onClick={() => {
                setGuest(Object.fromEntries(Object.entries(saved).map(([id, v]) => [id, v.guest])));
                setSub(Object.fromEntries(Object.entries(saved).map(([id, v]) => [id, v.sub])));
              }}
              className="min-h-[44px] rounded-xl px-3 text-sm font-medium text-white/80 hover:text-white"
            >
              Undo
            </button>
            <button
              type="button"
              onClick={save}
              disabled={isSaving}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-400 px-5 text-sm font-bold text-neutral-900 hover:bg-amber-300 disabled:opacity-60"
            >
              {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              {isSaving ? "Saving..." : "Save"}
            </button>
          </div>
        </div>
      )}
    </Layout>
  );
}

function PriceBox({
  id,
  label,
  value,
  onChange,
  problem,
  earn,
  earnLabel,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  problem?: string;
  earn: number | null;
  earnLabel: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium text-neutral-700">
        {label}
      </label>
      <div className="relative mt-1">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-neutral-500">GHS</span>
        <Input
          id={id}
          type="number"
          inputMode="decimal"
          step="0.01"
          min="0"
          placeholder="Not set"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={Boolean(problem)}
          className={cn("h-12 pl-12 text-base", problem && "border-red-500")}
        />
      </div>
      {problem ? (
        <p className="mt-1 text-xs font-medium text-red-700">{problem}</p>
      ) : earn !== null ? (
        <p className="mt-1 text-xs font-semibold text-emerald-700">
          You earn {formatMoney(earn)} {earnLabel}
        </p>
      ) : (
        <p className="mt-1 text-xs text-neutral-400">Not on sale until you set a price</p>
      )}
    </div>
  );
}
