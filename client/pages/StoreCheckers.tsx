import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  BadgeCheck,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  GraduationCap,
  Loader2,
  Printer,
  ShieldCheck,
  Ticket,
  Users,
} from "lucide-react";
import StorefrontLayout from "@/components/StorefrontLayout";
import { getApiUrl } from "@/utils/api-config";
import { formatMoney } from "@/lib/format";
import { normalizeGhanaPhone, phoneNumberProblem } from "@shared/phone";

interface CheckerProduct {
  id: string;
  type: string;
  name: string;
  description?: string;
  price: number;
  stock: number;
  isActive: boolean;
  bulkTiers?: { min_quantity: number; unit_price: number }[];
}

const STEPS = [
  {
    title: "Pick your checker",
    body: "Choose WASSCE School, WASSCE Private, or BECE. Buy one or a whole batch.",
  },
  {
    title: "Pay securely",
    body: "Pay with Mobile Money or card. Wallet pays instantly once you are signed in.",
  },
  {
    title: "Vouchers appear immediately",
    body: "Every serial number and PIN is shown on screen the moment payment clears.",
  },
  {
    title: "Check your result",
    body: "Use the serial and PIN on the official WAEC results portal whenever you are ready.",
  },
];

const FAQS = [
  {
    q: "Which checkers do you sell?",
    a: "WASSCE School, WASSCE Private, and BECE result checkers. Availability and prices are confirmed on this page before you pay.",
  },
  {
    q: "How quickly do I get my voucher?",
    a: "Instantly. The serial number and PIN are displayed on screen immediately after payment. No waiting, no email delivery delay.",
  },
  {
    q: "Can I buy for a school or in bulk?",
    a: "Yes. Buy several checkers in one order and you get every serial number and PIN on screen. Larger quantities get a lower price per checker, shown on the product card before you pay.",
  },
  {
    q: "What do I need to check my result?",
    a: "The serial number and PIN from your voucher, plus your index number and date of birth on the official WAEC results portal.",
  },
  {
    q: "Do you ask for my result details?",
    a: "No. We sell vouchers only and never request your index number, date of birth, PIN, or any examination credentials.",
  },
];

const MAX_QUANTITY = 100;

/** Cheapest unit price available for a quantity, for the live total display. */
function unitPriceFor(product: CheckerProduct, quantity: number): { price: number; tier: number | null } {
  let best: { min_quantity: number; unit_price: number } | null = null;
  for (const t of product.bulkTiers) {
    if (t.min_quantity <= quantity && (!best || t.min_quantity > best.min_quantity)) best = t;
  }
  return best
    ? { price: Number(best.unit_price), tier: Number(best.min_quantity) }
    : { price: product.price, tier: null };
}

export default function StoreCheckers() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [products, setProducts] = useState<CheckerProduct[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // ── Guest checkout state ──────────────────────────────────────────────
  const [buyingType, setBuyingType] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [buyerPhone, setBuyerPhone] = useState("");
  const [buyerEmail, setBuyerEmail] = useState("");
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [checkoutError, setCheckoutError] = useState("");
  const [payReference, setPayReference] = useState("");
  const [isConfirming, setIsConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState("");
  const [delivered, setDelivered] = useState<{ type: string; pins: { serial: string; pin: string }[] } | null>(null);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  // Live pricing for the open checkout dialog: the highest qualifying bulk
  // tier wins, otherwise the standard price. The server re-computes this —
  // this is display only.
  const checkoutProduct = products.find((p) => p.type === buyingType) || null;
  const checkoutPricing = checkoutProduct
    ? unitPriceFor(checkoutProduct, quantity)
    : { price: 0, tier: null as number | null };
  const currentUnitPrice = checkoutPricing.price;
  const currentTier = checkoutPricing.tier;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(getApiUrl("/checkers"), {
          headers: { "Content-Type": "application/json" },
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok && data.success && Array.isArray(data.data)) {
          setProducts(
            data.data.map((p: any) => ({
              id: String(p.id ?? p.type),
              type: String(p.type || ""),
              name: String(p.name || p.type || "Checker"),
              description: p.description ? String(p.description) : undefined,
              price: Number(p.price || 0),
              stock: Number(p.stock || 0),
              isActive: p.isActive !== false && p.is_active !== false,
              bulkTiers: Array.isArray(p.bulkTiers)
                ? p.bulkTiers.map((t: any) => ({
                    min_quantity: Number(t.min_quantity || 0),
                    unit_price: Number(t.unit_price || 0),
                  }))
                : [],
            })),
          );
        }
      } catch {
        // Keep the static product copy; prices simply show "see price".
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Every "buy" action on this page opens the checkout modal — the same
  // dialog for guests and signed-in users alike. Nobody gets shipped to a
  // different page to buy.
  const buyNow = () => {
    const firstInStock = products.find((p) => p.isActive && p.stock > 0);
    if (!firstInStock) return;
    setBuyingType(firstInStock.type);
    setQuantity(1);
    setCheckoutError("");
  };

  // ── Guest checkout ────────────────────────────────────────────────────
  // Anyone can buy here with Paystack — no account. Returned from Paystack,
  // ?payment=success&reference=… verifies the charge and reveals the voucher.
  const confirmGuestOrder = async (reference: string, attempt = 1) => {
    setIsConfirming(true);
    setConfirmError("");
    try {
      const res = await fetch(getApiUrl("/checkers/guest/verify"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setDelivered({
          type: data.data?.type || "WASSCE",
          pins: Array.isArray(data.data?.pins) ? data.data.pins : [],
        });
        setPayReference(reference);
        setSearchParams({});
        return;
      }
      if ((res.status === 202 || data?.data?.retryable) && attempt < 8) {
        await new Promise((r) => setTimeout(r, 3000));
        return confirmGuestOrder(reference, attempt + 1);
      }
      setConfirmError(data.error || "We could not confirm your payment. Please contact support with your reference.");
      setPayReference(reference);
      setSearchParams({});
    } catch {
      if (attempt < 8) {
        await new Promise((r) => setTimeout(r, 3000));
        return confirmGuestOrder(reference, attempt + 1);
      }
      setConfirmError("We could not reach the server. Your payment is safe. Contact support with your reference.");
      setPayReference(reference);
      setSearchParams({});
    } finally {
      setIsConfirming(false);
    }
  };

  useEffect(() => {
    const paymentStatus = searchParams.get("payment");
    const reference = searchParams.get("reference");
    if (paymentStatus === "success" && reference) {
      void confirmGuestOrder(reference);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startGuestCheckout = async () => {
    if (!buyingType) return;
    setIsCheckingOut(true);
    setCheckoutError("");
    try {
      const phoneProblem = phoneNumberProblem(buyerPhone);
      if (phoneProblem) {
        setCheckoutError(phoneProblem);
        setIsCheckingOut(false);
        return;
      }
      if (buyerEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail.trim())) {
        setCheckoutError("Enter a valid email for your receipt.");
        setIsCheckingOut(false);
        return;
      }
      const res = await fetch(getApiUrl("/checkers/guest/initialize"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: buyingType,
          quantity,
          phoneNumber: normalizeGhanaPhone(buyerPhone),
          email: buyerEmail.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.data?.authorizationUrl) {
        // Straight to Paystack — the return URL brings them back here.
        window.location.href = data.data.authorizationUrl;
        return;
      }
      setCheckoutError(data.error || "Could not start checkout. Please try again.");
    } catch {
      setCheckoutError("Network error. Please check your connection and try again.");
    } finally {
      setIsCheckingOut(false);
    }
  };

  const copyToClipboard = async (text: string, index: number) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIndex(index);
      setTimeout(() => setCopiedIndex(null), 2000);
    } catch {
      // Clipboard blocked — the text is selectable on screen.
    }
  };

  // ── Paystack-return screens take over the page ────────────────────────
  if (isConfirming) {
    return (
      <StorefrontLayout productName="Result Checkers" nav={[]}>
        <div className="flex min-h-[60vh] items-center justify-center p-4">
          <div className="text-center">
            <Loader2 className="mx-auto h-10 w-10 animate-spin text-violet-600" />
            <h1 className="mt-4 text-xl font-bold text-neutral-900">Confirming your payment…</h1>
            <p className="mt-2 text-sm text-neutral-500">Do not close this page.</p>
          </div>
        </div>
      </StorefrontLayout>
    );
  }

  if (delivered) {
    return (
      <StorefrontLayout productName="Result Checkers" nav={[]}>
        <div className="container mx-auto max-w-lg px-4 py-12">
          <div className="text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100">
              <CheckCircle2 className="h-9 w-9 text-emerald-600" />
            </div>
            <h1 className="mt-4 text-2xl font-extrabold text-neutral-900">Your checker is ready</h1>
            <p className="mt-2 text-sm text-neutral-500">
              {delivered.type} · {delivered.pins.length} voucher{delivered.pins.length > 1 ? "s" : ""}
            </p>
          </div>

          <div className="mt-6 space-y-3">
            {delivered.pins.map((v, i) => (
              <div key={i} className="rounded-xl border border-neutral-200 bg-white p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase text-neutral-400">
                    Serial {i + 1}
                  </span>
                  <button
                    onClick={() => copyToClipboard(`${v.serial} ${v.pin}`, i)}
                    className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 px-2 py-1 text-xs font-semibold text-neutral-600 hover:bg-neutral-50"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {copiedIndex === i ? "Copied" : "Copy"}
                  </button>
                </div>
                <p className="mt-2 font-mono text-lg font-bold tracking-wide text-neutral-900">{v.serial}</p>
                <p className="mt-1 text-xs font-semibold uppercase text-neutral-400">PIN</p>
                <p className="font-mono text-lg font-bold tracking-wide text-neutral-900">{v.pin}</p>
              </div>
            ))}
          </div>

          <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <p className="font-semibold">Save your payment reference</p>
            <p className="mt-1 break-all font-mono text-xs">{payReference}</p>
            <p className="mt-2 text-xs text-amber-800">
              You can retrieve these vouchers any time with this reference on the
              order lookup page.
            </p>
            <Link
              to="/check-order"
              className="mt-3 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-amber-500 px-4 font-semibold text-white hover:bg-amber-600"
            >
              Go to order lookup
            </Link>
          </div>

          <p className="mt-6 text-center text-sm text-neutral-600">
            Use the serial and PIN on the{" "}
            <a
              href="https://eresults.waecgh.org/"
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-violet-700 underline underline-offset-2"
            >
              official WAEC results portal
            </a>
            .
          </p>
        </div>
      </StorefrontLayout>
    );
  }

  if (confirmError) {
    return (
      <StorefrontLayout productName="Result Checkers" nav={[]}>
        <div className="container mx-auto max-w-lg px-4 py-12">
          <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center">
            <h1 className="text-lg font-bold text-red-900">Check your payment</h1>
            <p className="mt-2 text-sm text-red-800">{confirmError}</p>
            {payReference && (
              <p className="mt-3 break-all font-mono text-xs text-red-700">Reference: {payReference}</p>
            )}
            <div className="mt-5 flex flex-col gap-2">
              <Link
                to="/check-order"
                className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-neutral-900 px-4 font-semibold text-white"
              >
                Look up my order
              </Link>
              <Link
                to="/store/checkers"
                className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-neutral-300 bg-white px-4 font-semibold text-neutral-800"
              >
                Back to checkers
              </Link>
            </div>
          </div>
        </div>
      </StorefrontLayout>
    );
  }

  return (
    <StorefrontLayout
      productName="Result Checkers"
      nav={[
        { label: "Buy a checker", href: "#buy" },
        { label: "How it works", href: "#how" },
        { label: "FAQs", href: "#faqs" },
        { label: "Find my voucher", href: "/check-order" },
      ]}
    >
      {/* Hero */}
      <section className="bg-gradient-to-br from-violet-700 via-violet-800 to-indigo-900 text-white">
        <div className="container mx-auto px-4 py-10 sm:py-14">
          <div className="mx-auto max-w-3xl text-center">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold">
              <GraduationCap className="h-4 w-4" />
              WASSCE & BECE
            </span>
            <h1 className="mt-4 text-2xl font-bold leading-tight sm:text-3xl">
              Result checker vouchers, delivered instantly.
            </h1>
            <p className="mt-4 text-base text-white/80 sm:text-lg">
              Buy your serial number and PIN here, then check your results on
              the official WAEC portal. Pay with Mobile Money or card. The
              voucher appears on screen the second payment clears.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <button
                onClick={buyNow}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-6 font-bold text-neutral-900 transition hover:bg-amber-300 sm:w-auto"
              >
                <Ticket className="h-5 w-5" />
                Buy a checker
              </button>
              <Link
                to="/check-order"
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-white/25 bg-white/10 px-6 font-semibold text-white transition hover:bg-white/20 sm:w-auto"
              >
                Find my voucher
              </Link>
            </div>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-white/70">
              <span className="inline-flex items-center gap-1.5">
                <BadgeCheck className="h-4 w-4 text-emerald-400" /> Genuine vouchers
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-4 w-4 text-emerald-400" /> Instant delivery
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-emerald-400" /> Secure payment
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Catalogue */}
      <section id="buy" className="container mx-auto px-4 py-10 sm:py-12">
        <div className="mb-8 text-center">
          <h2 className="text-xl font-bold">Available checkers</h2>
          <p className="mt-2 text-neutral-500">
            Live prices and stock. Every voucher includes a serial number and PIN.
          </p>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
          </div>
        ) : products.length === 0 ? (
          <div className="rounded-2xl border border-neutral-200 bg-neutral-50 p-8 text-center">
            <p className="text-neutral-600">
              Vouchers are being restocked. Message support on WhatsApp and we
              will confirm availability for you.
            </p>
          </div>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {products.map((p) => {
              const soldOut = !p.isActive || p.stock <= 0;
              return (
                <div
                  key={p.id}
                  className={`flex flex-col rounded-2xl border p-6 transition ${
                    soldOut
                      ? "border-dashed border-neutral-300 bg-neutral-50 opacity-75"
                      : "border-neutral-200 hover:-translate-y-1 hover:shadow-lg"
                  }`}
                >
                  <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-violet-100 text-violet-700">
                    <Ticket className="h-5 w-5" />
                  </span>
                  <h3 className="mt-4 text-lg font-bold text-neutral-900">{p.name}</h3>
                  <p className="mt-1 flex-1 text-sm text-neutral-500">
                    {p.description || "Serial number and PIN delivered instantly after payment."}
                  </p>
                  <div className="mt-4">
                    <p className="text-2xl font-extrabold text-neutral-900">
                      {p.price > 0 ? formatMoney(p.price) : "See price"}
                    </p>
                    <p className={`mt-1 text-xs font-semibold ${soldOut ? "text-red-600" : "text-emerald-600"}`}>
                      {soldOut ? "Out of stock" : `In stock · ${p.stock} available`}
                    </p>
                    {(p.bulkTiers || []).length > 0 && (
                      <ul className="mt-2 space-y-0.5">
                        {(p.bulkTiers || [])
                          .slice()
                          .sort((a, b) => b.min_quantity - a.min_quantity)
                          .map((tier) => (
                            <li key={tier.min_quantity} className="text-xs text-violet-700">
                              {tier.min_quantity}+ → {formatMoney(tier.unit_price)} each
                            </li>
                          ))}
                      </ul>
                    )}
                  </div>
                  <button
                    onClick={() => {
                      setBuyingType(p.type);
                      setQuantity(1);
                      setCheckoutError("");
                    }}
                    disabled={soldOut}
                    className={`mt-4 min-h-[44px] w-full rounded-xl font-semibold transition ${
                      soldOut
                        ? "cursor-not-allowed bg-neutral-200 text-neutral-500"
                        : "bg-violet-700 text-white hover:bg-violet-800"
                    }`}
                  >
                    {soldOut ? "Out of stock" : "Buy with Paystack"}
                  </button>
                </div>
              );
            })}
          </div>
        )}

            <div className="mt-8 rounded-2xl border border-violet-200 bg-violet-50 p-5 text-center">
              <p className="text-sm font-semibold text-violet-900">Buying for a school or business?</p>
              <p className="mt-1 text-sm text-violet-800">
                Order several checkers in one payment here, or message support on
                WhatsApp for a tailored rate on large volumes.
              </p>
              <button
                onClick={() => {
                  const firstInStock = products.find((p) => p.isActive && p.stock > 0);
                  if (firstInStock) {
                    setBuyingType(firstInStock.type);
                    setQuantity(2);
                    setCheckoutError("");
                  }
                }}
                disabled={!products.some((p) => p.isActive && p.stock > 0)}
                className="mt-3 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-violet-700 px-6 font-semibold text-white hover:bg-violet-800 disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-500"
              >
                <Users className="mr-2 h-4 w-4" />
                Buy several
              </button>
            </div>
      </section>

      {/* How it works */}
      <section id="how" className="bg-neutral-50 py-10 sm:py-12">
        <div className="container mx-auto px-4">
          <div className="mb-8 text-center">
            <h2 className="text-xl font-bold">How it works</h2>
            <p className="mt-2 text-neutral-500">Four steps, no waiting.</p>
          </div>
          <ol className="mx-auto grid max-w-4xl gap-4 sm:grid-cols-2">
            {STEPS.map((step, i) => (
              <li key={step.title} className="flex gap-3 rounded-2xl border border-neutral-200 bg-white p-5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-violet-100 text-sm font-bold text-violet-700">
                  {i + 1}
                </span>
                <div>
                  <h3 className="font-bold text-neutral-900">{step.title}</h3>
                  <p className="mt-1 text-sm text-neutral-600">{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* FAQ */}
      <section id="faqs" className="container mx-auto px-4 py-10 sm:py-12">
        <div className="mx-auto max-w-2xl">
          <div className="mb-8 text-center">
            <h2 className="text-xl font-bold">Good to know</h2>
            <p className="mt-2 text-neutral-500">Answers to what buyers ask most.</p>
          </div>
          <div className="divide-y divide-neutral-200">
            {FAQS.map((f) => (
              <details key={f.q} className="group py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
                  <span className="font-medium text-neutral-900">{f.q}</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-neutral-400 transition group-open:rotate-180" />
                </summary>
                <p className="mt-2 text-sm leading-relaxed text-neutral-600">{f.a}</p>
              </details>
            ))}
          </div>
          <div className="mt-8 rounded-2xl border border-neutral-200 bg-neutral-50 p-5 text-center">
            <Printer className="mx-auto h-6 w-6 text-neutral-400" />
            <p className="mt-2 text-sm text-neutral-600">
              Already bought? Your voucher can be viewed or printed again any time
              from your order history.
            </p>
            <Link
              to="/check-order"
              className="mt-2 inline-block text-sm font-semibold text-violet-700 underline underline-offset-2"
            >
              Retrieve a previous purchase
            </Link>
          </div>
        </div>
      </section>
      {/* Guest checkout dialog — Paystack, no account */}
      {buyingType && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
          <div className="w-full max-w-md rounded-t-2xl bg-white p-5 sm:rounded-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-neutral-900">
                  Buy {buyingType} checker
                </h2>
                <p className="mt-0.5 text-xs text-neutral-500">
                  No account needed. Pay with card or Mobile Money.
                </p>
              </div>
              <button
                onClick={() => setBuyingType(null)}
                aria-label="Close"
                className="rounded-lg p-1.5 text-neutral-400 hover:bg-neutral-100"
              >
                ✕
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div>
                <label className="text-sm font-semibold text-neutral-700">Quantity</label>
                <div className="mt-1.5 flex items-center gap-3">
                  <button
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    className="h-11 w-11 rounded-lg border border-neutral-300 text-lg font-bold text-neutral-700 disabled:opacity-40"
                    disabled={quantity <= 1}
                  >
                    −
                  </button>
                  <span className="w-10 text-center text-lg font-bold">{quantity}</span>
                  <button
                    onClick={() => setQuantity((q) => Math.min(10, q + 1))}
                    className="h-11 w-11 rounded-lg border border-neutral-300 text-lg font-bold text-neutral-700 disabled:opacity-40"
                    disabled={quantity >= MAX_QUANTITY}
                  >
                    +
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="guest-phone" className="text-sm font-semibold text-neutral-700">
                  Phone number
                </label>
                <input
                  id="guest-phone"
                  type="tel"
                  inputMode="numeric"
                  placeholder="024 123 4567"
                  value={buyerPhone}
                  onChange={(e) => setBuyerPhone(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-3 text-base focus:border-violet-500 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
                />
              </div>

              <div>
                <label htmlFor="guest-email" className="text-sm font-semibold text-neutral-700">
                  Email for your receipt (optional)
                </label>
                <input
                  id="guest-email"
                  type="email"
                  placeholder="you@email.com"
                  value={buyerEmail}
                  onChange={(e) => setBuyerEmail(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-neutral-300 px-3 py-3 text-base focus:border-violet-500 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
                />
              </div>

              <div className="rounded-xl bg-neutral-50 p-3">
                <div className="flex justify-between text-sm">
                  <span className="text-neutral-600">Total to pay</span>
                  <span className="font-bold text-neutral-900">
                    {formatMoney(currentUnitPrice * quantity)}
                  </span>
                </div>
                {currentTier !== null ? (
                  <p className="mt-1 text-xs font-medium text-emerald-700">
                    Bulk price: {formatMoney(currentUnitPrice)} each ({currentTier}+)
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-neutral-500">
                    {formatMoney(currentUnitPrice)} each. Buy more for a lower price per checker.
                  </p>
                )}
                <p className="mt-1 text-xs text-neutral-500">
                  Vouchers are shown immediately after payment.
                </p>
              </div>

              {checkoutError && (
                <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{checkoutError}</p>
              )}

              <button
                onClick={startGuestCheckout}
                disabled={isCheckingOut}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-violet-700 font-bold text-white hover:bg-violet-800 disabled:opacity-60"
              >
                {isCheckingOut ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Starting payment…
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-5 w-5" />
                    Pay with Paystack
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </StorefrontLayout>
  );
}
