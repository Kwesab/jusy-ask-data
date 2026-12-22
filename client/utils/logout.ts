import { getApiUrl } from "@/utils/api-config";

/**
 * Shared logout: tells the server to revoke the refresh-token session before
 * clearing local state, so a stolen refresh token stops working the moment
 * the user logs out (rather than at its 30-day expiry).
 *
 * Storage is cleared regardless of the network result — logout must always
 * succeed locally, even offline.
 */
export async function logout(): Promise<void> {
  try {
    const refreshToken = localStorage.getItem("refreshToken");
    if (refreshToken) {
      await fetch(getApiUrl("/auth/logout"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
    }
  } catch {
    // Offline or expired session — local logout still proceeds.
  } finally {
    localStorage.removeItem("token");
    localStorage.removeItem("refreshToken");
    localStorage.removeItem("user");
  }
}
