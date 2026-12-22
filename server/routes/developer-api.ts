/**
 * Public Developer API — /api/v1
 *
 * Allows third-party developers to build their own sites on top of
 * the JEHUCAL E-Business Centre platform using an API key.
 *
 * All endpoints require the `X-API-Key` header.
 *
 * Endpoints
 * ─────────
 *  GET  /api/v1/packages                  → list available data packages
 *  GET  /api/v1/packages/:id              → single package details
 *  GET  /api/v1/balance                   → caller's platform wallet balance
 *  POST /api/v1/orders                    → place a data order (optional
 *                                            `reference` makes retries safe)
 *  GET  /api/v1/orders/:reference         → check order status
 *  GET  /api/v1/orders                    → list caller's orders (paginated)
 */

import { Router, Request, Response } from "express";
import { randomUUID } from "crypto";
import { query, pool, isDatabaseAvailable } from "../database";
import { requireApiKey } from "../middleware/apiKeyAuth";
import { roundCurrency } from "../utils/wallet";
import { validatePhoneNetworkMatch } from "../utils/phone-validation";
import { normalizeGhanaPhone } from "../../shared/phone";

const router = Router();

// All routes below require a valid API key
router.use(requireApiKey);

// ── Helpers ───────────────────────────────────────────────────────────────────

function notAvailable(res: Response) {
  return res.status(503).json({ success: false, error: "Database unavailable. Try again shortly." });
}

/** What an API order costs: the agent price. Shown and charged alike. */
function apiPrice(row: any): number {
  return roundCurrency(Number(row.base_price));
}

/** Return a clean package object safe for external consumption */
function sanitizePackage(row: any) {
  return {
    id: row.id,
    name: row.name,
    size: row.size,
    network: row.network,
    price: apiPrice(row),
    expiryDays: row.expiry_days ?? null,
    hasExpiry: row.is_expiry ?? true,
    isAvailable: row.is_active && row.is_visible,
  };
}

/** Return a clean order object safe for external consumption */
function sanitizeOrder(row: any) {
  return {
    id: row.id,
    // The caller's reference — never replaced by the provider's.
    reference: row.client_reference ?? row.id,
    phoneNumber: row.phone_number,
    network: row.network,
    packageName: row.package_name,
    packageSize: row.package_size,
    amount: Number(row.amount),
    status: row.status,
    createdAt: row.created_at,
    completedAt: row.completed_at ?? null,
  };
}

// ── GET /api/v1/packages ──────────────────────────────────────────────────────

router.get("/packages", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable()) return notAvailable(res);

  try {
    const { network, page = "1", limit = "50" } = req.query as Record<string, string>;
    const allowedNetworks = req.apiKey!.allowed_networks;

    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
    const offset = (pageNum - 1) * limitNum;

    // Respect what networks this key is allowed to see
    let networkFilter = allowedNetworks;
    if (network) {
      if (!allowedNetworks.includes(network)) {
        return res.status(403).json({
          success: false,
          error: `Your API key is not permitted to access the '${network}' network.`,
        });
      }
      networkFilter = [network];
    }

    const result = await query(
      `SELECT id, name, size, network, base_price, guest_price,
              expiry_days, is_expiry, is_active, is_visible
       FROM data_packages
       WHERE network = ANY($1::text[])
         AND is_active = true
         AND is_visible = true
       ORDER BY network, size ASC
       LIMIT $2 OFFSET $3`,
      [networkFilter, limitNum, offset]
    );

    const countResult = await query(
      `SELECT COUNT(*) FROM data_packages
       WHERE network = ANY($1::text[]) AND is_active = true AND is_visible = true`,
      [networkFilter]
    );

    const total = parseInt(countResult.rows[0].count);

    res.json({
      success: true,
      data: {
        packages: result.rows.map(sanitizePackage),
        pagination: {
          total,
          page: pageNum,
          limit: limitNum,
          pages: Math.ceil(total / limitNum),
        },
      },
    });
  } catch (error: any) {
    console.error("[Dev API] GET /packages error:", error.message);
    res.status(500).json({ success: false, error: "Failed to fetch packages." });
  }
});

// ── GET /api/v1/packages/:id ──────────────────────────────────────────────────

router.get("/packages/:id", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable()) return notAvailable(res);

  try {
    const result = await query(
      `SELECT id, name, size, network, base_price, guest_price,
              expiry_days, is_expiry, is_active, is_visible
       FROM data_packages
       WHERE id = $1 AND is_active = true`,
      [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Package not found." });
    }

    const pkg = result.rows[0];
    if (!req.apiKey!.allowed_networks.includes(pkg.network)) {
      return res.status(403).json({
        success: false,
        error: `Your API key is not permitted to access '${pkg.network}' packages.`,
      });
    }

    res.json({ success: true, data: sanitizePackage(pkg) });
  } catch (error: any) {
    console.error("[Dev API] GET /packages/:id error:", error.message);
    res.status(500).json({ success: false, error: "Failed to fetch package." });
  }
});

// ── GET /api/v1/balance ───────────────────────────────────────────────────────

router.get("/balance", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable()) return notAvailable(res);

  try {
    const userId = req.apiKey!.user_id;

    const [keyRecord, userRecord] = await Promise.all([
      query(
        `SELECT requests_today, requests_month, daily_limit, monthly_limit
         FROM developer_api_keys WHERE id = $1`,
        [req.apiKey!.id]
      ),
      query(
        `SELECT wallet_balance, first_name, last_name, phone, role
         FROM users WHERE id = $1`,
        [userId]
      ),
    ]);

    const key = keyRecord.rows[0];
    const user = userRecord.rows[0] ?? null;

    res.json({
      success: true,
      data: {
        walletBalance: user ? Number(user.wallet_balance) : null,
        user: user
          ? {
            name: `${user.first_name} ${user.last_name}`.trim(),
            phone: user.phone,
            role: user.role,
          }
          : null,
        usage: {
          requestsToday: key.requests_today,
          dailyLimit: key.daily_limit,
          requestsThisMonth: key.requests_month,
          monthlyLimit: key.monthly_limit,
        },
      },
    });
  } catch (error: any) {
    console.error("[Dev API] GET /balance error:", error.message);
    res.status(500).json({ success: false, error: "Failed to fetch balance." });
  }
});

// ── POST /api/v1/orders ───────────────────────────────────────────────────────

/** Caller-supplied order reference: letters, digits, - and _ (max 64). */
const REFERENCE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

async function findByClientReference(userId: string, reference: string) {
  const r = await query(
    `SELECT o.id, o.phone_number, o.network, o.package_name, o.package_size, o.amount,
            o.status, o.client_reference, o.created_at, o.completed_at
     FROM orders o WHERE o.user_id = $1 AND o.client_reference = $2 LIMIT 1`,
    [userId, reference],
  );
  return r.rows[0] ?? null;
}

router.post("/orders", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable()) return notAvailable(res);

  try {
    const { packageId, phoneNumber, reference: callerReference } = req.body as {
      packageId?: string;
      phoneNumber?: string;
      reference?: string;
    };

    // userId comes from the API key — not the request body
    const userId = req.apiKey!.user_id;

    // ── Validate input ────────────────────────────────────────────────────────
    if (!packageId || !phoneNumber) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: packageId, phoneNumber.",
      });
    }
    if (callerReference !== undefined && !REFERENCE_PATTERN.test(String(callerReference))) {
      return res.status(400).json({
        success: false,
        error: "reference must be 1 to 64 characters: letters, digits, - or _.",
      });
    }

    // ── Same reference again = a retry: return the first order, charge nothing ──
    if (callerReference) {
      const existing = await findByClientReference(userId, callerReference);
      if (existing) {
        return res.status(200).json({ success: true, duplicate: true, data: sanitizeOrder(existing) });
      }
    }

    // ── Fetch package ─────────────────────────────────────────────────────────
    const pkgResult = await query(
      `SELECT id, name, size, network, base_price, guest_price, is_active, is_visible
       FROM data_packages WHERE id = $1`,
      [packageId]
    );

    if (pkgResult.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Package not found." });
    }

    const pkg = pkgResult.rows[0];

    if (!pkg.is_active) {
      return res.status(400).json({ success: false, error: "This package is currently unavailable." });
    }

    if (!req.apiKey!.allowed_networks.includes(pkg.network)) {
      return res.status(403).json({
        success: false,
        error: `Your API key is not permitted to place orders on the '${pkg.network}' network.`,
      });
    }

    // ── Validate phone/network match ─────────────────────────────────────────
    const phoneCheck = validatePhoneNetworkMatch(phoneNumber, pkg.network);
    if (!phoneCheck.isValid) {
      return res.status(400).json({
        success: false,
        error: phoneCheck.error || "Phone number does not match network.",
      });
    }
    const recipient = normalizeGhanaPhone(phoneNumber);

    // ── Fetch user ────────────────────────────────────────────────────────────
    const userResult = await query(
      `SELECT id, wallet_balance, overdraft_limit, role, is_active
       FROM users WHERE id = $1`,
      [userId]
    );

    if (userResult.rows.length === 0) {
      return res.status(404).json({ success: false, error: "User not found." });
    }

    const user = userResult.rows[0];

    if (!user.is_active) {
      return res.status(403).json({ success: false, error: "User account is inactive." });
    }

    // ── Determine price ───────────────────────────────────────────────────────
    // API callers are resellers: they pay the agent price (base_price), the
    // same price GET /packages shows them.
    const amount = apiPrice(pkg);

    // ── Check wallet balance ──────────────────────────────────────────────────
    const walletBalance = Number(user.wallet_balance);
    const overdraftLimit = Number(user.overdraft_limit ?? 0);

    if (walletBalance + overdraftLimit < amount) {
      return res.status(402).json({
        success: false,
        error: `Insufficient wallet balance. Required: GHS ${amount.toFixed(2)}, Available: GHS ${walletBalance.toFixed(2)}.`,
      });
    }

    // ── Deduct wallet atomically (avoid race where two orders overdraw) ──────
    const client = await pool.connect();
    let order: any;
    const reference = callerReference || `DEV-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`;

    try {
      await client.query("BEGIN");
      // Lock and verify balance inside tx — including the overdraft limit,
      // which the pre-check above advertised but this check used to ignore.
      const balCheck = await client.query(
        `SELECT wallet_balance, COALESCE(overdraft_limit, 0) AS overdraft_limit FROM users WHERE id = $1 FOR UPDATE`,
        [userId]
      );
      if (balCheck.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ success: false, error: "User not found." });
      }
      const lockedBal = Number(balCheck.rows[0].wallet_balance || 0);
      const lockedOverdraft = Number(balCheck.rows[0].overdraft_limit || 0);
      if (lockedBal + lockedOverdraft < amount) {
        await client.query("ROLLBACK");
        return res.status(402).json({ success: false, error: `Insufficient wallet balance. Required: GHS ${amount.toFixed(2)}, Available: GHS ${lockedBal.toFixed(2)}.` });
      }

      // Two simultaneous requests with the same reference: the user row lock
      // makes the second wait, so it sees the first one's order here.
      if (callerReference) {
        const raced = await client.query(
          `SELECT id FROM orders WHERE user_id = $1 AND client_reference = $2`,
          [userId, callerReference],
        );
        if (raced.rows.length) {
          await client.query("ROLLBACK");
          const existing = await findByClientReference(userId, callerReference);
          return res.status(200).json({ success: true, duplicate: true, data: sanitizeOrder(existing) });
        }
      }

      const upd = await client.query(
        `UPDATE users SET wallet_balance = wallet_balance - $1 WHERE id = $2 AND wallet_balance + COALESCE(overdraft_limit, 0) >= $1 RETURNING wallet_balance`,
        [amount, userId]
      );
      if (upd.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(402).json({ success: false, error: "Insufficient balance (concurrent order)." });
      }

      // Not sent yet (no external_provider): autoSendOrder places it, and the
      // checker / admin failed list take over if that doesn't happen.
      const orderResult = await client.query(
        `INSERT INTO orders
           (user_id, package_id, phone_number, network, package_name, package_size,
            amount, status, payment_method, client_reference, base_price_at_purchase)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'pending','api',$8,$9)
         RETURNING id, phone_number, network, package_name, package_size, amount,
                   status, client_reference, created_at, completed_at`,
        [userId, packageId, recipient, pkg.network,
          pkg.name, pkg.size, amount, reference, Number(pkg.base_price || 0)]
      );
      order = orderResult.rows[0];

      await client.query(
        `INSERT INTO wallet_transactions
           (user_id, type, amount, description, order_id, status)
         VALUES ($1,'debit',$2,$3,$4,'completed')`,
        [userId, amount, `API order: ${pkg.name} for ${recipient}`, order.id]
      );

      await client.query("COMMIT");
    } catch (txErr) {
      await client.query("ROLLBACK").catch(() => { });
      throw txErr;
    } finally {
      client.release();
    }

    // Same path as every other paid order (respects automatic/manual mode).
    void import("../services/order-status-poller").then(({ wakeOrderStatusPoller }) => wakeOrderStatusPoller());
    void import("./data-orders")
      .then(({ autoSendOrder }) => autoSendOrder(order.id))
      .catch((error) => console.error(`[Dev API] Automatic send of order ${order.id} failed to start:`, error?.message || error));

    res.status(201).json({
      success: true,
      data: {
        ...sanitizeOrder(order),
        orderId: order.id,
        message: "Order placed. Poll GET /api/v1/orders/:reference to track status.",
      },
    });
  } catch (error: any) {
    console.error("[Dev API] POST /orders error:", error.message);
    res.status(500).json({ success: false, error: "Failed to place order." });
  }
});

// ── GET /api/v1/orders/:reference ────────────────────────────────────────────

router.get("/orders/:reference", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable()) return notAvailable(res);

  try {
    const { reference } = req.params;
    const userId = req.apiKey!.user_id;

    const result = await query(
      `SELECT o.id, o.user_id, o.phone_number, o.network, o.package_name,
              o.package_size, o.amount, o.status, o.client_reference,
              o.created_at, o.completed_at
       FROM orders o
       WHERE (o.client_reference = $1 OR o.id::text = $1)
         AND o.user_id = $2
       LIMIT 1`,
      [reference, userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Order not found." });
    }

    res.json({ success: true, data: sanitizeOrder(result.rows[0]) });
  } catch (error: any) {
    console.error("[Dev API] GET /orders/:reference error:", error.message);
    res.status(500).json({ success: false, error: "Failed to fetch order." });
  }
});

// ── GET /api/v1/orders ────────────────────────────────────────────────────────

router.get("/orders", async (req: Request, res: Response) => {
  if (!isDatabaseAvailable()) return notAvailable(res);

  try {
    const { status, page = "1", limit = "20" } = req.query as Record<string, string>;

    // Always scope to the bound user
    const userId = req.apiKey!.user_id;
    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
    const offset = (pageNum - 1) * limitNum;

    // Build WHERE clause and params separately for list vs count
    const whereConditions = ["o.user_id = $1"];
    const whereParams: any[] = [userId];

    if (status) {
      whereParams.push(status);
      whereConditions.push(`o.status = $${whereParams.length}`);
    }

    const whereClause = whereConditions.join(" AND ");

    // List query — append pagination params after the WHERE params
    const listParams = [...whereParams, limitNum, offset];

    const result = await query(
      `SELECT o.id, o.user_id, o.phone_number, o.network, o.package_name,
              o.package_size, o.amount, o.status, o.client_reference,
              o.created_at, o.completed_at
       FROM orders o
       WHERE ${whereClause}
       ORDER BY o.created_at DESC
       LIMIT $${whereParams.length + 1} OFFSET $${whereParams.length + 2}`,
      listParams
    );

    // Count query — uses the same WHERE params, no pagination
    const countResult = await query(
      `SELECT COUNT(*) FROM orders o WHERE ${whereClause}`,
      whereParams
    );

    const total = parseInt(countResult.rows[0]?.count ?? "0");

    res.json({
      success: true,
      data: {
        orders: result.rows.map(sanitizeOrder),
        pagination: { total, page: pageNum, limit: limitNum, pages: Math.ceil(total / limitNum) },
      },
    });
  } catch (error: any) {
    console.error("[Dev API] GET /orders error:", error.message);
    res.status(500).json({ success: false, error: "Failed to fetch orders." });
  }
});

export default router;

