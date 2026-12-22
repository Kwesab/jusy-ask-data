import { useRef, useState } from "react";
import { Link, useSearchParams, useNavigate } from "react-router-dom";
import StorefrontLayout from "@/components/StorefrontLayout";
import {
  AtSign,
  CheckCircle2,
  ChevronDown,
  Clock,
  Gift,
  Loader2,
  Lock,
  MessageCircle,
  Smartphone,
} from "lucide-react";
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR } from "@shared/password";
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
import { SITE } from "@/seo/site";

type FieldName =
  | "firstName"
  | "lastName"
  | "phone"
  | "whatsapp"
  | "password"
  | "confirmPassword"
  | "username";
type FieldErrors = Partial<Record<FieldName, React.ReactNode>>;

/** Order used to jump to the first problem on submit. */
const FIELD_ORDER: FieldName[] = [
  "firstName",
  "lastName",
  "phone",
  "whatsapp",
  "password",
  "confirmPassword",
  "username",
];

/** Usernames end up in a link — keep only what a URL can hold. */
const cleanUsername = (value: string) =>
  value.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "").slice(0, 30);

const siteHost = SITE.url.replace(/^https?:\/\//, "");

function passwordHint(length: number) {
  if (length >= MIN_PASSWORD_LENGTH)
    return (
      <span className="inline-flex items-center gap-1 text-emerald-700">
        <CheckCircle2 className="h-3.5 w-3.5" /> Long enough
      </span>
    );
  if (length > 0) {
    const left = MIN_PASSWORD_LENGTH - length;
    return `${left} more character${left === 1 ? "" : "s"} to go`;
  }
  return `At least ${MIN_PASSWORD_LENGTH} characters. Longer is safer.`;
}

// ── Gate wrapper — enforces invite-only access ────────────────────────────────
export default function Signup() {
  const [searchParams] = useSearchParams();
  const referralCode = searchParams.get("ref") || "";

  if (!referralCode) {
    return (
      <StorefrontLayout productName="Just Ask Data" nav={[]} isLanding>
        <div className="flex min-h-[60vh] flex-col items-center justify-center px-4 text-center">
          <div className="max-w-md">
            <div className="mb-4 flex h-16 w-16 mx-auto items-center justify-center rounded-full bg-amber-100">
              <span className="text-3xl">🔒</span>
            </div>
            <h1 className="text-2xl font-black text-neutral-900 mb-3">Invite only</h1>
            <p className="text-neutral-600 mb-6 leading-relaxed">
              Account creation on Just Ask Data is by invitation only.
              You need a referral link from an existing agent, sub-agent, or admin to register.
            </p>
            <p className="text-sm text-neutral-500 mb-6">
              If you have a referral link, open it directly from the message or email sent to you.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <Link to="/"
                className="inline-flex items-center justify-center gap-2 rounded-xl px-6 py-3 text-sm font-black text-white"
                style={{ background: "#0f1f3d" }}>
                ← Back to home
              </Link>
              <Link to="/buy/jehucal"
                className="inline-flex items-center justify-center gap-2 rounded-xl border-2 px-6 py-3 text-sm font-bold"
                style={{ borderColor: "#fbbf24", color: "#0f1f3d" }}>
                Buy data as guest
              </Link>
            </div>
          </div>
        </div>
      </StorefrontLayout>
    );
  }

  return <SignupForm referralCode={referralCode} />;
}

// ── Actual form (only rendered when ref code is present) ──────────────────────
function SignupForm({ referralCode }: { referralCode: string }) {
  const navigate = useNavigate();

  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    phone: "",
    whatsapp: "",
    password: "",
    confirmPassword: "",
    username: "",
  });
  // Most people use one number for calls and WhatsApp — one tap copies it.
  const [whatsappSameAsPhone, setWhatsappSameAsPhone] = useState(false);
  const [showSellerOptions, setShowSellerOptions] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [created, setCreated] = useState<{ phone: string; whatsapp: string } | null>(null);

  const refs: Record<FieldName, React.RefObject<HTMLInputElement>> = {
    firstName: useRef<HTMLInputElement>(null),
    lastName: useRef<HTMLInputElement>(null),
    phone: useRef<HTMLInputElement>(null),
    whatsapp: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
    confirmPassword: useRef<HTMLInputElement>(null),
    username: useRef<HTMLInputElement>(null),
  };

  const update = (name: FieldName, value: string) => {
    setForm((f) => ({ ...f, [name]: value }));
    if (errors[name]) setErrors((e) => ({ ...e, [name]: undefined }));
  };

  /** Show errors under their fields and put the cursor on the first one (§3.3). */
  const showErrors = (next: FieldErrors) => {
    setErrors(next);
    const first = FIELD_ORDER.find((name) => next[name]);
    if (!first) return;
    if (first === "username") setShowSellerOptions(true);
    // Wait a tick so a just-opened section is in the DOM.
    setTimeout(() => {
      const el = refs[first].current;
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.focus({ preventScroll: true });
    }, 0);
  };

  const whatsappValue = whatsappSameAsPhone ? form.phone : form.whatsapp;

  const validate = (): FieldErrors => {
    const next: FieldErrors = {};
    if (!form.firstName.trim()) next.firstName = "Enter your first name";
    if (!form.lastName.trim()) next.lastName = "Enter your last name";
    if (!isGhanaPhone(form.phone)) next.phone = "Enter a 10-digit phone number, e.g. 024 123 4567";
    if (!whatsappSameAsPhone && form.whatsapp && !isGhanaPhone(form.whatsapp))
      next.whatsapp = "Enter a 10-digit WhatsApp number, or leave it empty";
    if (form.password.length < MIN_PASSWORD_LENGTH) next.password = PASSWORD_LENGTH_ERROR;
    if (!form.confirmPassword) next.confirmPassword = "Type your password again";
    else if (form.confirmPassword !== form.password) next.confirmPassword = "The two passwords don't match";
    if (form.username && form.username.length < 3)
      next.username = "Use at least 3 characters, or leave it empty";
    return next;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");
    const problems = validate();
    if (Object.keys(problems).length > 0) return showErrors(problems);

    setIsLoading(true);
    const phone = phoneDigits(form.phone);
    const whatsapp = whatsappValue ? phoneDigits(whatsappValue) : "";
    try {
      const response = await fetch(getApiUrl("/auth/signup"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone,
          password: form.password,
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          username: form.username || undefined,
          referralCode: referralCode || undefined,
          whatsappNumber: whatsapp || undefined,
        }),
      });
      const data = await response.json().catch(() => null);

      if (response.ok && data?.success) {
        // No auto sign-in: the administrator approves new accounts first.
        setCreated({ phone, whatsapp });
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      const message: string = data?.error || "";
      if (/already exists/i.test(message)) {
        showErrors({
          phone: (
            <>
              An account already exists for this number.{" "}
              <Link to={`/login?phone=${phone}`} className="font-semibold underline">
                Sign in instead
              </Link>
            </>
          ),
        });
      } else if (/username/i.test(message)) {
        showErrors({ username: message });
      } else if (/whatsapp/i.test(message)) {
        showErrors({ whatsapp: message });
      } else if (/password/i.test(message)) {
        showErrors({ password: message });
      } else {
        setFormError(message || "We couldn't create your account just now. Please try again.");
      }
    } catch {
      setFormError("Network problem. Check your connection and try again.");
    } finally {
      setIsLoading(false);
    }
  };

  if (created) {
    return (
      <StorefrontLayout productName="Create account" nav={[]}>
        <AuthCard title="Account created">
          <div className="space-y-5">
            <div className="flex items-start gap-3 rounded-xl bg-emerald-50 p-4 text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              <p className="text-sm">
                Welcome, {form.firstName.trim()}! Your account for{" "}
                <span className="whitespace-nowrap font-semibold">{formatGhanaPhone(created.phone)}</span> is ready.
                It just needs to be approved by the administrator.
              </p>
            </div>

            <div>
              <h2 className="text-sm font-semibold text-neutral-900">What happens next</h2>
              <ol className="mt-3 space-y-3 text-sm text-neutral-700">
                {[
                  "Contact the administrator for account review and account approval.",
                  "The administrator will add you to the right groups and channels for service updates.",
                  "Once your account is approved, sign in with your phone number and password.",
                ].map((step, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-100 text-xs font-bold text-amber-800">
                      {i + 1}
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="space-y-3">
              <a
                href={supportWhatsAppLink(
                  `Hello, I just created an account (${created.phone}). Please review and approve it.`,
                )}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 font-bold text-white transition hover:bg-emerald-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2"
              >
                <WhatsAppIcon className="h-5 w-5" />
                Contact the administrator on WhatsApp
              </a>
              <Link to={`/login?phone=${created.phone}`} className={secondaryButtonClass}>
                Go to sign in
              </Link>
            </div>
          </div>
        </AuthCard>
      </StorefrontLayout>
    );
  }

  return (
    <StorefrontLayout productName="Create account" nav={[]}>
      <AuthCard
        title="Create your account"
        subtitle="Free to open. Buy data, top up with Mobile Money and track every order."
        footer={
          <p className="text-sm text-neutral-600">
            Already have an account?{" "}
            <Link to="/login" className="rounded font-semibold text-amber-700 hover:text-amber-800 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">
              Sign in
            </Link>
          </p>
        }
      >
        <form onSubmit={handleSubmit} noValidate className="space-y-5">
          <div className="flex items-start gap-2.5 rounded-xl bg-neutral-50 p-3 text-xs text-neutral-600">
            <Clock className="mt-px h-4 w-4 shrink-0 text-amber-600" />
            <p>
              New accounts are approved by the administrator before the first sign-in. We'll guide you
              right after you sign up.
            </p>
          </div>

          {referralCode && (
            <div className="flex items-start gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-xs text-indigo-900">
              <Gift className="mt-px h-4 w-4 shrink-0" />
              <p>
                You were invited by an agent (code{" "}
                <span className="font-mono font-semibold">{referralCode}</span>). You'll be linked to
                them when you sign up.
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 sm:gap-4">
            <Field
              ref={refs.firstName}
              id="firstName"
              label="First name"
              autoComplete="given-name"
              autoCapitalize="words"
              placeholder="Ama"
              value={form.firstName}
              onChange={(e) => update("firstName", e.target.value)}
              error={errors.firstName}
            />
            <Field
              ref={refs.lastName}
              id="lastName"
              label="Last name"
              autoComplete="family-name"
              autoCapitalize="words"
              placeholder="Mensah"
              value={form.lastName}
              onChange={(e) => update("lastName", e.target.value)}
              error={errors.lastName}
            />
          </div>

          <Field
            ref={refs.phone}
            id="phone"
            label="Phone number"
            icon={Smartphone}
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            placeholder="024 123 4567"
            value={form.phone}
            onChange={(e) => update("phone", formatGhanaPhone(e.target.value))}
            error={errors.phone}
            hint="You'll use this number to sign in"
          />

          <div className="space-y-2">
            <Field
              ref={refs.whatsapp}
              id="whatsapp"
              label="WhatsApp number"
              optional
              icon={MessageCircle}
              type="tel"
              inputMode="tel"
              placeholder="024 123 4567"
              value={whatsappValue}
              disabled={whatsappSameAsPhone}
              onChange={(e) => update("whatsapp", formatGhanaPhone(e.target.value))}
              error={errors.whatsapp}
              hint="So the administrator can message you to confirm a few details before approving your account."
              className={whatsappSameAsPhone ? "bg-neutral-50 text-neutral-500" : undefined}
            />
            <label className="flex min-h-[32px] cursor-pointer items-center gap-2.5 text-sm text-neutral-700">
              <input
                type="checkbox"
                checked={whatsappSameAsPhone}
                onChange={(e) => {
                  setWhatsappSameAsPhone(e.target.checked);
                  if (errors.whatsapp) setErrors((x) => ({ ...x, whatsapp: undefined }));
                }}
                className="h-5 w-5 rounded border-neutral-300 accent-amber-500"
              />
              Same as my phone number
            </label>
          </div>

          <PasswordField
            ref={refs.password}
            id="password"
            label="Password"
            icon={Lock}
            autoComplete="new-password"
            placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
            value={form.password}
            onChange={(e) => update("password", e.target.value)}
            error={errors.password}
            hint={passwordHint(form.password.length)}
          />

          <PasswordField
            ref={refs.confirmPassword}
            id="confirmPassword"
            label="Confirm password"
            icon={Lock}
            autoComplete="new-password"
            placeholder="Type it again"
            value={form.confirmPassword}
            onChange={(e) => update("confirmPassword", e.target.value)}
            error={errors.confirmPassword}
            hint={
              form.confirmPassword && form.confirmPassword === form.password ? (
                <span className="inline-flex items-center gap-1 text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Passwords match
                </span>
              ) : undefined
            }
          />

          <div className="rounded-xl border border-neutral-200">
            <button
              type="button"
              onClick={() => setShowSellerOptions((v) => !v)}
              aria-expanded={showSellerOptions}
              className="flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl px-4 text-left text-sm font-medium text-neutral-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              <span>
                Selling to others? <span className="font-normal text-neutral-500">(optional)</span>
              </span>
              <ChevronDown
                className={`h-4 w-4 text-neutral-500 transition ${showSellerOptions ? "rotate-180" : ""}`}
              />
            </button>
            {showSellerOptions && (
              <div className="border-t border-neutral-200 p-4">
                <Field
                  ref={refs.username}
                  id="username"
                  label="Shop username"
                  optional
                  icon={AtSign}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="ama-data"
                  value={form.username}
                  onChange={(e) => update("username", cleanUsername(e.target.value))}
                  error={errors.username}
                  hint={
                    <>
                      Your customers buy through{" "}
                      <span className="font-mono text-neutral-700">
                        {siteHost}/buy/{form.username || "your-name"}
                      </span>
                      . Leave it empty and we'll create one for you.
                    </>
                  }
                />
              </div>
            )}
          </div>

          {formError && <FormAlert>{formError}</FormAlert>}

          <div className="space-y-3">
            <button type="submit" className={primaryButtonClass} disabled={isLoading}>
              {isLoading ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  Creating your account…
                </>
              ) : (
                "Create account"
              )}
            </button>
            <p className="text-center text-xs text-neutral-500">
              By creating an account you agree to our{" "}
              <Link to="/terms" className="underline hover:text-neutral-700">
                Terms
              </Link>{" "}
              and{" "}
              <Link to="/privacy-policy" className="underline hover:text-neutral-700">
                Privacy Policy
              </Link>
              .
            </p>
          </div>
        </form>
      </AuthCard>
    </StorefrontLayout>
  );
}
