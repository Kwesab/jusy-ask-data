/**
 * Just Ask Data — platform-wide constants
 */

/**
 * The store's own agent account.
 * - "Buy data" on the public homepage sends customers to this agent's link
 * - New sign-ups without a referral are linked to this agent as referrer
 */
export const STORE_AGENT_USERNAME = "jehucal";

export const STORE_BUY_DATA_PATH = `/buy/${STORE_AGENT_USERNAME}`;

/** "Become a reseller" referral signup link */
export const STORE_RESELLER_SIGNUP_PATH = `/signup?ref=${STORE_AGENT_USERNAME}`;

/** Platform name shown in SMS messages, receipts and emails */
export const PLATFORM_NAME = "Just Ask Data";

/** Sub-brand name */
export const SUB_BRAND = "JEHUCAL E-Business Centre";

/** Tagline */
export const TAGLINE = "Your Digital Partner";

/** Support WhatsApp number (international format, no +) */
export const SUPPORT_WHATSAPP = "233200000000";

/** Default referral fee (GHS) as per Just Ask Data requirements */
export const DEFAULT_REFERRAL_FEE = 50;

/** Referral split: 60% to referrer, 40% to platform */
export const REFERRAL_REFERRER_SHARE = 0.6;
export const REFERRAL_PLATFORM_SHARE = 0.4;

/**
 * User roles used throughout the platform
 * - super-admin: full platform control
 * - admin: manage agents, packages, orders within assigned permissions
 * - finance: monitor deposits, withdrawals, reconciliation
 * - support: view complaints, investigate orders (no wallet access)
 * - agent (main-agent): reseller with storefront, sub-agent management
 * - sub-agent: reseller under a main agent
 * - customer: end buyer, no reseller features
 */
export type UserRole =
  | "super-admin"
  | "admin"
  | "finance"
  | "support"
  | "agent"
  | "sub-agent"
  | "customer";
