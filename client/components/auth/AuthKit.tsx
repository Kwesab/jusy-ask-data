import { forwardRef, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { AlertCircle, Clock, Eye, EyeOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { SUPPORT_WHATSAPP } from "@/components/StorefrontLayout";

/**
 * Shared building blocks for the sign-in and sign-up pages, so both look and
 * behave the same: one card, labelled fields with errors under them, the
 * storefront's yellow primary button, and Ghana phone handling.
 */

/** "0241234567" → "024 123 4567". Accepts pasted "+233 24 123 4567" too. */
export function formatGhanaPhone(value: string): string {
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("233") && digits.length > 10) digits = `0${digits.slice(3)}`;
  digits = digits.slice(0, 10);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)} ${digits.slice(3)}`;
  return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
}

export const phoneDigits = (value: string) => value.replace(/\D/g, "");
export const isGhanaPhone = (value: string) => /^0\d{9}$/.test(phoneDigits(value));

/** wa.me link to the office with a ready-written message. */
export function supportWhatsAppLink(message: string): string {
  return `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(message)}`;
}

export function AuthCard({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="bg-neutral-50 px-4 py-8 sm:py-14">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-bold text-neutral-900 sm:text-3xl">{title}</h1>
          {subtitle && <p className="mt-2 text-sm text-neutral-600">{subtitle}</p>}
        </div>
        <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm sm:p-7">
          {children}
        </div>
        {footer && <div className="mt-5 text-center">{footer}</div>}
      </div>
    </div>
  );
}

const inputClass = (invalid?: boolean, withIcon?: boolean, withRight?: boolean) =>
  cn(
    "h-12 w-full rounded-xl border bg-white text-base text-neutral-900 placeholder:text-neutral-400 transition",
    "focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:ring-offset-1",
    withIcon ? "pl-11" : "pl-4",
    withRight ? "pr-12" : "pr-4",
    invalid ? "border-red-500" : "border-neutral-300 hover:border-neutral-400",
  );

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  id: string;
  label: string;
  optional?: boolean;
  hint?: ReactNode;
  /** Text, or text with a link (e.g. "…exists. Sign in instead"). */
  error?: ReactNode;
  icon?: typeof AlertCircle;
  /** Extra control to the right of the label (e.g. "Forgot password?"). */
  labelAside?: ReactNode;
};

/** Labelled input with its hint and its error directly underneath (DESIGN_STANDARD §3.3). */
export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field(
  { id, label, optional, hint, error, icon: Icon, labelAside, className, ...input },
  ref,
) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium text-neutral-800">
          {label}
          {optional && <span className="ml-1 font-normal text-neutral-500">(optional)</span>}
        </label>
        {labelAside}
      </div>
      <div className="relative">
        {Icon && (
          <Icon className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-neutral-400" />
        )}
        <input
          ref={ref}
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={[errorId, hintId].filter(Boolean).join(" ") || undefined}
          className={cn(inputClass(!!error, !!Icon), className)}
          {...input}
        />
      </div>
      <FieldError id={errorId} error={error} />
      {hint && !error && (
        <p id={hintId} className="text-xs text-neutral-500">
          {hint}
        </p>
      )}
    </div>
  );
});

export function FieldError({ id, error }: { id?: string; error?: ReactNode }) {
  if (!error) return null;
  return (
    <p id={id} className="flex items-start gap-1.5 text-xs font-medium text-red-600">
      <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />
      <span>{error}</span>
    </p>
  );
}

/** Password input with a show/hide toggle. */
export const PasswordField = forwardRef<HTMLInputElement, Omit<FieldProps, "type">>(
  function PasswordField({ id, label, hint, error, icon: Icon, labelAside, ...input }, ref) {
    const [visible, setVisible] = useState(false);
    const hintId = hint ? `${id}-hint` : undefined;
    const errorId = error ? `${id}-error` : undefined;
    return (
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <label htmlFor={id} className="text-sm font-medium text-neutral-800">
            {label}
          </label>
          {labelAside}
        </div>
        <div className="relative">
          {Icon && (
            <Icon className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-neutral-400" />
          )}
          <input
            ref={ref}
            id={id}
            type={visible ? "text" : "password"}
            aria-invalid={error ? true : undefined}
            aria-describedby={[errorId, hintId].filter(Boolean).join(" ") || undefined}
            className={inputClass(!!error, !!Icon, true)}
            {...input}
          />
          <button
            type="button"
            onClick={() => setVisible((v) => !v)}
            className="absolute inset-y-0 right-1 my-1 flex w-10 items-center justify-center rounded-lg text-neutral-500 hover:text-neutral-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            aria-label={visible ? "Hide password" : "Show password"}
          >
            {visible ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
          </button>
        </div>
        <FieldError id={errorId} error={error} />
        {hint && !error && (
          <div id={hintId} className="text-xs text-neutral-500">
            {hint}
          </div>
        )}
      </div>
    );
  },
);

/** The storefront's primary action: yellow, dark text, 48px. */
export const primaryButtonClass =
  "inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-6 font-bold text-neutral-900 transition hover:bg-amber-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60";

export const secondaryButtonClass =
  "inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-neutral-300 bg-white px-5 text-sm font-semibold text-neutral-800 transition hover:bg-neutral-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:ring-offset-2";

/**
 * Message box above the submit button. "error" is for things to fix;
 * "waiting" (amber) is for states that are not the customer's fault.
 */
export function FormAlert({
  tone = "error",
  title,
  children,
}: {
  tone?: "error" | "waiting";
  title?: string;
  children?: ReactNode;
}) {
  const Icon = tone === "waiting" ? Clock : AlertCircle;
  return (
    <div
      role="alert"
      className={cn(
        "rounded-xl border p-4 text-sm",
        tone === "waiting"
          ? "border-amber-200 bg-amber-50 text-amber-900"
          : "border-red-200 bg-red-50 text-red-800",
      )}
    >
      <div className="flex items-start gap-2.5">
        <Icon className="mt-0.5 h-5 w-5 shrink-0" />
        <div className="min-w-0 flex-1 space-y-2">
          {title && <p className="font-semibold">{title}</p>}
          {children}
        </div>
      </div>
    </div>
  );
}
