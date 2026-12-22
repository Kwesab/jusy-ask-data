import { STORE_BUY_DATA_PATH, STORE_RESELLER_SIGNUP_PATH } from "@shared/store";

export interface SessionUser {
  id: string;
  role?: string;
  tier?: string;
  firstName?: string;
  first_name?: string;
}

/** The signed-in user saved at login, or null for a visitor. */
export function getSignedInUser(): SessionUser | null {
  try {
    const raw = localStorage.getItem("user");
    const user = raw ? JSON.parse(raw) : null;
    return user && typeof user === "object" ? user : null;
  } catch {
    return null;
  }
}

/** Agents and sub-agents can set their own selling prices. */
export const isReseller = (user: SessionUser | null) =>
  Boolean(user && (user.role === "agent" || user.role === "sub-agent" || user.tier === "vip" || user.tier === "premium"));

/** Where "My account" goes. */
export const accountHomeFor = (user: SessionUser) => (user.role === "admin" ? "/admin" : "/dashboard");

/**
 * "Buy data" on the store: visitors use the store agent's customer link (no
 * account needed); signed-in users buy from their own wallet at their price.
 */
export const buyDataPathFor = (user: SessionUser | null) => (user ? "/packages" : STORE_BUY_DATA_PATH);

/** "Become a reseller": visitors sign up under the store agent. */
export const resellerSignupPath = STORE_RESELLER_SIGNUP_PATH;
