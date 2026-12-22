import { Request, Response } from "express";
import { checkAdminAuth } from "../utils/admin-auth";
import { query, isDatabaseAvailable } from "../database";
import { getTableColumns } from "../utils/schema-cache";
import { roundCurrency } from "../utils/wallet";

async function verifyAdminAccess(req: Request): Promise<{ success: boolean; error?: string }> {
  const check = await checkAdminAuth(req, { fresh: true });
  return check.ok === true
    ? { success: true }
    : { success: false, error: check.error };
}

// Get database count for debugging
export async function getPackagesCount(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database connection required",
        message: "Service unavailable - database connection required",
      });
    }

    const result = await query("SELECT COUNT(*) as count FROM data_packages");
    const count = parseInt(result.rows[0].count);

    console.log(`🔍 DATABASE COUNT: ${count} packages in database`);

    res.json({
      success: true,
      count: count,
      source: "database",
    });
  } catch (error) {
    console.error("Error getting packages count:", error);
    res.status(500).json({
      success: false,
      error: "Failed to get packages count",
    });
  }
}

// Get all packages (public)
// Get packages for admin with enhanced data
export async function getAdminPackages(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database connection required",
        message: "Service unavailable - database connection required",
      });
    }

    const packagesQuery = `
      SELECT DISTINCT
        id,
        name,
        size,
        network,
        base_price,
        guest_price,
        tier_prices,
        sunday_price,
        is_active,
        total_orders,
        revenue,
        created_at
      FROM data_packages
      ORDER BY created_at DESC
    `;

    const result = await query(packagesQuery);

    res.json({
      success: true,
      data: result.rows,
      count: result.rows.length,
      message: "Admin packages retrieved successfully",
    });
  } catch (error) {
    console.error("Error getting admin packages:", error);
    res.json({
      success: true,
      data: [],
      count: 0,
      message: "Error fetching packages",
    });
  }
}

export async function getPackages(req: Request, res: Response) {
  try {
    console.log("📦 GET /api/packages called");

    if (!isDatabaseAvailable()) {
      // Return error when database is unavailable
      console.log("📦 Database unavailable - returning error");

      return res.status(503).json({
        success: false,
        error: "Database connection required",
        message: "Service unavailable - database connection required",
      });
    }

    const { network, active } = req.query;

    // Column availability (cached — schema never changes at runtime)
    let columns: Set<string>;
    try {
      columns = await getTableColumns("data_packages");
    } catch (error) {
      console.error("Could not check table structure:", error);
      // Return empty packages if we can't check structure
      return res.json({
        success: true,
        data: [],
      });
    }

    const hasName = columns.has("name");
    const hasSize = columns.has("size");
    const hasTierPrices = columns.has("tier_prices");

    // Build query based on available columns with DISTINCT to prevent duplicates
    let selectColumns = "DISTINCT id";
    if (hasName) selectColumns += ", name";
    if (hasSize) selectColumns += ", size";
    if (columns.has("network")) selectColumns += ", network";
    if (columns.has("base_price")) selectColumns += ", base_price";
    if (columns.has("guest_price")) selectColumns += ", guest_price";
    if (hasTierPrices) selectColumns += ", tier_prices";
    if (columns.has("sunday_price")) selectColumns += ", sunday_price";
    if (columns.has("expiry_days")) selectColumns += ", expiry_days";
    if (columns.has("is_expiry")) selectColumns += ", is_expiry";
    if (columns.has("is_active")) selectColumns += ", is_active";
    if (columns.has("total_orders")) selectColumns += ", total_orders";
    if (columns.has("revenue")) selectColumns += ", revenue";
    if (columns.has("created_at")) selectColumns += ", created_at";

    let queryText = `
      SELECT ${selectColumns}
      FROM data_packages
      WHERE 1=1
    `;
    const queryParams: any[] = [];

    // Filter by network if provided
    if (network && network !== "all" && columns.has("network")) {
      queryParams.push(network);
      queryText += ` AND network = $${queryParams.length}`;
    }

    // Filter by active status if provided
    if (active !== undefined && columns.has("is_active")) {
      queryParams.push(active === "true");
      queryText += ` AND is_active = $${queryParams.length}`;
    }

    // Order by network first, then by price (lowest to highest), then by name
    if (columns.has("base_price")) {
      if (hasName) {
        queryText += ` ORDER BY network, base_price ASC, name`;
      } else {
        queryText += ` ORDER BY network, base_price ASC`;
      }
    } else if (hasName) {
      queryText += ` ORDER BY network, name`;
    } else if (columns.has("id")) {
      queryText += ` ORDER BY network, id`;
    }

    const result = await query(queryText, queryParams);

    // Transform results to ensure consistent format
    const transformedRows = result.rows.map((row: any) => {
      // Determine if it's Sunday for Sunday pricing
      const today = new Date();
      const isSunday = today.getDay() === 0;

      const basePrice = row.base_price || 5.0;
      const guestPrice = row.guest_price || (basePrice * 1.15); // Default to 15% markup if not set
      
      return {
        id: row.id,
        name: row.name || `Package ${row.id}`,
        size: row.size || "1GB",
        network: row.network || "mtn",
        base_price: basePrice,
        guest_price: guestPrice,
        tier_prices: row.tier_prices || {
          regular: 5.0,
          vip: 4.5,
          premium: 4.0,
        },
        sunday_price: row.sunday_price || null,
        current_price:
          isSunday && row.sunday_price
            ? row.sunday_price
            : guestPrice, // Regular customers see guest_price, not base_price
        expiry_days: row.expiry_days || 30,
        is_expiry: row.is_expiry !== undefined ? row.is_expiry : true,
        is_active: row.is_active !== undefined ? row.is_active : true,
        total_orders: row.total_orders || 0,
        revenue: row.revenue || 0,
        created_at: row.created_at || new Date().toISOString(),
      };
    });

    res.json({
      success: true,
      data: transformedRows,
    });
  } catch (error) {
    console.error("📦 Error fetching packages:", error);

    // Return empty packages on error
    res.json({
      success: true,
      data: [],
      fallback: true,
    });
  }
}

// Create package (admin only)
export async function createPackage(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const {
      name,
      size,
      network,
      basePrice,
      guestPrice,
      // We no longer support per-tier pricing on packages.
      // Keep tierPrices in the payload for backward compatibility but ignore it.
      // Actual tier-based selling is handled via agent_package_prices.
      isActive = true,
    } = req.body;

    // Validate required fields
    if (!name || !size || !network || !basePrice) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: name, size, network, basePrice",
      });
    }

    // Parse numeric values safely
    const basePriceNum =
      basePrice !== undefined && basePrice !== null
        ? parseFloat(basePrice)
        : NaN;
    const guestPriceNum =
      guestPrice !== undefined && guestPrice !== null
        ? parseFloat(guestPrice)
        : null;

    if (Number.isNaN(basePriceNum)) {
      return res.status(400).json({
        success: false,
        error: "basePrice must be a valid number",
      });
    }

    // Validate guest_price if provided (must be >= basePrice)
    if (guestPriceNum !== null && guestPriceNum < Number(basePriceNum)) {
      return res.status(400).json({
        success: false,
        error: `Guest price (GHS ${guestPriceNum.toFixed(
          2,
        )}) cannot be less than base price (GHS ${Number(
          basePriceNum,
        ).toFixed(2)})`,
      });
    }

    // Validate network type
    const validNetworks = ["mtn", "mtn-express", "telecel", "at-ishare", "at-bigtime"];
    if (!validNetworks.includes(network)) {
      return res.status(400).json({
        success: false,
        error: `Invalid network. Must be one of: ${validNetworks.join(", ")}`,
      });
    }

    // We no longer maintain separate tier prices per package.
    // Keep a simple JSON blob mirroring the base price for backward compatibility.
    const defaultTierPrices = {
      regular: basePrice,
      vip: basePrice,
      premium: basePrice,
    };

    // Insert package
    // If guest_price not provided, default to base_price * 1.15 (15% markup)
    const finalGuestPrice =
      guestPriceNum !== null
        ? guestPriceNum
        : roundCurrency(basePriceNum * 1.15);
    
    const result = await query(
      `INSERT INTO data_packages (name, size, network, base_price, guest_price, tier_prices, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, name, size, network, base_price, guest_price, tier_prices, is_active, total_orders, revenue, created_at`,
      [
        name,
        size,
        network,
        basePriceNum,
        finalGuestPrice,
        JSON.stringify(defaultTierPrices),
        isActive,
      ],
    );

    res.status(201).json({
      success: true,
      data: result.rows[0],
      message: "Package created successfully",
    });
  } catch (error) {
    console.error("Error creating package:", error);
    res.status(500).json({
      success: false,
      error: "Failed to create package",
    });
  }
}

// Update package (admin only)
export async function updatePackage(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { packageId } = req.params;
    const { name, size, network, basePrice, guestPrice, isActive } = req.body;

    // Validate required fields
    if (!name || !size || !network || !basePrice) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: name, size, network, basePrice",
      });
    }

    // Validate guest_price if provided (must be >= basePrice)
    const guestPriceNum =
      guestPrice !== undefined && guestPrice !== null
        ? parseFloat(guestPrice)
        : null;
    if (guestPriceNum !== null && guestPriceNum < Number(basePrice)) {
      return res.status(400).json({
        success: false,
        error: `Guest price (GHS ${guestPriceNum.toFixed(2)}) cannot be less than base price (GHS ${Number(basePrice).toFixed(2)})`,
      });
    }

    // Validate network type
    const validNetworks = ["mtn", "mtn-express", "telecel", "at-ishare", "at-bigtime"];
    if (!validNetworks.includes(network)) {
      return res.status(400).json({
        success: false,
        error: `Invalid network. Must be one of: ${validNetworks.join(", ")}`,
      });
    }

    // A base price rise must never silently undercut agents who already set
    // their sub-agent price against the old base. Their sales would stop
    // earning commission (amount - base <= 0). Refuse the change and name the
    // agents so the admin can raise their prices first.
    const basePriceNum = Number(basePrice);
    const beforeUpdate = await query("SELECT base_price FROM data_packages WHERE id = $1", [packageId]);
    if (beforeUpdate.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Package not found" });
    }
    if (basePriceNum > Number(beforeUpdate.rows[0].base_price || 0)) {
      const belowBase = await query(
        `SELECT u.first_name, u.last_name, u.username,
                COALESCE(app.sub_agent_price, app.price) AS agent_price
         FROM agent_package_prices app
         JOIN users u ON u.id = app.agent_id
         WHERE app.package_id = $1 AND app.is_active = true
           AND COALESCE(app.sub_agent_price, app.price) <= $2
         ORDER BY u.first_name, u.last_name`,
        [packageId, basePriceNum],
      );
      if (belowBase.rows.length > 0) {
        const names = belowBase.rows
          .map((r: any) => `${r.first_name || ""} ${r.last_name || ""}`.trim() || r.username || "an agent")
          .slice(0, 5);
        return res.status(409).json({
          success: false,
          error:
            `GHS ${basePriceNum.toFixed(2)} is at or above ${belowBase.rows.length} agent price(s) ` +
            `(${names.join(", ")}${belowBase.rows.length > names.length ? ", …" : ""}). ` +
            `Raise their sub-agent prices first, otherwise their future sales earn no commission.`,
          agentPrices: belowBase.rows,
        });
      }
    }

    // We no longer validate or manage per-tier prices on the package itself.
    // Any commission/markup logic is handled via agent_package_prices.
    const defaultTierPrices = {
      regular: basePrice,
      vip: basePrice,
      premium: basePrice,
    };

    // If guest_price not provided, keep existing value or default to base_price * 1.15
    let finalGuestPrice = guestPriceNum;
    if (finalGuestPrice === null) {
      // Check existing guest_price, if null use default
      const existingResult = await query(
        "SELECT guest_price FROM data_packages WHERE id = $1",
        [packageId]
      );
      if (existingResult.rows.length > 0 && existingResult.rows[0].guest_price === null) {
        finalGuestPrice = roundCurrency(basePrice * 1.15);
      } else if (existingResult.rows.length > 0) {
        finalGuestPrice = Number(existingResult.rows[0].guest_price);
      } else {
        finalGuestPrice = roundCurrency(basePrice * 1.15);
      }
    }

    // Update package
    const result = await query(
      `UPDATE data_packages
       SET name = $1, size = $2, network = $3, base_price = $4, guest_price = $5, tier_prices = $6, is_active = $7
       WHERE id = $8
       RETURNING id, name, size, network, base_price, guest_price, tier_prices, is_active, total_orders, revenue, created_at`,
      [
        name,
        size,
        network,
        basePrice,
        finalGuestPrice,
        JSON.stringify(defaultTierPrices),
        isActive,
        packageId,
      ],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Package not found",
      });
    }

    res.json({
      success: true,
      data: result.rows[0],
      message: "Package updated successfully",
    });
  } catch (error) {
    console.error("Error updating package:", error);
    res.status(500).json({
      success: false,
      error: "Failed to update package",
    });
  }
}

// Delete package (admin only)
export async function deletePackage(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { packageId } = req.params;

    // Check if package exists
    const packageCheck = await query(
      "SELECT id FROM data_packages WHERE id = $1",
      [packageId],
    );

    if (packageCheck.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Package not found",
      });
    }

    // Nullify foreign key references in other tables before deleting
    await query("UPDATE orders SET package_id = NULL WHERE package_id = $1", [packageId]);
    await query("UPDATE customer_requests SET package_id = NULL WHERE package_id = $1", [packageId]);

    // Delete package
    await query("DELETE FROM data_packages WHERE id = $1", [packageId]);

    res.json({
      success: true,
      message: "Package deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting package:", error);
    res.status(500).json({
      success: false,
      error: "Failed to delete package",
    });
  }
}

// Get package by ID
export async function getPackageById(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { packageId } = req.params;

    const result = await query(
      "SELECT id, name, size, network, base_price, guest_price, tier_prices, is_active, total_orders, revenue, created_at FROM data_packages WHERE id = $1",
      [packageId],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Package not found",
      });
    }

    res.json({
      success: true,
      data: result.rows[0],
    });
  } catch (error) {
    console.error("Error fetching package:", error);
    res.status(500).json({
      success: false,
      error: "Failed to fetch package",
    });
  }
}

// Clear all packages from database (admin only)
export async function clearAllPackages(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    // Nullify all foreign key references in other tables before clearing packages
    await query("UPDATE orders SET package_id = NULL");
    await query("UPDATE customer_requests SET package_id = NULL");

    // Delete all packages from database
    const result = await query("DELETE FROM data_packages RETURNING id");

    console.log(`🗑️ Cleared ${result.rows.length} packages from database`);

    res.json({
      success: true,
      message: `Successfully cleared ${result.rows.length} packages from database`,
      deletedCount: result.rows.length,
    });
  } catch (error) {
    console.error("Error clearing all packages:", error);
    res.status(500).json({
      success: false,
      error: "Failed to clear packages from database",
    });
  }
}

// Toggle package active status (admin only)
export async function togglePackageStatus(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const auth = await verifyAdminAccess(req);
    if (!auth.success) {
      return res.status(401).json({ success: false, error: auth.error || "Admin access required" });
    }

    const { packageId } = req.params;

    // Toggle active status
    const result = await query(
      `UPDATE data_packages
       SET is_active = NOT is_active
       WHERE id = $1
       RETURNING id, name, size, network, base_price, guest_price, tier_prices, is_active, total_orders, revenue, created_at`,
      [packageId],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Package not found",
      });
    }

    const action = result.rows[0].is_active ? "activated" : "deactivated";

    res.json({
      success: true,
      data: result.rows[0],
      message: `Package ${action} successfully`,
    });
  } catch (error) {
    console.error("Error toggling package status:", error);
    res.status(500).json({
      success: false,
      error: "Failed to toggle package status",
    });
  }
}


