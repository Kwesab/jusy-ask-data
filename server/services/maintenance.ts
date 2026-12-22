import { RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { query, isDatabaseAvailable } from "../database";

export const DEFAULT_MAINTENANCE_MESSAGE = "Scheduled maintenance in progress. Please check back shortly.";

export interface MaintenanceState {
  enabled: boolean;
  message: string;
  updatedAt: string | null;
}

// Short in-memory cache so the gate doesn't hit the DB on every request,
// while a toggle still takes effect across the whole server within ~5s.
const CACHE_TTL_MS = 5_000;
let cache: (MaintenanceState & { fetchedAt: number }) | null = null;

function emptyState(): MaintenanceState {
  return { enabled: false, message: DEFAULT_MAINTENANCE_MESSAGE, updatedAt: null };
}

function fromRow(row: any): MaintenanceState {
  return {
    enabled: row?.enabled === true,
    message: row?.message || DEFAULT_MAINTENANCE_MESSAGE,
    updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

function lastKnown(): MaintenanceState {
  return cache
    ? { enabled: cache.enabled, message: cache.message, updatedAt: cache.updatedAt }
    : emptyState();
}

/**
 * Current maintenance state — reads platform_settings with a small cache.
 * Fail-safe: on any DB error we fall back to the last known state (or OFF)
 * so an infra hiccup can never accidentally lock the whole site behind the gate.
 */
export async function getMaintenanceState(force = false): Promise<MaintenanceState> {
  if (!force && cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS) {
    return { enabled: cache.enabled, message: cache.message, updatedAt: cache.updatedAt };
  }
  try {
    if (!isDatabaseAvailable()) return lastKnown();
    const r = await query(
      `SELECT COALESCE(maintenance_mode, false) AS enabled,
              COALESCE(maintenance_message, '') AS message,
              updated_at
       FROM platform_settings
       ORDER BY id
       LIMIT 1`,
    );
    const state = r.rows.length > 0 ? fromRow(r.rows[0]) : emptyState();
    cache = { ...state, fetchedAt: Date.now() };
    return state;
  } catch {
    // Missing column (pre-migration DB) or transient error → fail open
    return lastKnown();
  }
}

/** Immediately update the in-memory cache after a successful toggle (no TTL wait). */
export function setMaintenanceCache(enabled: boolean, message?: string) {
  cache = {
    enabled,
    message: message || DEFAULT_MAINTENANCE_MESSAGE,
    updatedAt: new Date().toISOString(),
    fetchedAt: Date.now(),
  };
}

// Requests allowed through while maintenance mode is ON. Everything else under
// /api/* gets a 503 so nobody can touch data during maintenance. All /api/admin/*
// routes self-authenticate, and signed-in admins additionally bypass the gate
// entirely so they can actually perform the maintenance.
const MAINTENANCE_ALLOW_PREFIXES = [
  "/api/ping",            // uptime / Render health checks
  "/api/system/status",   // public status powering the maintenance screen
  "/api/admin/",          // admin panel endpoints (each self-authenticates)
  "/api/auth/login",      // admins must be able to sign in
  "/api/auth/verify",     // SPA session restore
  "/api/auth/refresh",    // SPA session renewal
  "/api/auth/logout",
];

/**
 * Express middleware: blocks every customer-facing API while maintenance is ON.
 * Must be mounted BEFORE all route registrations (right after CORS) so even the
 * Paystack webhook is gated — Paystack retries failed deliveries, so blocking
 * loses no payment events; they are recorded once the site is back online.
 */
export const maintenanceGate: RequestHandler = async (req, res, next) => {
  try {
    if (req.method === "OPTIONS") return next(); // CORS preflight
    const path = req.path || "";
    if (!path.startsWith("/api/")) return next(); // SPA + static assets keep loading
    const state = await getMaintenanceState();
    if (!state.enabled) return next();
    if (MAINTENANCE_ALLOW_PREFIXES.some((p) => path === p || path.startsWith(p))) return next();
    // Signed-in admins bypass the gate (JWT already carries role — no DB call)
    const auth = req.headers.authorization;
    if (auth?.startsWith("Bearer ") && process.env.JWT_SECRET) {
      try {
        const decoded = jwt.verify(auth.slice(7), process.env.JWT_SECRET) as any;
        if (decoded?.role === "admin") return next();
      } catch {
        // invalid/expired token → treated as public
      }
    }
    return res.status(503).json({
      success: false,
      code: "MAINTENANCE_MODE",
      error: state.message,
    });
  } catch {
    // The gate must never take the whole API down by itself — fail open
    return next();
  }
};
