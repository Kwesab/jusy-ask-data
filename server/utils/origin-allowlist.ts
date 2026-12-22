/**
 * Browser origin allow-list helpers, shared by the API servers.
 *
 * Origins must be compared **in full**. A prefix match (`origin.startsWith(allowed)`) would accept
 * `https://jehucal.com.evil.example` for an allow-listed `https://jehucal.com` and
 * reflect it back together with `Access-Control-Allow-Credentials: true`, which is why the
 * standalone backend (`backend/server.ts`) uses these helpers instead of matching by prefix.
 *
 * `FRONTEND_URL` and `ALLOWED_ORIGINS` both accept a comma-separated list, so one deployment can
 * serve the apex and `www` (see docs/VERCEL_DEPLOYMENT.md → CORS).
 */

/** Lower-cases an origin and drops trailing slashes so comparisons are stable. */
export function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, "").toLowerCase();
}

/** Splits a comma-separated environment value, dropping blanks. */
function splitList(value?: string): string[] {
  return (value || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/**
 * Builds the list of allowed origins from environment-style values.
 *
 * Development origins are only added when `nodeEnv` is not `"production"`, matching the previous
 * behaviour of `backend/server.ts`.
 */
export function buildAllowedOrigins(options: {
  frontendUrl?: string;
  allowedOriginsEnv?: string;
  nodeEnv?: string;
}): string[] {
  const { frontendUrl = "", allowedOriginsEnv, nodeEnv } = options;

  const origins = [
    ...splitList(frontendUrl),
    ...splitList(allowedOriginsEnv),
    ...(nodeEnv !== "production"
      ? [
          "http://localhost:8080",
          "http://localhost:5173",
          "http://127.0.0.1:8080",
          "http://127.0.0.1:5173",
        ]
      : []),
  ];

  return [...new Set(origins.map(normalizeOrigin).filter(Boolean))];
}

/** True only when the request origin is one of the allowed origins, compared in full. */
export function isOriginAllowed(
  origin: string | undefined | null,
  allowedOrigins: string[],
): boolean {
  if (!origin) return false;
  return allowedOrigins.includes(normalizeOrigin(origin));
}
