/**
 * Provider API keys an admin can replace from the dashboard.
 *
 * Every provider service asks `getSecret("<ENV NAME>")` instead of reading
 * process.env directly. The answer is, in order:
 *   1. a key being checked right now (only inside that check's request),
 *   2. the key saved on the dashboard (encrypted in provider_secrets),
 *   3. the Render environment variable, as before.
 * So nothing changes until an admin saves a key, and "Use Render value"
 * goes back to the environment variable.
 *
 * Keys are encrypted with AES-256-GCM. The encryption key comes from
 * PROVIDER_KEYS_SECRET, or is derived from JWT_SECRET when that is not set;
 * it never lives in the database. Saved keys are never sent back to a
 * browser: the dashboard only sees the last 4 characters.
 *
 * Paystack and the login secrets are deliberately not here: changing them
 * needs access to Render.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { query, isDatabaseAvailable } from "../database";

export interface ProviderKeyField {
  /** The environment variable this replaces, e.g. AFA_PORTAL_API_KEY. */
  name: string;
  label: string;
}

export interface ProviderKeySpec {
  id: string;
  label: string;
  fields: ProviderKeyField[];
  /** What the check does, shown on the dashboard. Null = no check available. */
  checkLabel: string | null;
}

export const PROVIDER_KEY_SPECS: ProviderKeySpec[] = [
  {
    id: "afaportal",
    label: "AFA Portal",
    fields: [
      { name: "AFA_PORTAL_API_KEY", label: "API key" },
      // whsec_... from AFA Portal's API Keys page: checks their order callbacks.
      { name: "AFA_PORTAL_WEBHOOK_SECRET", label: "Callback secret" },
    ],
    checkLabel: "Reads the AFA Portal balance",
  },
  { id: "databosshub", label: "DataBossHub", fields: [{ name: "DATABOSSHUB_API_KEY", label: "API key" }], checkLabel: "Reads the wallet balance" },
  { id: "datasika", label: "DataSika (airtime)", fields: [{ name: "DATASIKA_API_KEY", label: "API key" }], checkLabel: "Reads the DataSika wallet" },
  { id: "techlink", label: "Techlink GH (airtime)", fields: [{ name: "TECHLINK_API_KEY", label: "API key" }], checkLabel: "Checks the Techlink key" },
  {
    id: "bisdel",
    label: "Bisdel GH",
    fields: [
      { name: "BISDEL_GH_API_KEY", label: "API key" },
      { name: "BISDEL_GH_API_SECRET", label: "API secret" },
    ],
    checkLabel: "Reads the wallet balance",
  },
  { id: "moolre", label: "SMS (Moolre)", fields: [{ name: "MOOLRE_SMS_VASKEY", label: "VAS key" }], checkLabel: null },
  { id: "smsnotify", label: "SMS (SMSNotifyGH)", fields: [{ name: "SMS_API_KEY", label: "API key" }], checkLabel: null },
  { id: "xraygh", label: "XrayGH (retired)", fields: [{ name: "XRAYGH_API_KEY", label: "API key" }], checkLabel: null },
];

const ALL_NAMES = new Set(PROVIDER_KEY_SPECS.flatMap((p) => p.fields.map((f) => f.name)));

export function providerSpec(id: string): ProviderKeySpec | undefined {
  return PROVIDER_KEY_SPECS.find((p) => p.id === id);
}

// ── Reading ──────────────────────────────────────────────────────────────────

const saved = new Map<string, string>();
const checking = new AsyncLocalStorage<Record<string, string>>();

/** The key a provider service should use right now. Never throws. */
export function getSecret(name: string): string {
  const override = checking.getStore()?.[name];
  if (override) return override;
  return saved.get(name) || process.env[name] || "";
}

/** Run `fn` with candidate keys visible to getSecret, for this call only. */
export function withCandidateKeys<T>(values: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  return checking.run(values, fn);
}

// ── Encryption (pure, unit tested) ───────────────────────────────────────────

export function encryptionKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const secret = env.PROVIDER_KEYS_SECRET || (env.JWT_SECRET ? `provider-keys:${env.JWT_SECRET}` : "");
  return secret ? createHash("sha256").update(secret).digest() : null;
}

export function encryptSecret(plain: string, key: Buffer): { ciphertext: string; iv: string; tag: string } {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return { ciphertext: ciphertext.toString("base64"), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
}

export function decryptSecret(row: { ciphertext: string; iv: string; tag: string }, key: Buffer): string {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(row.iv, "base64"));
  decipher.setAuthTag(Buffer.from(row.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(row.ciphertext, "base64")), decipher.final()]).toString("utf8");
}

export const lastFour = (value: string) => (value.length <= 4 ? "••••" : value.slice(-4));

// ── Storage ──────────────────────────────────────────────────────────────────

let tablesReady = false;
async function ensureTables(): Promise<void> {
  if (tablesReady) return;
  await query(`
    CREATE TABLE IF NOT EXISTS provider_secrets (
      name VARCHAR(80) PRIMARY KEY,
      ciphertext TEXT NOT NULL,
      iv TEXT NOT NULL,
      tag TEXT NOT NULL,
      last4 VARCHAR(8) NOT NULL,
      updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`);
  await query(`
    CREATE TABLE IF NOT EXISTS provider_secret_changes (
      id SERIAL PRIMARY KEY,
      provider VARCHAR(40) NOT NULL,
      action VARCHAR(10) NOT NULL,
      names TEXT NOT NULL,
      changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`);
  tablesReady = true;
}

let lastLoadError: string | null = null;
let lastLoadedAt = 0;
let refreshStarted = false;
let inFlightLoad: Promise<void> | null = null;

/** Reload saved keys into memory. Called at startup, on stale traffic, and after a change. */
export async function loadProviderKeys(): Promise<void> {
  if (!isDatabaseAvailable()) return;
        if (inFlightLoad) return inFlightLoad;
        inFlightLoad = (async () => {
          try {
            await ensureTables();
            const key = encryptionKey();
            const r = await query(`SELECT name, ciphertext, iv, tag FROM provider_secrets`);
            const next = new Map<string, string>();
            for (const row of r.rows) {
              if (!ALL_NAMES.has(row.name) || !key) continue;
              try {
                next.set(row.name, decryptSecret(row, key));
              } catch {
                // Encryption secret changed: fall back to the environment variable.
                console.warn(`⚠️ Saved provider key ${row.name} could not be decrypted; using the environment value.`);
              }
            }
            saved.clear();
            for (const [k, v] of next) saved.set(k, v);
            lastLoadError = null;
            lastLoadedAt = Date.now();
          } catch (error: any) {
            lastLoadError = error?.message || String(error);
            console.warn("⚠️ Could not load provider keys:", lastLoadError);
          } finally {
            inFlightLoad = null;
          }
      }) ();
      return inFlightLoad;
    }

    /**
     * Refresh keys during active traffic if our in-memory copy is older than
     * `maxAgeMs`, without waking an idle database on a fixed timer.
     */
    export async function refreshProviderKeysIfStale(maxAgeMs = 15 * 60_000): Promise<void> {
      if (!refreshStarted || !isDatabaseAvailable()) return;
      if (Date.now() - lastLoadedAt < maxAgeMs) return;
      await loadProviderKeys();
    }

    let timer: ReturnType<typeof setInterval> | null = null;
    export function startProviderKeyRefresh(): void {
      if (refreshStarted) return;
      refreshStarted = true;
      void loadProviderKeys();
      const explicitMs = Number(process.env.PROVIDER_KEYS_REFRESH_MS);
      if (Number.isFinite(explicitMs) && explicitMs > 0) {
        timer = setInterval(() => void loadProviderKeys(), Math.max(60_000, explicitMs));
        timer.unref?.();
      }
    }

    export async function saveProviderKeys(providerId: string, values: Record<string, string>, adminId: string): Promise<void> {
      const spec = providerSpec(providerId);
      if (!spec) throw new Error("Unknown provider");
      const key = encryptionKey();
      if (!key) throw new Error("Set PROVIDER_KEYS_SECRET (or JWT_SECRET) on the server before saving keys here.");
      await ensureTables();
      const names: string[] = [];
      for (const field of spec.fields) {
        const value = values[field.name];
        if (!value) continue;
        const enc = encryptSecret(value, key);
        await query(
          `INSERT INTO provider_secrets (name, ciphertext, iv, tag, last4, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW())
       ON CONFLICT (name) DO UPDATE SET ciphertext = EXCLUDED.ciphertext, iv = EXCLUDED.iv, tag = EXCLUDED.tag,
         last4 = EXCLUDED.last4, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
          [field.name, enc.ciphertext, enc.iv, enc.tag, lastFour(value), adminId],
        );
        names.push(field.name);
      }
      await query(
        `INSERT INTO provider_secret_changes (provider, action, names, changed_by) VALUES ($1, 'set', $2, $3)`,
        [providerId, names.join(","), adminId],
      );
      await loadProviderKeys();
    }

    export async function clearProviderKeys(providerId: string, adminId: string): Promise<void> {
      const spec = providerSpec(providerId);
      if (!spec) throw new Error("Unknown provider");
      await ensureTables();
      const names = spec.fields.map((f) => f.name);
      await query(`DELETE FROM provider_secrets WHERE name = ANY($1::text[])`, [names]);
      await query(
        `INSERT INTO provider_secret_changes (provider, action, names, changed_by) VALUES ($1, 'clear', $2, $3)`,
        [providerId, names.join(","), adminId],
      );
      await loadProviderKeys();
    }

    /** What the dashboard may see: where each key comes from and its last 4 characters. Never the key. */
    export async function describeProviderKeys() {
      await ensureTables();
      const rows = await query(
        `SELECT s.name, s.last4, s.updated_at, u.first_name, u.last_name
     FROM provider_secrets s LEFT JOIN users u ON u.id = s.updated_by`,
      );
      const byName = new Map(rows.rows.map((r: any) => [r.name, r]));
      const changes = await query(
        `SELECT c.provider, c.action, c.created_at, u.first_name, u.last_name
     FROM provider_secret_changes c LEFT JOIN users u ON u.id = c.changed_by
     ORDER BY c.created_at DESC LIMIT 15`,
      );
      const who = (r: any) => [r?.first_name, r?.last_name].filter(Boolean).join(" ") || null;
      return {
        canSave: Boolean(encryptionKey()),
        loadError: lastLoadError,
        providers: PROVIDER_KEY_SPECS.map((spec) => ({
          id: spec.id,
          label: spec.label,
          checkLabel: spec.checkLabel,
          fields: spec.fields.map((field) => {
            const row: any = byName.get(field.name);
            if (row && saved.has(field.name)) {
              return { name: field.name, label: field.label, source: "dashboard", last4: row.last4, updatedAt: row.updated_at, updatedBy: who(row) };
            }
            const env = process.env[field.name] || "";
            return { name: field.name, label: field.label, source: env ? "environment" : "missing", last4: env ? lastFour(env) : null, updatedAt: null, updatedBy: null };
          }),
        })),
        recentChanges: changes.rows.map((c: any) => ({
          provider: providerSpec(c.provider)?.label || c.provider,
          action: c.action,
          at: c.created_at,
          by: who(c),
        })),
      };
    }

    // ── Checking a key with the provider ─────────────────────────────────────────

    /** Ask the provider something harmless using these keys. Never throws. */
    export async function checkProviderKeys(providerId: string, values: Record<string, string>): Promise<{ ok: boolean; message: string }> {
      const spec = providerSpec(providerId);
      if (!spec) return { ok: false, message: "Unknown provider" };
      if (!spec.checkLabel) return { ok: true, message: "No automatic check for this provider." };
      try {
        return await withCandidateKeys(values, async () => {
          if (providerId === "afaportal") {
            const { getAfaPortalBalance, isAfaPortalTestKey } = await import("./afa-portal-data");
            const { balance } = await getAfaPortalBalance();
            const test = isAfaPortalTestKey() ? " This is a TEST key: no data is really sent." : "";
            return { ok: true, message: `AFA Portal answered: wallet GHS ${balance.toFixed(2)}.${test}` };
          }
          if (providerId === "databosshub") {
            const svc = (await import("./databosshub-api")).default;
            const { balance } = await svc.getWalletBalance();
            return { ok: true, message: `DataBossHub answered: wallet GHS ${Number(balance || 0).toFixed(2)}.` };
          }
          if (providerId === "datasika") {
            const { getWallet } = await import("./datasika-api");
            const { balance } = await getWallet();
            return { ok: true, message: `DataSika answered: wallet GHS ${Number(balance || 0).toFixed(2)}.` };
          }
          if (providerId === "techlink") {
            const { checkKey } = await import("./techlink-api");
            return await checkKey();
          }
          if (providerId === "bisdel") {
            const svc = (await import("./bisdel-gh-api")).default;
            await svc.getWalletBalance();
            return { ok: true, message: "Bisdel GH answered." };
          }
          return { ok: true, message: "No automatic check for this provider." };
        });
      } catch (error: any) {
        return { ok: false, message: String(error?.message || error).slice(0, 300) };
      }
    }
