import { Request, Response } from "express";
import { query, isDatabaseAvailable } from "../database";

// Get all AFA bundles
export async function getAFABundles(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      // Fallback AFA bundles when database is unavailable
      console.log("Using fallback AFA bundles - database unavailable");

      const demoAFABundles = [
        {
          id: "afa-250",
          name: "250 MINUTES",
          minutes: 250,
          price: 7.0,
          is_active: true,
          is_visible: true,
          created_at: new Date().toISOString(),
        },
        {
          id: "afa-500",
          name: "500 MINUTES",
          minutes: 500,
          price: 14.0,
          is_active: true,
          is_visible: true,
          created_at: new Date().toISOString(),
        },
        {
          id: "afa-750",
          name: "750 MINUTES",
          minutes: 750,
          price: 20.0,
          is_active: true,
          is_visible: true,
          created_at: new Date().toISOString(),
        },
        {
          id: "afa-1000",
          name: "1000 MINUTES",
          minutes: 1000,
          price: 26.0,
          is_active: true,
          is_visible: true,
          created_at: new Date().toISOString(),
        },
        {
          id: "afa-1250",
          name: "1250 MINUTES",
          minutes: 1250,
          price: 32.0,
          is_active: true,
          is_visible: true,
          created_at: new Date().toISOString(),
        },
        {
          id: "afa-1500",
          name: "1500 MINUTES",
          minutes: 1500,
          price: 38.0,
          is_active: true,
          is_visible: true,
          created_at: new Date().toISOString(),
        },
      ];

      return res.json({
        success: true,
        data: demoAFABundles,
      });
    }

    const { active, visible } = req.query;

    let queryText = `
      SELECT id, name, minutes, price, is_active, is_visible, created_at
      FROM afa_bundles
      WHERE 1=1
    `;
    const queryParams: any[] = [];

    // Filter by active status if provided
    if (active !== undefined) {
      queryParams.push(active === "true");
      queryText += ` AND is_active = $${queryParams.length}`;
    }

    if (visible !== undefined) {
      queryParams.push(visible === "true");
      queryText += ` AND is_visible = $${queryParams.length}`;
    }

    queryText += ` ORDER BY minutes ASC`;

    const result = await query(queryText, queryParams);

    res.json({
      success: true,
      data: result.rows,
    });
  } catch (error) {
    console.error("Error fetching AFA bundles:", error);
    res.status(500).json({
      success: false,
      error: "Failed to fetch AFA bundles",
    });
  }
}

// Create AFA bundle (admin only)
export async function createAFABundle(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const {
      name,
      minutes,
      price,
      isActive = true,
      isVisible = true,
    } = req.body;

    // Validate required fields
    if (!name || !minutes || !price) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: name, minutes, price",
      });
    }

    // Insert AFA bundle
    const result = await query(
      `INSERT INTO afa_bundles (name, minutes, price, is_active, is_visible)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, minutes, price, is_active, is_visible, created_at`,
      [name, minutes, price, isActive, isVisible],
    );

    res.status(201).json({
      success: true,
      data: result.rows[0],
      message: "AFA bundle created successfully",
    });
  } catch (error) {
    console.error("Error creating AFA bundle:", error);
    res.status(500).json({
      success: false,
      error: "Failed to create AFA bundle",
    });
  }
}

// Update AFA bundle (admin only)
export async function updateAFABundle(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { bundleId } = req.params;
    const { name, minutes, price, isActive, isVisible } = req.body;

    // Validate required fields
    if (!name || !minutes || !price) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: name, minutes, price",
      });
    }

    // Update AFA bundle
    const result = await query(
      `UPDATE afa_bundles 
       SET name = $1, minutes = $2, price = $3, is_active = $4, is_visible = $5
       WHERE id = $6
       RETURNING id, name, minutes, price, is_active, is_visible, created_at`,
      [name, minutes, price, isActive, isVisible, bundleId],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "AFA bundle not found",
      });
    }

    res.json({
      success: true,
      data: result.rows[0],
      message: "AFA bundle updated successfully",
    });
  } catch (error) {
    console.error("Error updating AFA bundle:", error);
    res.status(500).json({
      success: false,
      error: "Failed to update AFA bundle",
    });
  }
}

// Delete AFA bundle (admin only)
export async function deleteAFABundle(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { bundleId } = req.params;

    // Check if bundle exists
    const bundleCheck = await query(
      "SELECT id FROM afa_bundles WHERE id = $1",
      [bundleId],
    );

    if (bundleCheck.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "AFA bundle not found",
      });
    }

    // Delete bundle
    await query("DELETE FROM afa_bundles WHERE id = $1", [bundleId]);

    res.json({
      success: true,
      message: "AFA bundle deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting AFA bundle:", error);
    res.status(500).json({
      success: false,
      error: "Failed to delete AFA bundle",
    });
  }
}

// Toggle AFA bundle active status (admin only)
export async function toggleAFABundleStatus(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { bundleId } = req.params;

    // Toggle active status
    const result = await query(
      `UPDATE afa_bundles 
       SET is_active = NOT is_active
       WHERE id = $1
       RETURNING id, name, minutes, price, is_active, is_visible, created_at`,
      [bundleId],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "AFA bundle not found",
      });
    }

    const action = result.rows[0].is_active ? "activated" : "deactivated";

    res.json({
      success: true,
      data: result.rows[0],
      message: `AFA bundle ${action} successfully`,
    });
  } catch (error) {
    console.error("Error toggling AFA bundle status:", error);
    res.status(500).json({
      success: false,
      error: "Failed to toggle AFA bundle status",
    });
  }
}
