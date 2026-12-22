/**
 * Paystack Transfers API – withdrawals from main balance to bank/MoMo.
 * Uses PAYSTACK_SECRET_KEY from env. Do not use Subaccounts; Transfers flow only.
 */

import axios from "axios";

const PAYSTACK_BASE = "https://api.paystack.co";

function getSecretKey(): string {
  const key = process.env.PAYSTACK_SECRET_KEY || "";
  return key;
}

export interface BankItem {
  id: number;
  name: string;
  code: string;
  slug: string;
}

export interface ListBanksResponse {
  status: boolean;
  message: string;
  data: BankItem[];
}

/**
 * GET /bank?currency=GHS – list banks for payout selection.
 */
export async function listBanks(currency: string = "GHS"): Promise<ListBanksResponse> {
  const key = getSecretKey();
  if (!key) throw new Error("Paystack secret key is not configured");

  const { data } = await axios.get<ListBanksResponse>(`${PAYSTACK_BASE}/bank`, {
    params: { currency },
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    timeout: 15000,
  });
  return data;
}

export interface ResolveAccountResponse {
  status: boolean;
  message: string;
  data: {
    account_number: string;
    account_name: string;
    bank_id: number;
  };
}

/**
 * GET /bank/resolve?account_number=XXX&bank_code=YYY – verify account name before creating recipient.
 */
export async function resolveBankAccount(
  accountNumber: string,
  bankCode: string
): Promise<ResolveAccountResponse> {
  const key = getSecretKey();
  if (!key) throw new Error("Paystack secret key is not configured");

  const { data } = await axios.get<ResolveAccountResponse>(`${PAYSTACK_BASE}/bank/resolve`, {
    params: { account_number: accountNumber, bank_code: bankCode },
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    timeout: 15000,
  });
  return data;
}

export interface CreateRecipientResponse {
  status: boolean;
  message: string;
  data: {
    active: boolean;
    createdAt: string;
    currency: string;
    domain: string;
    id: number;
    integration: number;
    name: string;
    recipient_code: string;
    type: string;
    updatedAt: string;
    details: {
      account_number: string;
      account_name: string;
      bank_code: string;
      bank_name: string;
    };
  };
}

/**
 * POST /transferrecipient – create transfer recipient (ghipss for Ghana bank).
 * Store returned recipient_code on the user for future transfers.
 */
export async function createTransferRecipient(params: {
  type: "ghipss";
  name: string;
  account_number: string;
  bank_code: string;
  currency?: string;
}): Promise<CreateRecipientResponse> {
  const key = getSecretKey();
  if (!key) throw new Error("Paystack secret key is not configured");

  const { data } = await axios.post<CreateRecipientResponse>(
    `${PAYSTACK_BASE}/transferrecipient`,
    {
      type: params.type,
      name: params.name.trim(),
      account_number: String(params.account_number).trim(),
      bank_code: String(params.bank_code).trim(),
      currency: params.currency || "GHS",
    },
    {
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      timeout: 15000,
    }
  );
  return data;
}

export interface InitiateTransferResponse {
  status: boolean;
  message: string;
  data: {
    integration: number;
    domain: string;
    amount: number;
    currency: string;
    source: string;
    reason: string;
    recipient: number;
    status: string;
    transfer_code: string;
    id: number;
    createdAt: string;
    updatedAt: string;
  };
}

export interface BalanceItem {
  currency: string;
  balance: number;
  ledger_balance?: number;
}

export interface BalanceResponse {
  status: boolean;
  message: string;
  data: BalanceItem[];
}

/**
 * GET /balance – fetch Paystack account balance (main balance per currency).
 * Returns balance in subunit (pesewas for GHS). Divide by 100 for display.
 */
export async function getPaystackBalance(): Promise<BalanceResponse> {
  const key = getSecretKey();
  if (!key) throw new Error("Paystack secret key is not configured");

  const { data } = await axios.get<BalanceResponse>(`${PAYSTACK_BASE}/balance`, {
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    timeout: 10000,
  });
  return data;
}

/**
 * POST /transfer – send money from main balance to recipient.
 * amount_ghs: amount in GHS (converted to pesewas).
 * reference: unique per withdrawal; stored in withdrawal_requests for idempotency and webhooks.
 */
export async function initiateTransfer(params: {
  recipient_code: string;
  amount_ghs: number;
  reference: string;
  reason?: string;
}): Promise<InitiateTransferResponse> {
  const key = getSecretKey();
  if (!key) throw new Error("Paystack secret key is not configured");

  const amountPesewas = Math.round(params.amount_ghs * 100);
  const payload = {
    source: "balance",
    amount: amountPesewas,
    recipient: params.recipient_code,
    reference: params.reference,
    reason: params.reason || "Commission withdrawal",
  };

  try {
    const { data } = await axios.post<InitiateTransferResponse>(
      `${PAYSTACK_BASE}/transfer`,
      payload,
      {
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        timeout: 20000,
      }
    );
    return data;
  } catch (error: any) {
    // Handle Paystack API errors with clear messages and preserve raw JSON
    if (error.response?.data) {
      const paystackError = error.response.data;
      const statusCode = error.response.status;

      // Wrap error so callers can inspect status + raw JSON
      const wrapAndThrow = (message: string) => {
        const wrapped: any = new Error(message);
        wrapped.paystackError = paystackError;
        wrapped.status = statusCode;
        return wrapped;
      };

      if (
        paystackError.code === "transfer_unavailable" ||
        String(paystackError.message || "").toLowerCase().includes("starter")
      ) {
        throw wrapAndThrow(
          `Paystack Transfers are not available on your account plan. ` +
          `Your account may be on a "Starter" or restricted plan that doesn't support third-party payouts. ` +
          `Error: ${paystackError.message || "Transfer unavailable"}`
        );
      }

      throw wrapAndThrow(
        `Paystack Transfer failed: ${paystackError.message || "Unknown error"} ` +
        `(Code: ${paystackError.code || "unknown"})`
      );
    }
    throw error;
  }
}

export interface TransferLookupResponse {
  status: boolean;
  message: string;
  data: {
    id: number;
    reference: string;
    transfer_code: string;
    status: "pending" | "otp" | "success" | "failed" | "reversed" | "abandoned";
    amount: number;
    currency: string;
    transferred_at: string | null;
    updatedAt: string;
    failures?: any;
  };
}

/**
 * GET /transfer/:id_or_code – the source of truth for a transfer's real status.
 *
 * Approvals mark a withdrawal `processing` and wait for the Paystack webhook to
 * finish it. When that webhook is missed (server asleep, deploy in between, a
 * reference Paystack cannot match) the record is stuck forever, so we ask
 * Paystack directly instead of guessing.
 */
export async function getTransfer(idOrCode: string | number): Promise<TransferLookupResponse> {
  const key = getSecretKey();
  if (!key) throw new Error("Paystack secret key is not configured");

  const { data } = await axios.get<TransferLookupResponse>(
    `${PAYSTACK_BASE}/transfer/${encodeURIComponent(String(idOrCode))}`,
    {
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      timeout: 20000,
    }
  );
  return data;
}

/**
 * Look a transfer up by OUR reference (GET /transfer/verify/:reference).
 * Used when the transfer call errored and we never got Paystack's transfer id.
 * found=false means Paystack has no transfer with this reference.
 */
export async function verifyTransferByReference(
  reference: string
): Promise<{ found: boolean; status?: string; data?: any }> {
  const key = getSecretKey();
  if (!key) throw new Error("Paystack secret key is not configured");
  try {
    const { data } = await axios.get<TransferLookupResponse>(
      `${PAYSTACK_BASE}/transfer/verify/${encodeURIComponent(reference)}`,
      {
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        timeout: 20000,
      }
    );
    return { found: true, status: (data as any)?.data?.status, data: (data as any)?.data };
  } catch (error: any) {
    if (error?.response?.status === 404) return { found: false };
    throw error;
  }
}
