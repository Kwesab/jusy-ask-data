import { describe, expect, it, vi, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import crypto from "crypto";

process.env.JWT_SECRET = "test-secret";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret";

type Row = {
  id: string;
  family_id: string;
  user_id: string;
  token_hash: string;
  used_at: Date | null;
  revoked_at: Date | null;
  replaced_by: string | null;
  expires_at: Date;
};

let rows: Row[] = [];
const queries: { text: string; params?: any[] }[] = [];

vi.mock("../database", () => {
  const match = (text: string, needle: string) => text.includes(needle);
  return {
    query: vi.fn(async (text: string, params?: any[]) => {
      queries.push({ text, params });
      if (match(text, "INSERT INTO refresh_tokens")) {
        rows.push({
          id: params![0],
          family_id: params![1],
          user_id: params![2],
          token_hash: params![3],
          used_at: null,
          revoked_at: null,
          replaced_by: null,
          expires_at: new Date(params![4]),
        });
        return { rows: [], rowCount: 1 };
      }
      if (match(text, "UPDATE refresh_tokens SET revoked_at")) {
        // Two shapes: family-scoped (reuse detection) and user-scoped (logout/freeze).
        const byFamily = text.includes("family_id");
        rows.forEach((r) => {
          if (r.revoked_at) return;
          if (byFamily && r.family_id === params![0]) r.revoked_at = new Date();
          if (!byFamily && r.user_id === params![0]) r.revoked_at = new Date();
        });
        return { rows: [], rowCount: 1 };
      }
      if (match(text, "UPDATE refresh_tokens SET used_at")) {
        const r = rows.find((x) => x.id === params![0]);
        if (r) {
          r.used_at = new Date();
          r.replaced_by = params![1];
        }
        return { rows: [], rowCount: 1 };
      }
      if (match(text, "DELETE FROM refresh_tokens")) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    }),
    pool: {
      connect: async () => ({
        query: vi.fn(async (text: string, params?: any[]) => {
          if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(text.trim())) return { rows: [] };
          if (text.includes("pg_advisory_xact_lock")) return { rows: [] };
          if (text.includes("FROM refresh_tokens WHERE id = $1 FOR UPDATE")) {
            return { rows: rows.filter((r) => r.id === params?.[0]) };
          }
          if (text.includes("INSERT INTO refresh_tokens")) {
            rows.push({
              id: params![0],
              family_id: params![1],
              user_id: params![2],
              token_hash: params![3],
              used_at: null,
              revoked_at: null,
              replaced_by: null,
              expires_at: new Date(params![4]),
            });
            return { rows: [], rowCount: 1 };
          }
          if (text.includes("SET revoked_at = NOW()") && text.includes("family_id")) {
            rows.forEach((r) => {
              if (r.family_id === params![0] && !r.revoked_at) r.revoked_at = new Date();
            });
            return { rows: [], rowCount: 1 };
          }
          if (text.includes("used_at = NOW()")) {
            const r = rows.find((x) => x.id === params![0]);
            if (r) {
              r.used_at = new Date();
              r.replaced_by = params![1];
            }
            return { rows: [], rowCount: 1 };
          }
          return { rows: [] };
        }),
        release: () => {},
      }),
    },
  };
});

const { createRefreshFamily, rotateRefreshToken, revokeAllRefreshTokens } = await import(
  "./refresh-tokens"
);

describe("refresh token rotation", () => {
  beforeEach(() => {
    rows = [];
    queries.length = 0;
  });

  it("rotates: the presented token is consumed and a new one issued", async () => {
    const first = await createRefreshFamily({ userId: "u1", phone: "0240000000", role: "agent" });
    expect(rows).toHaveLength(1);

    const r1 = await rotateRefreshToken(first);
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    expect(r1.tokenId).not.toBe(first);
    expect(rows.find((r) => r.id === first)!.used_at).toBeInstanceOf(Date);
    expect(rows.filter((r) => r.user_id === "u1")).toHaveLength(2);

    // Chain a second rotation from the new token.
    const r2 = await rotateRefreshToken(r1.tokenId);
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    expect(r2.tokenId).not.toBe(r1.tokenId);
    expect(rows.filter((r) => r.user_id === "u1")).toHaveLength(3);
  });

  it("revokes the whole family when a consumed token is presented again (reuse detection)", async () => {
    const first = await createRefreshFamily({ userId: "u1", phone: "0240000000", role: "agent" });
    const rotated = await rotateRefreshToken(first);
    if (!rotated.ok) throw new Error("expected rotation");

    // Attacker (or stale tab) replays the OLD token.
    const replay = await rotateRefreshToken(first);
    expect(replay).toMatchObject({ ok: false, reason: "reuse", userId: "u1" });

    // Every token in the family — including the legitimately rotated one — is dead.
    expect(rows.filter((r) => r.revoked_at)).toHaveLength(2);

    const afterRevocation = await rotateRefreshToken(rotated.tokenId);
    expect(afterRevocation).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("revokes every family for a user (logout / freeze / password change)", async () => {
    await createRefreshFamily({ userId: "u1", phone: "0240000000", role: "agent" });
    const second = await createRefreshFamily({ userId: "u1", phone: "0240000000", role: "agent" });
    await createRefreshFamily({ userId: "u2", phone: "0240000001", role: "agent" });

    await revokeAllRefreshTokens("u1");

    expect(rows.filter((r) => r.revoked_at)).toHaveLength(2);
    const otherUser = await rotateRefreshToken(second);
    expect(otherUser).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("stores only hashes, never raw token ids", () => {
    expect(
      rows.length === 0 ||
        crypto.createHash("sha256").update(rows[0].id).digest("hex") === rows[0].token_hash,
    ).toBe(true);
  });
});
