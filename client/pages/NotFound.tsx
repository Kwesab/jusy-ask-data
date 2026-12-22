import { Link, useLocation } from "react-router-dom";
import { Search, Store } from "lucide-react";
import StorefrontLayout from "@/components/StorefrontLayout";

/**
 * 404 — never a dead end (§3.12): say what happened in plain words and offer
 * the three places people are usually looking for.
 */
export default function NotFound() {
  const location = useLocation();
  let signedIn = false;
  try {
    signedIn = Boolean(localStorage.getItem("user"));
  } catch {
    // Storage unavailable — treat as a visitor.
  }

  return (
    <StorefrontLayout productName="Page not found" nav={[]}>
      <div className="bg-neutral-50 px-4 py-14 sm:py-20">
        <div className="mx-auto max-w-md text-center">
          <p className="text-xs font-semibold uppercase tracking-wider text-neutral-400">Error 404</p>
          <h1 className="mt-2 text-2xl font-bold text-neutral-900 sm:text-3xl">
            Page not found
          </h1>
          <p className="mt-3 text-sm text-neutral-600">
            The link may be old or mistyped:{" "}
            <span className="break-all font-mono text-neutral-800">{location.pathname}</span>
          </p>

          <div className="mt-8 space-y-3">
            <Link
              to={signedIn ? "/dashboard" : "/store"}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-6 font-bold text-neutral-900 transition hover:bg-amber-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2"
            >
              <Store className="h-5 w-5" />
              {signedIn ? "Go to my dashboard" : "See all services"}
            </Link>
            <Link
              to="/check-order"
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-neutral-300 bg-white px-5 text-sm font-semibold text-neutral-800 transition hover:bg-neutral-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:ring-offset-2"
            >
              <Search className="h-4 w-4" />
              Find a purchase with my reference
            </Link>
          </div>
        </div>
      </div>
    </StorefrontLayout>
  );
}
