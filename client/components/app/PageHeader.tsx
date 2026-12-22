import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Page furniture from docs/DESIGN_STANDARD.md §5.
 *
 * Every page uses the same container width, the same header rhythm and the same
 * card treatment, so the site stops feeling like a collection of screens.
 */

export function PageContainer({
  children,
  className,
  width = "wide",
}: {
  children: ReactNode;
  className?: string;
  /** `wide` = dashboards/tables, `medium` = forms and detail pages, `narrow` = single column. */
  width?: "narrow" | "medium" | "wide";
}) {
  const widths = {
    narrow: "max-w-xl",
    medium: "max-w-3xl",
    wide: "max-w-7xl",
  } as const;

  return (
    <div className={cn("mx-auto w-full px-4 py-6 sm:px-6 sm:py-8", widths[width], className)}>
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  eyebrow,
  icon,
  actions,
  meta,
  className,
}: {
  title: string;
  description?: string;
  eyebrow?: string;
  icon?: ReactNode;
  actions?: ReactNode;
  /** Small status chips or counts shown next to the title. */
  meta?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-start justify-between gap-3", className)}>
      <div className="min-w-0 flex-1">
        {eyebrow && (
          <p className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
            {eyebrow}
          </p>
        )}
        <h1 className="flex items-center gap-2 text-2xl font-bold text-neutral-900">
          {icon}
          <span className="min-w-0 truncate">{title}</span>
          {meta}
        </h1>
        {description && <p className="mt-1 text-sm text-neutral-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function SectionCard({
  title,
  description,
  actions,
  children,
  className,
  contentClassName,
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}) {
  return (
    <section
      className={cn(
        "rounded-2xl border border-neutral-200 bg-white shadow-sm",
        className,
      )}
    >
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold text-neutral-900">{title}</h2>}
            {description && <p className="text-xs text-neutral-500">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cn("p-4 sm:p-5", contentClassName)}>{children}</div>
    </section>
  );
}

/** Label + value pair used in detail panels and summaries. */
export function DetailItem({
  label,
  value,
  className,
}: {
  label: string;
  value: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <p className="text-xs text-neutral-500">{label}</p>
      <p className="truncate text-sm font-medium text-neutral-900">{value}</p>
    </div>
  );
}