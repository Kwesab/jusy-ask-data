import { Request, Response } from "express";
import { checkAdminAuth } from "../utils/admin-auth";
import jwt from "jsonwebtoken";
import { query, pool, isDatabaseAvailable } from "../database";
import { getAfaPriceForRole } from "../utils/afa-prices";
import smsService from "../services/sms";
import { smsText } from "../services/sms-messages";

const MAX_AFA_BUNDLE_QUANTITY = 10;

type AFARegistrationStatus = "none" | "pending" | "approved" | "rejected";

function getUserIdFromToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  const token = authHeader?.split(" ")[1];
  if (!token) return null;
  try {
    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET!,
    ) as { userId?: string; id?: string };
    return decoded.userId ?? decoded.id ?? null;
  } catch {
    return null;
  }
}

async function requireAdmin(req: Request): Promise<{ ok: boolean; error?: string }> {
  return checkAdminAuth(req, { fresh: true });
}

async function getUserAFARegistrationStatus(
  userId: string,
): Promise<AFARegistrationStatus> {
  const result = await query(
    `SELECT description
     FROM wallet_transactions
     WHERE user_id = $1 AND type = 'debit'
       AND (description LIKE '%AFA registration%' OR description LIKE '%MTN AFA registration%')
     ORDER BY created_at DESC
     LIMIT 1`,
    [userId],
  );

  if (result.rows.length === 0) return "none";

  const desc = String(result.rows[0].description || "").toLowerCase();
  if (desc.includes("approved")) return "approved";
  if (desc.includes("rejected")) return "rejected";
  return "pending";
}

async function resolveAFABundle(bundleId: string) {
  const result = await query(
    `SELECT id, name, minutes, price, is_active, is_visible
     FROM afa_bundles
     WHERE id = $1`,
    [bundleId],
  );

  if (result.rows.length === 0) return null;

  const bundle = result.rows[0];
  if (!bundle.is_active || !bundle.is_visible) return null;

  return {
    id: bundle.id,
    name: String(bundle.name),
    minutes: Number(bundle.minutes),
    price: Number(bundle.price),
  };
}


/**
 * Get current user's AFA registration status (user, auth required)
 * GET /api/afa/registrations/me
 */
export async function getMyAFARegistration(req: Request, res: Response) {
  try {
    const userId = getUserIdFromToken(req);
    if (!userId) {
      return res.status(401).json({ success: false, error: "No token provided" });
    }

    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const result = await query(
      `SELECT id, amount, description, metadata, created_at
       FROM wallet_transactions
       WHERE user_id = $1 AND type = 'debit'
         AND (description LIKE '%AFA registration%' OR description LIKE '%MTN AFA registration%')
       ORDER BY created_at DESC
       LIMIT 1`,
      [userId],
    );

    if (result.rows.length === 0) {
      return res.json({ success: true, status: "none" });
    }

    const row = result.rows[0];
    const desc = String(row.description || "").toLowerCase();
    let status: "pending" | "approved" | "rejected" = "pending";
    if (desc.includes("approved")) status = "approved";
    else if (desc.includes("rejected")) status = "rejected";

    const meta = (row.metadata as any)?.afa || {};
    const registration = {
      fullName: meta.fullName || "",
      phoneNumber: meta.phoneNumber || "",
      town: meta.town || "",
      occupation: meta.occupation || "",
      idType: meta.idType || "Ghana Card",
      idNumber: meta.idNumber || "",
      createdAt: row.created_at,
    };

    return res.json({
      success: true,
      status,
      registration,
    });
  } catch (e: any) {
    if (e.name === "JsonWebTokenError" || e.name === "TokenExpiredError") {
      return res.status(401).json({ success: false, error: "Invalid or expired token" });
    }
    console.error("Error fetching my AFA registration:", e);
    return res.status(500).json({
      success: false,
      error: "Failed to fetch AFA registration status",
    });
  }
}

/**
 * List the current user's submitted AFA registrations (user, auth required)
 * GET /api/afa/registrations/mine
 */
export function statusFromDescription(description: any): "pending" | "approved" | "rejected" {
  const desc = String(description || "").toLowerCase();
  if (desc.includes("rejected")) return "rejected";
  if (desc.includes("approved")) return "approved";
  return "pending";
}

export async function getMyAFARegistrations(req: Request, res: Response) {
  try {
    const userId = getUserIdFromToken(req);
    if (!userId) {
      return res.status(401).json({ success: false, error: "No token provided" });
    }

    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const result = await query(
      `SELECT id, amount, description, metadata, created_at
       FROM wallet_transactions
       WHERE user_id = $1 AND type = 'debit'
         AND (description LIKE '%AFA registration%' OR description LIKE '%MTN AFA registration%')
       ORDER BY created_at DESC`,
      [userId],
    );

    const registrations = result.rows.map((row: any) => {
      const meta = (row.metadata as any)?.afa || {};
      return {
        id: row.id,
        reference: row.id,
        status: statusFromDescription(row.description),
        fee_paid: Number(row.amount || 0),
        fullName: meta.fullName || "",
        phoneNumber: meta.phoneNumber || "",
        town: meta.town || "",
        occupation: meta.occupation || "",
        idType: meta.idType || "Ghana Card",
        idNumber: meta.idNumber || "",
        createdAt: row.created_at,
      };
    });

    return res.json({ success: true, data: registrations });
  } catch (e: any) {
    if (e.name === "JsonWebTokenError" || e.name === "TokenExpiredError") {
      return res.status(401).json({ success: false, error: "Invalid or expired token" });
    }
    console.error("Error fetching my AFA registrations:", e);
    return res.status(500).json({
      success: false,
      error: "Failed to fetch AFA registrations",
    });
  }
}

/**
 * Create AFA registration request (user-initiated)
 * POST /api/afa/registrations
 */
export async function createAFARegistration(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const {
      userId: _bodyUserId,
      fullName,
      phoneNumber,
      town,
      occupation,
      idNumber,
      idType,
    } = req.body;

    // The submitter is ALWAYS the token owner — the fee leaves THEIR wallet.
    // A body-supplied userId is ignored (it used to let anyone debit anyone).
    let userId: string | null = null;
    try {
      const authHeader = req.headers.authorization;
      const token = authHeader?.split(" ")[1];
      if (!token || !process.env.JWT_SECRET) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }
      const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;
      userId = (decoded.userId ?? decoded.id ?? null) as string | null;
      if (!userId) {
        return res.status(401).json({ success: false, error: "Invalid token" });
      }
    } catch {
      return res.status(401).json({ success: false, error: "Invalid or expired token" });
    }

    if (
      !userId ||
      !fullName ||
      !phoneNumber ||
      !town ||
      !occupation ||
      !idNumber ||
      !idType
    ) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields for AFA registration",
      });
    }

    // Get user role (existence/active check only — balance is read under lock below)
    const userResult = await query(
      `
      SELECT id, role
      FROM users
      WHERE id = $1 AND is_active = true
    `,
      [userId],
    );

    if (userResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found or inactive",
      });
    }

    const role = userResult.rows[0].role as string | null | undefined;
    // Admin-set prices (System Config / AFA page): agents and sub-agents pay
    // the agent price, everyone else the customer price.
    const price = await getAfaPriceForRole(role);

    const description = `MTN AFA registration (pending admin approval) - ${fullName} / ${phoneNumber} / ${idType}`;

    const metadata = {
      afa: {
        fullName,
        phoneNumber,
        town,
        occupation,
        idNumber,
        idType,
      },
    };

    // Lock the user row for the whole check-then-debit sequence so two concurrent
    // submissions (double-click, duplicate tab) can't both read the same starting
    // balance and both slip past the duplicate-registration check before either commits.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const lockedUser = await client.query(
        `SELECT wallet_balance FROM users WHERE id = $1 AND is_active = true FOR UPDATE`,
        [userId],
      );
      if (lockedUser.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({
          success: false,
          error: "User not found or inactive",
        });
      }
      const walletBalance = Number(lockedUser.rows[0].wallet_balance || 0);

      // One account may submit for many people — the duplicate guard is scoped
      // to the REGISTRANT (phone or ID already pending/approved, by anyone),
      // not the submitter. Normalization matches 024xxx against +233xxx and
      // GHA-123... against gha 123... alike.
      const phoneDigits = String(phoneNumber).replace(/\D/g, "");
      const phoneTail = phoneDigits.slice(-9);
      const idNorm = String(idNumber).toUpperCase().replace(/[^A-Z0-9]/g, "");
      const matchArms: string[] = [];
      const matchParams: any[] = [];
      if (phoneTail) {
        matchParams.push(phoneTail);
        matchArms.push(
          `RIGHT(regexp_replace(COALESCE(metadata->'afa'->>'phoneNumber',''), '\\D', '', 'g'), 9) = $${matchParams.length}`,
        );
      }
      if (idNorm) {
        matchParams.push(idNorm);
        matchArms.push(
          `UPPER(regexp_replace(COALESCE(metadata->'afa'->>'idNumber',''), '[^A-Z0-9]', '', 'g')) = $${matchParams.length}`,
        );
      }
      if (matchArms.length === 0) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error: "Provide a valid phone number or ID number for the registration.",
        });
      }
      const existingResult = await client.query(
        `
        SELECT id
        FROM wallet_transactions
        WHERE type = 'debit'
          AND description LIKE '%AFA registration%'
          AND description NOT ILIKE '%rejected%'
          AND (${matchArms.join(" OR ")})
        LIMIT 1
      `,
        matchParams,
      );

      if (existingResult.rows.length > 0) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          success: false,
          error:
            "A registration for this phone number or ID is already pending or approved. Only one active registration is allowed per person.",
        });
      }

      if (price > walletBalance) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error: `Insufficient balance for MTN AFA registration. Required: GHS ${price.toFixed(
            2,
          )}, Available: GHS ${walletBalance.toFixed(2)}`,
        });
      }

      // 1. Deduct from wallet immediately so user cannot use balance before approval
      const newBalance = walletBalance - price;
      await client.query(
        "UPDATE users SET wallet_balance = $1 WHERE id = $2",
        [newBalance, userId],
      );

      // 2. Record the debit transaction
      const insertResult = await client.query(
        `
        INSERT INTO wallet_transactions (user_id, type, amount, description, metadata)
        VALUES ($1, 'debit', $2, $3, $4)
        RETURNING id, amount, description, metadata, created_at
      `,
        [userId, price, description, metadata],
      );

      await client.query("COMMIT");
      const tx = insertResult.rows[0];

      return res.json({
        success: true,
        data: {
          id: tx.id,
          reference: tx.id,
          status: "pending",
          fee_paid: Number(tx.amount || 0),
          amount: Number(tx.amount || 0),
          description: tx.description,
          createdAt: tx.created_at,
        },
        message:
          `MTN AFA registration submitted and pending admin approval. GHS ${Number(tx.amount || 0).toFixed(2)} was deducted from your wallet.`,
      });
    } catch (innerError) {
      try { await client.query("ROLLBACK"); } catch {}
      throw innerError;
    } finally {
      client.release();
    }
  } catch (error: any) {
    console.error("Error creating AFA registration:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to create AFA registration",
    });
  }
}

/**
 * Approve AFA registration (admin)
 * POST /api/afa/admin/registrations/:transactionId/approve
 */
export async function approveAFARegistration(req: Request, res: Response) {
  try {
    const admin = await requireAdmin(req);
    if (!admin.ok) {
      return res.status(admin.error === "Admin access required" ? 403 : 401).json({
        success: false,
        error: admin.error || "Admin access required",
      });
    }

    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { transactionId } = req.params;
    if (!transactionId) {
      return res.status(400).json({
        success: false,
        error: "Missing transactionId",
      });
    }

    // Pinned client: `query()` checks out/releases a pool connection per call, so the
    // FOR UPDATE lock below needs a single connection held across every statement to work.
    const client = await pool.connect();

    try {
      await client.query("BEGIN");
      const txResult = await client.query(
        `
        SELECT wt.*
        FROM wallet_transactions wt
        WHERE wt.id = $1
          AND wt.type = 'debit'
          AND wt.description LIKE '%AFA registration%'
        FOR UPDATE
      `,
        [transactionId],
      );

      if (txResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({
          success: false,
          error: "AFA registration transaction not found",
        });
      }

      const tx = txResult.rows[0];
      const originalDescription = String(tx.description || "");

      if (
        originalDescription.toLowerCase().includes("approved") ||
        originalDescription.toLowerCase().includes("rejected")
      ) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error: "This AFA registration has already been processed",
        });
      }

      // Approval pushes to the upstream provider FIRST: if the provider call
      // fails we roll back and stay pending, so admin can simply retry.
      // A provider-side 409 (registrant already active there) counts as
      // success — approval still converges instead of wedging.
      const meta = (tx.metadata as any)?.afa || {};
      const { submitAfaRegistration } = await import("../services/afa-portal");
      const providerResult = await submitAfaRegistration({
        fullName: meta.fullName || "",
        phoneNumber: meta.phoneNumber || "",
        idNumber: meta.idNumber || "",
        town: meta.town || "",
      });

      if (!providerResult.ok) {
        await client.query("ROLLBACK");
        const statusCode = providerResult.authFailed ? 500 : 502;
        console.error(
          `[afa] approval for ${transactionId} not sent to provider: ${providerResult.error}`,
        );
        return res.status(statusCode).json({
          success: false,
          error:
            providerResult.error ||
            "Upstream provider did not accept the registration. It stays pending. Retry approval.",
          code: providerResult.authFailed ? "AFA_PROVIDER_NOT_CONFIGURED" : "AFA_PROVIDER_FAILED",
        });
      }

      // Wallet was already deducted on submit; approval marks the transaction
      // and files the provider reference in metadata for reconciliation.
      const amount = Number(tx.amount || 0);
      const approvedDescription = `${originalDescription} (approved)`;
      const providerMeta = {
        afa_provider: {
          reference: providerResult.reference || null,
          providerStatus: providerResult.providerStatus || null,
          feePaid: providerResult.feePaid ?? null,
          duplicate: providerResult.duplicate || false,
          submittedAt: new Date().toISOString(),
        },
      };

      await client.query(
        `
        UPDATE wallet_transactions
        SET description = $1,
            metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb
        WHERE id = $2
      `,
        [approvedDescription, transactionId, JSON.stringify(providerMeta)],
      );

      await client.query("COMMIT");
      const approvedText = smsText.afaApproved({ name: meta.fullName || null });
      // Guest registrations (no account) are told on the number they registered.
      if (tx.user_id) void smsService.sendToUser(tx.user_id, "afa_approved", approvedText);
      else void smsService.send(meta.phoneNumber, "afa_approved", approvedText);

      return res.json({
        success: true,
        message: providerResult.duplicate
          ? "AFA registration approved (provider already had this registrant)."
          : "AFA registration approved and sent to provider.",
        data: {
          transactionId,
          amount,
          providerReference: providerResult.reference || null,
        },
      });
    } catch (innerError) {
      try { await client.query("ROLLBACK"); } catch {}
      throw innerError;
    } finally {
      client.release();
    }
  } catch (error: any) {
    console.error("Error approving AFA registration:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to approve AFA registration",
    });
  }
}

/**
 * Reject AFA registration (admin)
 * POST /api/afa/admin/registrations/:transactionId/reject
 */
export async function rejectAFARegistration(req: Request, res: Response) {
  try {
    const admin = await requireAdmin(req);
    if (!admin.ok) {
      return res.status(admin.error === "Admin access required" ? 403 : 401).json({
        success: false,
        error: admin.error || "Admin access required",
      });
    }

    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { transactionId } = req.params;
    const { reason } = req.body || {};

    if (!transactionId) {
      return res.status(400).json({
        success: false,
        error: "Missing transactionId",
      });
    }

    // Pinned client + FOR UPDATE: without a lock here, two concurrent reject clicks on
    // the same transaction could both pass the "already processed" check and both refund
    // the registration fee (double refund).
    const client = await pool.connect();
    let amount: number;
    let afaOwnerId: string | null = null;
    let afaName: string | null = null;
    let afaPhone: string | null = null;
    try {
      await client.query("BEGIN");
      const txResult = await client.query(
        `
        SELECT id, user_id, amount, description, metadata
        FROM wallet_transactions
        WHERE id = $1
          AND type = 'debit'
          AND description LIKE '%AFA registration%'
        FOR UPDATE
      `,
        [transactionId],
      );

      if (txResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({
          success: false,
          error: "AFA registration transaction not found",
        });
      }

      const tx = txResult.rows[0];
      const originalDescription = String(tx.description || "");

      if (
        originalDescription.toLowerCase().includes("approved") ||
        originalDescription.toLowerCase().includes("rejected")
      ) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error: "This AFA registration has already been processed",
        });
      }

      amount = Number(tx.amount || 0);
      afaOwnerId = tx.user_id;
      afaName = (tx.metadata as any)?.afa?.fullName || null;
      afaPhone = (tx.metadata as any)?.afa?.phoneNumber || null;
      const rejectedDescription = `${originalDescription} (rejected${
        reason ? `: ${reason}` : ""
      })`;

      // Refund: add the registration fee back to the user's wallet. Guests
      // paid by card and have no wallet; support refunds them by hand.
      if (tx.user_id) {
        await client.query(
          "UPDATE users SET wallet_balance = wallet_balance + $1 WHERE id = $2",
          [amount, tx.user_id],
        );
      }
      await client.query(
        "UPDATE wallet_transactions SET description = $1 WHERE id = $2",
        [rejectedDescription, transactionId],
      );
      await client.query("COMMIT");
    } catch (innerError) {
      try { await client.query("ROLLBACK"); } catch {}
      throw innerError;
    } finally {
      client.release();
    }

    if (afaOwnerId) {
      void smsService.sendToUser(afaOwnerId, "afa_rejected", smsText.afaRejected({ name: afaName, refunded: amount }));
    } else {
      void smsService.send(afaPhone, "afa_rejected", smsText.afaRejected({ name: afaName, refunded: 0, guest: true }));
    }

    return res.json({
      success: true,
      message: afaOwnerId
        ? "AFA registration rejected. Registration fee has been refunded to the user's wallet."
        : "AFA registration rejected. This was a guest card payment: refund it by hand.",
    });
  } catch (error: any) {
    console.error("Error rejecting AFA registration:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to reject AFA registration",
    });
  }
}

/**
 * Reconcile our AFA registrations against the upstream provider (admin)
 * POST /api/afa/admin/reconcile-provider
 *
 * Pulls the provider's history pages and converges each matching local item:
 * - provider approved + ours pending   → mark approved (no money moves; fee
 *   was already debited at submit)
 * - provider rejected + ours pending/approved → mark rejected + refund the
 *   submitter's wallet (mirrors manual reject)
 * - anything else (unknown status, already matching) → skipped
 *
 * Idempotent: re-runs only touch items whose local status still disagrees.
 */
export async function reconcileAfaProviderStatuses(req: Request, res: Response) {
  try {
    const admin = await requireAdmin(req);
    if (!admin.ok) {
      return res.status(admin.error === "Admin access required" ? 403 : 401).json({
        success: false,
        error: admin.error || "Admin access required",
      });
    }

    if (!isDatabaseAvailable()) {
      return res.status(503).json({ success: false, error: "Database is not available" });
    }

    const { listProviderRegistrations, mapProviderStatus } = await import(
      "../services/afa-portal"
    );

    const counts = { checked: 0, approved: 0, rejected: 0, refunded: 0, skipped: 0 };
    const errors: string[] = [];
    const MAX_PAGES = 10;

    for (let page = 1; page <= MAX_PAGES; page++) {
      const list = await listProviderRegistrations(page, 100);
      if (!list.ok) {
        return res.status(502).json({
          success: false,
          error: list.error || "Provider history could not be fetched.",
          counts,
        });
      }
      if (list.items.length === 0) break;

      for (const item of list.items) {
        counts.checked++;
        const mapped = mapProviderStatus(item.status, item.statusLabel);
        if (!mapped) {
          counts.skipped++;
          continue;
        }

        const local = await query(
          `SELECT id, user_id, amount, description
           FROM wallet_transactions
           WHERE type = 'debit'
             AND description LIKE '%AFA registration%'
             AND COALESCE(metadata->'afa_provider'->>'reference', '') = $1
           LIMIT 1`,
          [item.reference],
        );
        if (local.rows.length === 0) {
          counts.skipped++;
          continue;
        }

        const row = local.rows[0];
        const descLower = String(row.description || "").toLowerCase();
        const localStatus = descLower.includes("rejected")
          ? "rejected"
          : descLower.includes("approved")
            ? "approved"
            : "pending";

        if (localStatus === mapped) {
          counts.skipped++;
          continue;
        }
        // Never resurrect a manual decision: only pending converges to
        // approved, and only non-rejected converges to rejected.
        if (mapped === "approved" && localStatus !== "pending") {
          counts.skipped++;
          continue;
        }
        if (mapped === "rejected" && localStatus === "rejected") {
          counts.skipped++;
          continue;
        }

        const amount = Number(row.amount || 0);
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const locked = await client.query(
            `SELECT id, description FROM wallet_transactions WHERE id = $1 FOR UPDATE`,
            [row.id],
          );
          if (locked.rows.length === 0) {
            await client.query("ROLLBACK");
            counts.skipped++;
            continue;
          }
          const freshDesc = String(locked.rows[0].description || "");
          const freshLower = freshDesc.toLowerCase();
          const freshStatus = freshLower.includes("rejected")
            ? "rejected"
            : freshLower.includes("approved")
              ? "approved"
              : "pending";
          if (freshStatus === mapped || (mapped === "approved" && freshStatus !== "pending")) {
            await client.query("ROLLBACK");
            counts.skipped++;
            continue;
          }

          if (mapped === "approved") {
            await client.query(
              `UPDATE wallet_transactions
               SET description = $1,
                   metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb
               WHERE id = $2`,
              [
                `${freshDesc} (approved)`,
                row.id,
                JSON.stringify({
                  afa_provider: {
                    reference: item.reference,
                    providerStatus: item.statusLabel || item.status,
                    reconciledAt: new Date().toISOString(),
                  },
                }),
              ],
            );
            counts.approved++;
          } else {
            if (row.user_id) {
              await client.query(`UPDATE users SET wallet_balance = wallet_balance + $1 WHERE id = $2`, [
                amount,
                row.user_id,
              ]);
            }
            await client.query(`UPDATE wallet_transactions SET description = $1 WHERE id = $2`, [
              row.user_id
                ? `${freshDesc} (rejected: upstream provider declined, auto-refunded)`
                : `${freshDesc} (rejected: upstream provider declined, guest refund due)`,
              row.id,
            ]);
            counts.rejected++;
            if (row.user_id) counts.refunded++;
          }
          await client.query("COMMIT");
        } catch (itemError: any) {
          try {
            await client.query("ROLLBACK");
          } catch {}
          errors.push(`${item.reference}: ${itemError?.message || itemError}`.slice(0, 200));
        } finally {
          client.release();
        }
      }

      if (list.items.length < 100) break;
    }

    return res.json({ success: true, counts, errors: errors.slice(0, 10) });
  } catch (error: any) {
    console.error("Error reconciling AFA provider statuses:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to reconcile provider statuses",
    });
  }
}

/**
 * Purchase AFA minutes bundles (supports quantity > 1)
 * POST /api/afa/minutes-purchase
 */
export async function purchaseAFAMinutes(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const userId = getUserIdFromToken(req);
    if (!userId) {
      return res.status(401).json({ success: false, error: "Authentication required" });
    }

    const { bundleId, phoneNumber, quantity: rawQuantity } = req.body;

    if (!bundleId || !phoneNumber) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: bundleId and phoneNumber",
      });
    }

    const quantity = Math.floor(Number(rawQuantity) || 1);
    if (quantity < 1 || quantity > MAX_AFA_BUNDLE_QUANTITY) {
      return res.status(400).json({
        success: false,
        error: `Quantity must be between 1 and ${MAX_AFA_BUNDLE_QUANTITY}`,
      });
    }

    const cleanNumber = String(phoneNumber).replace(/\D/g, "");
    if (cleanNumber.length !== 10 || !cleanNumber.startsWith("0")) {
      return res.status(400).json({
        success: false,
        error: "Please enter a valid 10-digit Ghana phone number",
      });
    }

    const registrationStatus = await getUserAFARegistrationStatus(userId);
    if (registrationStatus !== "approved") {
      return res.status(403).json({
        success: false,
        error:
          registrationStatus === "pending"
            ? "Your MTN AFA registration is still pending approval."
            : "You must complete MTN AFA registration before purchasing minutes.",
      });
    }

    const bundle = await resolveAFABundle(String(bundleId));
    if (!bundle) {
      return res.status(404).json({
        success: false,
        error: "AFA bundle not found or unavailable",
      });
    }

    const unitPrice = bundle.price;
    const totalAmount = unitPrice * quantity;

    // Pinned client: `query()` checks out/releases a pool connection per call, so the
    // FOR UPDATE lock below needs a single connection held across every statement to work.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const userResult = await client.query(
        `SELECT wallet_balance FROM users WHERE id = $1 AND is_active = true FOR UPDATE`,
        [userId],
      );

      if (userResult.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({
          success: false,
          error: "User not found or inactive",
        });
      }

      const walletBalance = Number(userResult.rows[0].wallet_balance || 0);
      if (walletBalance < totalAmount) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          success: false,
          error: `Insufficient balance. Required: GHS ${totalAmount.toFixed(2)}, Available: GHS ${walletBalance.toFixed(2)}`,
        });
      }

      const newBalance = walletBalance - totalAmount;
      await client.query("UPDATE users SET wallet_balance = $1 WHERE id = $2", [
        newBalance,
        userId,
      ]);

      const quantityLabel = quantity > 1 ? ` x${quantity}` : "";
      const description = `AFA Minutes: ${bundle.name}${quantityLabel} for ${cleanNumber}`;

      const txResult = await client.query(
        `INSERT INTO wallet_transactions (user_id, type, amount, description, metadata)
         VALUES ($1, 'debit', $2, $3, $4)
         RETURNING id`,
        [
          userId,
          totalAmount,
          description,
          JSON.stringify({
            afaMinutes: {
              bundleId: bundle.id,
              bundleName: bundle.name,
              minutes: bundle.minutes,
              unitPrice,
              quantity,
              phoneNumber: cleanNumber,
            },
          }),
        ],
      );

      const walletTransactionId = txResult.rows[0].id;
      const orderIds: string[] = [];

      for (let i = 0; i < quantity; i++) {
        const orderResult = await client.query(
          `INSERT INTO afa_orders (
             user_id, bundle_id, phone_number, bundle_name, minutes, amount, status
           ) VALUES ($1, $2, $3, $4, $5, $6, 'pending')
           RETURNING id`,
          [
            userId,
            bundle.id,
            cleanNumber,
            bundle.name,
            bundle.minutes,
            unitPrice,
          ],
        );
        orderIds.push(String(orderResult.rows[0].id));
      }

      await client.query("COMMIT");

      return res.json({
        success: true,
        message:
          quantity > 1
            ? `${quantity} AFA bundles ordered successfully.`
            : "AFA bundle ordered successfully.",
        data: {
          orderIds,
          walletTransactionId,
          bundleName: bundle.name,
          minutes: bundle.minutes,
          quantity,
          unitPrice,
          totalAmount,
          phoneNumber: cleanNumber,
          newWalletBalance: newBalance,
        },
      });
    } catch (innerError) {
      try { await client.query("ROLLBACK"); } catch {}
      throw innerError;
    } finally {
      client.release();
    }
  } catch (error: any) {
    console.error("Error purchasing AFA minutes:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to purchase AFA minutes",
    });
  }
}



