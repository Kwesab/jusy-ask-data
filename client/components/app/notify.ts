import { toast } from "react-toastify";

/**
 * Toast copy rules from docs/DESIGN_STANDARD.md §3.13 / §4.
 *
 * Every network branch ends in one of these, so failures are never silent and the
 * wording stays human. `error` always prefers the server's sentence when it has one.
 */

const DEFAULTS = {
  success: { autoClose: 3000 },
  info: { autoClose: 5000 },
  error: { autoClose: 8000 },
  /** Errors that need reading (payment/compliance) stay longer. */
  important: { autoClose: 12000 },
} as const;

function messageFrom(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error && typeof error === "object") {
    const candidate = (error as any).error ?? (error as any).message;
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return fallback;
}

export const notify = {
  success(message: string, options?: { autoClose?: number }) {
    toast.success(message, { ...DEFAULTS.success, ...options });
  },

  info(message: string, options?: { autoClose?: number }) {
    toast.info(message, { ...DEFAULTS.info, ...options });
  },

  /**
   * Shows the server's own sentence when available — that is the message written
   * for the user, so it beats a generic one.
   */
  error(error: unknown, fallback = "Something went wrong. Please try again.") {
    toast.error(messageFrom(error, fallback), DEFAULTS.error);
  },

  /** For errors the user must actually read (payment setup, compliance). */
  importantError(error: unknown, fallback = "Something went wrong. Please try again.") {
    toast.error(messageFrom(error, fallback), DEFAULTS.important);
  },

  /** Standard network wording so offline behaviour reads the same everywhere. */
  network() {
    toast.error(
      "Network problem. Check your connection and try again.",
      DEFAULTS.error,
    );
  },

  /** After a successful write that produced an identifier worth quoting. */
  submitted(reference: string) {
    toast.success(`Sent. Your reference is ${reference}`, { autoClose: 6000 });
  },
};