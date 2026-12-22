import { ComponentType, ReactNode, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowLeft, LogIn, ShieldCheck, UserRound } from "lucide-react";
import WhatsAppIcon from "@/components/WhatsAppIcon";
import { accountHomeFor, getSignedInUser } from "@/utils/session";
import { cn } from "@/lib/utils";

/** Pages that are themselves the way in: no "Sign in" button there. */
const AUTH_PAGES = ["/login", "/signup", "/forgot-password"];

export const SUPPORT_WHATSAPP = "233200000000";

/**
 * Standalone storefront shell.
 *
 * Each product gets its own public page — its own slim header, its own
 * funnel, its own footer — exactly like a single-product site. The main app
 * chrome (dashboard nav, bottom tabs) never appears here, so a buyer landing
 * from search sees one decision, not a menu of everything else we sell.
 *
 * The store itself is the landing page, so it shows the brand name instead of
 * a back button; product pages get "All services" to walk back up.
 */
export default function StorefrontLayout({
  productName,
  nav,
  isLanding = false,
  children,
}: {
  productName: string;
  nav: {
    label: string;
    href: string;
    /** With an icon the link is drawn as a coloured pill tab (`tone`). */
    icon?: ComponentType<{ className?: string }>;
    tone?: string;
    active?: boolean;
  }[];
  isLanding?: boolean;
  children: ReactNode;
}) {
  const supportUrl = `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(
    `Hello, I have a question about ${productName}.`,
  )}`;
  const { pathname } = useLocation();
  const [user] = useState(getSignedInUser);
  const showAccountLink = !AUTH_PAGES.includes(pathname);

  return (
    <div className="flex min-h-[100dvh] flex-col bg-white">
      <header className="sticky top-0 z-30 border-b border-neutral-200 bg-white/95 backdrop-blur">
        <div className={`container mx-auto flex items-center justify-between gap-4 px-4 ${isLanding ? "h-16" : "h-14"}`}>
          {isLanding ? (
            <Link to="/" className="inline-flex items-center gap-2 text-[#0f1f3d]">
              <div className="flex h-9 w-9 shrink-0 flex-col items-center justify-center rounded-lg bg-amber-400 shadow-sm leading-none py-1">
                <span className="text-[6px] font-black tracking-tight" style={{ color: "#0f1f3d" }}>JUST</span>
                <span className="text-[6px] font-black tracking-tight" style={{ color: "#0f1f3d" }}>ASK</span>
                <span className="text-[7px] font-black tracking-tight" style={{ color: "#166534" }}>DATA</span>
              </div>
              <div className="leading-tight">
                <p className="text-sm font-black tracking-wide text-[#0f1f3d]">JUST ASK DATA</p>
                <p className="text-[9px] font-semibold uppercase tracking-widest text-neutral-400">JEHUCAL E-Business Centre</p>
              </div>
            </Link>
          ) : (
            <Link
              to="/store"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-neutral-700 hover:text-neutral-900"
            >
              <ArrowLeft className="h-4 w-4" />
              All services
            </Link>
          )}
          {!isLanding && (
            <span className="truncate text-sm font-bold text-neutral-900">{productName}</span>
          )}
          <div className="flex shrink-0 items-center gap-2">
            {showAccountLink &&
              (user ? (
                <Link
                  to={accountHomeFor(user)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-neutral-900 px-3 text-xs font-semibold text-white hover:bg-neutral-800"
                >
                  <UserRound className="h-4 w-4" />
                  My account
                </Link>
              ) : (
                <Link
                  to="/login"
                  className={isLanding
                    ? "inline-flex h-11 items-center gap-2 rounded-full bg-amber-400 px-5 text-sm font-bold text-neutral-900 hover:bg-amber-300"
                    : "inline-flex h-9 items-center gap-1.5 rounded-full bg-amber-400 px-3 text-xs font-bold text-neutral-900 hover:bg-amber-300"}
                >
                  <LogIn className="h-4 w-4" />
                  Sign in
                </Link>
              ))}
            <a
              href={supportUrl}
              target="_blank"
              rel="noreferrer"
              aria-label="Support on WhatsApp"
              className={isLanding
                ? "inline-flex h-11 w-11 items-center justify-center rounded-full border-2 border-emerald-500 bg-white text-emerald-600"
                : "inline-flex h-9 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 sm:px-3"}
            >
              <WhatsAppIcon className={isLanding ? "h-5 w-5" : "h-4 w-4"} />
              {!isLanding && (
                <span className={showAccountLink ? "hidden sm:inline" : undefined}>Support</span>
              )}
            </a>
          </div>
        </div>
        {nav.length > 0 && (
          <nav aria-label={`${productName} sections`} className={cn("container mx-auto flex overflow-x-auto px-4", isLanding ? "gap-2 pt-1" : "gap-1 pb-2")}>
            {nav.map((item) => {
              const Icon = item.icon;
              return Icon ? (
                <a
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "shrink-0 border-b-4 pb-1.5",
                    item.active ? "border-amber-400" : "border-transparent",
                  )}
                >
                  <span
                    className={cn(
                      "inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-xl px-4 text-sm font-bold",
                      item.tone,
                    )}
                  >
                    <Icon className="h-5 w-5" />
                    {item.label}
                  </span>
                </a>
              ) : (
                <a
                  key={item.href}
                  href={item.href}
                  className="whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold text-neutral-600 hover:bg-neutral-100"
                >
                  {item.label}
                </a>
              );
            })}
          </nav>
        )}
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-neutral-200 bg-neutral-50">
        <div className="container mx-auto px-4 py-8">
          <div className="flex flex-col items-center gap-4 text-center">
            <p className="text-sm font-bold text-neutral-900">{productName}</p>
            <p className="max-w-md text-xs leading-relaxed text-neutral-500">
              Independent reseller. Not affiliated with or endorsed by WAEC, the
              Ghana Passport Office, or any government agency.
            </p>
            <a
              href={supportUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              <WhatsAppIcon className="h-4 w-4" />
              Chat with support on WhatsApp
            </a>
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-neutral-400">
              <Link to="/store" className="hover:text-neutral-700">All services</Link>
              <Link to="/privacy-policy" className="hover:text-neutral-700">Privacy</Link>
              <Link to="/terms" className="hover:text-neutral-700">Terms</Link>
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5" />
                Secure Mobile Money & card payments
              </span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
