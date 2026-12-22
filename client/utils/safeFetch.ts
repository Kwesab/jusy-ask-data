/**
 * Safe fetch wrapper that handles common network errors gracefully
 */
export interface SafeFetchOptions extends RequestInit {
  timeout?: number;
}

export class NetworkError extends Error {
  constructor(
    message: string,
    public originalError?: Error,
  ) {
    super(message);
    this.name = "NetworkError";
  }
}

export async function safeFetch(
  url: string,
  options: SafeFetchOptions = {},
): Promise<Response> {
  const { timeout = 5000, ...fetchOptions } = options;

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    const response = await fetch(url, {
      ...fetchOptions,
      signal: controller.signal,
    });

    clearTimeout(timeoutId);
    return response;
  } catch (error: any) {
    // Handle specific error types
    if (error.name === "AbortError") {
      throw new NetworkError("Request timeout - server may be slow", error);
    }

    if (error.name === "TypeError" && error.message === "Failed to fetch") {
      throw new NetworkError(
        "Network connection failed - check internet connection",
        error,
      );
    }

    // Handle other fetch errors
    throw new NetworkError(
      `Network error: ${error.message || "Unknown error"}`,
      error,
    );
  }
}

/**
 * Safe fetch with automatic retry logic
 */
export async function safeFetchWithRetry(
  url: string,
  options: SafeFetchOptions = {},
  maxRetries: number = 2,
): Promise<Response> {
  let lastError: NetworkError;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await safeFetch(url, options);
      return response;
    } catch (error) {
      lastError =
        error instanceof NetworkError
          ? error
          : new NetworkError(error.message || "Unknown error", error);

      if (attempt < maxRetries) {
        console.warn(
          `Fetch attempt ${attempt + 1} failed, retrying...`,
          lastError.message,
        );
        // Wait before retry (exponential backoff)
        await new Promise((resolve) =>
          setTimeout(resolve, Math.pow(2, attempt) * 1000),
        );
      }
    }
  }

  throw lastError!;
}
