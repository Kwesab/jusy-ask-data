import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Loader2, LogIn, Wrench } from "lucide-react";
import { getApiUrl } from "@/utils/api-config";
import { safeFetch } from "@/utils/safeFetch";
import { isAdminSession } from "@/utils/admin-session";

const DEFAULT_MESSAGE = "Scheduled maintenance in progress. Please check back shortly.";
const POLL_MS = 60_000;

/**
 * Routes that must stay reachable while maintenance is ON. This mirrors the server's
 * `MAINTENANCE_ALLOW_PREFIXES` (`/api/auth/login|verify|refresh|logout` stay open) —
 * being locked out of the login form itself is how maintenance ends up un-turn-off-able:
 * an admin whose session was cleared (a failed silent refresh wipes `user`), or who opens
 * the site on a new device, would otherwise see only the maintenance page with no way in.
 * Only `/login` is exempt: signing up and browsing the rest of the site stay blocked,
 * because those endpoints are blocked server-side too.
 */
const AUTH_ENTRY_PATHS = ["/login"];

/**
 * The first status check gates the whole SPA, so it must never be able to blank the
 * page: a Render free instance cold-starts for ~50s after 15 min idle and the
 * serverless Postgres behind the endpoint can stall just as easily. Abort quickly and
 * fail open — maintenance is re-checked on the very next poll.
 */
const FIRST_CHECK_TIMEOUT_MS = 6_000;
const POLL_TIMEOUT_MS = 10_000;

/**
 * Global maintenance-mode guard.
 * Polls GET /api/system/status; while maintenance is ON every non-admin sees a
 * branded full-screen maintenance page instead of the app. Admins keep full
 * access so they can perform the maintenance (and flip the switch back off).
 */
export default function MaintenanceGuard({ children }: { children: ReactNode }) {
  const [checked, setChecked] = useState(false);
  const [maintenance, setMaintenance] = useState(false);
  const [message, setMessage] = useState(DEFAULT_MESSAGE);
  const { pathname } = useLocation();

  const check = useCallback(async (timeoutMs = POLL_TIMEOUT_MS) => {
    try {
      const res = await safeFetch(getApiUrl("/system/status"), {
        cache: "no-store",
        timeout: timeoutMs,
      });
      const json = await res.json().catch(() => null);
      if (json?.success) {
        setMaintenance(!!json.data?.maintenance);
        setMessage(json.data?.message || DEFAULT_MESSAGE);
      }
    } catch {
      // Unreachable, too slow, or aborted — never block the app because of that
    } finally {
      setChecked(true);
    }
  }, []);

  useEffect(() => {
    // First check is time-boxed so a sleeping API can never hold the app hostage
    check(FIRST_CHECK_TIMEOUT_MS);
    const id = setInterval(() => check(), POLL_MS);
    const onFocus = () => check();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, [check]);

  // Still avoid flashing the app before the first status check resolves, but show a
  // real loading state instead of a blank page while that check is in flight.
  if (!checked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-neutral-50 via-white to-neutral-50">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
          <p className="text-sm text-neutral-500">Loading JEHUCAL E-Business Centre…</p>
        </div>
      </div>
    );
  }

  // Admins stay in control during maintenance: a valid admin session (stored user blob
  // or a live admin JWT) renders the app so they can flip the switch back off.
  if (!maintenance || isAdminSession()) return <>{children}</>;

  // …and /login stays open for an admin whose session is gone. Without this the guard
  // hides the login form and maintenance becomes impossible to turn off from the UI.
  if (AUTH_ENTRY_PATHS.includes(pathname)) return <>{children}</>;

  return (
    <div className="min-h-screen bg-gradient-to-br from-neutral-900 via-neutral-800 to-neutral-900 flex items-center justify-center px-4">
      <div className="max-w-lg w-full text-center text-white">
        <div className="mx-auto w-20 h-20 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mb-6">
          <Wrench className="w-10 h-10 text-amber-400" />
        </div>
        <h1 className="text-2xl md:text-3xl font-extrabold mb-3">JEHUCAL E-Business Centre</h1>
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-red-500/10 border border-red-500/30 text-red-300 text-xs font-semibold mb-5">
          <span className="w-2 h-2 rounded-full bg-red-400 animate-pulse" />
          SCHEDULED MAINTENANCE
        </div>
        <p className="text-neutral-300 text-sm md:text-base leading-relaxed mb-8">{message}</p>

        {/* Escape hatch: /api/auth/login is allow-listed server-side, so an admin can
            always sign in from here and reach /admin/system-config to end the maintenance. */}
        <div className="flex justify-center mb-8">
          <Link
            to="/login"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-white/15 bg-white/5 text-neutral-100 text-sm font-medium hover:bg-white/10 hover:border-white/25 transition-colors"
          >
            <LogIn className="w-4 h-4" />
            Admin sign in
          </Link>
        </div>

        <div className="flex items-center justify-center gap-2 text-neutral-400 text-xs">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          Checking again shortly…
        </div>
      </div>
    </div>
  );
}
