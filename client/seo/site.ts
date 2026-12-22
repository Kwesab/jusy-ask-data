/** Central SEO / branding configuration for Just Ask Data. */

const configuredUrl = (import.meta.env.VITE_SITE_URL as string | undefined)?.replace(/\/$/, "");
const siteOrigin =
  configuredUrl ||
  (typeof window !== "undefined" ? window.location.origin : "https://justaskdata.com");

export const SITE = {
  name: "Just Ask Data",
  shortName: "JAD",
  subBrand: "JEHUCAL E-Business Centre",
  tagline: "Your Digital Partner",
  locale: "en_GH",
  language: "en",
  country: "Ghana",
  currency: "GHS",
  email: "support@justaskdata.com",
  twitterHandle: "@JustAskData",
  themeColor: "#0f1f3d",
  defaultOgImage: "/og-image.svg",
  url: siteOrigin.replace(/^https?:\/\/www\./i, (match) => match.slice(0, -4)),
} as const;

export const DEFAULT_KEYWORDS = [
  "Just Ask Data",
  "JEHUCAL E-Business Centre",
  "buy data Ghana",
  "MTN data bundles Ghana",
  "Telecel data Ghana",
  "AirtelTigo data Ghana",
  "cheap data bundles Ghana",
  "Mobile Money data top up",
  "data reseller Ghana",
  "AFA registration Ghana",
  "agent business Ghana",
  "your digital partner Ghana",
] as const;

export const DEFAULT_DESCRIPTION =
  "Just Ask Data — JEHUCAL E-Business Centre. Ghana's trusted platform for MTN, Telecel and AirtelTigo data bundles, airtime, AFA registration, and business services. Your Digital Partner.";

export const DEFAULT_TITLE =
  "Just Ask Data | JEHUCAL E-Business Centre | Your Digital Partner";

export function absoluteUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${SITE.url}${normalized}`;
}
