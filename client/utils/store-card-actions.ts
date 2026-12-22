import { SUPPORT_WHATSAPP } from "@/components/StorefrontLayout";
import { STORE_BUY_DATA_PATH, STORE_RESELLER_SIGNUP_PATH } from "@shared/store";

/**
 * What a store card's button does, in words the admin knows. The link is
 * built from the choice, so the admin never types one unless it is another
 * website.
 */
export type CardAction = "whatsapp" | "page" | "website";

/** Pages on this site a card can open. */
export const SITE_PAGES: { label: string; path: string }[] = [
  { label: "Buy data", path: STORE_BUY_DATA_PATH },
  { label: "Result checkers", path: "/store/checkers" },
  { label: "Business certificate", path: "/store/business-certificate" },
  { label: "Birth certificate", path: "/store/birth-certificate" },
  { label: "Passport", path: "/store/passport" },
  { label: "MTN AFA registration", path: "/store/afa" },
  { label: "MTN number check", path: "/store/mtn-check" },
  { label: "Other services", path: "/store/services" },
  { label: "Find my purchase", path: "/check-order" },
  { label: "Become a reseller", path: STORE_RESELLER_SIGNUP_PATH },
  { label: "Developer API", path: "/developer" },
];

const WHATSAPP_PREFIX = `https://wa.me/${SUPPORT_WHATSAPP}`;

/** A WhatsApp chat with the office, the card's title already in the message. */
export function whatsappHref(title: string): string {
  const text = `Hello, I am interested in ${title.trim() || "your service"}.`;
  return `${WHATSAPP_PREFIX}?text=${encodeURIComponent(text)}`;
}

/** "www.site.com" → "https://www.site.com"; already-full links are kept. */
export function normaliseWebsite(input: string): string {
  const value = input.trim();
  if (!value) return "";
  return /^https?:\/\//i.test(value) ? value : `https://${value}`;
}

/** Read a saved link back into the admin's choice. */
export function actionFromHref(href: string): { action: CardAction; page: string; website: string } {
  if (href.startsWith(WHATSAPP_PREFIX)) return { action: "whatsapp", page: "", website: "" };
  if (href.startsWith("/")) return { action: "page", page: href, website: "" };
  return { action: "website", page: "", website: href };
}

export const DEFAULT_BUTTON_TEXT: Record<CardAction, string> = {
  whatsapp: "Chat with us on WhatsApp",
  page: "Click to open",
  website: "Click to open",
};

/** What the button does, for the admin's list. */
export function describeHref(href: string): string {
  const { action, page } = actionFromHref(href);
  if (action === "whatsapp") return "Opens a WhatsApp chat with you";
  if (action === "page") {
    const known = SITE_PAGES.find((p) => p.path === page);
    return known ? `Opens the ${known.label} page` : "Opens a page on this site";
  }
  return `Opens ${href.replace(/^https?:\/\//i, "").split("/")[0]}`;
}
