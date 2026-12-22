import { getApiUrl } from "@/utils/api-config";

let refreshInFlight: Promise<boolean> | null = null;

async function silentRefreshToken(): Promise<boolean> {
  const existing = refreshInFlight;
  if (existing) return existing;

  refreshInFlight = (async () => {
    const refreshToken = localStorage.getItem("refreshToken");
    if (!refreshToken) return false;

    try {
      const res = await fetch(getApiUrl("/auth/refresh"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });

      if (!res.ok) return false;

      const data = await res.json();
      if (!data?.success || !data?.data?.token || !data?.data?.user) return false;

      localStorage.setItem("token", data.data.token);
      if (data.data.refreshToken) {
        localStorage.setItem("refreshToken", data.data.refreshToken);
      }
      localStorage.setItem("user", JSON.stringify(data.data.user));
      return true;
    } catch {
      return false;
    }
  })();

  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

export async function fetchWithSilentTokenRefresh(
  input: RequestInfo | URL,
  init: RequestInit = {},
  retry: boolean = true,
): Promise<Response> {
  // Clone headers so we can safely mutate Authorization
  const headers = new Headers(init.headers);
  const token = localStorage.getItem("token");
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(input, {
    ...init,
    headers,
  });

  if (res.status !== 401 || !retry) return res;

  const refreshed = await silentRefreshToken();
  if (!refreshed) {
    // Let calling code decide whether to redirect, but clear stale session here.
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    localStorage.removeItem("refreshToken");
    return res;
  }

  const newHeaders = new Headers(init.headers);
  const newToken = localStorage.getItem("token");
  if (newToken) newHeaders.set("Authorization", `Bearer ${newToken}`);

  return fetch(input, {
    ...init,
    headers: newHeaders,
  });
}

