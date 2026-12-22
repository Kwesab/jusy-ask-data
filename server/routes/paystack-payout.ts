/**
 * Paystack payout setup: list banks, resolve account, save transfer recipient.
 * All payout routes require agent (or sub-agent) auth.
 */

import { Request, Response } from "express";
import { checkAdminAuth } from "../utils/admin-auth";
import { query, isDatabaseAvailable } from "../database";
import jwt from "jsonwebtoken";
import {
  listBanks,
  resolveBankAccount,
  createTransferRecipient,
  getPaystackBalance,
} from "../services/paystack-transfers";

async function verifyAgentAccess(
  req: Request
): Promise<{ success: boolean; userId?: string; error?: string }> {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.split(" ")[1];
    if (!token) return { success: false, error: "No token provided" };

    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET!
    ) as { userId?: string; id?: string };

    // Tokens carry userId (older ones: id) — support both claims.
    const tokenUserId = decoded.userId ?? decoded.id;
    if (!tokenUserId) return { success: false, error: "Invalid token" };

    const userResult = await query(
      "SELECT id, role FROM users WHERE id = $1",
      [tokenUserId]
    );
    if (userResult.rows.length === 0) return { success: false, error: "User not found" };
    const role = userResult.rows[0].role;
    if (role !== "agent" && role !== "sub-agent") return { success: false, error: "Agent access required" };

    return { success: true, userId: tokenUserId };
  } catch {
    return { success: false, error: "Invalid token" };
  }
}

/**
 * GET /api/paystack/banks – list banks for payout (GHS). Agent only.
 */
export async function getPaystackBanks(req: Request, res: Response) {
  try {
    const auth = await verifyAgentAccess(req);
    if (!auth.success) {
      return res.status(401).json({ success: false, error: auth.error || "Unauthorized" });
    }

    const currency = (req.query.currency as string) || "GHS";
    const result = await listBanks(currency);

    if (!result.status) {
      return res.status(400).json({
        success: false,
        error: result.message || "Failed to fetch banks",
      });
    }

    res.json({
      success: true,
      data: result.data || [],
    });
  } catch (error: any) {
    console.error("Paystack banks error:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch banks",
    });
  }
}

/**
 * POST /api/paystack/resolve-account – verify account name (GET /bank/resolve).
 * Body: { account_number, bank_code }. Agent only.
 */
export async function resolvePayoutAccount(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database is not available" });
    }

    const auth = await verifyAgentAccess(req);
    if (!auth.success) {
      return res.status(401).json({ success: false, error: auth.error || "Unauthorized" });
    }

    const { account_number, bank_code } = req.body;
    if (!account_number || !bank_code) {
      return res.status(400).json({
        success: false,
        error: "account_number and bank_code are required",
      });
    }

    const result = await resolveBankAccount(
      String(account_number).trim(),
      String(bank_code).trim()
    );

    if (!result.status || !result.data) {
      return res.status(400).json({
        success: false,
        error: result.message || "Could not resolve account",
      });
    }

    res.json({
      success: true,
      data: {
        account_number: result.data.account_number,
        account_name: result.data.account_name,
        bank_id: result.data.bank_id,
      },
    });
  } catch (error: any) {
    console.error("Paystack resolve account error:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to resolve account",
    });
  }
}

/** Normalize name for comparison: lowercase, collapse spaces. */
function normalizeName(name: string): string {
  return (name || "").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Token-set name match (order-insensitive): every significant token (3+
 * chars) of the shorter name must appear as a whole token of the longer
 * name. Plain substring matching let "Al" match "Albert" — short tokens
 * are ignored instead of accepted.
 */
function namesMatch(a: string, b: string): boolean {
  const tokens = (s: string) =>
    s.toLowerCase().split(/[^a-z]+/).filter((t) => t.length >= 3);
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.length === 0 || tb.length === 0) return false;
  const [shorter, longer] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  const longSet = new Set(longer);
  return shorter.every((t) => longSet.has(t));
}

/**
 * POST /api/paystack/setup-payout – create transfer recipient and save recipient_code on user.
 * Body: { account_number, bank_code, account_name } (account_name from resolve; must match user name).
 * Agent only.
 */
export async function setupPayout(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database is not available" });
    }

    const auth = await verifyAgentAccess(req);
    if (!auth.success) {
      return res.status(401).json({ success: false, error: auth.error || "Unauthorized" });
    }

    const userId = auth.userId!;
    const { account_number, bank_code, account_name } = req.body;

    if (!account_number || !bank_code || !account_name) {
      return res.status(400).json({
        success: false,
        error: "account_number, bank_code and account_name are required",
      });
    }

    const userResult = await query(
      "SELECT id, first_name, last_name FROM users WHERE id = $1",
      [userId]
    );
    if (userResult.rows.length === 0) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    const user = userResult.rows[0];
    const fullName = `${user.first_name || ""} ${user.last_name || ""}`.trim();
    const normalizedResolved = normalizeName(String(account_name));
    const normalizedUser = normalizeName(fullName);

    // Require resolved account name to match user's name (order-insensitive
    // token match — substring matching let short names match strangers).
    if (!normalizedResolved || !normalizedUser) {
      return res.status(400).json({
        success: false,
        error: "Account name could not be verified. Please use the name from account resolution.",
      });
    }
    if (!namesMatch(normalizedResolved, normalizedUser)) {
      return res.status(400).json({
        success: false,
        error: "Account name does not match your registered name. Please use the bank account in your name.",
      });
    }

    const createResult = await createTransferRecipient({
      type: "ghipss",
      name: String(account_name).trim(),
      account_number: String(account_number).trim(),
      bank_code: String(bank_code).trim(),
      currency: "GHS",
    });

    if (!createResult.status || !createResult.data?.recipient_code) {
      return res.status(400).json({
        success: false,
        error: createResult.message || "Failed to create payout recipient",
      });
    }

    const recipientCode = createResult.data.recipient_code;

    await query(
      `UPDATE users SET
        paystack_recipient_code = $1,
        payout_bank_code = $2,
        payout_account_number = $3,
        payout_account_name = $4,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = $5`,
      [
        recipientCode,
        String(bank_code).trim(),
        String(account_number).trim(),
        String(account_name).trim(),
        userId,
      ]
    );

    res.json({
      success: true,
      message: "Payout details saved. You can now request withdrawals.",
      data: {
        recipient_code: recipientCode,
        account_name: String(account_name).trim(),
        // Do not expose full account number in response
        bank_code: String(bank_code).trim(),
      },
    });
  } catch (error: any) {
    console.error("Paystack setup-payout error:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to setup payout",
    });
  }
}

/** Verify admin access (Admin only) */
async function verifyAdminAccess(
  req: Request
): Promise<{ success: boolean; userId?: string; error?: string }> {
  const check = await checkAdminAuth(req, { fresh: true });
  return check.ok === true
    ? { success: true, userId: check.adminId }
    : { success: false, error: check.error };
}

/**
 * GET /api/paystack/balance – fetch Paystack account balance (Admin only).
 * Returns main balance per currency; amounts in subunit (pesewas for GHS).
 */
export async function getBalanceAdmin(req: Request, res: Response) {
  try {
    const auth = await verifyAdminAccess(req);
    if (!auth.success) {
      return res.status(401).json({ success: false, error: auth.error || "Unauthorized" });
    }

    const result = await getPaystackBalance();

    if (!result.status || !result.data) {
      return res.status(400).json({
        success: false,
        error: result.message || "Failed to fetch Paystack balance",
      });
    }

    // Convert subunit to main unit (pesewas → GHS, kobo → NGN)
    const balances = (result.data || []).map((item) => ({
      currency: item.currency,
      balance: item.balance / 100,
      ledger_balance: item.ledger_balance != null ? item.ledger_balance / 100 : undefined,
    }));

    res.json({
      success: true,
      data: balances,
    });
  } catch (error: any) {
    console.error("Paystack balance error:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch Paystack balance",
    });
  }
}


