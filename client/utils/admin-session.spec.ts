import { describe, expect, it } from "vitest";
import {
  ACCESS_TOKEN_KEY,
  USER_BLOB_KEY,
  decodeJwtPayload,
  isAdminSession,
  isAdminToken,
  readStoredUser,
  type StorageLike,
} from "./admin-session";

// Fixed clock so expiry assertions can never flake
const NOW = 1_700_000_000_000;
const FUTURE_EXP = Math.floor(NOW / 1000) + 3600;
const PAST_EXP = Math.floor(NOW / 1000) - 3600;

function b64url(value: string): string {
  return btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function makeToken(payload: Record<string, unknown>): string {
  return [
    b64url(JSON.stringify({ alg: "HS256", typ: "JWT" })),
    b64url(JSON.stringify(payload)),
    "signature-not-checked-on-the-client",
  ].join(".");
}

function storage(entries: Record<string, string>): StorageLike {
  return { getItem: (key: string) => entries[key] ?? null };
}

const adminToken = makeToken({ userId: "admin-1", role: "admin", exp: FUTURE_EXP });
const expiredAdminToken = makeToken({ userId: "admin-1", role: "admin", exp: PAST_EXP });
const customerToken = makeToken({ userId: "u-1", role: "customer", exp: FUTURE_EXP });

describe("readStoredUser", () => {
  it("parses the stored user blob", () => {
    const store = storage({ [USER_BLOB_KEY]: JSON.stringify({ id: "admin-1", role: "admin" }) });
    expect(readStoredUser(store)).toEqual({ id: "admin-1", role: "admin" });
  });

  it("returns null when the key is missing", () => {
    expect(readStoredUser(storage({}))).toBeNull();
  });

  it("returns null instead of throwing on corrupt JSON", () => {
    expect(readStoredUser(storage({ [USER_BLOB_KEY]: "{not json" }))).toBeNull();
  });

  it("returns null when storage access throws (blocked cookies/private mode)", () => {
    const blocked: StorageLike = {
      getItem() {
        throw new Error("storage disabled");
      },
    };
    expect(readStoredUser(blocked)).toBeNull();
  });
});

describe("decodeJwtPayload", () => {
  it("decodes a base64url payload without verifying the signature", () => {
    expect(decodeJwtPayload(adminToken)).toMatchObject({ role: "admin" });
  });

  it("returns null for missing or malformed tokens", () => {
    expect(decodeJwtPayload(null)).toBeNull();
    expect(decodeJwtPayload("")).toBeNull();
    expect(decodeJwtPayload("not-a-jwt")).toBeNull();
    expect(decodeJwtPayload("header.%%%.signature")).toBeNull();
  });
});

describe("isAdminToken", () => {
  it("accepts a non-expired admin token", () => {
    expect(isAdminToken(adminToken, NOW)).toBe(true);
  });

  it("rejects an expired admin token (the server would reject it too)", () => {
    expect(isAdminToken(expiredAdminToken, NOW)).toBe(false);
  });

  it("rejects customer tokens", () => {
    expect(isAdminToken(customerToken, NOW)).toBe(false);
  });

  it("treats a token without exp as non-expiring, matching jwt.verify", () => {
    expect(isAdminToken(makeToken({ role: "admin" }), NOW)).toBe(true);
  });

  it("rejects malformed input", () => {
    expect(isAdminToken(undefined, NOW)).toBe(false);
    expect(isAdminToken("garbage", NOW)).toBe(false);
  });
});

describe("isAdminSession", () => {
  it("is true for a stored admin user blob", () => {
    const store = storage({ [USER_BLOB_KEY]: JSON.stringify({ role: "admin" }) });
    expect(isAdminSession(store, NOW)).toBe(true);
  });

  it("is true for a live admin access token even when the user blob was cleared", () => {
    // Exactly what fetchWithSilentTokenRefresh leaves behind after a failed refresh
    expect(isAdminSession(storage({ [ACCESS_TOKEN_KEY]: adminToken }), NOW)).toBe(true);
  });

  it("is true when the blob is corrupt but the token is a valid admin token", () => {
    const store = storage({ [USER_BLOB_KEY]: "{corrupt", [ACCESS_TOKEN_KEY]: adminToken });
    expect(isAdminSession(store, NOW)).toBe(true);
  });

  it("is false for customers and logged-out visitors", () => {
    expect(
      isAdminSession(storage({ [USER_BLOB_KEY]: JSON.stringify({ role: "customer" }) }), NOW),
    ).toBe(false);
    expect(isAdminSession(storage({ [ACCESS_TOKEN_KEY]: customerToken }), NOW)).toBe(false);
    expect(isAdminSession(storage({}), NOW)).toBe(false);
  });

  it("is false for an expired admin token with no user blob", () => {
    expect(isAdminSession(storage({ [ACCESS_TOKEN_KEY]: expiredAdminToken }), NOW)).toBe(false);
  });

  it("defaults to the real localStorage and stays safe when it is unavailable", () => {
    // Node has no localStorage: the guard must fail closed, not throw
    expect(isAdminSession(undefined, NOW)).toBe(false);
    expect(isAdminSession(null, NOW)).toBe(false);
  });
});
