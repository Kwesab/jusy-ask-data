import axios from "axios";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { existsSync, readFileSync } from "node:fs";

// Get the directory of the current file
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isVerboseLogging = process.env.DEBUG_VERBOSE_LOGS === "true";

// Use process.cwd() which always points to project root, regardless of bundling
const possiblePaths = [
  path.resolve(process.cwd(), ".env"),       // Project root (most reliable)
  path.resolve(__dirname, "../../.env"),     // From server/services/ to project root
  path.resolve(__dirname, "../.env"),        // From dist/server/services/ to dist/
  ".env",                                      // Default location
];

// Note: Environment variables should already be loaded by server/index.ts
// Only attempt to load if PAYSTACK_SECRET_KEY is not already set
if (!process.env.PAYSTACK_SECRET_KEY) {
  console.warn("⚠️ Paystack Service - PAYSTACK_SECRET_KEY not found, attempting to load .env...");
  
  let envLoaded = false;
  for (const envPath of possiblePaths) {
    if (existsSync(envPath)) {
      const result = dotenv.config({ path: envPath, override: false });
      if (!result.error) {
        const parsedCount = result.parsed ? Object.keys(result.parsed).length : 0;
        if (isVerboseLogging) {
          console.log(`✅ Paystack Service - Loaded .env from: ${envPath} (${parsedCount} variables parsed)`);
          // Debug: Show what was parsed
          if (result.parsed && result.parsed.PAYSTACK_SECRET_KEY) {
            console.log(`   ✅ PAYSTACK_SECRET_KEY found in parsed result`);
          }
        }
        // Check if PAYSTACK_SECRET_KEY is now available in process.env
        if (process.env.PAYSTACK_SECRET_KEY) {
          if (isVerboseLogging) {
            console.log(`   ✅ PAYSTACK_SECRET_KEY is now in process.env`);
          }
          envLoaded = true;
          break;
        }
        // Never force the key in from the file: an environment that sets
        // PAYSTACK_SECRET_KEY (even to empty, e.g. a local run with payments
        // switched off) must win over .env.
      } else {
        console.warn(`   ⚠️ Error loading .env from ${envPath}: ${result.error?.message}`);
      }
    }
  }

  if (!envLoaded) {
    // Final fallback - try default location (env still wins over file)
    const result = dotenv.config({ override: false });
    if (result.error) {
      console.warn(`⚠️ Paystack Service - Could not load .env file. Tried paths: ${possiblePaths.join(", ")}`);
      console.warn(`   Error: ${result.error.message}`);
      console.warn(`   Current working directory: ${process.cwd()}`);
      console.warn(`   __dirname: ${__dirname}`);
    } else {
      const parsedCount = result.parsed ? Object.keys(result.parsed).length : 0;
      if (isVerboseLogging) {
        console.log(`✅ Paystack Service - Loaded .env from default location (${parsedCount} variables)`);
      }
    }
  }
}

// Paystack configuration (simple pattern like DATABASE_URL)
const PAYSTACK_BASE_URL = "https://api.paystack.co";

// Get secret key - use function to ensure it's read after env is loaded
const getPaystackSecretKey = (): string => {
  const key = process.env.PAYSTACK_SECRET_KEY || "";
  return key;
};

// Debug logging - check immediately after loading
const PAYSTACK_SECRET_KEY = getPaystackSecretKey();
if (isVerboseLogging) {
  console.log("🔍 Paystack Service - Environment Check:");
  console.log(`   PAYSTACK_SECRET_KEY exists: ${!!PAYSTACK_SECRET_KEY}`);
  console.log(`   All env vars with 'paystack': ${Object.keys(process.env).filter(k => k.toLowerCase().includes('paystack')).join(", ") || "NONE"}`);
  console.log(`   Current working directory: ${process.cwd()}`);
  console.log(`   __dirname: ${__dirname}`);
}

if (!PAYSTACK_SECRET_KEY) {
  console.warn("⚠️ PAYSTACK_SECRET_KEY is not set. Paystack integration will not work.");
  console.warn("   Make sure PAYSTACK_SECRET_KEY is set in your .env file at the project root.");
  console.warn(`   Tried loading from: ${possiblePaths.join(", ")}`);
  // Try reading the file directly to debug
  try {
    const envPath = path.resolve(process.cwd(), ".env");
    if (existsSync(envPath)) {
      const envContent = readFileSync(envPath, "utf-8");
      const hasPaystackKey = envContent.includes("PAYSTACK_SECRET_KEY");
      console.warn(`   .env file exists: ${envPath}`);
      console.warn(`   Contains PAYSTACK_SECRET_KEY: ${hasPaystackKey}`);
      if (hasPaystackKey) {
        const lines = envContent.split("\n");
        const paystackLine = lines.find((l) => l.includes("PAYSTACK_SECRET_KEY"));
        console.warn(`   Paystack line: ${paystackLine ? paystackLine.substring(0, 50) + "..." : "NOT FOUND"}`);
      }
    }
  } catch (err: any) {
    console.warn(`   Debug read error: ${err.message}`);
  }
}

interface InitializeTransactionResponse {
  status: boolean;
  message: string;
  data: {
    authorization_url: string;
    access_code: string;
    reference: string;
  };
}

interface VerifyTransactionResponse {
  status: boolean;
  message: string;
  data: {
    id: number;
    status: string;
    reference: string;
    amount: number;
    currency: string;
    paid_at: string | null;
    created_at: string;
    gateway_response: string;
    customer: {
      email: string;
      customer_code: string;
    };
    authorization: {
      authorization_code: string;
      channel: string;
      card_type: string;
      last4: string;
      exp_month: string;
      exp_year: string;
    } | null;
  };
}

/**
 * Initialize a Paystack transaction
 * @param email Customer email
 * @param amount Amount in GHS (will be converted to pesewas)
 * @param reference Optional custom reference
 * @param callbackUrl Optional callback URL
 * @param metadata Optional metadata
 */
export async function initializeTransaction(
  email: string,
  amount: number,
  reference?: string,
  callbackUrl?: string,
  metadata?: Record<string, any>
): Promise<InitializeTransactionResponse> {
  const secretKey = getPaystackSecretKey();
  if (!secretKey) {
    // Debug: Check what's in process.env at runtime
    console.error("❌ Paystack Error - Secret key not found at runtime:");
    console.error(`   process.env.PAYSTACK_SECRET_KEY: ${process.env.PAYSTACK_SECRET_KEY || "undefined"}`);
    console.error(`   process.env keys with 'paystack': ${Object.keys(process.env).filter(k => k.toLowerCase().includes('paystack')).join(", ") || "NONE"}`);
    console.error(`   Current working directory: ${process.cwd()}`);
    throw new Error("Paystack secret key is not configured");
  }

  // Convert GHS to pesewas (subunit)
  const amountInPesewas = Math.round(amount * 100);

  const payload: any = {
    email,
    amount: amountInPesewas.toString(),
    currency: "GHS",
  };

  if (reference) {
    payload.reference = reference;
  }

  if (callbackUrl) {
    payload.callback_url = callbackUrl;
  }

  if (metadata) {
    payload.metadata = JSON.stringify(metadata);
  }

  try {
    const response = await axios.post<InitializeTransactionResponse>(
      `${PAYSTACK_BASE_URL}/transaction/initialize`,
      payload,
      {
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json",
        },
      }
    );

    return response.data;
  } catch (error: any) {
    console.error("Paystack initialize transaction error:", error);
    if (error.response) {
      throw new Error(
        error.response.data?.message || "Failed to initialize Paystack transaction"
      );
    }
    throw new Error("Network error while initializing Paystack transaction");
  }
}

/**
 * Verify a Paystack transaction using Paystack API
 * Uses: GET https://api.paystack.co/transaction/verify/{reference}
 * Authorization: Bearer {SECRET_KEY}
 * 
 * @param reference Transaction reference from Paystack
 * @returns Transaction verification response from Paystack
 */
export async function verifyTransaction(
  reference: string
): Promise<VerifyTransactionResponse> {
  const secretKey = getPaystackSecretKey();
  if (!secretKey) {
    throw new Error("Paystack secret key is not configured");
  }

  if (!reference || reference.trim() === "") {
    throw new Error("Transaction reference is required");
  }

  const verifyUrl = `${PAYSTACK_BASE_URL}/transaction/verify/${reference}`;
  
  if (isVerboseLogging) {
    console.log(`🔍 Verifying Paystack transaction: ${reference}`);
    console.log(`   URL: ${verifyUrl}`);
  }

  try {
    const response = await axios.get<VerifyTransactionResponse>(
      verifyUrl,
      {
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json",
        },
        timeout: 30000, // 30 second timeout
      }
    );

    if (response.data.status) {
      if (isVerboseLogging) {
        // Paystack reports minor units (pesewas for GHS) — show GHS so the
        // log never reads 100x the real amount during a money incident.
        const amount = response.data.data.amount;
        const currency = response.data.data.currency || "GHS";
        const display =
          currency.toUpperCase() === "GHS" && typeof amount === "number"
            ? `${(amount / 100).toFixed(2)} GHS (${amount} pesewas)`
            : `${amount} ${currency}`;
        console.log(`✅ Paystack verification successful for ${reference}`);
        console.log(`   Status: ${response.data.data.status}`);
        console.log(`   Amount: ${display}`);
      }
    } else {
      console.warn(`⚠️ Paystack verification returned false for ${reference}`);
      console.warn(`   Message: ${response.data.message}`);
    }

    return response.data;
  } catch (error: any) {
    console.error(`❌ Paystack verify transaction error for ${reference}:`, error);
    
    if (error.response) {
      const statusCode = error.response.status;
      const errorMessage = error.response.data?.message || "Failed to verify Paystack transaction";
      
      console.error(`   HTTP Status: ${statusCode}`);
      console.error(`   Error Message: ${errorMessage}`);
      
      if (statusCode === 404) {
        throw new Error(`Transaction not found: ${reference}. Please check the reference and try again.`);
      } else if (statusCode === 401) {
        throw new Error("Paystack authentication failed. Please check your secret key.");
      } else if (statusCode >= 500) {
        throw new Error("Paystack service is temporarily unavailable. Please try again later.");
      }
      
      throw new Error(errorMessage);
    } else if (error.request) {
      console.error("   Network error - No response received from Paystack");
      throw new Error("Network error: Could not reach Paystack API. Please check your internet connection.");
    } else {
      throw new Error("Network error while verifying Paystack transaction");
    }
  }
}

/**
 * Convert pesewas back to GHS
 */
export function pesewasToGHS(pesewas: number): number {
  return pesewas / 100;
}

