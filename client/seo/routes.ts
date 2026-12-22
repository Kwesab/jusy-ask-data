import { buildHomeStructuredData, buildWebPageSchema } from "./structuredData";
import {
  DEFAULT_DESCRIPTION,
  DEFAULT_KEYWORDS,
  DEFAULT_TITLE,
  SITE,
} from "./site";

export interface RouteSeoConfig {
  title: string;
  description: string;
  keywords?: string[];
  path: string;
  ogType?: string;
  noindex?: boolean;
  nofollow?: boolean;
  jsonLd?: object | object[];
}

const PRIVATE_ROUTE_PREFIXES = [
  "/admin",
  "/dashboard",
  "/wallet",
  "/orders",
  "/profile",
  "/settings",
  "/commissions",
  "/agent-pricing",
  "/agent-setup",
  "/afa-registration",
  "/certificates",
  "/checkers",
  "/packages",
];

export function isPrivateRoute(pathname: string): boolean {
  return PRIVATE_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

const ROUTE_SEO: Record<string, Omit<RouteSeoConfig, "path">> = {
  "/": {
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    keywords: [...DEFAULT_KEYWORDS],
    jsonLd: buildHomeStructuredData(),
  },
  "/login": {
    title: `Login | ${SITE.name}`,
    description: `Sign in to your ${SITE.name} account to buy MTN, Telecel, and AirtelTigo data bundles, top up your wallet, and track orders.`,
    keywords: ["login", "sign in", SITE.name, "data account Ghana"],
  },
  "/signup": {
    title: `Create Account | ${SITE.name}`,
    description: `Join ${SITE.name} and start buying affordable data bundles for MTN, Telecel, and AirtelTigo in Ghana. Fast signup, secure Mobile Money payments.`,
    keywords: ["sign up", "register", "create account", SITE.name, "data Ghana"],
  },
  "/store/checkers": {
    title: `Buy Result Checkers Online (WASSCE & BECE) | ${SITE.name}`,
    description: `Buy WAEC WASSCE and BECE result checker vouchers online. Serial number and PIN delivered instantly after Mobile Money or card payment. Bulk ordering available.`,
    keywords: ["buy wassce checker", "waec result checker", "bece checker", "checker serial pin", SITE.name, "result checker ghana"],
    jsonLd: buildWebPageSchema({
      title: "Buy Result Checkers Online",
      description: "WASSCE and BECE result checker vouchers delivered instantly.",
      path: "/store/checkers",
    }),
  },
  "/store/business-certificate": {
    title: `Register a Business Name Online in Ghana | ${SITE.name}`,
    description: `Apply for your business certificate from your phone. We prepare and submit the paperwork, you track the status. The exact fee is confirmed before you pay.`,
    keywords: ["business certificate ghana", "register business name ghana", "business registration online", SITE.name],
    jsonLd: buildWebPageSchema({
      title: "Business Certificate Online",
      description: "Register your business name without the queue.",
      path: "/store/business-certificate",
    }),
  },
  "/store/birth-certificate": {
    title: `Apply for a Birth Certificate Online in Ghana | ${SITE.name}`,
    description: `Biometric birth certificate for a newborn or an adult, applied for from your phone. Details taken once, application prepared and tracked. Fee confirmed before you pay.`,
    keywords: ["birth certificate ghana", "apply birth certificate online", "biometric birth certificate", SITE.name],
    jsonLd: buildWebPageSchema({
      title: "Birth Certificate Online",
      description: "Birth certificates applied for from your phone.",
      path: "/store/birth-certificate",
    }),
  },
  "/store/passport": {
    title: `Ghana Passport Application Help | ${SITE.name}`,
    description: `First-time Ghana passport applications prepared properly. Guided form, photo and detail review, status tracking, and a full refund if your application is rejected.`,
    keywords: ["ghana passport application", "first time passport ghana", "passport application help", SITE.name],
    jsonLd: buildWebPageSchema({
      title: "Ghana Passport Application Help",
      description: "First-time passport applications, prepared and tracked.",
      path: "/store/passport",
    }),
  },
  "/privacy-policy": {
    title: `Privacy Policy | ${SITE.name}`,
    description: `Read how ${SITE.name} collects, uses, and protects your personal information when you buy data bundles in Ghana.`,
    keywords: ["privacy policy", SITE.name],
  },
  "/terms": {
    title: `Terms of Service | ${SITE.name}`,
    description: `Terms and conditions for using ${SITE.name} to purchase mobile data and airtime in Ghana.`,
    keywords: ["terms of service", SITE.name],
  },
};

export function getRouteSeo(pathname: string): RouteSeoConfig {
  if (isPrivateRoute(pathname)) {
    return {
      title: `${SITE.name}`,
      description: DEFAULT_DESCRIPTION,
      path: pathname,
      noindex: true,
      nofollow: true,
    };
  }

  const exact = ROUTE_SEO[pathname];
  if (exact) {
    return { ...exact, path: pathname };
  }

  if (pathname.startsWith("/buy/")) {
    const agentSlug = pathname.replace("/buy/", "");
    return {
      title: `Buy Data from ${agentSlug} | ${SITE.name}`,
      description: `Purchase MTN, Telecel, and AirtelTigo data bundles securely via ${agentSlug} on ${SITE.name}. Pay with Mobile Money.`,
      keywords: [
        "buy data",
        agentSlug,
        SITE.name,
        "MTN data Ghana",
        "Mobile Money data",
      ],
      path: pathname,
      jsonLd: buildWebPageSchema({
        title: `Buy Data from ${agentSlug}`,
        description: `Purchase data bundles via ${agentSlug} on ${SITE.name}.`,
        path: pathname,
      }),
    };
  }

  return {
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    keywords: [...DEFAULT_KEYWORDS],
    path: pathname,
    noindex: true,
  };
}
