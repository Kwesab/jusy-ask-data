/**
 * XrayGH External API Integration Service
 * Handles communication with de-xraygh.com API for data orders
 */
import { getSecret } from "./provider-keys";

interface XrayGHInitRequest {
  network: "ISHARE" | "MTN" | "TELECEL" | "BIGTIME";
  number: string;
  reference: string;
  package: number; // Package size in MB (e.g., 1000, 2000, 3000)
}

interface XrayGHInitResponse {
  code: number;
  message: string;
  data?: any;
}

interface XrayGHHistoryResponse {
  code: number;
  message: string;
  data?: any;
}

class XrayGHService {
  private baseUrl = "https://de-xraygh.com";
  private get apiKey(): string {
    return getSecret("XRAYGH_API_KEY");
  }

  constructor() {
    
    if (!this.apiKey) {
      console.warn("⚠️ XRAYGH_API_KEY not set in environment variables");
    }
  }

  /**
   * fetch with a hard timeout so no provider call can hang past the gateway
   * (hangs previously surfaced as HTTP 504 with the order stuck in 'processing').
   */
  private async timedFetch(url: string, init: Record<string, any> = {}, timeoutMs = 25_000): Promise<any> {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e: any) {
      if (e?.name === "TimeoutError" || e?.name === "AbortError") {
        throw new Error(`XrayGH request timed out after ${timeoutMs / 1000}s`);
      }
      throw e;
    }
  }

  /**
   * Initiate a data transaction
   */
  async initiateTransaction(
    network: "ISHARE" | "MTN" | "TELECEL" | "BIGTIME",
    phoneNumber: string,
    packageSizeMB: number,
    reference: string
  ): Promise<XrayGHInitResponse> {
    if (!this.apiKey) {
      throw new Error("XRAYGH_API_KEY is not configured");
    }

    const requestBody: XrayGHInitRequest = {
      network: network.toUpperCase() as "ISHARE" | "MTN" | "TELECEL" | "BIGTIME",
      number: phoneNumber,
      reference: reference,
      package: packageSizeMB,
    };

    try {
      console.log(`📡 Initiating XrayGH transaction:`, {
        network,
        phoneNumber,
        packageSizeMB,
        reference,
      });

      const response = await this.timedFetch(`${this.baseUrl}/api_init`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
      });

      const data: XrayGHInitResponse = await response.json();

      if (!response.ok) {
        console.error("❌ XrayGH API error:", data);
        throw new Error(data.message || `API request failed with status ${response.status}`);
      }

      console.log(`✅ XrayGH transaction initiated:`, data);
      return data;
    } catch (error: any) {
      console.error("❌ XrayGH transaction initiation failed:", error);
      throw new Error(
        error.message || "Failed to initiate transaction with XrayGH API"
      );
    }
  }

  /**
   * Get transaction history
   */
  async getTransactionHistory(
    network: "ISHARE" | "MTN" | "TELECEL" | "BIGTIME",
    reference?: string
  ): Promise<XrayGHHistoryResponse> {
    if (!this.apiKey) {
      throw new Error("XRAYGH_API_KEY is not configured");
    }

    const params = new URLSearchParams({
      network: network.toUpperCase(),
    });

    if (reference) {
      params.append("reference", reference);
    }

    try {
      console.log(`📡 Fetching XrayGH transaction history:`, {
        network,
        reference: reference || "all",
      });

      const response = await this.timedFetch(
        `${this.baseUrl}/api_req?${params.toString()}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            "Content-Type": "application/json",
          },
        }
      );

      const data: XrayGHHistoryResponse = await response.json();

      if (!response.ok) {
        console.error("❌ XrayGH API error:", data);
        throw new Error(data.message || `API request failed with status ${response.status}`);
      }

      console.log(`✅ XrayGH transaction history retrieved:`, data);
      return data;
    } catch (error: any) {
      console.error("❌ XrayGH transaction history fetch failed:", error);
      throw new Error(
        error.message || "Failed to fetch transaction history from XrayGH API"
      );
    }
  }

  /**
   * Map internal network names to XrayGH network format
   * Note: MTN is handled by Bless Data Hub, not XrayGH
   */
  mapNetworkToXrayGH(network: string): "ISHARE" | "TELECEL" | "BIGTIME" | null {
    const networkUpper = network.toUpperCase();
    
    // Map common network variations
    if (networkUpper.includes("AT") || networkUpper.includes("AIRTEL") || networkUpper.includes("ISHARE")) {
      return "ISHARE";
    }
    // MTN is handled by Bless Data Hub, not XrayGH
    // if (networkUpper === "MTN") {
    //   return "MTN";
    // }
    if (networkUpper === "TELECEL" || networkUpper === "VODAFONE") {
      return "TELECEL";
    }
    if (networkUpper === "BIGTIME") {
      return "BIGTIME";
    }
    
    return null;
  }

  /**
   * Convert package size from GB/MB string to MB integer
   */
  convertPackageSizeToMB(packageSize: string): number {
    // Remove spaces and convert to uppercase
    const size = packageSize.trim().toUpperCase();
    
    // Extract number and unit
    const match = size.match(/^(\d+(?:\.\d+)?)\s*(GB|MB|G|M)?$/);
    if (!match) {
      throw new Error(`Invalid package size format: ${packageSize}`);
    }
    
    const value = parseFloat(match[1]);
    const unit = match[2] || "GB"; // Default to GB if no unit specified
    
    if (unit.toUpperCase().includes("GB") || unit.toUpperCase() === "G") {
      return Math.round(value * 1000); // Convert GB to MB
    } else {
      return Math.round(value); // Already in MB
    }
  }
}

// Export singleton instance
export default new XrayGHService();
