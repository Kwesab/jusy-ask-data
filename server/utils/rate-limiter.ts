/**
 * Rate limiting with two layers.
 *
 * - checkRateLimit: minimal in-memory bucket (per-process). Fine for
 *   read-only endpoints.
 * - checkRateLimitDb: database-backed for money and admin actions, so limits
 *   survive restarts and hold across instances. Falls back to the in-memory
 *   bucket if the database is unreachable (fail open — a DB blip must not
 *   500 every payment).
 */
type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

export function checkRateLimit(key: string, max: number, windowMs: number): { allowed: boolean; retryAfterMs: number } {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || now >= b.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterMs: 0 };
  }
  if (b.count < max) {
    b.count += 1;
    return { allowed: true, retryAfterMs: 0 };
  }
  return { allowed: false, retryAfterMs: b.resetAt - now };
}

export async function checkRateLimitDb(
  key: string,
  max: number,
  windowMs: number,
): Promise<{ allowed: boolean; retryAfterMs: number }> {
  try {
    const { pool } = await import("../database");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Serialize concurrent checks for the same key within this transaction.
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [key]);
      await client.query(
        `DELETE FROM rate_limit_hits WHERE key = $1 AND hit_at < NOW() - ($2 || ' milliseconds')::interval`,
        [key, String(windowMs)],
      );
      const counted = await client.query(
        `SELECT COUNT(*) AS count, MIN(hit_at) AS oldest FROM rate_limit_hits WHERE key = $1`,
        [key],
      );
      const count = Number(counted.rows[0]?.count || 0);
      if (count >= max) {
        const oldest = counted.rows[0]?.oldest
          ? new Date(counted.rows[0].oldest).getTime()
          : Date.now();
        await client.query("COMMIT");
        return { allowed: false, retryAfterMs: Math.max(0, oldest + windowMs - Date.now()) };
      }
      await client.query(`INSERT INTO rate_limit_hits (key) VALUES ($1)`, [key]);
      await client.query("COMMIT");
      return { allowed: true, retryAfterMs: 0 };
    } catch (innerError) {
      try { await client.query("ROLLBACK"); } catch {}
      throw innerError;
    } finally {
      client.release();
    }
  } catch {
    // Table missing (migration not run yet) or DB down — degrade to memory.
    return checkRateLimit(`db-fallback:${key}`, max, windowMs);
  }
}

// Periodic cleanup to avoid memory leak
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of buckets.entries()) {
    if (now >= v.resetAt) buckets.delete(k);
  }
}, 60_000).unref?.();
