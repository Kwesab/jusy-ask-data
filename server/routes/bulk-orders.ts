/**
 * Bulk Order Routes — JEHUCAL E-Business Centre
 *
 * POST /api/bulk-orders/validate   — parse & validate a batch, return preview
 * POST /api/bulk-orders/submit     — confirm & process a validated batch
 * GET  /api/bulk-orders/my         — agent's batch history
 * GET  /api/bulk-orders/:batchId   — batch detail + per-order results
 */

import express, { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { randomUUID } from "crypto";
import { query, pool, isDatabaseAvailable } from "../database";
import { validatePhoneNetworkMatch, normalizePhoneNumber } from "../utils/phone-validation";

const router = express.Router();

// ── helpers ───────────────────────────────────────────────────────────────────

function getUserId(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth?.startsWith("Bearer ")) return null;
  const token = auth.slice(7);
  if (!token || !process.env.JWT_SECRET) return null;
  try {
    const d = jwt.verify(token, process.env.JWT_SECRET) as any;
    return d.userId ?? d.id ?? null;
  } catch { return null; }
}

/** Parse "0241234567 2" or "0241234567,2" or "0241234567 2GB" into {phone, sizeGb} */
function parseLine(raw: string): { phone: string; sizeGb: number } | null {
  const line = raw.trim();
  if (!line || line.startsWith("#")) return null;

  // Split on whitespace or comma
  const parts = line.split(/[\s,]+/).filter(Boolean);
  if (parts.length < 2) return null;

  const phone = parts[0];
  // Strip "GB"/"gb" suffix from size token
  const sizeRaw = parts[1].replace(/gb/i, "");
  const sizeGb = parseFloat(sizeRaw);

  if (!phone || isNaN(sizeGb) || sizeGb <= 0) return null;
  return { phone, sizeGb };
}

/** Format GB: 1000 → "1000MB" etc. */
function formatSize(sizeGb: number): string {
  if (sizeGb < 1) return `${Math.round(sizeGb * 1000)}MB`;
  return `${sizeGb}GB`;
}

// ── POST /api/bulk-orders/validate ───────────────────────────────────────────
/**
 * Parse the agent's input, match packages, check balances & duplicates.
 * Returns a preview row for every line — no money moves here.
 */
router.post("/validate", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable())
    return res.status(503).json({ success: false, error: "Database not available" });

  const userId = getUserId(req);
  if (!userId)
    return res.status(401).json({ success: false, error: "Authentication required" });

  const { network, lines } = req.body as { network?: string; lines?: string };

  if (!network)
    return res.status(400).json({ success: false, error: "Select a network first" });
  if (!lines || String(lines).trim().length === 0)
    return res.status(400).json({ success: false, error: "Paste at least one recipient line" });

  try {
    // Load agent info (wallet balance + pricing tier)
    const userRow = await query(
      `SELECT wallet_balance, overdraft_limit, role, tier,
              COALESCE(pricing_tier,'Tier 2') AS pricing_tier, referrer_id
       FROM users WHERE id = $1 AND is_active = true`,
      [userId]
    );
    if (userRow.rows.length === 0)
      return res.status(403).json({ success: false, error: "Account not found or inactive" });

    const agent = userRow.rows[0];
    const walletBalance = Number(agent.wallet_balance) + Number(agent.overdraft_limit || 0);

    // Load all active packages for the selected network
    const pkgRows = await query(
      `SELECT id, name, size, network, base_price, guest_price, tier_prices,
              expiry_days, is_expiry
       FROM data_packages
       WHERE is_active = true AND is_visible = true
         AND network = ANY($1::text[])
       ORDER BY CAST(REGEXP_REPLACE(size,'[^0-9.]','','g') AS NUMERIC) ASC`,
      [networkVariants(network)]
    );
    const packages = pkgRows.rows;

    // Load agent-specific prices
    const agentPriceRows = await query(
      `SELECT package_id, price FROM agent_package_prices WHERE user_id = $1`,
      [userId]
    );
    const agentPrices: Record<string, number> = {};
    for (const r of agentPriceRows.rows) agentPrices[r.package_id] = Number(r.price);

    // Parse every line
    const rawLines = String(lines).split("\n");
    const preview: any[] = [];
    const seenPhones = new Set<string>();
    let runningTotal = 0;

    for (let idx = 0; idx < rawLines.length; idx++) {
      const parsed = parseLine(rawLines[idx]);
      if (!parsed) continue; // blank / comment line

      const { phone: rawPhone, sizeGb } = parsed;

      // Normalize phone
      let phone = "";
      try { phone = normalizePhoneNumber(rawPhone); } catch { phone = rawPhone; }

      const row: any = {
        lineNumber: idx + 1,
        rawInput: rawLines[idx].trim(),
        phone,
        requestedSize: formatSize(sizeGb),
        sizeGb,
        status: "valid",    // will be overridden if any check fails
        issues: [] as string[],
        matchedPackage: null,
        price: null,
      };

      // 1. Phone format
      const phoneValidation = validatePhoneNetworkMatch(phone, network);
      if (!phoneValidation.isValid) {
        row.issues.push(phoneValidation.error || "Invalid phone number");
        row.status = "invalid";
      }

      // 1b. Phone blocking check
      if (row.status !== "invalid") {
        try {
          const { isPhoneBlocked } = await import("../routes/phone-blocking");
          if (await isPhoneBlocked(phone)) {
            row.issues.push(`${phone} is blocked`);
            row.status = "blocked";
          }
        } catch { /* non-critical */ }
      }

      // 2. Duplicate within batch
      if (seenPhones.has(phone)) {
        row.issues.push("Duplicate recipient in this batch");
        row.status = "invalid";
      }
      seenPhones.add(phone);

      // 3. Existing pending/processing order (cooldown)
      if (row.status !== "invalid") {
        const cooldown = await query(
          `SELECT id FROM orders
           WHERE phone_number = $1
             AND status IN ('pending','processing')
             AND created_at > NOW() - INTERVAL '6 hours'
           LIMIT 1`,
          [phone]
        );
        if (cooldown.rows.length > 0) {
          row.issues.push("Has an active order in the last 6 hours — blocked");
          row.status = "blocked";
        }
      }

      // 4. Find matching package (closest to requested GB in this network)
      const matched = findBestPackage(packages, sizeGb);
      if (!matched) {
        row.issues.push(`No ${formatSize(sizeGb)} package available on ${network}`);
        row.status = "invalid";
      } else {
        row.matchedPackage = {
          id: matched.id,
          name: matched.name,
          size: matched.size,
          network: matched.network,
          expiryDays: matched.expiry_days,
          hasExpiry: matched.is_expiry,
        };

        // Price: agent-specific > tier price > base price
        const price = resolvePrice(matched, agent, agentPrices);
        row.price = price;

        if (row.status === "valid") {
          runningTotal += price;
        }
      }

      // 5. Wallet check at the end (after all rows totalled)
      preview.push(row);
    }

    // Per-row wallet check
    let rollingTotal = 0;
    for (const row of preview) {
      if (row.status === "valid" && row.price !== null) {
        rollingTotal += row.price;
        if (rollingTotal > walletBalance) {
          row.issues.push("Insufficient wallet balance for this row");
          row.status = "insufficient_funds";
        }
      }
    }

    const validRows     = preview.filter(r => r.status === "valid");
    const invalidRows   = preview.filter(r => r.status !== "valid");
    const totalPayable  = validRows.reduce((s, r) => s + (r.price || 0), 0);

    return res.json({
      success: true,
      data: {
        network,
        rows: preview,
        summary: {
          totalLines:    preview.length,
          validCount:    validRows.length,
          invalidCount:  invalidRows.length,
          totalPayable,
          walletBalance: Number(agent.wallet_balance),
          canAfford:     totalPayable <= walletBalance,
        },
      },
    });
  } catch (err: any) {
    console.error("Bulk validate error:", err);
    return res.status(500).json({ success: false, error: "Validation failed: " + err.message });
  }
});

// ── POST /api/bulk-orders/submit ─────────────────────────────────────────────
/**
 * Confirm and process a batch.
 * - Atomically reserve total funds from wallet
 * - Create one order per valid row
 * - Submit each order to the data provider
 * - Return batch ID + per-order results
 */
router.post("/submit", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable())
    return res.status(503).json({ success: false, error: "Database not available" });

  const userId = getUserId(req);
  if (!userId)
    return res.status(401).json({ success: false, error: "Authentication required" });

  const { network, rows } = req.body as {
    network: string;
    rows: Array<{ phone: string; packageId: string; price: number; requestedSize: string }>;
  };

  if (!network || !Array.isArray(rows) || rows.length === 0)
    return res.status(400).json({ success: false, error: "Missing network or rows" });

  if (rows.length > 100)
    return res.status(400).json({ success: false, error: "Maximum 100 recipients per batch" });

  try {
    // Load fresh wallet balance
    const userRow = await query(
      `SELECT wallet_balance, overdraft_limit, first_name, last_name, phone
       FROM users WHERE id = $1 AND is_active = true`,
      [userId]
    );
    if (userRow.rows.length === 0)
      return res.status(403).json({ success: false, error: "Account not found" });

    const agent = userRow.rows[0];
    const availableBalance = Number(agent.wallet_balance) + Number(agent.overdraft_limit || 0);
    const totalPayable = rows.reduce((s, r) => s + Number(r.price), 0);

    if (totalPayable > availableBalance)
      return res.status(400).json({
        success: false,
        error: `Insufficient balance. Need ${formatMoney(totalPayable)}, have ${formatMoney(Number(agent.wallet_balance))}.`,
      });

    // Create unique batch reference
    const batchId = `BATCH-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`;

    // Atomically deduct total from wallet
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      // Lock the row to prevent concurrent double-spend
      const lockResult = await client.query(
        `SELECT wallet_balance, overdraft_limit
         FROM users WHERE id = $1 FOR UPDATE`,
        [userId]
      );
      const freshBalance = Number(lockResult.rows[0].wallet_balance) +
                           Number(lockResult.rows[0].overdraft_limit || 0);

      if (totalPayable > freshBalance) {
        await client.query("ROLLBACK");
        return res.status(400).json({ success: false, error: "Insufficient balance (concurrent check)" });
      }

      // Deduct total
      await client.query(
        `UPDATE users SET wallet_balance = wallet_balance - $1 WHERE id = $2`,
        [totalPayable, userId]
      );

      // Ledger entry for the batch debit
      await client.query(
        `INSERT INTO wallet_transactions
           (user_id, type, amount, description, status, metadata)
         VALUES ($1,'debit',$2,$3,'completed',$4)`,
        [
          userId,
          totalPayable,
          `Bulk order ${batchId} — ${rows.length} recipients on ${network.toUpperCase()}`,
          JSON.stringify({ batchId, network, rowCount: rows.length }),
        ]
      );

      await client.query("COMMIT");
    } catch (innerErr) {
      await client.query("ROLLBACK");
      client.release();
      throw innerErr;
    }
    client.release();

    // Create order records and submit each to the provider
    const orderResults: any[] = [];

    for (const row of rows) {
      const orderId = randomUUID();
      try {
        // Load package info
        const pkgRow = await query(
          `SELECT name, size, network FROM data_packages WHERE id = $1`,
          [row.packageId]
        );
        const pkg = pkgRow.rows[0];
        if (!pkg) {
          orderResults.push({ phone: row.phone, status: "failed", error: "Package not found", orderId });
          // Refund this row
          await refundRow(userId, row.price, row.phone, batchId).catch(() => {});
          continue;
        }

        // Insert order
        await query(
          `INSERT INTO orders
             (id, user_id, package_id, phone_number, network, package_name,
              package_size, amount, status, payment_method)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending','wallet')`,
          [orderId, userId, row.packageId, row.phone, pkg.network, pkg.name, pkg.size, row.price]
        );

        // Submit to provider (fire-and-forget — the order poller will follow up)
        submitToProvider(orderId, row.packageId, row.phone, pkg.network, userId).catch(e =>
          console.error(`Bulk order ${orderId} provider submit error:`, e?.message)
        );

        orderResults.push({ phone: row.phone, orderId, status: "submitted", package: pkg.name, amount: row.price });
      } catch (rowErr: any) {
        console.error(`Bulk order row error for ${row.phone}:`, rowErr.message);
        // Refund this row
        await refundRow(userId, row.price, row.phone, batchId).catch(() => {});
        orderResults.push({ phone: row.phone, status: "failed", error: rowErr.message });
      }
    }

    // Record batch summary in a simple ledger note
    await query(
      `INSERT INTO wallet_transactions
         (user_id, type, amount, description, status, metadata)
       VALUES ($1,'credit',0,$2,'completed',$3)`,
      [
        userId,
        `Bulk batch ${batchId} submitted — ${orderResults.filter(r => r.status === "submitted").length}/${rows.length} orders created`,
        JSON.stringify({ batchId, results: orderResults }),
      ]
    ).catch(() => {}); // non-critical

    return res.json({
      success: true,
      data: {
        batchId,
        totalCharged: totalPayable,
        submitted: orderResults.filter(r => r.status === "submitted").length,
        failed:    orderResults.filter(r => r.status === "failed").length,
        orders:    orderResults,
      },
    });
  } catch (err: any) {
    console.error("Bulk submit error:", err);
    return res.status(500).json({ success: false, error: "Batch submission failed: " + err.message });
  }
});

// ── GET /api/bulk-orders/my ───────────────────────────────────────────────────
router.get("/my", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable())
    return res.status(503).json({ success: false, error: "Database not available" });

  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ success: false, error: "Not authenticated" });

  const limit = Math.min(50, Math.max(1, parseInt(String(req.query.limit || "20"), 10)));
  const page  = Math.max(1, parseInt(String(req.query.page || "1"), 10));

  try {
    // Pull batches from wallet_transactions (we stamped each batch there)
    const rows = await query(
      `SELECT id, amount, description, created_at, metadata
       FROM wallet_transactions
       WHERE user_id = $1
         AND description ILIKE 'Bulk order BATCH-%'
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [userId, limit, (page - 1) * limit]
    );

    return res.json({
      success: true,
      data: rows.rows.map((r: any) => ({
        id: r.id,
        batchId: r.metadata?.batchId,
        amount: Number(r.amount),
        description: r.description,
        createdAt: r.created_at,
        rowCount: r.metadata?.rowCount,
        network: r.metadata?.network,
      })),
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Failed to load batch history" });
  }
});

// ── Helpers ───────────────────────────────────────────────────────────────────

function networkVariants(network: string): string[] {
  const map: Record<string, string[]> = {
    mtn:       ["mtn"],
    "mtn-express": ["mtn-express"],
    telecel:   ["telecel"],
    at:        ["at-ishare", "at-bigtime"],
    "at-ishare": ["at-ishare"],
    "at-bigtime": ["at-bigtime"],
  };
  return map[network.toLowerCase()] || [network.toLowerCase()];
}

function findBestPackage(packages: any[], sizeGb: number): any | null {
  // Find exact match first (by numeric size)
  const exact = packages.find(p => {
    const num = parseFloat(p.size.replace(/[^0-9.]/g, ""));
    const unit = p.size.replace(/[0-9.]/g, "").trim().toLowerCase();
    const pkgGb = unit === "mb" ? num / 1000 : num;
    return Math.abs(pkgGb - sizeGb) < 0.01;
  });
  return exact || null;
}

function resolvePrice(pkg: any, agent: any, agentPrices: Record<string, number>): number {
  // 1. Agent-specific price (what they set in My Prices)
  if (agentPrices[pkg.id] !== undefined) return agentPrices[pkg.id];
  // 2. Tier price from package's tier_prices JSON
  if (pkg.tier_prices && agent.pricing_tier) {
    const tierPrices = typeof pkg.tier_prices === "string"
      ? JSON.parse(pkg.tier_prices) : pkg.tier_prices;
    const tierPrice = tierPrices[agent.pricing_tier];
    if (tierPrice !== undefined && tierPrice !== null) return Number(tierPrice);
  }
  // 3. Base price
  return Number(pkg.base_price);
}

function formatMoney(amount: number): string {
  return `GH₵${amount.toFixed(2)}`;
}

async function refundRow(userId: string, amount: number, phone: string, batchId: string): Promise<void> {
  await query(
    `UPDATE users SET wallet_balance = wallet_balance + $1 WHERE id = $2`,
    [amount, userId]
  );
  await query(
    `INSERT INTO wallet_transactions (user_id,type,amount,description,status,metadata)
     VALUES ($1,'credit',$2,$3,'completed',$4)`,
    [userId, amount, `Bulk refund — failed row for ${phone} (batch ${batchId})`,
     JSON.stringify({ batchId, refundPhone: phone, reason: "row_failed" })]
  );
}

/** Fire-and-forget provider submission — mirrors single-order logic */
async function submitToProvider(
  orderId: string,
  packageId: string,
  phone: string,
  network: string,
  userId: string,
): Promise<void> {
  try {
    const dataPurchaseService = (await import("../services/data-purchase")).default;
    const result = await dataPurchaseService.purchaseData({ orderId, packageId, phone, network, userId });
    if (result.success) {
      await query(
        `UPDATE orders SET status = 'processing', external_provider = $2,
         external_reference = $3 WHERE id = $1`,
        [orderId, result.provider || "unknown", result.reference || null]
      );
    } else {
      await query(
        `UPDATE orders SET status = 'failed', admin_notes = $2 WHERE id = $1`,
        [orderId, result.error || "Provider rejected"]
      );
    }
  } catch (err: any) {
    await query(
      `UPDATE orders SET status = 'failed', admin_notes = $2 WHERE id = $1`,
      [orderId, `Provider error: ${err.message}`]
    ).catch(() => {});
    throw err;
  }
}

export default router;
