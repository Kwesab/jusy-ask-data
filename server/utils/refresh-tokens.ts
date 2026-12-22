import { randomUUID, createHash } from "crypto";
import { pool, query } from "../database";

/**
 * Refresh-token store with rotation, families, and reuse detection.
 *
 * Refresh tokens used to be stateless JWTs with no revocation: a stolen
 * refresh token minted access tokens for its full 30-day life, and logout /
 * password change / admin freeze could not invalidate it. Now each refresh
 * token is backed by a row here (the JWT carries the row id as `jti`):
 *
 *  - Every refresh **rotates**: the presented token is consumed and a new
 *    one issued (same shape the client already stores).
 *  - A consumed/revoked token presented again is treated as **theft of a
 *    rotated token** (or an old-tab retry): the whole token family — every
 *    session of that login — is revoked and the caller must log in again.
 *  - Logout, password change, and admin freeze revoke the family/ALL
 *    families for the user.
 *
 * Only SHA-256 hashes are stored; a database leak cannot be used to mint
 * sessions. Rows are cleaned lazily by TTL.
 */

const MAX_FAMILY_DAYS = 30;

export interface RefreshContext {
  userId: string;
  phone: string;
  role: string;
}

function hashToken(id: string): string {
  return createHash("sha256").update(id).digest("hex");
}

function familyExpiry(): Date {
  return new Date(Date.now() + MAX_FAMILY_DAYS * 24 * 60 * 60 * 1000);
}

/** Issues the first token of a new family (login). */
export async function createRefreshFamily(user: RefreshContext, familyId?: string): Promise<string> {
  const id = randomUUID();
  const family = familyId ?? id;
  await query(
    `INSERT INTO refresh_tokens (id, family_id, user_id, token_hash, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, family, user.userId, hashToken(id), familyExpiry()],
  );
  return id;
}

type RefreshResult =
  | { ok: true; tokenId: string; userId: string }
  | { ok: false; reason: "invalid" | "reuse" | "expired"; userId?: string };

/**
 * Validates a presented refresh token and, when valid, rotates it.
 * The new token id is returned; the caller signs it and persists the row.
 */
export async function rotateRefreshToken(presentedId: string): Promise<RefreshResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [
      `refresh:${presentedId}`,
    ]);
    const row = (
      await client.query(
        `SELECT id, family_id, user_id, used_at, revoked_at, expires_at
         FROM refresh_tokens WHERE id = $1 FOR UPDATE`,
        [presentedId]
      )
    ).rows[0];

    if (!row) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "invalid" };
    }
    if (row.revoked_at) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "invalid", userId: row.user_id };
    }
    if (new Date(row.expires_at).getTime() < Date.now()) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "expired", userId: row.user_id };
    }

    if (row.used_at) {
      // The token was already consumed: either a client retried an old
      // refresh (harmless) or a rotated token was stolen (not harmless).
      // Treat both as family compromise.
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = NOW()
         WHERE family_id = $1 AND revoked_at IS NULL`,
        [row.family_id]
      );
      await client.query("COMMIT");
      return { ok: false, reason: "reuse", userId: row.user_id };
    }

    const newId = randomUUID();
    await client.query(
      `INSERT INTO refresh_tokens (id, family_id, user_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [newId, row.family_id, row.user_id, hashToken(newId), familyExpiry()]
    );
    await client.query(`UPDATE refresh_tokens SET used_at = NOW(), replaced_by = $2 WHERE id = $1`, [
      presentedId,
      newId,
    ]);
    await client.query("COMMIT");
    return { ok: true, tokenId: newId, userId: row.user_id };
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // pool already released by the caller's recovery path
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function revokeRefreshToken(tokenId: string): Promise<void> {
  if (!tokenId) return;
  await query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1`, [tokenId]);
}

export async function revokeAllRefreshTokens(userId: string): Promise<void> {
  await query(
    `UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId]
  );
}

/** Housekeeping: drop tokens long expired (safe no-op when table is empty). */
export async function purgeExpiredRefreshTokens(): Promise<void> {
  await query(`DELETE FROM refresh_tokens WHERE expires_at < NOW() - INTERVAL '7 days'`).catch(
    () => {}
  );
}
