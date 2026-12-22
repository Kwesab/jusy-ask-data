import { describe, expect, it, vi } from "vitest";

vi.mock("../database", () => ({ query: vi.fn(), isDatabaseAvailable: () => false }));

import { decryptSecret, encryptSecret, encryptionKey, getSecret, lastFour, withCandidateKeys } from "./provider-keys";
import { cleanProviderKeyValues } from "../routes/admin";

describe("provider key encryption", () => {
  it("round-trips a key and never stores it in plain text", () => {
    const key = encryptionKey({ JWT_SECRET: "test-secret" } as any)!;
    const enc = encryptSecret("sk_live_abc123456789", key);
    expect(enc.ciphertext).not.toContain("abc123");
    expect(decryptSecret(enc, key)).toBe("sk_live_abc123456789");
  });

  it("cannot be read with a different server secret", () => {
    const enc = encryptSecret("sk_live_abc123456789", encryptionKey({ JWT_SECRET: "one" } as any)!);
    expect(() => decryptSecret(enc, encryptionKey({ JWT_SECRET: "two" } as any)!)).toThrow();
  });

  it("prefers PROVIDER_KEYS_SECRET and refuses to work with no secret at all", () => {
    const a = encryptionKey({ PROVIDER_KEYS_SECRET: "x", JWT_SECRET: "y" } as any)!;
    const b = encryptionKey({ PROVIDER_KEYS_SECRET: "x", JWT_SECRET: "z" } as any)!;
    expect(a.equals(b)).toBe(true);
    expect(encryptionKey({} as any)).toBeNull();
  });

  it("shows only the last 4 characters", () => {
    expect(lastFour("abcdefgh1234")).toBe("1234");
    expect(lastFour("abc")).toBe("••••");
  });
});

describe("getSecret", () => {
  it("falls back to the environment variable", () => {
    process.env.TEST_PROVIDER_KEY = "from-env";
    expect(getSecret("TEST_PROVIDER_KEY")).toBe("from-env");
  });

  it("uses a key being checked only inside that check", async () => {
    process.env.TEST_PROVIDER_KEY = "from-env";
    const inside = await withCandidateKeys({ TEST_PROVIDER_KEY: "candidate" }, async () => {
      await new Promise((r) => setTimeout(r, 5));
      return getSecret("TEST_PROVIDER_KEY");
    });
    expect(inside).toBe("candidate");
    expect(getSecret("TEST_PROVIDER_KEY")).toBe("from-env");
  });
});

describe("cleanProviderKeyValues", () => {
  const fields = [
    { name: "BISDEL_GH_API_KEY", label: "API key" },
    { name: "BISDEL_GH_API_SECRET", label: "API secret" },
  ];

  it("keeps only this provider's fields, trimmed", () => {
    const r = cleanProviderKeyValues(fields, { BISDEL_GH_API_KEY: "  key_12345678  ", OTHER: "nope_12345678" });
    expect(r).toEqual({ ok: true, values: { BISDEL_GH_API_KEY: "key_12345678" } });
  });

  it("refuses an empty form, short keys and keys with spaces", () => {
    expect(cleanProviderKeyValues(fields, {}).ok).toBe(false);
    expect(cleanProviderKeyValues(fields, { BISDEL_GH_API_KEY: "short" }).ok).toBe(false);
    expect(cleanProviderKeyValues(fields, { BISDEL_GH_API_KEY: "has a space 123" }).ok).toBe(false);
  });
});
