/**
 * Wallet utility functions for robust and trustworthy wallet operations
 */

// Platform fee percentage – single source of truth for all Paystack flows.
// Historically docs said 3% but code used 2%; now aligned to 2% (env override allowed for ops).
// Set PLATFORM_FEE_PERCENTAGE env (e.g. 0.02 or 0.03) to adjust without code change.
export const PLATFORM_FEE_PERCENTAGE = (() => {
  const env = Number(process.env.PLATFORM_FEE_PERCENTAGE);
  return Number.isFinite(env) && env >= 0 && env <= 0.1 ? env : 0.02;
})(); // 2% default

/**
 * Calculate payment amount required for a desired wallet credit
 * @param creditAmount - The amount user wants credited to wallet
 * @returns The total payment amount (creditAmount + 2% fee)
 */
export function calculatePaymentAmount(creditAmount: number): number {
  if (creditAmount <= 0) {
    throw new Error("Credit amount must be greater than 0");
  }
  return creditAmount * (1 + PLATFORM_FEE_PERCENTAGE);
}

/**
 * Calculate fee amount for a given credit amount
 * @param creditAmount - The amount user wants credited to wallet
 * @returns The fee amount (2% of creditAmount)
 */
export function calculateFeeAmount(creditAmount: number): number {
  if (creditAmount <= 0) {
    throw new Error("Credit amount must be greater than 0");
  }
  return creditAmount * PLATFORM_FEE_PERCENTAGE;
}

/**
 * Calculate credit amount from payment amount
 * @param paymentAmount - The total amount paid
 * @returns The amount to credit to wallet (paymentAmount - 2% fee)
 */
export function calculateCreditAmount(paymentAmount: number): number {
  if (paymentAmount <= 0) {
    throw new Error("Payment amount must be greater than 0");
  }
  // Reverse calculation: paymentAmount = creditAmount * (1 + fee%)
  // Therefore: creditAmount = paymentAmount / (1 + PLATFORM_FEE_PERCENTAGE)
  return paymentAmount / (1 + PLATFORM_FEE_PERCENTAGE);
}

/**
 * Round to 2 decimal places (for currency)
 */
export function roundCurrency(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/**
 * Validate amount is within acceptable range
 */
export function validateAmount(amount: number, min: number = 10, max: number = 10000): {
  valid: boolean;
  error?: string;
} {
  if (isNaN(amount) || amount <= 0) {
    return { valid: false, error: "Amount must be a positive number" };
  }
  if (amount < min) {
    return { valid: false, error: `Minimum amount is GHS ${min.toFixed(2)}` };
  }
  if (amount > max) {
    return { valid: false, error: `Maximum amount is GHS ${max.toFixed(2)}` };
  }
  return { valid: true };
}
