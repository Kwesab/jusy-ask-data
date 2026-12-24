import { Request, Response } from "express";
import { checkAdminAuth } from "../utils/admin-auth";
import jwt from "jsonwebtoken";
import { randomUUID } from "crypto";
import { query, pool, isDatabaseAvailable } from "../database";
import { roundCurrency } from "../utils/wallet";
import { checkRateLimitDb } from "../utils/rate-limiter";
import { initializeTransaction, verifyTransaction } from "../services/paystack";
import smsService from "../services/sms";
import { smsText } from "../services/sms-messages";

// Bulk orders go well past retail quantities — schools and shops buy in
// dozens. The cap only has to stay under the pins available for the type.
const MAX_GUEST_QUANTITY = 100;

const VALID_TYPES = ["WASSCE", "BECE"] as const;
type CheckerType = (typeof VALID_TYPES)[number];

function normalizeType(t: unknown): CheckerType | null {
  const s = String(t || "").trim().toUpperCase();
  return (VALID_TYPES as readonly string[]).includes(s) ? (s as CheckerType) : null;
}

async function verifyAdmin(req: Request): Promise<{ ok: boolean; adminId?: string; error?: string }> {
  return checkAdminAuth(req, { fresh: true });
}

function getAuthUserId(req: Request): string | null {
  try {
    const auth = req.headers.authorization;
    const token = auth?.startsWith("Bearer ") ? auth.slice(7) : undefined;
    if (!token || !process.env.JWT_SECRET) return null;
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;
    return (decoded.userId ?? decoded.id ?? null) as string | null;
  } catch {
    return null;
  }
}

// ── Public: list checker products with live stock + bulk tiers ──
// GET /api/checkers
export async function getCheckerProducts(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });
    const [r, tiers] = await Promise.all([
      query(
        `SELECT p.type, p.name, p.price, p.is_active,
                (SELECT COUNT(*) FROM checker_pins c WHERE c.type = p.type AND c.status = 'available') AS stock
         FROM checker_products p ORDER BY p.type ASC`
      ),
      query(
        `SELECT type, min_quantity, unit_price FROM checker_bulk_offers
         WHERE is_active = true ORDER BY min_quantity ASC`
      ),
    ]);
    const tiersByType = tiers.rows.reduce((acc: Record<string, any[]>, row: any) => {
      const type = String(row.type);
      (acc[type] = acc[type] || []).push({
        min_quantity: Number(row.min_quantity),
        unit_price: Number(row.unit_price),
      });
      return acc;
    }, {});

    res.json({
      success: true,
      data: r.rows.map((row: any) => ({
        type: row.type,
        name: row.name,
        price: Number(row.price || 0),
        isActive: !!row.is_active,
        stock: Number(row.stock || 0),
        bulkTiers: tiersByType[row.type] || [],
      })),
    });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e.message || "Failed to fetch checkers" });
  }
}

// ── Customer: buy instantly (wallet → serial+pin) ──
// POST /api/checkers/buy  { userId, type }
export async function buyChecker(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });
    const { userId, type } = req.body as { userId?: string; type?: string };
    const checkerType = normalizeType(type);
    if (!userId || !checkerType) {
      return res.status(400).json({ success: false, error: "Missing required fields: userId, type (WASSCE|BECE)" });
    }

    // Must own the account (or be admin buying for someone — still require valid token)
    const authId = getAuthUserId(req);
    if (!authId) {
      return res.status(401).json({ success: false, error: "Authentication required" });
    }
    {
      const roleCheck = await query("SELECT role FROM users WHERE id = $1", [authId]);
      const isAdmin = roleCheck.rows[0]?.role === "admin";
      if (!isAdmin && authId !== userId) {
        return res.status(403).json({ success: false, error: "You can only buy checkers for your own account" });
      }
    }

    // Rate limit: max 5 buys per user per minute (prevents double-tap double-spend)
    const rl = await checkRateLimitDb(`checker_buy:${userId}`, 5, 60_000);
    if (!rl.allowed) return res.status(429).json({ success: false, error: "Too many attempts. Wait a minute and try again." });

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      // Product + price (locked so admin price change mid-buy is safe)
      const prod = await client.query(`SELECT type, name, price, is_active FROM checker_products WHERE type = $1 FOR UPDATE`, [checkerType]);
      if (prod.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ success: false, error: "Checker type not found" });
      }
      const price = roundCurrency(Number(prod.rows[0].price || 0));
      if (!prod.rows[0].is_active) {
        await client.query("ROLLBACK");
        return res.status(400).json({ success: false, error: `${checkerType} checkers are currently unavailable` });
      }
      if (price <= 0) {
        await client.query("ROLLBACK");
        return res.status(400).json({ success: false, error: `Price not set for ${checkerType}. Please contact admin.` });
      }

      // User balance (locked)
      const userRes = await client.query(`SELECT wallet_balance FROM users WHERE id = $1 AND is_active = true FOR UPDATE`, [userId]);
      if (userRes.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ success: false, error: "User not found or inactive" });
      }
      const balance = Number(userRes.rows[0].wallet_balance || 0);
      if (balance < price) {
        await client.query("ROLLBACK");
        return res.status(400).json({ success: false, error: `Insufficient balance. Required: GHS ${price.toFixed(2)}, Available: GHS ${balance.toFixed(2)}` });
      }

      // Grab one available pin (SKIP LOCKED prevents two buyers getting same pin)
      const pinRes = await client.query(
        `SELECT id, serial, pin FROM checker_pins WHERE type = $1 AND status = 'available' ORDER BY created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED`,
        [checkerType]
      );
      if (pinRes.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(409).json({ success: false, error: `Out of stock for ${checkerType}. Please try again later.` });
      }
      const pinRow = pinRes.rows[0];

      // Deduct wallet atomically
      const upd = await client.query(`UPDATE users SET wallet_balance = wallet_balance - $1 WHERE id = $2 AND wallet_balance >= $1 RETURNING wallet_balance`, [price, userId]);
      if (upd.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(400).json({ success: false, error: "Insufficient balance (concurrent purchase)" });
      }
      const newBalance = Number(upd.rows[0].wallet_balance || 0);

      // Mark pin sold (guard against race: only if still available)
      const sold = await client.query(
        `UPDATE checker_pins SET status = 'sold', price_sold = $1, sold_to_user_id = $2, sold_at = NOW() WHERE id = $3 AND status = 'available'`,
        [price, userId, pinRow.id]
      );
      if (sold.rowCount === 0) {
        await client.query("ROLLBACK");
        return res.status(409).json({ success: false, error: "This pin was just sold. Please try again. You were not charged." });
      }

      await client.query(
        `INSERT INTO wallet_transactions (user_id, type, amount, description, metadata)
         VALUES ($1,'debit',$2,$3,$4)`,
        [userId, price, `${checkerType} result checker: ${pinRow.serial}`, { kind: "checker_purchase", type: checkerType, pin_id: pinRow.id, serial: pinRow.serial }]
      );
      await client.query(
        `INSERT INTO checker_sales (user_id, pin_id, type, serial, pin, price) VALUES ($1,$2,$3,$4,$5,$6)`,
        [userId, pinRow.id, checkerType, pinRow.serial, pinRow.pin, price]
      );

      await client.query("COMMIT");
      void smsService.sendToUser(
        userId,
        "checker_voucher",
        smsText.checkerVoucher({ type: checkerType, serial: String(pinRow.serial), pin: String(pinRow.pin) }),
      );
      return res.status(201).json({
        success: true,
        message: `${checkerType} checker delivered instantly`,
        data: { type: checkerType, serial: pinRow.serial, pin: pinRow.pin, price, newBalance },
      });
    } catch (e) {
      try { await client.query("ROLLBACK"); } catch {}
      throw e;
    } finally {
      client.release();
    }
  } catch (e: any) {
    console.error("buyChecker error:", e.message);
    return res.status(500).json({ success: false, error: "Failed to complete purchase" });
  }
}

// ── Customer: my pins ──
// GET /api/checkers/my/:userId
export async function getMyCheckers(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Database not available" });
    const { userId } = req.params;
    const authId = getAuthUserId(req);
    if (!authId) {
      return res.status(401).json({ success: false, error: "Authentication required" });
    }
    {
      const roleCheck = await query("SELECT role FROM users WHERE id = $1", [authId]);
      const isAdmin = roleCheck.rows[0]?.role === "admin";
      if (!isAdmin && authId !== userId) return res.status(403).json({ success: false, error: "Access denied" });
    }
    const r = await query(`SELECT id, type, serial, pin, price, created_at FROM checker_sales WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`, [userId]);
    res.json({ success: true, data: r.rows });
  } catch (e: any) {
    res.status(500).json({ success: false, error: "Failed to fetch your checkers" });
  }
}

// ── Admin: products ──
export async function getAdminCheckerProducts(req: Request, res: Response) {
  const auth = await verifyAdmin(req);
  if (!auth.ok) return res.status(401).json({ success: false, error: auth.error });
  try {
    const r = await query(
      `SELECT p.type, p.name, p.price, p.is_active,
              (SELECT COUNT(*) FROM checker_pins c WHERE c.type = p.type AND c.status = 'available') AS stock,
              (SELECT COUNT(*) FROM checker_pins c WHERE c.type = p.type AND c.status = 'sold') AS sold,
              (SELECT COALESCE(SUM(price_sold),0) FROM checker_pins c WHERE c.type = p.type AND c.status = 'sold') AS revenue
       FROM checker_products p ORDER BY p.type ASC`
    );
    res.json({
      success: true,
      data: r.rows.map((row: any) => ({
        type: row.type, name: row.name, price: Number(row.price || 0), isActive: !!row.is_active,
        stock: Number(row.stock || 0), sold: Number(row.sold || 0), revenue: Number(row.revenue || 0),
      })),
    });
  } catch (e: any) {
    res.status(500).json({ success: false, error: "Failed to fetch products" });
  }
}

export async function updateCheckerProduct(req: Request, res: Response) {
  const auth = await verifyAdmin(req);
  if (!auth.ok) return res.status(401).json({ success: false, error: auth.error });
  const checkerType = normalizeType(req.params.type);
  if (!checkerType) return res.status(400).json({ success: false, error: "Invalid type" });
  const { price, is_active, name } = req.body as { price?: number; is_active?: boolean; name?: string };
  try {
    const priceNum = price !== undefined ? roundCurrency(Number(price)) : undefined;
    if (priceNum !== undefined && (!Number.isFinite(priceNum) || priceNum < 0)) {
      return res.status(400).json({ success: false, error: "Price must be a valid number >= 0" });
    }
    const r = await query(
      `UPDATE checker_products SET price = COALESCE($1, price), is_active = COALESCE($2, is_active), name = COALESCE($3, name), updated_at = NOW()
       WHERE type = $4 RETURNING type, name, price, is_active`,
      [priceNum ?? null, is_active ?? null, name?.trim() || null, checkerType]
    );
    if (r.rows.length === 0) return res.status(404).json({ success: false, error: "Product not found" });
    res.json({ success: true, data: { ...r.rows[0], price: Number(r.rows[0].price) }, message: `${checkerType} updated` });
  } catch (e: any) {
    res.status(500).json({ success: false, error: "Failed to update product" });
  }
}

// ── Admin: bulk pricing tiers ──
// A tier reads "from N checkers upward, each costs X". Buyers see these on
// the storefront and pay the tier unit price for larger orders.

export async function getAdminBulkOffers(req: Request, res: Response) {
  const auth = await verifyAdmin(req);
  if (!auth.ok) return res.status(401).json({ success: false, error: auth.error });
  try {
    const r = await query(
      `SELECT id, type, min_quantity, unit_price, is_active, created_at, updated_at
       FROM checker_bulk_offers ORDER BY type ASC, min_quantity ASC`
    );
    res.json({
      success: true,
      data: r.rows.map((row: any) => ({
        id: row.id,
        type: row.type,
        minQuantity: Number(row.min_quantity),
        unitPrice: Number(row.unit_price),
        isActive: !!row.is_active,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    });
  } catch (e: any) {
    res.status(500).json({ success: false, error: "Failed to load bulk pricing" });
  }
}

export async function createBulkOffer(req: Request, res: Response) {
  const auth = await verifyAdmin(req);
  if (!auth.ok) return res.status(401).json({ success: false, error: auth.error });
  const checkerType = normalizeType(req.body?.type);
  const minQuantity = Math.floor(Number(req.body?.minQuantity));
  const unitPrice = roundCurrency(Number(req.body?.unitPrice));

  if (!checkerType) return res.status(400).json({ success: false, error: "Type must be WASSCE or BECE" });
  if (!Number.isFinite(minQuantity) || minQuantity < 2) {
    return res.status(400).json({ success: false, error: "Minimum quantity must be 2 or more" });
  }
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
    return res.status(400).json({ success: false, error: "Unit price must be greater than 0" });
  }
  // A tier must actually be a discount on the single price.
  const product = await query("SELECT price FROM checker_products WHERE type = $1", [checkerType]);
  const basePrice = Number(product.rows[0]?.price || 0);
  if (basePrice > 0 && unitPrice >= basePrice) {
    return res.status(400).json({
      success: false,
      error: `Bulk price must be below the single price of GHS ${basePrice.toFixed(2)}`,
    });
  }
  // One tier per quantity per type — keeps resolution unambiguous.
  const dup = await query(
    "SELECT id FROM checker_bulk_offers WHERE type = $1 AND min_quantity = $2 LIMIT 1",
    [checkerType, minQuantity]
  );
  if (dup.rows.length > 0) {
    return res.status(409).json({
      success: false,
      error: `A tier for ${checkerType} at ${minQuantity} already exists. Edit that one instead.`,
    });
  }

  try {
    const r = await query(
      `INSERT INTO checker_bulk_offers (type, min_quantity, unit_price, is_active)
       VALUES ($1, $2, $3, COALESCE($4, true))
       RETURNING id, type, min_quantity, unit_price, is_active`,
      [checkerType, minQuantity, unitPrice, req.body?.isActive ?? null]
    );
    const row = r.rows[0];
    res.json({
      success: true,
      message: "Bulk price added",
      data: {
        id: row.id,
        type: row.type,
        minQuantity: Number(row.min_quantity),
        unitPrice: Number(row.unit_price),
        isActive: !!row.is_active,
      },
    });
  } catch (e: any) {
    res.status(500).json({ success: false, error: "Failed to add bulk price" });
  }
}

export async function updateBulkOffer(req: Request, res: Response) {
  const auth = await verifyAdmin(req);
  if (!auth.ok) return res.status(401).json({ success: false, error: auth.error });
  const { offerId } = req.params;
  if (!offerId) return res.status(400).json({ success: false, error: "Offer id is required" });

  const minQuantity = req.body?.minQuantity !== undefined ? Math.floor(Number(req.body.minQuantity)) : undefined;
  const unitPrice = req.body?.unitPrice !== undefined ? roundCurrency(Number(req.body.unitPrice)) : undefined;
  const isActive = req.body?.isActive;

  if (minQuantity !== undefined && (!Number.isFinite(minQuantity) || minQuantity < 2)) {
    return res.status(400).json({ success: false, error: "Minimum quantity must be 2 or more" });
  }
  if (unitPrice !== undefined && (!Number.isFinite(unitPrice) || unitPrice <= 0)) {
    return res.status(400).json({ success: false, error: "Unit price must be greater than 0" });
  }
  if (isActive !== undefined && typeof isActive !== "boolean") {
    return res.status(400).json({ success: false, error: "isActive must be true or false" });
  }

  try {
    const r = await query(
      `UPDATE checker_bulk_offers
       SET min_quantity = COALESCE($1, min_quantity),
           unit_price = COALESCE($2, unit_price),
           is_active = COALESCE($3, is_active),
           updated_at = NOW()
       WHERE id = $4
       RETURNING id, type, min_quantity, unit_price, is_active`,
      [minQuantity ?? null, unitPrice ?? null, isActive ?? null, offerId]
    );
    if (r.rows.length === 0) return res.status(404).json({ success: false, error: "Bulk price not found" });
    const row = r.rows[0];
    res.json({
      success: true,
      message: "Bulk price updated",
      data: {
        id: row.id,
        type: row.type,
        minQuantity: Number(row.min_quantity),
        unitPrice: Number(row.unit_price),
        isActive: !!row.is_active,
      },
    });
  } catch (e: any) {
    res.status(500).json({ success: false, error: "Failed to update bulk price" });
  }
}

export async function deleteBulkOffer(req: Request, res: Response) {
  const auth = await verifyAdmin(req);
  if (!auth.ok) return res.status(401).json({ success: false, error: auth.error });
  const { offerId } = req.params;
  if (!offerId) return res.status(400).json({ success: false, error: "Offer id is required" });
  try {
    const r = await query("DELETE FROM checker_bulk_offers WHERE id = $1 RETURNING id", [offerId]);
    if (r.rows.length === 0) return res.status(404).json({ success: false, error: "Bulk price not found" });
    res.json({ success: true, message: "Bulk price removed" });
  } catch (e: any) {
    res.status(500).json({ success: false, error: "Failed to remove bulk price" });
  }
}

// ── Admin: pins ──
export async function getAdminCheckerPins(req: Request, res: Response) {
  const auth = await verifyAdmin(req);
  if (!auth.ok) return res.status(401).json({ success: false, error: auth.error });
  try {
    const { type, status, limit = "200", search } = req.query as Record<string, string>;
    const conds: string[] = [];
    const params: any[] = [];
    if (type && type !== "all") {
      const t = normalizeType(type);
      if (!t) return res.status(400).json({ success: false, error: "Invalid type filter" });
      params.push(t);
      conds.push(`c.type = $${params.length}`);
    }
    if (status && status !== "all") {
      if (!["available", "sold"].includes(status)) return res.status(400).json({ success: false, error: "Invalid status filter" });
      params.push(status);
      conds.push(`c.status = $${params.length}`);
    }
    if (search) {
      params.push(`%${String(search).trim()}%`);
      conds.push(`(c.serial ILIKE $${params.length} OR c.pin ILIKE $${params.length})`);
    }
    const lim = Math.min(500, Math.max(1, parseInt(limit) || 200));
    params.push(lim);
    const r = await query(
      `SELECT c.id, c.type, c.serial, c.pin, c.status, c.price_sold, c.sold_at, c.created_at,
              u.phone AS sold_to_phone
       FROM checker_pins c LEFT JOIN users u ON c.sold_to_user_id = u.id
       ${conds.length ? "WHERE " + conds.join(" AND ") : ""}
       ORDER BY c.created_at DESC LIMIT $${params.length}`,
      params
    );
    res.json({ success: true, data: r.rows, count: r.rows.length });
  } catch (e: any) {
    res.status(500).json({ success: false, error: "Failed to fetch pins" });
  }
}

export async function addCheckerPin(req: Request, res: Response) {
  const auth = await verifyAdmin(req);
  if (!auth.ok) return res.status(401).json({ success: false, error: auth.error });
  const checkerType = normalizeType(req.body?.type);
  const serial = String(req.body?.serial || "").trim();
  const pin = String(req.body?.pin || "").trim();
  if (!checkerType || !serial || !pin) {
    return res.status(400).json({ success: false, error: "Missing required fields: type, serial, pin" });
  }
  try {
    const r = await query(
      `INSERT INTO checker_pins (type, serial, pin, status, created_by_admin_id)
       VALUES ($1,$2,$3,'available',$4) RETURNING id, type, serial, pin, status, created_at`,
      [checkerType, serial, pin, auth.adminId]
    );
    res.status(201).json({ success: true, data: r.rows[0], message: `${checkerType} code added` });
  } catch (e: any) {
    if (e.code === "23505") return res.status(409).json({ success: false, error: "This serial+pin already exists" });
    res.status(500).json({ success: false, error: "Failed to add code" });
  }
}

function parseBulkText(type: CheckerType, text: string): { serial: string; pin: string }[] {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      // Format 1: "SERIAL PIN" or "SERIAL,PIN" or "SERIAL:PIN"
      const parts = line.split(/[\s,;|:\t]+/).filter(Boolean);
      if (parts.length >= 2) return { serial: parts[0].trim(), pin: parts[1].trim() };
      return null;
    })
    .filter((x): x is { serial: string; pin: string } => !!x && !!x.serial && !!x.pin);
}

/**
 * Parse voucher format:
 * Voucher #1:
 *   SERIAL: WGR250851475
 *   PIN: 671562812596
 */
function parseVoucherFormat(text: string): { serial: string; pin: string }[] {
  const results: { serial: string; pin: string }[] = [];
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  let currentSerial = "";
  let currentPin = "";
  for (const line of lines) {
    const serialMatch = line.match(/^SERIAL\s*:\s*(.+)$/i);
    const pinMatch    = line.match(/^PIN\s*:\s*(.+)$/i);
    if (serialMatch) { currentSerial = serialMatch[1].trim(); }
    if (pinMatch)    { currentPin    = pinMatch[1].trim(); }
    if (currentSerial && currentPin) {
      results.push({ serial: currentSerial, pin: currentPin });
      currentSerial = "";
      currentPin = "";
    }
  }
  return results;
}

export async function bulkAddCheckerPins(req: Request, res: Response) {
  const auth = await verifyAdmin(req);
  if (!auth.ok) return res.status(401).json({ success: false, error: auth.error });
  const checkerType = normalizeType(req.body?.type);
  if (!checkerType) return res.status(400).json({ success: false, error: "Invalid type" });

  let items: { serial: string; pin: string }[] = [];
  if (Array.isArray(req.body?.items)) {
    items = req.body.items
      .map((it: any) => ({ serial: String(it.serial || "").trim(), pin: String(it.pin || "").trim() }))
      .filter((it: any) => it.serial && it.pin);
  } else if (typeof req.body?.text === "string") {
    // Try voucher format first (SERIAL: xxx / PIN: xxx), fall back to simple format
    const voucherParsed = parseVoucherFormat(req.body.text);
    items = voucherParsed.length > 0 ? voucherParsed : parseBulkText(checkerType, req.body.text);
  } else {
    return res.status(400).json({ success: false, error: "Provide items[] or text (one code per line: SERIAL PIN)" });
  }
  if (items.length === 0) return res.status(400).json({ success: false, error: "No valid codes found" });
  if (items.length > 1000) return res.status(400).json({ success: false, error: "Max 1000 codes per upload" });

  try {
    let added = 0;
    // Insert one by one with ON CONFLICT DO NOTHING so one duplicate doesn't fail the batch
    for (const it of items) {
      try {
        const r = await query(
          `INSERT INTO checker_pins (type, serial, pin, status, created_by_admin_id)
           VALUES ($1,$2,$3,'available',$4) ON CONFLICT (serial, pin) DO NOTHING RETURNING id`,
          [checkerType, it.serial, it.pin, auth.adminId]
        );
        if (r.rows.length > 0) added += 1;
      } catch {
        // skip bad row, continue batch
      }
    }
    res.status(201).json({ success: true, data: { added, skipped: items.length - added, total: items.length }, message: `${added} ${checkerType} codes added (${items.length - added} duplicates skipped)` });
  } catch (e: any) {
    res.status(500).json({ success: false, error: "Bulk upload failed" });
  }
}

export async function deleteCheckerPin(req: Request, res: Response) {
  const auth = await verifyAdmin(req);
  if (!auth.ok) return res.status(401).json({ success: false, error: auth.error });
  try {
    const r = await query(`DELETE FROM checker_pins WHERE id = $1 AND status = 'available' RETURNING id`, [req.params.id]);
    if (r.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Code not found or already sold (sold codes cannot be deleted)" });
    }
    res.json({ success: true, message: "Code deleted" });
  } catch (e: any) {
    res.status(500).json({ success: false, error: "Failed to delete code" });
  }
}

export async function getAdminCheckerSales(req: Request, res: Response) {
  const auth = await verifyAdmin(req);
  if (!auth.ok) return res.status(401).json({ success: false, error: auth.error });
  try {
    const { limit = "100", type } = req.query as Record<string, string>;
    const lim = Math.min(500, Math.max(1, parseInt(limit) || 100));
    const params: any[] = [lim];
    let typeFilter = "";
    if (type && type !== "all") {
      const t = normalizeType(type);
      if (!t) return res.status(400).json({ success: false, error: "Invalid type filter" });
      params.push(t);
      typeFilter = `WHERE s.type = $2`;
    }
    const r = await query(
      `SELECT s.id, s.type, s.serial, s.pin, s.price, s.created_at, s.user_id,
              u.phone AS buyer_phone, u.first_name, u.last_name
       FROM checker_sales s LEFT JOIN users u ON s.user_id = u.id
       ${typeFilter} ORDER BY s.created_at DESC LIMIT $1`,
      params
    );
    res.json({ success: true, data: r.rows, count: r.rows.length });
  } catch (e: any) {
    res.status(500).json({ success: false, error: "Failed to fetch sales" });
  }
}

// -- Guest checkout: buy with Paystack, no account needed --
// The storefront pages sell to visitors who will never sign up. The pattern
// mirrors QR-link sales: a public initialize that stores a validated order,
// then idempotent fulfilment driven by BOTH the Paystack webhook and the
// buyer's browser returning from checkout. Price always comes from
// checker_products + checker_bulk_offers (never the client), stock is drawn
// atomically, and the serial+PINs are retrievable later with just the
// payment reference.

function isValidEmail(email: unknown): email is string {
  return typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 150;
}

/**
 * Unit price for a quantity: the highest active bulk tier at or below the
 * quantity wins, otherwise the standard product price. Server-side only —
 * the client's number is never trusted.
 */
export function resolveUnitPrice(
  basePrice: number,
  quantity: number,
  bulkOffers: { min_quantity: number; unit_price: number }[]
): { unitPrice: number; appliedTier: number | null } {
  let best: { min_quantity: number; unit_price: number } | null = null;
  for (const offer of bulkOffers) {
    if (offer.min_quantity <= quantity && (!best || offer.min_quantity > best.min_quantity)) {
      best = offer;
    }
  }
  if (best) return { unitPrice: roundCurrency(best.unit_price), appliedTier: best.min_quantity };
  return { unitPrice: roundCurrency(basePrice), appliedTier: null };
}

/**
 * Create a pending guest order and return the Paystack checkout URL.
 * POST /api/checkers/guest/initialize  { type, quantity, phoneNumber, email }
 */
export async function initializeGuestCheckerOrder(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) return res.status(503).json({ success: false, error: "Service is starting up. Please try again in a moment." });

    // Anonymous surface pointing at a paid provider: throttle hard per IP.
    const rl = await checkRateLimitDb(`guest_checker_init:${req.ip}`, 10, 60_000);
    if (!rl.allowed) {
      return res.status(429).json({ success: false, error: "Too many checkout attempts. Please wait a minute." });
    }

    const checkerType = normalizeType(req.body?.type);
    const quantity = Math.floor(Number(req.body?.quantity ?? 1));
    const phoneNumber = String(req.body?.phoneNumber ?? "").replace(/\D/g, "");
    // Email is optional. Paystack still needs one for the receipt, so a
    // blank field gets a random address on our own domain.
    const rawEmail = String(req.body?.email ?? "").trim();
    const email = rawEmail || `guest-${randomUUID().replace(/-/g, "").slice(0, 12)}@jehucal.com`;

    if (!checkerType) return res.status(400).json({ success: false, error: "Choose WASSCE or BECE." });
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > MAX_GUEST_QUANTITY) {
      return res.status(400).json({ success: false, error: `Quantity must be between 1 and ${MAX_GUEST_QUANTITY}.` });
    }
    if (phoneNumber.length !== 10 || !phoneNumber.startsWith("0")) {
      return res.status(400).json({ success: false, error: "Enter a valid 10-digit Ghana phone number (e.g. 024 123 4567)." });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ success: false, error: "Enter a valid email address for your receipt." });
    }

    // Reserve the reference first so the webhook and the browser return race
    // onto one row. A collision (same reference reused after a double-tap)
    // simply re-renders the existing checkout URL.
    const reference = `GCK_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
    let amount = 0; // server-computed from checker_products + bulk tiers
    let appliedTier: number | null = null;

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const product = await client.query(
        `SELECT type, name, price, is_active FROM checker_products WHERE type = $1 FOR UPDATE`,
        [checkerType]
      );
      if (product.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ success: false, error: "This checker is not available right now." });
      }
      const basePrice = roundCurrency(Number(product.rows[0].price || 0));
      if (!product.rows[0].is_active || basePrice <= 0) {
        await client.query("ROLLBACK");
        return res.status(400).json({ success: false, error: "This checker is not on sale right now." });
      }

      // Bulk tiers decide the unit price for this quantity.
      const tiers = await client.query(
        `SELECT min_quantity, unit_price FROM checker_bulk_offers
         WHERE type = $1 AND is_active = true AND min_quantity <= $2
         ORDER BY min_quantity DESC`,
        [checkerType, quantity]
      );
      const { unitPrice, appliedTier: tier } = resolveUnitPrice(
        basePrice,
        quantity,
        tiers.rows.map((r: any) => ({ min_quantity: Number(r.min_quantity), unit_price: Number(r.unit_price) }))
      );
      appliedTier = tier;
      amount = roundCurrency(unitPrice * quantity);

      // Stock must cover the whole order up front; the pins themselves are
      // drawn at fulfilment time (payment takes minutes, stock moves).
      const stock = await client.query(
        `SELECT COUNT(*)::int AS available FROM checker_pins WHERE type = $1 AND status = 'available'`,
        [checkerType]
      );
      if (Number(stock.rows[0].available || 0) < quantity) {
        await client.query("ROLLBACK");
        return res.status(409).json({ success: false, error: `Not enough ${checkerType} vouchers left for that quantity. Please reduce it.` });
      }

      await client.query(
        `INSERT INTO guest_checker_orders (reference, type, quantity, phone_number, email, amount)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [reference, checkerType, quantity, phoneNumber, email, amount]
      );
      await client.query("COMMIT");
    } catch (e) {
      try { await client.query("ROLLBACK"); } catch {}
      throw e;
    } finally {
      client.release();
    }

    let auth: any;
    try {
      auth = await initializeTransaction(
        email,
        amount,
        reference,
        `/store/checkers?payment=success&reference=${encodeURIComponent(reference)}`,
        { kind: "guest_checker", type: checkerType, quantity, phoneNumber },
      );
    } catch (e: any) {
      await query("UPDATE guest_checker_orders SET status = 'failed' WHERE reference = $1 AND status = 'pending'", [reference]);
      return res.status(502).json({ success: false, error: e?.message || "Could not start the payment. Please try again." });
    }

    if (!auth.status || !auth.data?.authorization_url) {
      await query("UPDATE guest_checker_orders SET status = 'failed' WHERE reference = $1 AND status = 'pending'", [reference]);
      return res.status(502).json({ success: false, error: auth.message || "Could not start the payment. Please try again." });
    }

    res.json({
      success: true,
      data: {
        reference,
        authorizationUrl: auth.data.authorization_url,
        amount,
        quantity,
        type: checkerType,
        unitPrice: roundCurrency(amount / quantity),
        appliedTier,
      },
    });
  } catch (e: any) {
    console.error("initializeGuestCheckerOrder error:", e?.message || e);
    res.status(500).json({ success: false, error: "Could not start checkout. Please try again." });
  }
}

/**
 * Draw the vouchers for a paid guest order. Idempotent and reference-locked:
 * called by the Paystack webhook, the browser-return verify, and the status
 * poll � whichever arrives first wins, the others replay the same pins.
 */
export async function fulfilGuestCheckerOrder(
  reference: string
): Promise<{ success: boolean; error?: string; retryable?: boolean; data?: any }> {
  const lockClient = await pool.connect();
  try {
    await lockClient.query("BEGIN");
    await lockClient.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [`gck:${reference}`]);
    const existing = await lockClient.query(
      "SELECT id, type, quantity, amount, status, pins, phone_number FROM guest_checker_orders WHERE reference = $1 FOR UPDATE",
      [reference]
    );
    if (existing.rows.length === 0) {
      await lockClient.query("ROLLBACK");
      return { success: false, error: "We could not find that order." };
    }
    const order = existing.rows[0];

    if (order.status === "completed" && Array.isArray(order.pins)) {
      await lockClient.query("COMMIT");
      return { success: true, data: { reference, type: order.type, pins: order.pins, alreadyProcessed: true } };
    }
    if (order.status === "failed") {
      await lockClient.query("ROLLBACK");
      return { success: false, error: "This order was already closed. Please contact support with your reference." };
    }

    // Draw exactly `quantity` available pins (SKIP LOCKED: a concurrent paid
    // order can never be handed the same voucher).
    const pinsRes = await lockClient.query(
      `SELECT id, serial, pin FROM checker_pins
       WHERE type = $1 AND status = 'available'
       ORDER BY created_at ASC LIMIT $2 FOR UPDATE SKIP LOCKED`,
      [order.type, order.quantity]
    );
    if (pinsRes.rows.length < order.quantity) {
      await lockClient.query("ROLLBACK");
      // Paid but out of stock (sold out between payment and fulfilment).
      // Close the order so support can refund rather than deliver short.
      // The flag must never mask the refund message if it fails.
      try {
        await query(
          "UPDATE guest_checker_orders SET status = 'failed' WHERE reference = $1 AND status = 'pending'",
          [reference]
        );
      } catch (flagError: any) {
        console.error(
          `Could not flag sold-out guest checker order ${reference} for refund:`,
          flagError?.message || flagError
        );
      }
      return {
        success: false,
        error: "Your payment succeeded but the vouchers sold out in the meantime. Contact support with your reference for an immediate refund.",
        data: { reference },
      };
    }

    const delivered = pinsRes.rows.map((r: any) => ({ serial: String(r.serial), pin: String(r.pin) }));
    for (const row of pinsRes.rows) {
      await lockClient.query(
        `UPDATE checker_pins SET status = 'sold', price_sold = $1, sold_to_user_id = NULL, sold_at = NOW()
         WHERE id = $2 AND status = 'available'`,
        [order.amount / order.quantity, row.id]
      );
      await lockClient.query(
        `INSERT INTO checker_sales (user_id, pin_id, type, serial, pin, price)
         VALUES (NULL, $1, $2, $3, $4, $5)`,
        [row.id, order.type, row.serial, row.pin, order.amount / order.quantity]
      );
    }
    await lockClient.query(
      "UPDATE guest_checker_orders SET status = 'completed', pins = $2, completed_at = NOW() WHERE reference = $1",
      [reference, JSON.stringify(delivered)]
    );
    await lockClient.query("COMMIT");

    // The PINs also go to the buyer's phone, so closing the page loses nothing.
    delivered.forEach((p: { serial: string; pin: string }, i: number) => {
      void smsService.send(
        order.phone_number,
        "checker_voucher",
        smsText.checkerVoucher({ type: order.type, serial: p.serial, pin: p.pin, index: i + 1, total: delivered.length }),
      );
    });

    return { success: true, data: { reference, type: order.type, pins: delivered } };
  } catch (e: any) {
    try { await lockClient.query("ROLLBACK"); } catch {}
    throw e;
  } finally {
    lockClient.release();
  }
}

/** POST /api/checkers/guest/verify  { reference } � browser returned from Paystack. */
export async function verifyGuestCheckerOrder(req: Request, res: Response) {
  try {
    const reference = String(req.body?.reference ?? "").trim();
    if (!reference || reference.length < 6 || reference.length > 100) {
      return res.status(400).json({ success: false, error: "A valid payment reference is required." });
    }

    // Confirm the payment with Paystack BEFORE delivering anything.
    let verification: any;
    try {
      const rl = await checkRateLimitDb(`guest_checker_verify:${req.ip}:${reference}`, 10, 60_000);
      if (!rl.allowed) {
        return res.status(429).json({ success: false, error: "Too many checks. Please wait a minute." });
      }
      verification = await verifyTransaction(reference);
    } catch (e: any) {
      const msg = String(e?.message || e).toLowerCase();
      if (msg.includes("not found")) {
        return res.status(404).json({ success: false, error: "Payment not found. If you completed a payment, contact support with your reference." });
      }
      throw e;
    }

    if (!verification?.status) {
      return res.status(400).json({ success: false, error: verification?.message || "Could not confirm the payment yet." });
    }
    const paystackStatus = String(verification.data?.status || "").toLowerCase();
    if (paystackStatus !== "success") {
      if (["pending", "ongoing", "processing", "open"].includes(paystackStatus)) {
        return res.status(202).json({ success: false, error: "Your payment is still confirming. Check again in a moment.", data: { retryable: true } });
      }
      // "abandoned" is not final: the buyer can still pay, and the webhook then
      // fulfils the order. Marking it failed would block that for good.
      if (paystackStatus !== "abandoned") {
        await query("UPDATE guest_checker_orders SET status = 'failed' WHERE reference = $1 AND status = 'pending'", [reference]);
      }
      return res.status(400).json({ success: false, error: "This payment was not completed. No voucher has been issued." });
    }

    const result = await fulfilGuestCheckerOrder(reference);
    if (!result.success) {
      return res.status(result.retryable ? 202 : 400).json({ success: false, error: result.error, data: result.data });
    }
    res.json({ success: true, message: "Voucher ready", data: result.data });
  } catch (e: any) {
    console.error("verifyGuestCheckerOrder error:", e?.message || e);
    res.status(500).json({ success: false, error: "Could not confirm your payment. Please try again in a moment." });
  }
}

/** GET /api/checkers/guest/status/:reference � retrieve vouchers on any device. */
export async function getGuestCheckerOrder(req: Request, res: Response) {
  try {
    const reference = String(req.params.reference ?? "").trim();
    if (!reference || reference.length < 6 || reference.length > 100) {
      return res.status(400).json({ success: false, error: "A valid payment reference is required." });
    }
    const rl = await checkRateLimitDb(`guest_checker_status:${req.ip}:${reference}`, 20, 60_000);
    if (!rl.allowed) {
      return res.status(429).json({ success: false, error: "Too many checks. Please wait a minute." });
    }

    const r = await query(
      `SELECT reference, type, quantity, amount, status, phone_number, created_at, completed_at
       FROM guest_checker_orders WHERE reference = $1 LIMIT 1`,
      [reference]
    );
    if (r.rows.length === 0) {
      return res.status(404).json({ success: false, error: "No purchase found for this reference." });
    }
    const o = r.rows[0];

    // A still-pending order whose payment actually went through (missed
    // webhook, closed browser): give fulfilment a kick � it is idempotent.
    if (o.status === "pending") {
      try {
        const verification = await verifyTransaction(reference);
        if (verification?.status && String(verification.data?.status || "").toLowerCase() === "success") {
          await fulfilGuestCheckerOrder(reference);
          const refreshed = await query(
            "SELECT status, pins FROM guest_checker_orders WHERE reference = $1",
            [reference]
          );
          if (refreshed.rows[0]?.status === "completed") {
            return res.json({ success: true, data: publicGuestOrderView({ ...o, status: "completed", pins: refreshed.rows[0].pins }) });
          }
        }
      } catch {
        // Fall through to the stored status below.
      }
    }

    res.json({ success: true, data: publicGuestOrderView(o) });
  } catch (e: any) {
    console.error("getGuestCheckerOrder error:", e?.message || e);
    res.status(500).json({ success: false, error: "Could not load that purchase." });
  }
}

/** Buyer-safe view of a guest checker order (shared with /check-order). */
export function guestOrderPublicView(o: any) {
  const messages: Record<string, string> = {
    pending: "Payment not confirmed yet",
    completed: "Delivered. Your voucher is below",
    failed: "This purchase was closed. Contact support with your reference.",
  };
  return {
    kind: "checker",
    reference: o.reference,
    type: o.type,
    quantity: o.quantity,
    amount: Number(o.amount || 0),
    status: o.status,
    statusMessage: messages[o.status] || "Status unavailable",
    maskedPhone: maskPhone(String(o.phone_number || "")),
    pins: o.status === "completed" && Array.isArray(o.pins) ? o.pins : [],
    createdAt: o.created_at,
    completedAt: o.completed_at,
  };
}

function publicGuestOrderView(o: any) {
  return guestOrderPublicView(o);
}

function maskPhone(phone: string): string {
  if (phone.length < 6) return "•••";
  return `${phone.slice(0, 3)}••••${phone.slice(-4)}`;
}
