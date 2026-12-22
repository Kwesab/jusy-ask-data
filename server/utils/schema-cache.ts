import { query } from "../database";

/**
 * Runtime schema probes, cached.
 *
 * Several routes probe information_schema on every request to tolerate very
 * old databases. Schema never changes at runtime, so results are memoized
 * per process (10-minute TTL). A miss (unknown table) is cached too, and any
 * query failure degrades to "assume present" so callers keep working.
 */
const columnCache = new Map<string, { columns: Set<string>; expiresAt: number }>();
const existsCache = new Map<string, { exists: boolean; expiresAt: number }>();
const TTL_MS = 10 * 60 * 1000;

export async function getTableColumns(table: string): Promise<Set<string>> {
  const now = Date.now();
  const hit = columnCache.get(table);
  if (hit && hit.expiresAt > now) return hit.columns;
  // No fail-open: errors propagate so callers keep their existing error
  // handling, and failures are never cached.
  const result = await query(
    `SELECT column_name FROM information_schema.columns WHERE table_name = $1 AND table_schema = 'public'`,
    [table],
  );
  const columns = new Set<string>(result.rows.map((row: any) => row.column_name));
  columnCache.set(table, { columns, expiresAt: now + TTL_MS });
  return columns;
}

export async function tableExists(table: string): Promise<boolean> {
  const now = Date.now();
  const hit = existsCache.get(table);
  if (hit && hit.expiresAt > now) return hit.exists;
  try {
    const result = await query(
      `SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_name = $1 AND table_schema = 'public') AS exists`,
      [table],
    );
    const exists = result.rows[0]?.exists || false;
    existsCache.set(table, { exists, expiresAt: now + TTL_MS });
    return exists;
  } catch {
    return false;
  }
}
