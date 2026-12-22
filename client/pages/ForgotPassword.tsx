import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CheckCircle2, KeyRound, Loader2, Lock, Smartphone } from "lucide-react";
import StorefrontLayout from "@/components/StorefrontLayout";
import WhatsAppIcon from "@/components/WhatsAppIcon";
import {
  AuthCard,
  Field,
  FormAlert,
  PasswordField,
  formatGhanaPhone,
  isGhanaPhone,
  phoneDigits,
  primaryButtonClass,
  secondaryButtonClass,
  supportWhatsAppLink,
} from "@/components/auth/AuthKit";
import { getApiUrl } from "@/utils/api-config";
import { NetworkError, safeFetch } from "@/utils/safeFetch";
import { MIN_PASSWORD_LENGTH } from "@shared/password";

const RESEND_SECONDS = 60;
// The first request after the server sleeps can take ~50s (see Login).
const TIMEOUT_MS = 75_000;

type Step = "phone" | "code" | "done";

async function post(path: string, body: unknown) {
  const response = await safeFetch(getApiUrl(path), {
    timeout: TIMEOUT_MS,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  return { ok: response.ok && Boolean(data?.success), data };
}

const networkMessage = (err: unknown) =>
  err instanceof NetworkError && err.message.includes("timeout")
    ? "That took too long. Check your connection and try again."
    : "Network problem. Check your connection and try again.";

export default function ForgotPassword() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState(() => formatGhanaPhone(searchParams.get("phone") || ""));
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const phoneRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  useEffect(() => {
    if (step === "code") codeRef.current?.focus();
  }, [step]);

  const sendCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    if (!isGhanaPhone(phone)) {
      setFieldErrors({ phone: "Enter your 10-digit phone number, e.g. 024 123 4567" });
      return phoneRef.current?.focus();
    }
    setFieldErrors({});
    setBusy(true);
    try {
      const { ok, data } = await post("/auth/password-reset/request", { phone: phoneDigits(phone) });
      if (!ok) {
        setError(data?.error || "We couldn't send a code just now. Please try again.");
        return;
      }
      setNotice(data.message);
      setResendIn(RESEND_SECONDS);
      setStep("code");
    } catch (err) {
      setError(networkMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const resetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const errors: Record<string, string> = {};
    if (phoneDigits(code).length !== 6) errors.code = "Enter the 6-digit code from the text";
    if (password.length < MIN_PASSWORD_LENGTH) errors.password = `Use at least ${MIN_PASSWORD_LENGTH} characters`;
    else if (password !== confirmPassword) errors.confirmPassword = "The two passwords don't match";
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;

    setBusy(true);
    try {
      const { ok, data } = await post("/auth/password-reset/confirm", {
        phone: phoneDigits(phone),
        code: phoneDigits(code),
        newPassword: password,
      });
      if (!ok) {
        setError(data?.error || "We couldn't change your password. Please try again.");
        return;
      }
      setStep("done");
    } catch (err) {
      setError(networkMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const helpLink = supportWhatsAppLink(
    `Hello, I can't reset my password${isGhanaPhone(phone) ? ` (${phoneDigits(phone)})` : ""}. Please help.`,
  );

  return (
    <StorefrontLayout productName="Reset password" nav={[]}>
      <AuthCard
        title={step === "done" ? "Password changed" : "Reset your password"}
        subtitle={
          step === "phone"
            ? "We'll text a 6-digit code to the number on your account."
            : step === "code"
              ? `Enter the code we sent to ${formatGhanaPhone(phone)} and choose a new password.`
              : undefined
        }
        footer={
          step !== "done" && (
            <div className="space-y-3">
              <Link to={`/login${isGhanaPhone(phone) ? `?phone=${phoneDigits(phone)}` : ""}`} className={secondaryButtonClass}>
                Back to sign in
              </Link>
              <a
                href={helpLink}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 hover:underline"
              >
                <WhatsAppIcon className="h-4 w-4" /> No text? Ask us on WhatsApp
              </a>
            </div>
          )
        }
      >
        {step === "phone" && (
          <form onSubmit={sendCode} noValidate className="space-y-5">
            <Field
              ref={phoneRef}
              id="phone"
              label="Phone number"
              icon={Smartphone}
              type="tel"
              inputMode="tel"
              autoComplete="tel-national"
              placeholder="024 123 4567"
              value={phone}
              onChange={(e) => {
                setPhone(formatGhanaPhone(e.target.value));
                if (fieldErrors.phone) setFieldErrors({});
              }}
              error={fieldErrors.phone}
              hint="The number you signed up with"
            />
            {error && <FormAlert>{error}</FormAlert>}
            <button type="submit" className={primaryButtonClass} disabled={busy}>
              {busy ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" /> Sending code…
                </>
              ) : (
                "Text me a code"
              )}
            </button>
          </form>
        )}

        {step === "code" && (
          <form onSubmit={resetPassword} noValidate className="space-y-5">
            {notice && <p className="rounded-xl bg-neutral-50 p-3 text-sm text-neutral-600">{notice}</p>}
            <Field
              ref={codeRef}
              id="code"
              label="6-digit code"
              icon={KeyRound}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="123456"
              value={code}
              onChange={(e) => {
                setCode(phoneDigits(e.target.value).slice(0, 6));
                if (fieldErrors.code) setFieldErrors((f) => ({ ...f, code: undefined }));
              }}
              error={fieldErrors.code}
            />
            <PasswordField
              id="password"
              label="New password"
              icon={Lock}
              autoComplete="new-password"
              placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (fieldErrors.password) setFieldErrors((f) => ({ ...f, password: undefined }));
              }}
              error={fieldErrors.password}
            />
            <PasswordField
              id="confirmPassword"
              label="Confirm new password"
              icon={Lock}
              autoComplete="new-password"
              placeholder="Type it again"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                if (fieldErrors.confirmPassword) setFieldErrors((f) => ({ ...f, confirmPassword: undefined }));
              }}
              error={fieldErrors.confirmPassword}
            />
            {error && <FormAlert>{error}</FormAlert>}
            <button type="submit" className={primaryButtonClass} disabled={busy}>
              {busy ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" /> Changing password…
                </>
              ) : (
                "Change password"
              )}
            </button>
            <div className="flex items-center justify-between text-sm">
              <button
                type="button"
                className="font-medium text-neutral-600 hover:underline"
                onClick={() => {
                  setStep("phone");
                  setCode("");
                  setError(null);
                }}
              >
                Change number
              </button>
              <button
                type="button"
                className="font-semibold text-amber-700 hover:underline disabled:cursor-not-allowed disabled:text-neutral-400 disabled:no-underline"
                disabled={resendIn > 0 || busy}
                onClick={() => sendCode()}
              >
                {resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}
              </button>
            </div>
          </form>
        )}

        {step === "done" && (
          <div className="space-y-5 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
            <p className="text-sm text-neutral-600">
              Your password has been changed and you've been signed out on other devices. Sign in with your new password.
            </p>
            <button
              type="button"
              className={primaryButtonClass}
              onClick={() => navigate(`/login?phone=${phoneDigits(phone)}`, { replace: true })}
            >
              Sign in
            </button>
          </div>
        )}
      </AuthCard>
    </StorefrontLayout>
  );
}
