/**
 * Admin endpoint to fix failed Paystack transactions
 * POST /api/paystack/admin/fix-failed
 */

import { Request, Response } from "express";
import { isDatabaseAvailable } from "../database";
import { fixFailedPaystackTransactions } from "../utils/fix-failed-paystack-transactions";

export async function fixFailedTransactions(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    // This is an admin-only operation
    // Add your admin authentication check here if needed

    console.log("Starting to fix failed Paystack transactions...");
    
    await fixFailedPaystackTransactions();

    res.json({
      success: true,
      message: "Failed transactions have been processed",
    });
  } catch (error: any) {
    console.error("Error fixing failed transactions:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fix transactions",
    });
  }
}
