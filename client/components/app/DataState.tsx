import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { AlertCircle, Inbox, RefreshCw } from "lucide-react";

/**
 * Loading / empty / error states from docs/DESIGN_STANDARD.md §3.11–3.13.
 *
 * Every data screen renders through `DataState`, which guarantees the three states
 * exist, look intentional, and never leave the user staring at a blank page.
 */

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  /** Always provide the action that resolves the emptiness (§3.12). */
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-3 rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-10 text-center",
        className,
      )}
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-neutral-100 text-neutral-500">
        {icon ?? <Inbox className="h-6 w-6" />}
      </div>
      <div>
        <p className="font-semibold text-neutral-900">{title}</p>
        {description && <p className="mx-auto mt-1 max-w-sm text-sm text-neutral-500">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function ErrorState({
  title = "We could not load this",
  description = "The connection may have dropped. Please try again.",
  onRetry,
  className,
}: {
  title?: string;
  description?: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-3 rounded-2xl border border-red-200 bg-red-50/50 px-6 py-8 text-center",
        className,
      )}
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-600">
        <AlertCircle className="h-6 w-6" />
      </div>
      <div>
        <p className="font-semibold text-red-900">{title}</p>
        <p className="mx-auto mt-1 max-w-sm text-sm text-red-800/80">{description}</p>
      </div>
      {onRetry && (
        <Button variant="outline" onClick={onRetry} className="border-red-300 text-red-700">
          <RefreshCw className="mr-2 h-4 w-4" />
          Try again
        </Button>
      )}
    </div>
  );
}

/** Skeleton rows that match the final card layout (not a lonely spinner). */
export function SkeletonList({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("space-y-3", className)}>
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-4">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-4 w-64" />
          <Skeleton className="h-9 w-full max-w-xs" />
        </div>
      ))}
    </div>
  );
}

/** Skeleton for a row of stat tiles. */
export function SkeletonStats({ count = 4, className }: { count?: number; className?: string }) {
  return (
    <div className={cn("flex flex-wrap gap-2", className)}>
      {Array.from({ length: count }).map((_, index) => (
        <Skeleton key={index} className="h-14 w-32 rounded-xl" />
      ))}
    </div>
  );
}

/**
 * Tri-state wrapper: pass `loading` / `error` / `isEmpty` and the fallbacks are handled.
 * `onRetry` turns the error state into something the user can act on.
 */
export function DataState({
  loading,
  error,
  isEmpty,
  onRetry,
  skeleton,
  empty,
  children,
  className,
}: {
  loading?: boolean;
  error?: string | null;
  isEmpty?: boolean;
  onRetry?: () => void;
  skeleton?: ReactNode;
  empty?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  if (loading) return <div className={className}>{skeleton ?? <SkeletonList />}</div>;
  if (error) {
    return (
      <div className={className}>
        <ErrorState description={error} onRetry={onRetry} />
      </div>
    );
  }
  if (isEmpty) {
    return (
      <div className={className}>
        {empty ?? <EmptyState title="Nothing here yet" description="There is nothing to show right now." />}
      </div>
    );
  }
  return <div className={className}>{children}</div>;
}