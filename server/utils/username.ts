import { query } from "../database";

/**
 * Generate a unique username for agents and sub-agents.
 * Based on firstName + lastName with a random suffix for uniqueness.
 * Users can change their username later in profile settings.
 */
export async function generateUniqueUsername(
  firstName: string,
  lastName: string
): Promise<string> {
  // Sanitize: lowercase, alphanumeric + underscore only
  const safeFirst = (firstName || "user")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .substring(0, 15);
  const safeLast = (lastName || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .substring(0, 15);

  const base = safeLast ? `${safeFirst}_${safeLast}` : safeFirst || "agent";
  const maxBaseLength = 30; // Leave room for suffix (e.g., _a1b2)
  const truncatedBase = base.substring(0, maxBaseLength);

  // Try base first, then add random suffix if collision
  for (let attempt = 0; attempt < 20; attempt++) {
    const suffix =
      attempt === 0
        ? ""
        : `_${Math.random().toString(36).substring(2, 6)}`;
    const candidate = `${truncatedBase}${suffix}`.substring(0, 50);

    const existing = await query(
      "SELECT id FROM users WHERE username = $1",
      [candidate]
    );

    if (existing.rows.length === 0) {
      return candidate;
    }
  }

  // Final fallback: timestamp-based
  const fallback = `agent_${Date.now().toString(36)}`.substring(0, 50);
  return fallback;
}
