/**
 * Session helpers for the maintenance-mode guard.
 *
 * While maintenance mode is ON the whole SPA renders a maintenance page, but the
 * people who *run* the maintenance (and have to switch it back off) still need to
 * get in. The server already encodes that rule in `server/services/maintenance.ts`:
 *
 *  1. `/api/auth/login|verify|refresh|logout`, `/api/system/status` and `/api/admin/*`
 *     are always allow-listed, and
 *  2. any request whose JWT carries `role: "admin"` bypasses the gate.
 *
 * The client must read the *same* two sources, otherwise an admin can end up staring
 * at a maintenance screen they cannot dismiss:
 *
 *  - `localStorage.user` (the blob Login/refresh writes) — the normal case, and
 *  - the access-token payload — the recovery case, e.g. `fetchWithSilentTokenRefresh`
 *    clears `user` when a 401 cannot be renewed, or the admin is on a fresh device.
 *
 * A JWT payload is NOT verified here (the client has no secret); this is a UX gate
 * only. Every admin API call is still authorised server-side.
 */

/** Storage key holding the access token (see `client/pages/Login.tsx`). */
export const ACCESS_TOKEN_KEY = "token";
/** Storage key holding the serialised user blob. */
export const USER_BLOB_KEY = "user";

/** Minimal structural type so this module needs no DOM lib / jsdom to be tested. */
export interface StorageLike {
  getItem(key: string): string | null;
}

function defaultStorage(): StorageLike | null {
  try {
    const ls = (globalThis as { localStorage?: StorageLike }).localStorage;
    return ls && typeof ls.getItem === "function" ? ls : null;
  } catch {
    // Blocked storage (Safari private mode, hardened browsers) — treat as signed out
    return null;
  }
}

function readKey(storage: StorageLike | null | undefined, key: string): string | null {
  const store = storage === undefined || storage === null ? defaultStorage() : storage;
  if (!store) return null;
  try {
    return store.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** The parsed `user` blob from storage, or `null` when missing/corrupt. */
export function readStoredUser(storage?: StorageLike | null): any | null {
  const raw = readKey(storage ?? undefined, USER_BLOB_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Decode a JWT payload without verifying its signature.
 * Returns `null` for anything that is not a decodable 3-part token.
 */
export function decodeJwtPayload(token: string | null | undefined): any | null {
  if (!token) return null;
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const decode = (globalThis as { atob?: (data: string) => string }).atob;
    if (typeof decode !== "function") return null;
    // JWT uses base64url; `atob` needs standard base64 with padding
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    return JSON.parse(decode(padded));
  } catch {
    return null;
  }
}

/** True when the access token belongs to an admin and has not expired. */
export function isAdminToken(
  token: string | null | undefined,
  now: number = Date.now(),
): boolean {
  const payload = decodeJwtPayload(token);
  if (!payload || payload.role !== "admin") return false;
  // Tokens without an `exp` claim are treated as non-expiring, matching jwt.verify
  if (typeof payload.exp === "number" && payload.exp * 1000 <= now) return false;
  return true;
}

/**
 * True when this browser looks like a signed-in admin: either the stored user blob
 * says so, or the access token it is holding belongs to an admin and is still valid.
 */
export function isAdminSession(
  storage?: StorageLike | null,
  now: number = Date.now(),
): boolean {
  if (readStoredUser(storage)?.role === "admin") return true;
  return isAdminToken(readKey(storage ?? undefined, ACCESS_TOKEN_KEY), now);
}
