/**
 * Make sure a feature's table exists before it is used.
 *
 * Tables are also created by createProductionSchema at startup, but that runs
 * as one long sequence — if any earlier statement fails on a production
 * database, everything after it is skipped and a new feature's table never
 * appears. Features that must work (password reset, SMS log) call this
 * instead of trusting startup. Runs once per process per table; a failure is
 * retried on the next call.
 */
import { query } from "../database";

const ready = new Map<string, Promise<void>>();

export function ensureTable(name: string, statements: string[]): Promise<void> {
  let pending = ready.get(name);
  if (!pending) {
    pending = (async () => {
      for (const sql of statements) await query(sql);
    })();
    pending.catch(() => ready.delete(name));
    ready.set(name, pending);
  }
  return pending;
}

export const PASSWORD_RESET_CODES_DDL = [
  `CREATE TABLE IF NOT EXISTS password_reset_codes (
    id BIGSERIAL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash VARCHAR(64) NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at TIMESTAMP NOT NULL,
    used_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_password_reset_codes_user ON password_reset_codes(user_id, created_at DESC)`,
];

export const SMS_LOG_DDL = [
  `CREATE TABLE IF NOT EXISTS sms_log (
    id BIGSERIAL PRIMARY KEY,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    phone VARCHAR(20),
    event VARCHAR(40),
    message TEXT,
    provider VARCHAR(20),
    status VARCHAR(10),
    detail TEXT,
    ref VARCHAR(64)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sms_log_created ON sms_log(created_at DESC)`,
];
