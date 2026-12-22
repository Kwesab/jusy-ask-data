import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Loader2, Lock, Smartphone } from "lucide-react";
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

// A Render free instance is spun down after ~15 min idle, so the first request after a
// quiet period can stay pending for ~50s while the server boots. Give the call a real
// budget and tell the user what is happening instead of spinning silently.
const LOGIN_TIMEOUT_MS = 75_000;
const SLOW_SERVER_HINT_MS = 4_000;

/** Oversized tokens/user blobs trigger 431 "headers too large" — drop them. */
function clearCorruptSession() {
  const token = localStorage.getItem("token");
  const user = localStorage.getItem("user");
  if ((token && token.length > 2000) || (user && user.length > 50000)) {
    for (const key of ["token", "user", "refreshToken", "cart"]) localStorage.removeItem(key);
  }
}

type Problem =
  | { kind: "error"; message: string }
  | { kind: "pending"; message: string };

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  // Coming from sign-up ("Go to sign in") or a support link: number already filled.
  const [phone, setPhone] = useState(() => formatGhanaPhone(searchParams.get("phone") || ""));
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ phone?: string; password?: string }>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [slowServer, setSlowServer] = useState(false);
  const phoneRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    clearCorruptSession();
    // Number prefilled → the next thing to type is the password.
    if (phone) passwordRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Where to go after signing in: back to the page that sent them here, if allowed. */
  const destinationFor = (role: string) => {
    const from = (location.state as any)?.from;
    const path = from?.pathname ? `${from.pathname}${from.search || ""}` : null;
    if (path && path !== "/login" && (role === "admin" || !path.startsWith("/admin"))) return path;
    return role === "admin" ? "/admin" : "/dashboard";
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);

    const errors: typeof fieldErrors = {};
    if (!isGhanaPhone(phone)) errors.phone = "Enter your 10-digit phone number, e.g. 024 123 4567";
    if (!password) errors.password = "Enter your password";
    setFieldErrors(errors);
    if (errors.phone) return phoneRef.current?.focus();
    if (errors.password) return passwordRef.current?.focus();

    clearCorruptSession();
    setIsLoading(true);
    const slowHint = setTimeout(() => setSlowServer(true), SLOW_SERVER_HINT_MS);

    try {
      const response = await safeFetch(getApiUrl("/auth/login"), {
        timeout: LOGIN_TIMEOUT_MS,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phoneDigits(phone), password }),
      });
      const data = await response.json().catch(() => null);

      if (response.ok && data?.success && data.data?.token) {
        localStorage.setItem("token", data.data.token);
        if (data.data.refreshToken) localStorage.setItem("refreshToken", data.data.refreshToken);
        localStorage.setItem("user", JSON.stringify(data.data.user));
        navigate(destinationFor(data.data.user?.role), { replace: true });
        return;
      }

      const serverMessage: string = data?.error || "";
      if (/not active yet|approve your account/i.test(serverMessage)) {
        setProblem({
          kind: "pending",
          message:
            "Your account is waiting for the office to switch it on. Message us on WhatsApp and we'll sort it out.",
        });
      } else if (response.status === 431) {
        localStorage.clear();
        setProblem({ kind: "error", message: "Your saved session was damaged and has been cleared. Please sign in again." });
      } else if (response.status === 401) {
        setProblem({ kind: "error", message: "That phone number and password don't match. Check both and try again." });
      } else {
        setProblem({
          kind: "error",
          message: serverMessage || "We couldn't sign you in just now. Please try again in a moment.",
        });
      }
    } catch (err) {
      setProblem({
        kind: "error",
        message:
          err instanceof NetworkError && err.message.includes("timeout")
            ? "That took too long. Check your connection and tap Sign in again."
            : "Network problem. Check your connection and try again.",
      });
    } finally {
      clearTimeout(slowHint);
      setSlowServer(false);
      setIsLoading(false);
    }
  };

  const typedPhone = isGhanaPhone(phone) ? phoneDigits(phone) : "";
  // Reset by SMS code; the number carries over if it's already typed.
  const forgotLink = `/forgot-password${typedPhone ? `?phone=${typedPhone}` : ""}`;

  return (
    <StorefrontLayout productName="Sign in" nav={[]}>
      <AuthCard
        title="Welcome back"
        subtitle="Sign in to buy data, top up your wallet and track your orders."
        footer={
          <div className="space-y-3">
            <p className="text-sm text-neutral-600">New to JEHUCAL?</p>
            <Link to="/signup" className={secondaryButtonClass}>
              Create a free account
            </Link>
          </div>
        }
      >
        <form onSubmit={handleSubmit} noValidate className="space-y-5">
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
              if (fieldErrors.phone) setFieldErrors((f) => ({ ...f, phone: undefined }));
            }}
            error={fieldErrors.phone}
            hint="The number you signed up with"
          />

          <PasswordField
            ref={passwordRef}
            id="password"
            label="Password"
            icon={Lock}
            autoComplete="current-password"
            placeholder="Your password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (fieldErrors.password) setFieldErrors((f) => ({ ...f, password: undefined }));
            }}
            error={fieldErrors.password}
            labelAside={
              <Link
                to={forgotLink}
                className="rounded text-xs font-semibold text-amber-700 hover:text-amber-800 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              >
                Forgot password?
              </Link>
            }
          />

          {problem?.kind === "error" && <FormAlert>{problem.message}</FormAlert>}
          {problem?.kind === "pending" && (
            <FormAlert tone="waiting" title="Not switched on yet">
              <p>{problem.message}</p>
              <a
                href={supportWhatsAppLink(
                  `Hello, I created an account${typedPhone ? ` (${typedPhone})` : ""}. Please switch it on for me.`,
                )}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                <WhatsAppIcon className="h-4 w-4" />
                Ask the office on WhatsApp
              </a>
            </FormAlert>
          )}

          <div className="space-y-2">
            <button type="submit" className={primaryButtonClass} disabled={isLoading}>
              {isLoading ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  {slowServer ? "Still signing you in…" : "Signing in…"}
                </>
              ) : (
                "Sign in"
              )}
            </button>
            {slowServer && (
              <p className="text-center text-xs text-neutral-500" aria-live="polite">
                The server is waking up. This can take up to a minute. Please keep this page open.
              </p>
            )}
          </div>
        </form>
      </AuthCard>
    </StorefrontLayout>
  );
}
