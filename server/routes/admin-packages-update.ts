import { Request, Response } from "express";
import { checkAdminAuth } from "../utils/admin-auth";
import { query, isDatabaseAvailable } from "../database";

/**
 * Verify admin access
 */
async function verifyAdminAccess(req: Request): Promise<{ success: boolean; userId?: string; error?: string }> {
  const check = await checkAdminAuth(req, { fresh: true });
  return check.ok === true
    ? { success: true, userId: check.adminId }
    : { success: false, error: check.error };
}

const MTN_PACKAGES = [
  { size: "1GB", price: 4.7 },
  { size: "2GB", price: 9.0 },
  { size: "3GB", price: 13.0 },
  { size: "4GB", price: 18.0 },
  { size: "5GB", price: 22.50 },
  { size: "6GB", price: 26.0 },
  { size: "8GB", price: 34.0 },
  { size: "10GB", price: 42.0 },
  { size: "15GB", price: 60.50 },
  { size: "20GB", price: 80.50 },
  { size: "25GB", price: 100.0 },
  { size: "30GB", price: 122.0 },
  { size: "40GB", price: 160.0 },
  { size: "50GB", price: 203.0 },
];

/**
 * Update all MTN packages with new prices (Admin only)
 * POST /api/admin/packages/update-mtn
 */
export async function updateMTNPackages(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    // Verify admin access
    const authCheck = await verifyAdminAccess(req);
    if (!authCheck.success) {
      return res.status(401).json({
        success: false,
        error: authCheck.error || "Admin access required",
      });
    }

    const updatedPackages: any[] = [];
    const createdPackages: any[] = [];

    for (const pkg of MTN_PACKAGES) {
      // Find package by size and network
      const findResult = await query(
        `SELECT id, name, base_price FROM data_packages 
         WHERE network = 'mtn' AND size = $1`,
        [pkg.size]
      );

      if (findResult.rows.length > 0) {
        const existingPackage = findResult.rows[0];

        // Update only base_price; tiers are no longer used
        await query(
          `UPDATE data_packages
           SET base_price = $1
           WHERE id = $2`,
          [pkg.price, existingPackage.id]
        );

        updatedPackages.push({
          id: existingPackage.id,
          name: existingPackage.name,
          size: pkg.size,
          oldPrice: Number(existingPackage.base_price),
          newPrice: pkg.price,
        });
      } else {
        // Create new package if it doesn't exist
        const result = await query(
          `INSERT INTO data_packages (name, size, network, base_price, is_active)
           VALUES ($1, $2, 'mtn', $3, true)
           RETURNING id, name, size, base_price`,
          [
            `MTN ${pkg.size}`,
            pkg.size,
            pkg.price
          ]
        );

        createdPackages.push({
          id: result.rows[0].id,
          name: result.rows[0].name,
          size: pkg.size,
          price: pkg.price,
        });
      }
    }

    res.json({
      success: true,
      data: {
        updated: updatedPackages.length,
        created: createdPackages.length,
        updatedPackages,
        createdPackages,
      },
      message: `Successfully updated ${updatedPackages.length} packages and created ${createdPackages.length} new packages`,
    });
  } catch (error: any) {
    console.error("Error updating MTN packages:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to update MTN packages",
    });
  }
}





