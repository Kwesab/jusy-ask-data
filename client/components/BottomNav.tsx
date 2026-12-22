import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { History, LayoutGrid, Smartphone, User, Wallet, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface MoreNavItem {
  name: string;
  href: string;
  icon: any;
}

/**
 * Thumb-reachable primary navigation for phones.
 *
 * The daily jobs live as tabs; everything else lives one tap away in the
 * More sheet as big icon tiles — nothing hides inside a hamburger menu.
 * Rendered only on small screens for signed-in customers.
 */
const TABS = [
  { name: "Buy Data", href: "/packages", icon: Smartphone, active: "bg-blue-100 text-blue-700", idle: "text-blue-500" },
  { name: "Wallet", href: "/wallet", icon: Wallet, active: "bg-emerald-100 text-emerald-700", idle: "text-emerald-500" },
  { name: "My Orders", href: "/orders", icon: History, active: "bg-purple-100 text-purple-700", idle: "text-purple-500" },
  { name: "Account", href: "/profile", icon: User, active: "bg-orange-100 text-orange-700", idle: "text-orange-500" },
];

/** Cheerful tile colors per destination — static strings so Tailwind keeps them. */
const TILE_COLORS: Record<string, string> = {
  "/dashboard": "bg-slate-100 text-slate-700",
  "/report-issue": "bg-emerald-50 text-emerald-700",
  "/afa-registration": "bg-amber-50 text-amber-700",
  "/checkers": "bg-violet-50 text-violet-700",
  "/certificates": "bg-teal-50 text-teal-700",
  "/passport": "bg-sky-50 text-sky-700",
  "/commissions": "bg-green-50 text-green-700",
  "/client-transactions": "bg-emerald-50 text-emerald-700",
  "/airtime": "bg-rose-50 text-rose-700",
  "/agent-pricing": "bg-purple-50 text-purple-700",
  "/agent-setup": "bg-fuchsia-50 text-fuchsia-700",
};

function tileColor(href: string): string {
  return TILE_COLORS[href] ?? "bg-orange-50 text-orange-700";
}

export default function BottomNav({ moreItems }: { moreItems: MoreNavItem[] }) {
  const location = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);

  // Close the sheet on navigation or Escape.
  useEffect(() => {
    setMoreOpen(false);
  }, [location.pathname]);
  useEffect(() => {
    if (!moreOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMoreOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [moreOpen]);

  return (
    <>
      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-neutral-200 bg-white/95 backdrop-blur md:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="grid grid-cols-5">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active =
              location.pathname === tab.href ||
              location.pathname.startsWith(`${tab.href}/`);
            return (
              <Link
                key={tab.href}
                to={tab.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-[60px] flex-col items-center justify-center gap-1 py-2 text-[11px] font-semibold transition-colors",
                  active ? "text-neutral-900" : "text-neutral-400",
                )}
              >
                <span
                  className={cn(
                    "flex h-7 items-center rounded-full px-3 transition-colors",
                    active ? tab.active : tab.idle,
                  )}
                >
                  <Icon className="h-5 w-5" />
                </span>
                {tab.name}
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-expanded={moreOpen}
            aria-label="More services"
            className="flex min-h-[60px] flex-col items-center justify-center gap-1 py-2 text-[11px] font-semibold text-neutral-400"
          >
            <span className="flex h-7 items-center rounded-full bg-amber-100 px-3 text-amber-700">
              <LayoutGrid className="h-5 w-5" />
            </span>
            More
          </button>
        </div>
      </nav>

      {moreOpen && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="More services">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setMoreOpen(false)}
            aria-hidden="true"
          />
          <div
            className="absolute inset-x-0 bottom-0 rounded-t-3xl bg-white px-4 pb-8 pt-3 shadow-2xl"
            style={{ paddingBottom: "calc(2rem + env(safe-area-inset-bottom))" }}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-neutral-300" aria-hidden="true" />
            <div className="mb-3 flex items-center justify-between">
              <p className="text-base font-bold text-neutral-900">More services</p>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close"
                className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-neutral-100"
              >
                <X className="h-5 w-5 text-neutral-600" />
              </button>
            </div>
            {moreItems.length === 0 ? (
              <p className="py-4 text-center text-sm text-neutral-500">
                Everything you need is in the tabs below.
              </p>
            ) : (
              <div className="grid max-h-[50vh] grid-cols-3 gap-2 overflow-y-auto">
                {moreItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      to={item.href}
                      className="flex min-h-[76px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-neutral-200 bg-white px-2 py-3 text-center shadow-sm hover:bg-neutral-50"
                    >
                      <span className={cn("flex h-10 w-10 items-center justify-center rounded-xl", tileColor(item.href))}>
                        <Icon className="h-5 w-5" />
                      </span>
                      <span className="text-xs font-semibold leading-tight text-neutral-800">
                        {item.name}
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
