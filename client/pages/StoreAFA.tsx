import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CheckCircle2, Loader2, TrendingUp, XCircle } from "lucide-react";
import StorefrontLayout from "@/components/StorefrontLayout";
import { getApiUrl } from "@/utils/api-config";
import { formatMoney } from "@/lib/format";
import { getSignedInUser } from "@/utils/session";
import { normalizeGhanaPhone, phoneNumberProblem } from "@shared/phone";

const GHANA_CARD_REGEX = /^GHA-\d{9}-\d$/i;

const EMPTY_FORM = {
  fullName: "",
  phoneNumber: "",
  town: "",
  occupation: "",
  idNumber: "",
  email: "",
};

const inputClass =
  "mt-1 block min-h-[44px] w-full rounded-xl border border-neutral-300 bg-white px-3 text-base text-neutral-900 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-200";

/**
 * MTN AFA registration without an account. The form is held on the server
 * until Paystack confirms the payment; Paystack sends the buyer back here
 * with ?payment=success&reference=… and we confirm it.
 */
export default function StoreAFA() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [user] = useState(getSignedInUser);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [error, setError] = useState("");
  const [isPaying, setIsPaying] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState("");
  const [doneReference, setDoneReference] = useState<string | null>(null);
  // Admin-set customer price; the server charges the same value.
  const [price, setPrice] = useState(20);

  useEffect(() => {
    fetch(getApiUrl("/system/config"))
      .then((res) => res.json())
      .then((data) => {
        const p = Number(data?.data?.afaCustomerPrice);
        if (data?.success && p > 0) setPrice(p);
      })
      .catch(() => {});
  }, []);

  const set = (field: keyof typeof EMPTY_FORM) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((prev) => ({ ...prev, [field]: e.target.value }));

  const confirmPayment = async (reference: string, attempt = 1) => {
    setIsConfirming(true);
    setConfirmError("");
    try {
      const res = await fetch(getApiUrl("/afa/guest/verify"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setDoneReference(reference);
        setSearchParams({});
        return;
      }
      if ((res.status === 202 || data?.data?.retryable) && attempt < 8) {
        await new Promise((r) => setTimeout(r, 3000));
        return confirmPayment(reference, attempt + 1);
      }
      setConfirmError(data.error || "We could not confirm your payment. Please contact support with your reference.");
      setDoneReference(reference);
      setSearchParams({});
    } catch {
      if (attempt < 8) {
        await new Promise((r) => setTimeout(r, 3000));
        return confirmPayment(reference, attempt + 1);
      }
      setConfirmError("We could not reach the server. Your payment is safe. Contact support with your reference.");
      setDoneReference(reference);
      setSearchParams({});
    } finally {
      setIsConfirming(false);
    }
  };

  useEffect(() => {
    const reference = searchParams.get("reference");
    if (searchParams.get("payment") === "success" && reference) {
      void confirmPayment(reference);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!form.fullName.trim() || !form.town.trim() || !form.occupation.trim() || !form.idNumber.trim()) {
      setError("Fill in all the fields.");
      return;
    }
    const phoneProblem = phoneNumberProblem(form.phoneNumber);
    if (phoneProblem) {
      setError(phoneProblem);
      return;
    }
    if (!GHANA_CARD_REGEX.test(form.idNumber.trim())) {
      setError("Enter a valid Ghana Card number in the format GHA-123456789-0.");
      return;
    }
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setError("Enter a valid email for your receipt.");
      return;
    }

    setIsPaying(true);
    try {
      const res = await fetch(getApiUrl("/afa/guest/initialize"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: form.fullName.trim(),
          phoneNumber: normalizeGhanaPhone(form.phoneNumber),
          town: form.town.trim(),
          occupation: form.occupation.trim(),
          idType: "Ghana Card",
          idNumber: form.idNumber.trim().toUpperCase(),
          email: form.email.trim(),
          // Paystack adds &reference=… on the way back.
          callbackUrl: `${window.location.origin}/store/afa?payment=success`,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.data?.authorizationUrl) {
        window.location.href = data.data.authorizationUrl;
        return;
      }
      setError(data.error || "Could not start the payment. Please try again.");
    } catch {
      setError("Network error. Please check your connection and try again.");
    } finally {
      setIsPaying(false);
    }
  };

  return (
    <StorefrontLayout
      productName="MTN AFA Registration"
      nav={[
        { label: "Register", href: "#register" },
        { label: "Track mine", href: "/check-order" },
      ]}
    >
      <section className="bg-gradient-to-br from-blue-800 via-blue-900 to-indigo-950 text-white">
        <div className="container mx-auto max-w-2xl px-4 py-10 text-center sm:py-14">
          <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold">
            <TrendingUp className="h-4 w-4" />
            No account needed
          </span>
          <h1 className="mt-4 text-2xl font-bold leading-tight sm:text-3xl">
            MTN AFA registration
          </h1>
          <p className="mt-3 text-white/80">
            Fill in the details, pay {formatMoney(price)} with Mobile Money or
            card, and we send the registration for approval. Approval is not
            instant. Track it with the reference from your receipt.
          </p>
        </div>
      </section>

      <section id="register" className="container mx-auto max-w-xl px-4 py-8 sm:py-10">
        {isConfirming ? (
          <div className="rounded-2xl border border-neutral-200 p-8 text-center">
            <Loader2 className="mx-auto h-10 w-10 animate-spin text-blue-600" />
            <p className="mt-4 font-semibold text-neutral-900">Confirming your payment...</p>
            <p className="mt-1 text-sm text-neutral-500">Please keep this page open.</p>
          </div>
        ) : doneReference ? (
          <div className="rounded-2xl border border-neutral-200 p-6 text-center">
            {confirmError ? (
              <XCircle className="mx-auto h-12 w-12 text-red-500" />
            ) : (
              <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" />
            )}
            <h2 className="mt-3 text-xl font-bold text-neutral-900">
              {confirmError ? "Payment not confirmed" : "Registration received"}
            </h2>
            <p className="mt-2 text-sm text-neutral-600">
              {confirmError ||
                "We have your registration. It is now waiting for approval, and we will text the number you registered when it is done."}
            </p>
            <p className="mt-4 text-xs font-semibold uppercase text-neutral-400">Your reference</p>
            <p className="font-mono text-sm font-bold text-neutral-900 break-all">{doneReference}</p>
            <p className="mt-1 text-xs text-neutral-500">Keep it safe. You need it to track your registration.</p>
            <Link
              to={`/check-order?ref=${encodeURIComponent(doneReference)}`}
              className="mt-5 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-neutral-900 px-5 font-semibold text-white hover:bg-neutral-800"
            >
              Track my registration
            </Link>
            <button
              type="button"
              onClick={() => {
                setDoneReference(null);
                setConfirmError("");
                setForm({ ...EMPTY_FORM });
              }}
              className="mt-3 text-sm font-semibold text-blue-700 hover:underline"
            >
              Register another person
            </button>
          </div>
        ) : (
          <form onSubmit={startPayment} className="rounded-2xl border border-neutral-200 p-5 sm:p-6">
            <div className="flex items-baseline justify-between">
              <h2 className="text-lg font-bold text-neutral-900">Registration details</h2>
              <span className="text-lg font-extrabold text-neutral-900">{formatMoney(price)}</span>
            </div>
            {user && (
              <p className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                You're signed in.{" "}
                <Link to="/afa-registration" className="font-semibold underline">
                  Register from your wallet
                </Link>{" "}
                instead.
              </p>
            )}
            <div className="mt-4 space-y-4">
              <label className="block text-sm font-medium text-neutral-800">
                Full name
                <input className={inputClass} value={form.fullName} onChange={set("fullName")} autoComplete="name" />
              </label>
              <label className="block text-sm font-medium text-neutral-800">
                MTN number to register
                <input
                  className={inputClass}
                  value={form.phoneNumber}
                  onChange={set("phoneNumber")}
                  inputMode="tel"
                  placeholder="024 123 4567"
                />
              </label>
              <label className="block text-sm font-medium text-neutral-800">
                Town
                <input className={inputClass} value={form.town} onChange={set("town")} />
              </label>
              <label className="block text-sm font-medium text-neutral-800">
                Occupation
                <input className={inputClass} value={form.occupation} onChange={set("occupation")} />
              </label>
              <label className="block text-sm font-medium text-neutral-800">
                Ghana Card number
                <input
                  className={inputClass}
                  value={form.idNumber}
                  onChange={set("idNumber")}
                  placeholder="GHA-123456789-0"
                  autoCapitalize="characters"
                />
                <span className="mt-1 block text-xs text-neutral-500">Only Ghana Card is accepted for MTN AFA.</span>
              </label>
              <label className="block text-sm font-medium text-neutral-800">
                Email for your receipt (optional)
                <input
                  className={inputClass}
                  value={form.email}
                  onChange={set("email")}
                  type="email"
                  autoComplete="email"
                />
              </label>
            </div>
            {error && (
              <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>
            )}
            <button
              type="submit"
              disabled={isPaying}
              className="mt-5 inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-5 text-lg font-bold text-neutral-900 hover:bg-amber-300 disabled:opacity-60"
            >
              {isPaying && <Loader2 className="h-5 w-5 animate-spin" />}
              Pay {formatMoney(price)} and register
            </button>
            <p className="mt-3 text-center text-xs text-neutral-500">
              If a registration is not approved, contact support on WhatsApp with
              your reference for a refund.
            </p>
          </form>
        )}
      </section>
    </StorefrontLayout>
  );
}
