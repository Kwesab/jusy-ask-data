/**
 * API Configuration
 * Centralized configuration for API base URL
 *
 * Environment Variables:
 * - VITE_API_BASE_URL: Backend API base URL (e.g., "https://api.example.com" or "http://localhost:3001")
 * - VITE_BACKEND_URL: Alternative name for VITE_API_BASE_URL (for backwards compatibility)
 * - VITE_USE_INTEGRATED_BACKEND: "true" when API runs in same process as frontend (Vite dev on :8080)
 *
 * When VITE_USE_INTEGRATED_BACKEND is true (dev), we default to "/api" so requests hit same origin.
 * Otherwise dev defaults to http://localhost:3001. Production defaults to /api.
 */

const useIntegrated =
  import.meta.env.VITE_USE_INTEGRATED_BACKEND === "true";
const devDefault =
  useIntegrated && import.meta.env.DEV ? "/api" : "http://localhost:3001";
const prodDefault = "/api";

// Integrated backend (dev) always wins: Express serves /api on the same
// origin, so an explicit VITE_API_BASE_URL must not redirect calls to a
// separate backend that isn't running.
export const API_BASE_URL =
  useIntegrated && import.meta.env.DEV
    ? "/api"
    : import.meta.env.VITE_API_BASE_URL ||
      import.meta.env.VITE_BACKEND_URL ||
      (import.meta.env.DEV ? devDefault : prodDefault);

// Log the API base URL in development for debugging
if (import.meta.env.DEV) {
  console.log(`🔗 API Base URL: ${API_BASE_URL}`);
  console.log(
    `🔗 VITE_USE_INTEGRATED_BACKEND: ${import.meta.env.VITE_USE_INTEGRATED_BACKEND || "NOT SET"}`,
  );
  console.log(
    `🔗 VITE_API_BASE_URL env: ${import.meta.env.VITE_API_BASE_URL || "NOT SET"}`,
  );
  console.log(
    `🔗 VITE_BACKEND_URL env: ${import.meta.env.VITE_BACKEND_URL || "NOT SET"}`,
  );
}

/**
 * Get full API URL for an endpoint
 * @param endpoint - API endpoint (e.g., "/auth/login" or "auth/login")
 * @returns Full URL (e.g., "http://localhost:3001/api/auth/login")
 */
export function getApiUrl(endpoint: string): string {
  // Remove leading slash if present
  const cleanEndpoint = endpoint.startsWith("/") ? endpoint.slice(1) : endpoint;
  
  // Normalize API_BASE_URL (remove trailing slash)
  const baseUrl = API_BASE_URL.endsWith("/") ? API_BASE_URL.slice(0, -1) : API_BASE_URL;
  
  // If it's a relative URL (starts with /api), return as-is (will use proxy)
  if (baseUrl.startsWith("/")) {
    return `${baseUrl}/${cleanEndpoint}`;
  }
  
  // If API_BASE_URL already includes /api, don't add it again
  if (baseUrl.endsWith("/api")) {
    return `${baseUrl}/${cleanEndpoint}`;
  }
  
  // Otherwise, add /api prefix for full URL
  return `${baseUrl}/api/${cleanEndpoint}`;
}

/**
 * Make an API request with proper base URL
 * @param endpoint - API endpoint
 * @param options - Fetch options
 * @returns Fetch response
 */
export async function apiRequest(
  endpoint: string,
  options: RequestInit = {}
): Promise<Response> {
  const url = getApiUrl(endpoint);
  
  // Add default headers
  const headers = new Headers(options.headers);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  
  // Add auth token if available
  const token = localStorage.getItem("token");
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  
  return fetch(url, {
    ...options,
    headers,
  });
}
