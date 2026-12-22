/**
 * Allowlist validation for payment-provider callback URLs.
 *
 * Providers redirect the buyer to `callback_url` after payment, so accepting
 * an arbitrary URL turns our own payment flow into an open redirect — the
 * ideal spot to phish a user who just paid us.
 *
 * Accepted: absolute URLs whose origin is one of FRONTEND_URL's origins, or
 * root-relative paths on our own site. Anything else is rejected.
 */
function allowedOrigins(): string[] {
  return (process.env.FRONTEND_URL || "")
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean)
    .map((u) => {
      try {
        return new URL(u).origin;
      } catch {
        return "";
      }
    })
    .filter(Boolean);
}

/**
 * The site address to send buyers back to. FRONTEND_URL can list several
 * origins for CORS ("https://a.com,https://www.a.com"); only the first is a
 * real address. Empty when FRONTEND_URL is unset, unless a fallback is given.
 */
export function siteUrl(fallback = ""): string {
  const first = (process.env.FRONTEND_URL || "").split(",")[0].trim();
  return (first || fallback).replace(/\/+$/, "");
}

export function isAllowedCallbackUrl(url: unknown): url is string {
  if (typeof url !== "string" || !url) return false;
  const trimmed = url.trim();

  // Root-relative paths are always on our own site.
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  return allowedOrigins().includes(parsed.origin);
}
