/**
 * Just Ask Data — Animated Homepage
 * Reference design + rich animations:
 *   - Scroll fade-up on every section
 *   - Animated counter stats
 *   - Pulsing live badge
 *   - Shimmer CTA button
 *   - Floating particles in hero
 *   - Staggered service card entrance
 *   - Slide-in trust items
 *   - Phone mockup float animation
 */
import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight, Wifi, CheckCircle, Zap, Shield,
  Headphones, Handshake, User, UserPlus, BarChart2,
  ChevronDown, Users, TrendingUp, Globe, Menu, X,
} from "lucide-react";
import { getSignedInUser, accountHomeFor } from "@/utils/session";
import { SUPPORT_WHATSAPP } from "@/components/StorefrontLayout";
import { cn } from "@/lib/utils";

const NAVY        = "#0f1f3d";
const NAVY2       = "#162547";
const YELLOW      = "#fbbf24";
const YELLOW_DARK = "#d97706";
const BLUE        = "#1d4ed8";

// ── Fade-up on scroll ─────────────────────────────────────────────────────────
function useFadeUp(delay = 0) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.opacity = "0";
    el.style.transform = "translateY(32px)";
    el.style.transition = `opacity 0.65s cubic-bezier(0.16,1,0.3,1) ${delay}ms, transform 0.65s cubic-bezier(0.16,1,0.3,1) ${delay}ms`;
    const obs = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          el.style.opacity = "1";
          el.style.transform = "translateY(0)";
          obs.disconnect();
        }
      },
      { threshold: 0.07 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [delay]);
  return ref;
}

// ── Animated counter ──────────────────────────────────────────────────────────
function Counter({ target, suffix = "" }: { target: number; suffix?: string }) {
  const [count, setCount] = useState(0);
  const spanRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = spanRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      obs.disconnect();
      const duration = 1600;
      const startTime = performance.now();
      const tick = (now: number) => {
        const p = Math.min((now - startTime) / duration, 1);
        const eased = 1 - Math.pow(1 - p, 3);
        setCount(Math.floor(eased * target));
        if (p < 1) requestAnimationFrame(tick);
        else setCount(target);
      };
      requestAnimationFrame(tick);
    }, { threshold: 0.5 });
    obs.observe(el);
    return () => obs.disconnect();
  }, [target]);
  return <span ref={spanRef}>{count.toLocaleString()}{suffix}</span>;
}

// ── Floating particle ─────────────────────────────────────────────────────────
function Particle({ x, y, size, dur, delay }: { x: number; y: number; size: number; dur: number; delay: number }) {
  return (
    <div
      className="absolute rounded-full pointer-events-none"
      style={{
        left: `${x}%`, top: `${y}%`,
        width: size, height: size,
        background: YELLOW,
        opacity: 0.15,
        animation: `floatUp ${dur}s ease-in-out ${delay}s infinite alternate`,
      }}
    />
  );
}

// ── NetLogo: shows real logo, falls back to text if image fails ──────────────
function NetLogo({ src, alt, fallback }: { src: string; alt: string; fallback: React.ReactNode }) {
  const [err, setErr] = React.useState(false);
  return err ? <>{fallback}</> : (
    <img src={src} alt={alt}
      className="h-9 w-auto max-w-[80px] object-contain"
      onError={() => setErr(true)} />
  );
}

// ── Services data ─────────────────────────────────────────────────────────────
const SERVICES = [
  {
    icon: <NetLogo
      src="https://upload.wikimedia.org/wikipedia/commons/thumb/9/93/MTN_Logo.png/240px-MTN_Logo.png"
      alt="MTN"
      fallback={<span className="text-xl font-black" style={{ color: "#ffcb00" }}>MTN</span>}
    />,
    label: "MTN Data Bundles",
    href: "/packages?network=mtn",
  },
  {
    icon: <NetLogo
      src="https://upload.wikimedia.org/wikipedia/commons/thumb/f/fc/Telecel_logo_2024.png/240px-Telecel_logo_2024.png"
      alt="Telecel"
      fallback={<span className="text-base font-black" style={{ color: "#e60000" }}>telecel</span>}
    />,
    label: "Telecel Data Bundles",
    href: "/packages?network=telecel",
  },
  {
    icon: <NetLogo
      src="https://upload.wikimedia.org/wikipedia/commons/thumb/5/5b/AirtelTigo_logo.png/240px-AirtelTigo_logo.png"
      alt="AirtelTigo"
      fallback={<span className="text-sm font-black italic" style={{ color: "#0070c0" }}>airtel<span style={{ color: "#e60000" }}>tigo</span></span>}
    />,
    label: "AirtelTigo Data Bundles",
    href: "/packages?network=at-ishare",
  },
  {
    icon: (
      <div className="flex h-9 w-9 items-center justify-center rounded-lg text-white text-xs font-black shadow-sm"
        style={{ background: "#0070c0" }}>SLTV</div>
    ),
    label: "SLTV Decoder & Renewal",
    href: "/services",
  },
  {
    icon: <NetLogo
      src="https://upload.wikimedia.org/wikipedia/commons/thumb/0/0e/DSTV_logo.svg/240px-DSTV_logo.svg.png"
      alt="DSTV"
      fallback={<span className="text-base font-black" style={{ color: "#0070c0" }}>DSTV</span>}
    />,
    label: "DSTV Renewal",
    href: "/services",
  },
  {
    icon: <NetLogo
      src="https://upload.wikimedia.org/wikipedia/commons/thumb/0/08/Netflix_2015_logo.svg/240px-Netflix_2015_logo.svg.png"
      alt="Netflix"
      fallback={<span className="text-base font-black" style={{ color: "#e50914" }}>NETFLIX</span>}
    />,
    label: "Netflix Subscription",
    href: "/services",
  },
  {
    icon: <Wifi className="h-6 w-6" style={{ color: BLUE }} />,
    label: "BCE & WASI Result Checker",
    href: "/checkers",
  },
];

const TRUST = [
  { icon: Shield,     label: "100% Secure",      sub: "Transactions" },
  { icon: Zap,        label: "Instant Delivery",  sub: "24/7" },
  { icon: Headphones, label: "Dedicated Support", sub: "Always Here" },
  { icon: Handshake,  label: "Trusted by",        sub: "Thousands of Ghanaians" },
];

const STATS = [
  { icon: Users,      label: "Active Agents",    value: 5000,  suffix: "+" },
  { icon: Zap,        label: "Orders Delivered", value: 50000, suffix: "+" },
  { icon: TrendingUp, label: "Uptime",           value: 99,    suffix: "%" },
  { icon: Globe,      label: "Networks",         value: 5,     suffix: "" },
];

const PARTICLES = [
  { x: 5,  y: 15, size: 8,  dur: 3.2, delay: 0   },
  { x: 15, y: 60, size: 5,  dur: 2.8, delay: 0.5 },
  { x: 25, y: 35, size: 10, dur: 4.0, delay: 1.0 },
  { x: 55, y: 20, size: 6,  dur: 3.5, delay: 0.3 },
  { x: 70, y: 70, size: 8,  dur: 2.5, delay: 0.8 },
  { x: 85, y: 40, size: 5,  dur: 3.8, delay: 1.2 },
  { x: 90, y: 10, size: 7,  dur: 3.0, delay: 0.2 },
  { x: 45, y: 80, size: 4,  dur: 4.2, delay: 0.7 },
];

export default function StoreIndex() {
  const user = getSignedInUser();
  const supportUrl = `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent("Hello Just Ask Data, I need help.")}`;

  // Mobile menu state
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileBundlesOpen, setMobileBundlesOpen] = useState(false);

  // Section refs
  const heroTextRef  = useFadeUp(100);
  const heroCardRef  = useFadeUp(300);
  const servicesTitleRef = useFadeUp(0);
  const trustRef     = useFadeUp(0);
  const statsRef     = useFadeUp(0);
  const ctaRef       = useFadeUp(0);

  return (
    <div className="min-h-screen bg-white overflow-x-hidden">

      {/* ── Keyframe styles injected once ── */}
      <style>{`
        @keyframes floatUp {
          0%   { transform: translateY(0px) scale(1); }
          100% { transform: translateY(-18px) scale(1.15); }
        }
        @keyframes shimmer {
          0%   { background-position: -200% center; }
          100% { background-position: 200% center; }
        }
        @keyframes phoneBob {
          0%, 100% { transform: translateY(0px); }
          50%       { transform: translateY(-10px); }
        }
        @keyframes pulseDot {
          0%, 100% { transform: scale(1); opacity: 0.75; }
          50%       { transform: scale(2); opacity: 0; }
        }
        @keyframes slideLeft {
          from { opacity: 0; transform: translateX(-24px); }
          to   { opacity: 1; transform: translateX(0); }
        }
        @keyframes slideRight {
          from { opacity: 0; transform: translateX(24px); }
          to   { opacity: 1; transform: translateX(0); }
        }
        @keyframes scaleIn {
          from { opacity: 0; transform: scale(0.9); }
          to   { opacity: 1; transform: scale(1); }
        }
        .phone-bob { animation: phoneBob 3.5s ease-in-out infinite; }
        .shimmer-btn {
          background: linear-gradient(90deg, ${YELLOW} 0%, #fde68a 40%, ${YELLOW} 60%, ${YELLOW_DARK} 100%);
          background-size: 200% auto;
          animation: shimmer 2.5s linear infinite;
        }
        .service-card {
          opacity: 0;
          animation: scaleIn 0.5s cubic-bezier(0.16,1,0.3,1) forwards;
        }
        .trust-item {
          opacity: 0;
          animation: slideLeft 0.55s cubic-bezier(0.16,1,0.3,1) forwards;
        }
        .stat-card {
          opacity: 0;
          animation: scaleIn 0.55s cubic-bezier(0.16,1,0.3,1) forwards;
        }
      `}</style>

      {/* ══════════════════════════════════════
          NAVBAR — with dropdowns + mobile menu
      ══════════════════════════════════════ */}
      <header style={{ background: NAVY }} className="sticky top-0 z-50 shadow-lg">
        <div className="container mx-auto flex h-14 items-center justify-between gap-3 px-4">

          {/* Logo */}
          <Link to="/" className="flex items-center gap-2 shrink-0 group">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg transition-transform group-hover:scale-110"
              style={{ background: YELLOW }}>
              <BarChart2 className="h-4 w-4" style={{ color: NAVY }} />
            </div>
            <div className="leading-tight">
              <p className="text-sm font-black text-white leading-none">Just Ask Data</p>
              <p className="text-[9px] leading-none mt-0.5" style={{ color: YELLOW }}>Jehucal e-Business Centre</p>
            </div>
          </Link>

          {/* Desktop nav */}
          <nav className="hidden lg:flex items-center gap-1 text-sm font-medium">
            {/* Home */}
            <Link to="/"
              className="flex items-center gap-1 rounded-md px-3 py-1.5 font-bold text-sm transition-transform hover:scale-105"
              style={{ background: YELLOW, color: NAVY }}>
              🏠 Home
            </Link>

            {/* Data Bundles dropdown */}
            <div className="relative group">
              <button
                className="flex items-center gap-1 px-3 py-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded-md transition-all text-sm">
                Data Bundles <ChevronDown className="h-3.5 w-3.5 group-hover:rotate-180 transition-transform duration-200" />
              </button>
              {/* Dropdown panel */}
              <div className="absolute left-0 top-full mt-1 w-56 rounded-xl shadow-2xl overflow-hidden opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 translate-y-1 group-hover:translate-y-0"
                style={{ background: NAVY2, border: `1px solid ${YELLOW}33` }}>
                {[
                  { label: "MTN Normal",     href: "/packages?network=mtn",         color: "#ffcb00" },
                  { label: "MTN Express",    href: "/packages?network=mtn-express",  color: "#f59e0b" },
                  { label: "Telecel",        href: "/packages?network=telecel",      color: "#ef4444" },
                  { label: "AT iShare",      href: "/packages?network=at-ishare",    color: "#3b82f6" },
                  { label: "AT BigTime",     href: "/packages?network=at-bigtime",   color: "#6366f1" },
                ].map(item => (
                  <Link key={item.label} to={item.href}
                    className="flex items-center gap-3 px-4 py-2.5 text-sm text-white/80 hover:text-white hover:bg-white/10 transition-colors">
                    <span className="flex h-2.5 w-2.5 rounded-full shrink-0" style={{ background: item.color }} />
                    {item.label}
                  </Link>
                ))}
                <div className="border-t mx-3 my-1" style={{ borderColor: `${YELLOW}22` }} />
                <Link to="/packages"
                  className="flex items-center gap-2 px-4 py-2.5 text-sm font-bold transition-colors"
                  style={{ color: YELLOW }}>
                  View all packages →
                </Link>
              </div>
            </div>

            {/* Other Services dropdown */}
            <div className="relative group">
              <button
                className="flex items-center gap-1 px-3 py-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded-md transition-all text-sm">
                Other Services <ChevronDown className="h-3.5 w-3.5 group-hover:rotate-180 transition-transform duration-200" />
              </button>
              <div className="absolute left-0 top-full mt-1 w-52 rounded-xl shadow-2xl overflow-hidden opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 translate-y-1 group-hover:translate-y-0"
                style={{ background: NAVY2, border: `1px solid ${YELLOW}33` }}>
                {[
                  { label: "AFA Registration",  href: "/store/afa",      icon: "🛡️" },
                  { label: "Result Checkers",    href: "/store/checkers", icon: "🎓" },
                  { label: "Airtime Top-up",     href: "/airtime",        icon: "📱" },
                  { label: "Developer API",      href: "/developer",      icon: "🔧" },
                ].map(item => (
                  <Link key={item.label} to={item.href}
                    className="flex items-center gap-3 px-4 py-2.5 text-sm text-white/80 hover:text-white hover:bg-white/10 transition-colors">
                    <span>{item.icon}</span>
                    {item.label}
                  </Link>
                ))}
              </div>
            </div>

            <Link to="/store" className="px-3 py-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded-md transition-all text-sm">About Us</Link>
            <a href={supportUrl} target="_blank" rel="noopener noreferrer"
              className="px-3 py-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded-md transition-all text-sm">
              Contact Us
            </a>
          </nav>

          {/* Right: login + mobile hamburger */}
          <div className="flex items-center gap-2 shrink-0">
            <Link to="/login"
              className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-black transition-all hover:scale-105 shadow-lg"
              style={{ background: YELLOW, color: NAVY }}>
              <User className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Agent Login</span>
              <span className="sm:hidden">Login</span>
            </Link>
            {/* Mobile hamburger */}
            <button
              className="lg:hidden flex h-9 w-9 items-center justify-center rounded-lg border border-white/20 text-white hover:bg-white/10 transition-colors"
              onClick={() => setMobileMenuOpen(o => !o)}
              aria-label="Toggle menu">
              {mobileMenuOpen
                ? <X className="h-5 w-5" />
                : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Mobile menu */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t" style={{ borderColor: "rgba(255,255,255,0.1)", background: NAVY2 }}>
            <div className="container mx-auto px-4 py-3 space-y-1">
              <Link to="/" onClick={() => setMobileMenuOpen(false)}
                className="flex items-center gap-2 rounded-lg px-3 py-2.5 font-bold text-sm"
                style={{ background: YELLOW, color: NAVY }}>
                🏠 Home
              </Link>

              {/* Mobile Data Bundles */}
              <div>
                <button
                  onClick={() => setMobileBundlesOpen(o => !o)}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm text-white/80 hover:bg-white/10 transition-colors">
                  <span className="font-semibold">Data Bundles</span>
                  <ChevronDown className={cn("h-4 w-4 transition-transform", mobileBundlesOpen && "rotate-180")} />
                </button>
                {mobileBundlesOpen && (
                  <div className="ml-3 mt-1 space-y-0.5 rounded-lg overflow-hidden" style={{ background: "rgba(255,255,255,0.05)" }}>
                    {[
                      { label: "MTN Normal",   href: "/packages?network=mtn",        color: "#ffcb00" },
                      { label: "MTN Express",  href: "/packages?network=mtn-express", color: "#f59e0b" },
                      { label: "Telecel",      href: "/packages?network=telecel",     color: "#ef4444" },
                      { label: "AT iShare",    href: "/packages?network=at-ishare",   color: "#3b82f6" },
                      { label: "AT BigTime",   href: "/packages?network=at-bigtime",  color: "#6366f1" },
                    ].map(item => (
                      <Link key={item.label} to={item.href}
                        onClick={() => setMobileMenuOpen(false)}
                        className="flex items-center gap-3 px-4 py-2.5 text-sm text-white/70 hover:text-white hover:bg-white/10 transition-colors">
                        <span className="flex h-2 w-2 rounded-full shrink-0" style={{ background: item.color }} />
                        {item.label}
                      </Link>
                    ))}
                  </div>
                )}
              </div>

              {/* Mobile Other Services */}
              {[
                { label: "AFA Registration", href: "/store/afa" },
                { label: "Result Checkers",  href: "/store/checkers" },
                { label: "About Us",         href: "/store" },
                { label: "Contact Us",       href: supportUrl, external: true },
              ].map(item => (
                item.external
                  ? <a key={item.label} href={item.href} target="_blank" rel="noopener noreferrer"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex rounded-lg px-3 py-2.5 text-sm text-white/70 hover:text-white hover:bg-white/10 transition-colors">
                      {item.label}
                    </a>
                  : <Link key={item.label} to={item.href}
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex rounded-lg px-3 py-2.5 text-sm text-white/70 hover:text-white hover:bg-white/10 transition-colors">
                      {item.label}
                    </Link>
              ))}

              <div className="pt-2 border-t" style={{ borderColor: "rgba(255,255,255,0.1)" }}>
                <Link to="/buy/jehucal" onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-center gap-2 rounded-xl w-full py-3 text-sm font-black"
                  style={{ background: `${YELLOW}22`, color: YELLOW, border: `1px solid ${YELLOW}44` }}>
                  Buy Data — No Account Needed
                </Link>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* ══════════════════════════════════════
          HERO
      ══════════════════════════════════════ */}
      <section className="relative overflow-hidden"
        style={{ background: `linear-gradient(135deg, ${NAVY} 0%, ${NAVY2} 50%, #1a3060 100%)` }}>

        {/* Blue radial glow */}
        <div className="pointer-events-none absolute inset-0"
          style={{ background: "radial-gradient(ellipse 55% 90% at 75% 50%, rgba(29,78,216,0.35) 0%, transparent 70%)" }} />

        {/* Floating particles */}
        {PARTICLES.map((p, i) => <Particle key={i} {...p} />)}

        <div className="container relative mx-auto px-4 py-14 md:py-16">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-center">

            {/* LEFT */}
            <div ref={heroTextRef}>
              {/* Pulsing live badge */}
              <div className="inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-black mb-5"
                style={{ background: YELLOW, color: NAVY }}>
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full rounded-full opacity-75"
                    style={{ background: NAVY, animation: "pulseDot 1.4s ease-out infinite" }} />
                  <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: NAVY }} />
                </span>
                🚀 Fast. Reliable. Affordable.
              </div>

              <h1 className="text-4xl font-black text-white leading-tight mb-1 md:text-5xl">
                Welcome to
              </h1>
              <h1 className="text-4xl font-black leading-tight mb-4 md:text-5xl italic"
                style={{ color: YELLOW }}>
                Just Ask Data!
              </h1>

              <p className="text-base text-white/80 mb-6 max-w-md leading-relaxed">
                Your One-Stop Platform for Data Bundles,<br />
                TV Subscriptions and More in Ghana.
              </p>

              {/* Staggered checklist */}
              <div className="space-y-2.5 mb-7">
                {["Instant Delivery", "Secure & Trusted", "Best Prices"].map((item, i) => (
                  <div key={item} className="flex items-center gap-2 text-white font-medium text-sm"
                    style={{ animation: `slideLeft 0.5s ease ${300 + i * 120}ms both` }}>
                    <CheckCircle className="h-5 w-5 shrink-0" style={{ color: YELLOW }} />
                    {item}
                  </div>
                ))}
              </div>

              {/* CTA — guest buy or dashboard if logged in */}
              <Link to={user ? accountHomeFor(user) : "/buy/jehucal"}
                className="shimmer-btn inline-flex items-center gap-2 rounded-full px-7 py-3.5 text-base font-black transition-transform hover:scale-105 shadow-2xl group"
                style={{ color: NAVY, boxShadow: `0 8px 32px ${YELLOW}50` }}>
                {user ? "Go to Dashboard" : "Buy Data Now"}
                <ArrowRight className="h-5 w-5 group-hover:translate-x-1 transition-transform" />
              </Link>
            </div>

            {/* RIGHT — floating phone */}
            <div ref={heroCardRef} className="relative flex justify-center md:justify-end items-center min-h-[220px]">
              {/* Glow */}
              <div className="absolute right-0 top-1/2 -translate-y-1/2 h-72 w-72 rounded-full blur-3xl opacity-25"
                style={{ background: YELLOW }} />

              {/* Phone with float animation */}
              <div className="relative z-10 phone-bob">
                <div className="relative rounded-3xl border-4 overflow-hidden shadow-2xl w-44"
                  style={{ borderColor: YELLOW }}>
                  <div className="p-5 text-center" style={{ background: NAVY }}>
                    <div className="flex h-14 w-14 mx-auto items-center justify-center rounded-2xl mb-2 shadow-lg"
                      style={{ background: YELLOW }}>
                      <BarChart2 className="h-8 w-8" style={{ color: NAVY }} />
                    </div>
                    <p className="text-xs font-black text-white leading-tight">Just Ask<br />Data</p>
                  </div>
                  <div className="p-3 space-y-1.5" style={{ background: "#1a2f54" }}>
                    {["MTN", "Telecel", "AirtelTigo"].map((n, i) => (
                      <div key={n}
                        className="flex items-center justify-between rounded-lg px-2.5 py-2 text-xs font-semibold text-white"
                        style={{ background: "rgba(255,255,255,0.08)", animation: `slideLeft 0.4s ease ${500 + i * 100}ms both` }}>
                        <span>{n}</span>
                        <span style={{ color: YELLOW }}>→</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* "Do More, Save More!" callout — slides in */}
                <div className="absolute -right-6 top-6 rounded-2xl px-4 py-3 shadow-2xl text-left w-40 hidden md:block border-2"
                  style={{ background: YELLOW, borderColor: "white", animation: "slideRight 0.6s ease 500ms both" }}>
                  <p className="text-xs font-black leading-tight" style={{ color: NAVY }}>Do More,<br />Save More!</p>
                  <div className="my-1.5 h-px" style={{ background: `${NAVY}33` }} />
                  <p className="text-[10px] font-semibold leading-tight" style={{ color: NAVY2 }}>
                    Get your data bundles<br />at the best rates.
                  </p>
                </div>

                {/* Ghana flag */}
                <div className="absolute -top-3 -left-3 text-2xl" style={{ animation: "phoneBob 2.8s ease-in-out 0.5s infinite" }}>🇬🇭</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ══════════════════════════════════════
          SERVICES STRIP
      ══════════════════════════════════════ */}
      <section className="px-4">
        <div className="container mx-auto -mt-5 relative z-10">
          <div ref={servicesTitleRef} className="rounded-2xl border border-neutral-200 bg-white shadow-2xl px-5 py-5">
            <div className="inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-black mb-4"
              style={{ background: NAVY, color: "white" }}>
              Our Services
            </div>
            <div className="grid grid-cols-2 xs:grid-cols-3 sm:grid-cols-4 md:grid-cols-7 gap-3">
              {SERVICES.map((svc, i) => (
                <Link key={svc.label} to={svc.href}
                  className="service-card group flex flex-col items-center gap-2 rounded-xl border border-neutral-100 p-3 text-center hover:border-yellow-300 hover:shadow-md hover:-translate-y-1 transition-all"
                  style={{ animationDelay: `${i * 80}ms` }}>
                  <div className="flex h-10 w-10 items-center justify-center">{svc.icon}</div>
                  <p className="text-[11px] font-semibold text-neutral-600 leading-tight group-hover:text-neutral-900">
                    {svc.label}
                  </p>
                </Link>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ══════════════════════════════════════
          STATS
      ══════════════════════════════════════ */}
      <section ref={statsRef} className="py-12">
        <div className="container mx-auto px-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {STATS.map((s, i) => (
              <div key={s.label}
                className="stat-card rounded-2xl border border-neutral-100 p-5 text-center bg-white shadow-sm hover:shadow-md hover:-translate-y-1 transition-all"
                style={{ animationDelay: `${i * 100}ms` }}>
                <div className="flex h-10 w-10 mx-auto items-center justify-center rounded-xl mb-2"
                  style={{ background: `${YELLOW}33` }}>
                  <s.icon className="h-5 w-5" style={{ color: YELLOW_DARK }} />
                </div>
                <p className="text-2xl font-black" style={{ color: NAVY }}>
                  <Counter target={s.value} suffix={s.suffix} />
                </p>
                <p className="text-xs text-neutral-500 mt-1 font-medium">{s.label}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ══════════════════════════════════════
          TRUST BAR
      ══════════════════════════════════════ */}
      <section ref={trustRef} className="py-6">
        <div className="container mx-auto px-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 md:gap-0 md:divide-x md:divide-neutral-200 md:border md:border-neutral-200 md:rounded-2xl md:overflow-hidden bg-white shadow-sm rounded-2xl border border-neutral-200">
            {TRUST.map((t, i) => (
              <div key={t.label}
                className="trust-item flex items-center gap-3 px-5 py-5 hover:bg-yellow-50 transition-colors border border-neutral-100 md:border-0 rounded-xl md:rounded-none"
                style={{ animationDelay: `${i * 120}ms` }}>
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-transform hover:scale-110"
                  style={{ background: `${YELLOW}33` }}>
                  <t.icon className="h-5 w-5" style={{ color: YELLOW_DARK }} />
                </div>
                <div>
                  <p className="text-sm font-black leading-tight" style={{ color: NAVY }}>{t.label}</p>
                  <p className="text-xs text-neutral-500">{t.sub}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ══════════════════════════════════════
          BOTTOM CTA BAR
      ══════════════════════════════════════ */}
      <section ref={ctaRef} className="pb-12 pt-6">
        <div className="container mx-auto px-4">
          <div className="rounded-2xl overflow-hidden shadow-xl flex flex-col md:flex-row">
            {/* Yellow left */}
            <div className="flex-1 px-8 py-7 flex flex-col justify-center relative overflow-hidden"
              style={{ background: YELLOW }}>
              {/* Animated diagonal stripe */}
              <div className="absolute inset-0 opacity-10"
                style={{ background: `repeating-linear-gradient(-45deg, ${NAVY} 0px, ${NAVY} 2px, transparent 2px, transparent 16px)` }} />
              <div className="relative">
                <p className="text-xl font-black leading-tight mb-1" style={{ color: NAVY }}>
                  Buy Data Instantly — No Account Needed!
                </p>
                <p className="text-sm" style={{ color: NAVY2 }}>
                  Visit any agent storefront and pay with Mobile Money or card.
                </p>
              </div>
            </div>
            {/* Navy right */}
            <div className="flex items-center gap-3 px-8 py-6 flex-wrap" style={{ background: NAVY }}>
              <Link to="/buy/jehucal"
                className="shimmer-btn inline-flex items-center gap-2 rounded-full px-6 py-3 text-sm font-black transition-transform hover:scale-105 shadow-lg group"
                style={{ color: NAVY }}>
                Buy Data — No Account Needed
                <ArrowRight className="h-4 w-4 group-hover:translate-x-1 transition-transform" />
              </Link>
              <span className="text-white/40 text-sm hidden md:block">— or —</span>
              <Link to="/login"
                className="inline-flex items-center gap-2 rounded-full border px-6 py-3 text-sm font-semibold text-white hover:bg-white/10 hover:scale-105 transition-all"
                style={{ borderColor: "rgba(255,255,255,0.3)" }}>
                <User className="h-4 w-4" /> Agent Login
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* ══════════════════════════════════════
          FOOTER
      ══════════════════════════════════════ */}
      <footer style={{ background: NAVY }} className="border-t border-white/5">
        <div className="container mx-auto px-4 py-10">
          <div className="flex flex-col md:flex-row items-start justify-between gap-8 mb-8">
            <div>
              <div className="flex items-center gap-2 mb-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl" style={{ background: YELLOW }}>
                  <BarChart2 className="h-5 w-5" style={{ color: NAVY }} />
                </div>
                <div>
                  <p className="text-sm font-black text-white leading-none">Just Ask Data</p>
                  <p className="text-[9px] leading-none mt-0.5" style={{ color: `${YELLOW}bb` }}>Jehucal e-Business Centre</p>
                </div>
              </div>
              <p className="text-sm text-white/50 max-w-xs">
                Your Digital Partner. Ghana's trusted platform for data distribution and digital business services.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-8 text-sm">
              <div>
                <p className="font-black mb-3" style={{ color: YELLOW }}>Platform</p>
                <div className="space-y-2 text-white/60">
                  {[
                    { label: "Agent Login",   to: "/login" },
                    { label: "Register Now",  to: "/signup" },
                    { label: "Check Order",   to: "/check-order" },
                    { label: "Developer API", to: "/developer" },
                  ].map(l => (
                    <Link key={l.label} to={l.to}
                      className="block hover:text-yellow-300 transition-colors hover:translate-x-1 transform">
                      {l.label}
                    </Link>
                  ))}
                </div>
              </div>
              <div>
                <p className="font-black mb-3" style={{ color: YELLOW }}>Legal</p>
                <div className="space-y-2 text-white/60">
                  <Link to="/privacy-policy" className="block hover:text-yellow-300 transition-colors hover:translate-x-1 transform">Privacy Policy</Link>
                  <Link to="/terms"          className="block hover:text-yellow-300 transition-colors hover:translate-x-1 transform">Terms of Service</Link>
                  <a href={supportUrl} target="_blank" rel="noopener noreferrer"
                    className="block hover:text-yellow-300 transition-colors hover:translate-x-1 transform">Contact Us</a>
                </div>
              </div>
            </div>
          </div>
          <div className="border-t pt-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-white/30"
            style={{ borderColor: "rgba(255,255,255,0.08)" }}>
            <p>© {new Date().getFullYear()} Just Ask Data — JEHUCAL E-Business Centre. All rights reserved.</p>
            <p>Your Digital Partner 🇬🇭</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
