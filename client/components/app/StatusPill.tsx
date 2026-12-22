import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * Status pill from docs/DESIGN_STANDARD.md §3.7 / §5.
 *
 * Colour is never the only signal — a word or an icon always carries the meaning,
 * so the status still reads in a screenshot, in greyscale, or to someone with a
 * colour vision deficiency.
 */

export type PillTone = "neutral" | "waiting" | "progress" | "ready" | "success" | "danger";

const TONES: Record<PillTone, string> = {
  neutral: "border-neutral-200 bg-neutral-100 text-neutral-700",
  waiting: "border-amber-200 bg-amber-100 text-amber-800",
  progress: "border-blue-200 bg-blue-100 text-blue-800",
  ready: "border-violet-200 bg-violet-100 text-violet-800",
  success: "border-green-200 bg-green-100 text-green-800",
  danger: "border-red-200 bg-red-100 text-red-800",
};

export function StatusPill({
  tone = "neutral",
  children,
  icon,
  className,
}: {
  tone?: PillTone;
  children: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <Badge className={cn("border text-xs font-semibold", TONES[tone], className)}>
      {icon && <span className="mr-1 inline-flex">{icon}</span>}
      {children}
    </Badge>
  );
}

/**
 * Maps common record statuses (orders, withdrawals, payments, requests) onto one
 * of the tones above, so the same state always looks the same across the site.
 */
export function toneForStatus(status: string | null | undefined): PillTone {
  const value = String(status ?? "").trim().toLowerCase();
  if (["completed", "success", "approved", "delivered", "active", "paid", "ready"].includes(value)) {
    return value === "ready" ? "ready" : "success";
  }
  if (["processing", "in_progress", "pending_payment"].includes(value)) return "progress";
  if (["pending", "awaiting", "review", "on_hold"].includes(value)) return "waiting";
  if (["failed", "rejected", "cancelled", "canceled", "error", "declined"].includes(value)) {
    return "danger";
  }
  return "neutral";
}

/** Human wording for the statuses that appear most often; falls back to Title Case. */
export function labelForStatus(status: string | null | undefined): string {
  const value = String(status ?? "").trim().toLowerCase();
  const labels: Record<string, string> = {
    pending: "Waiting",
    processing: "In progress",
    in_progress: "In progress",
    completed: "Completed",
    success: "Successful",
    approved: "Approved",
    rejected: "Rejected",
    failed: "Failed",
    cancelled: "Cancelled",
    canceled: "Cancelled",
    refunded: "Refunded",
    delivered: "Delivered",
    active: "Active",
    inactive: "Hidden",
  };
  if (labels[value]) return labels[value];
  if (!value) return "-";
  return value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ");
}
/**
 * Customer wording for a data order (§3.7) — what is happening, in their words.
 * The same label and colour everywhere an order appears.
 */
export function customerOrderStatus(status: string | null | undefined): {
  label: string;
  tone: PillTone;
} {
  const value = String(status ?? "").trim().toLowerCase();
  switch (value) {
    case "completed":
      return { label: "Delivered", tone: "success" };
    // One plain word per provider status.
    case "processing":
      return { label: "Processing", tone: "progress" };
    case "pending":
      return { label: "Pending", tone: "waiting" };
    case "failed":
      return { label: "Failed", tone: "danger" };
    case "rejected":
      return { label: "Refunded", tone: "danger" };
    default:
      return { label: labelForStatus(value), tone: toneForStatus(value) };
  }
}

/** Pill for a data order, in customer wording. */
export function OrderStatusPill({ status, className }: { status: string; className?: string }) {
  const { label, tone } = customerOrderStatus(status);
  return (
    <StatusPill tone={tone} className={className}>
      {label}
    </StatusPill>
  );
}
