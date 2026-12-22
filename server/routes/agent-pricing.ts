import { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { query, isDatabaseAvailable } from "../database";

// Optional verbose debug logging for agent pricing.
// Enable by setting DEBUG_AGENT_PRICING=true in the environment.
const isDebugAgentPricing = process.env.DEBUG_AGENT_PRICING === "true";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const debugAgentPricingLog = (...args: any[]) => {
  if (isDebugAgentPricing) {
    // eslint-disable-next-line no-console
    console.log(...args);
  }
};

// Bulk set agent prices (guest and sub-agent) and mark setup complete
export async function setAgentPricesBulk(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { agentId } = req.params;
    const { prices } = req.body as {
      prices: Array<{
        packageId: string;
        guestPrice: number | string;
        subAgentPrice: number | string;
      }>;
    };

    // Ownership: agents edit their own prices; admins may edit anyone's.
    // Without this, anyone could rewrite any agent's margins.
    {
      const { checkSelfOrAdmin } = await import("../utils/admin-auth");
      const self = await checkSelfOrAdmin(req, agentId);
      if (self.ok === false) {
        return res.status(self.status).json({ success: false, error: self.error });
      }
    }

    if (!Array.isArray(prices) || prices.length === 0) {
      return res.status(400).json({
        success: false,
        error: "Missing or invalid prices payload",
      });
    }

    // Verify agent exists and check role
    const agentCheck = await query(
      "SELECT id, role, referrer_id FROM users WHERE id = $1",
      [agentId]
    );
    if (agentCheck.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }
    const user = agentCheck.rows[0];
    
    // Sub-agents can only set guest_price (for their QR links), not sub_agent_price
    // Agents can set both guest_price and sub_agent_price
    if (user.role === 'sub-agent') {
      // Sub-agents can set guest prices for their QR links
      // They inherit sub_agent_price from their referrer agent
      if (!user.referrer_id) {
        return res.status(400).json({
          success: false,
          error: "Sub-agent must have a referrer agent configured",
        });
      }
    } else if (user.role !== "agent") {
      return res.status(403).json({
        success: false,
        error: "Only agents and sub-agents can set custom prices",
      });
    }

    // Validate each price against base price
    const packageIds = prices.map((p) => p.packageId);
    const pkgResult = await query(
      `SELECT id, base_price FROM data_packages WHERE id = ANY($1::uuid[])`,
      [packageIds]
    );
    const idToBase = new Map<string, number>();
    pkgResult.rows.forEach((r: any) =>
      idToBase.set(r.id, Number(r.base_price || 0))
    );

    for (const p of prices) {
      const base = idToBase.get(p.packageId) ?? 0;
      
      // For sub-agents: only guest_price is required (they inherit sub_agent_price)
      // For agents: both guest_price and sub_agent_price are required
      if (user.role === 'sub-agent') {
        // Sub-agents only set guest_price
        if (
          p.guestPrice === undefined ||
          p.guestPrice === null ||
          String(p.guestPrice).trim() === ""
        ) {
          return res.status(400).json({
            success: false,
            error: "Guest price must be provided and numeric",
            packageId: p.packageId,
          });
        }
        
        const guestPriceNum = Number(p.guestPrice);
        if (isNaN(guestPriceNum)) {
          return res.status(400).json({
            success: false,
            error: "Guest price must be a valid number",
            packageId: p.packageId,
          });
        }
        
        // Get referrer's sub_agent_price to ensure guest_price is higher
        const referrerPriceResult = await query(
          `SELECT sub_agent_price FROM agent_package_prices 
           WHERE agent_id = $1 AND package_id = $2 AND is_active = true`,
          [user.referrer_id, p.packageId]
        );
        
        const referrerSubAgentPrice = referrerPriceResult.rows.length > 0 
          ? Number(referrerPriceResult.rows[0].sub_agent_price) 
          : null;
        
        if (!referrerSubAgentPrice || referrerSubAgentPrice <= base) {
          return res.status(400).json({
            success: false,
            error: `Your referrer agent has not set a sub-agent price for this package. Please contact them to set pricing first.`,
            packageId: p.packageId,
          });
        }
        
        // Sub-agent's guest_price must be >= referrer's sub_agent_price (they need to make profit)
        if (guestPriceNum < referrerSubAgentPrice) {
          return res.status(400).json({
            success: false,
            error: `Guest price (GHS ${guestPriceNum.toFixed(2)}) must be at least equal to your referrer's sub-agent price (GHS ${referrerSubAgentPrice.toFixed(2)})`,
            packageId: p.packageId,
            minimumPrice: referrerSubAgentPrice,
          });
        }
      } else {
        // Agents must provide both prices
        if (
          p.guestPrice === undefined ||
          p.guestPrice === null ||
          p.subAgentPrice === undefined ||
          p.subAgentPrice === null ||
          String(p.guestPrice).trim() === "" ||
          String(p.subAgentPrice).trim() === ""
        ) {
          return res.status(400).json({
            success: false,
            error: "All prices must be provided and numeric",
            packageId: p.packageId,
          });
        }
        
        const guestPriceNum = Number(p.guestPrice);
        const subAgentPriceNum = Number(p.subAgentPrice);
        
        if (isNaN(guestPriceNum) || isNaN(subAgentPriceNum)) {
          return res.status(400).json({
            success: false,
            error: "All prices must be valid numbers",
            packageId: p.packageId,
          });
        }
        
        if (guestPriceNum <= base || subAgentPriceNum <= base) {
          return res.status(400).json({
            success: false,
            error: `Prices must be greater than base price of GHS ${base.toFixed(2)} (cannot be equal)`,
            packageId: p.packageId,
            basePrice: base,
          });
        }
        
        // Guest price should be >= sub-agent price (agents make more from direct customers)
        if (guestPriceNum < subAgentPriceNum) {
          return res.status(400).json({
            success: false,
            error: `Guest price (GHS ${guestPriceNum.toFixed(2)}) should be at least equal to sub-agent price (GHS ${subAgentPriceNum.toFixed(2)})`,
            packageId: p.packageId,
          });
        }
      }
    }

    // Upsert all prices (only for the specific agent/sub-agent)
    for (const p of prices) {
      const guestPriceNum = Number(p.guestPrice);
      
      if (user.role === 'sub-agent') {
        // Sub-agents only set guest_price (for their QR links)
        // They don't set sub_agent_price - that's inherited from referrer
        await query(
          `INSERT INTO agent_package_prices (agent_id, package_id, price, guest_price, is_active)
           VALUES ($1, $2, $3, $4, true)
           ON CONFLICT (agent_id, package_id)
           DO UPDATE SET price = $3, guest_price = $4, updated_at = CURRENT_TIMESTAMP, is_active = true`,
          [agentId, p.packageId, guestPriceNum, guestPriceNum]
        );
      } else {
        // Agents set both guest_price and sub_agent_price
        const subAgentPriceNum = Number(p.subAgentPrice);
        
        // For backward compatibility with legacy `price` column (NOT NULL in some DBs),
        // we store guestPrice as the main price as well.
        await query(
          `INSERT INTO agent_package_prices (agent_id, package_id, price, guest_price, sub_agent_price, is_active)
           VALUES ($1, $2, $3, $4, $5, true)
           ON CONFLICT (agent_id, package_id)
           DO UPDATE SET price = $3, guest_price = $4, sub_agent_price = $5, updated_at = CURRENT_TIMESTAMP, is_active = true`,
          [agentId, p.packageId, guestPriceNum, guestPriceNum, subAgentPriceNum]
        );
      }
    }

    // Check if all packages have prices set to determine if setup is complete
    // Get total active packages count
    const totalPackagesResult = await query(
      `SELECT COUNT(*) as total FROM data_packages WHERE is_active = true`
    );
    const totalPackages = Number(totalPackagesResult.rows[0]?.total || 0);

    // Get agent's priced packages count
    // For agents: need both guest_price and sub_agent_price
    // For sub-agents: only need guest_price (sub_agent_price is inherited)
    let pricedPackagesResult;
    if (user.role === 'sub-agent') {
      pricedPackagesResult = await query(
        `SELECT COUNT(DISTINCT package_id) as count 
         FROM agent_package_prices 
         WHERE agent_id = $1 AND is_active = true 
         AND guest_price IS NOT NULL`,
        [agentId]
      );
    } else {
      pricedPackagesResult = await query(
        `SELECT COUNT(DISTINCT package_id) as count 
         FROM agent_package_prices 
         WHERE agent_id = $1 AND is_active = true 
         AND guest_price IS NOT NULL AND sub_agent_price IS NOT NULL`,
        [agentId]
      );
    }
    const pricedPackages = Number(pricedPackagesResult.rows[0]?.count || 0);

    // Only mark setup complete if all packages have prices
    if (totalPackages > 0 && pricedPackages >= totalPackages) {
      await query(
        `UPDATE users SET is_setup_complete = true WHERE id = $1`,
        [agentId]
      );
      res.json({
        success: true,
        message: "Prices saved and setup completed",
        setupComplete: true,
      });
    } else {
      res.json({
        success: true,
        message: "Prices saved successfully",
        setupComplete: false,
        progress: `${pricedPackages} of ${totalPackages} packages priced`,
      });
    }
  } catch (error: any) {
    console.error("Error in bulk agent pricing:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to save prices",
    });
  }
}

// Get agent's pricing for all packages
export async function getAgentPricing(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { agentId } = req.params;

    // Check if user is a sub-agent and get their referrer agent
    const userCheck = await query(
      `SELECT id, role, referrer_id 
       FROM users 
       WHERE id = $1`,
      [agentId]
    );

    if (userCheck.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }

    const user = userCheck.rows[0];
    let actualAgentId = agentId;
    let isSubAgent = false;
    let referrerAgentId = null;

    // If user is a sub-agent, use their referrer agent's prices
    if (user.role === 'sub-agent' && user.referrer_id) {
      // Verify referrer is an agent
      const referrerCheck = await query(
        `SELECT id, role 
         FROM users 
         WHERE id = $1 AND role = 'agent'`,
        [user.referrer_id]
      );

      if (referrerCheck.rows.length > 0) {
        actualAgentId = user.referrer_id;
        isSubAgent = true;
        referrerAgentId = user.referrer_id;
        console.log(`✅ Sub-agent ${agentId} using prices from agent ${actualAgentId}`);
      }
    }

    const result = await query(
      `SELECT app.*, dp.name, dp.size, dp.network, dp.base_price as platform_price
       FROM agent_package_prices app
       LEFT JOIN data_packages dp ON app.package_id = dp.id
       WHERE app.agent_id = $1 AND app.is_active = true
       ORDER BY dp.network, dp.base_price ASC, dp.name`,
      [actualAgentId]
    );

    res.json({
      success: true,
      data: result.rows,
      isSubAgent: isSubAgent,
      referrerAgentId: referrerAgentId,
    });
  } catch (error: any) {
    console.error("Error fetching agent pricing:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch agent pricing",
    });
  }
}

// Get agent's price for a specific package (used in BuyRequest page)
export async function getAgentPackagePrice(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { agentId, packageId } = req.params;

    // Check if user is a sub-agent and get their referrer agent
    const userCheck = await query(
      `SELECT id, role, referrer_id 
       FROM users 
       WHERE id = $1`,
      [agentId]
    );

    if (userCheck.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }

    const user = userCheck.rows[0];
    let actualAgentId = agentId;

    // If user is a sub-agent, use their referrer agent's prices
    if (user.role === 'sub-agent' && user.referrer_id) {
      const referrerCheck = await query(
        `SELECT id, role 
         FROM users 
         WHERE id = $1 AND role = 'agent'`,
        [user.referrer_id]
      );

      if (referrerCheck.rows.length > 0) {
        actualAgentId = user.referrer_id;
      }
    }

    const result = await query(
      `SELECT price FROM agent_package_prices 
       WHERE agent_id = $1 AND package_id = $2 AND is_active = true`,
      [actualAgentId, packageId]
    );

    if (result.rows.length > 0) {
      res.json({
        success: true,
        data: { price: result.rows[0].price },
      });
    } else {
      // Return null if agent hasn't set a custom price (will use platform price)
      res.json({
        success: true,
        data: { price: null },
      });
    }
  } catch (error: any) {
    console.error("Error fetching agent package price:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch agent package price",
    });
  }
}

// Set or update agent's price for a package
export async function setAgentPackagePrice(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { agentId } = req.params;
    const { packageId, price } = req.body;

    // Ownership: agents edit their own prices; admins may edit anyone's.
    {
      const { checkSelfOrAdmin } = await import("../utils/admin-auth");
      const self = await checkSelfOrAdmin(req, agentId);
      if (self.ok === false) {
        return res.status(self.status).json({ success: false, error: self.error });
      }
    }

    if (!packageId || price === undefined || price === null) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: packageId, price",
      });
    }

    if (price < 0) {
      return res.status(400).json({
        success: false,
        error: "Price cannot be negative",
      });
    }

    // Verify agent exists and check role
    const agentCheck = await query(
      "SELECT id, role FROM users WHERE id = $1",
      [agentId]
    );

    if (agentCheck.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }

    const user = agentCheck.rows[0];

    // Prevent sub-agents from setting prices (they inherit from their referrer agent)
    if (user.role === 'sub-agent') {
      return res.status(403).json({
        success: false,
        error: "Sub-agents cannot set custom prices. You inherit prices from your referrer agent.",
      });
    }

    // Only agents can set prices (not customers or admins)
    if (user.role !== 'agent') {
      return res.status(403).json({
        success: false,
        error: "Only agents can set custom prices",
      });
    }

    // Verify package exists and get platform price
    const packageCheck = await query(
      "SELECT id, base_price FROM data_packages WHERE id = $1",
      [packageId]
    );

    if (packageCheck.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Package not found",
      });
    }

    const platformPrice = parseFloat(packageCheck.rows[0].base_price || 0);
    
    // Ensure agent price is strictly greater than platform price (cannot be equal)
    if (price <= platformPrice) {
      return res.status(400).json({
        success: false,
        error: `Price must be greater than platform price of GHS ${platformPrice.toFixed(2)} (cannot be equal)`,
        minimumPrice: platformPrice,
      });
    }

    // Insert or update agent price
    const result = await query(
      `INSERT INTO agent_package_prices (agent_id, package_id, price, is_active)
       VALUES ($1, $2, $3, true)
       ON CONFLICT (agent_id, package_id)
       DO UPDATE SET price = $3, updated_at = CURRENT_TIMESTAMP, is_active = true
       RETURNING id, agent_id, package_id, price, is_active, created_at, updated_at`,
      [agentId, packageId, price]
    );

    res.json({
      success: true,
      data: result.rows[0],
      message: "Agent price set successfully",
    });
  } catch (error: any) {
    console.error("Error setting agent package price:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to set agent price",
    });
  }
}

// Delete/disable agent's price (revert to platform price)
export async function deleteAgentPackagePrice(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { agentId, packageId } = req.params;

    // Ownership: agents edit their own prices; admins may edit anyone's.
    {
      const { checkSelfOrAdmin } = await import("../utils/admin-auth");
      const self = await checkSelfOrAdmin(req, agentId);
      if (self.ok === false) {
        return res.status(self.status).json({ success: false, error: self.error });
      }
    }

    // Verify user is an agent (not sub-agent)
    const userCheck = await query(
      "SELECT id, role FROM users WHERE id = $1",
      [agentId]
    );

    if (userCheck.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }

    const user = userCheck.rows[0];

    // Prevent sub-agents from deleting prices
    if (user.role === 'sub-agent') {
      return res.status(403).json({
        success: false,
        error: "Sub-agents cannot modify prices. You inherit prices from your referrer agent.",
      });
    }

    // Only agents can delete prices
    if (user.role !== 'agent') {
      return res.status(403).json({
        success: false,
        error: "Only agents can delete custom prices",
      });
    }

    const result = await query(
      `UPDATE agent_package_prices 
       SET is_active = false, updated_at = CURRENT_TIMESTAMP
       WHERE agent_id = $1 AND package_id = $2
       RETURNING id`,
      [agentId, packageId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Agent price not found",
      });
    }

    res.json({
      success: true,
      message: "Agent price removed successfully",
    });
  } catch (error: any) {
    console.error("Error deleting agent package price:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to delete agent price",
    });
  }
}

// Get packages with agent prices for display (used in BuyRequest)
export async function getPackagesWithAgentPrices(req: Request, res: Response) {
  try {
    if (!isDatabaseAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Database is not available",
      });
    }

    const { agentId } = req.params;
    const audience = (req.query.audience as string) || "guest"; // guest | subagent | agent
    // When true, include packages even if the sub-agent hasn't set their own guest_price yet.
    // Used by Agent Setup screen so sub-agents can set prices for enabled packages.
    const includeUnset =
      String(req.query.includeUnset || "").toLowerCase() === "1" ||
      String(req.query.includeUnset || "").toLowerCase() === "true";
    
    // Check if request is from a logged-in user (for regular users in-app vs Buy Request page)
    const authHeader = req.headers.authorization;
    let isLoggedInRegularUser = false;
    let isLoggedInAsSubAgent = false; // Check if logged-in user is the sub-agent themselves (AgentSetup page)
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const token = authHeader.split(' ')[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;
        // If logged-in user is a regular customer (role='customer'), they should see platform prices
        if (decoded.role === 'customer') {
          isLoggedInRegularUser = true;
        }
        // Check if logged-in user is the sub-agent themselves (for AgentSetup page)
        if (decoded.userId === agentId || decoded.id === agentId) {
          // Will check role below after userCheck
        }
      } catch (e) {
        // Token expired should not silently degrade into "guest" pricing.
        if (
          (e as any)?.name === "TokenExpiredError" ||
          String((e as any)?.message || e).toLowerCase().includes("jwt expired")
        ) {
          return res.status(401).json({
            success: false,
            error: "Session expired. Please log in again.",
          });
        }
        // Invalid token, treat as guest (but do not crash)
      }
    }

    // Check if user is a sub-agent and get their referrer agent
    const userCheck = await query(
      `SELECT id, role, referrer_id 
       FROM users 
       WHERE id = $1`,
      [agentId]
    );

    if (userCheck.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "User not found",
      });
    }

    const user = userCheck.rows[0];
    let actualAgentId = agentId;
    let useSubAgentOwnPrices = false;
    
    // Check if logged-in user is the sub-agent themselves (AgentSetup page vs Buy Request page)
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const token = authHeader.split(' ')[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;
        if ((decoded.userId === agentId || decoded.id === agentId) && user.role === 'sub-agent') {
          isLoggedInAsSubAgent = true;
          console.log(`✅ Detected sub-agent ${agentId} is logged in (AgentSetup page)`);
        }
      } catch (e) {
        // Token expired should not silently degrade into "guest" pricing.
        if (
          (e as any)?.name === "TokenExpiredError" ||
          String((e as any)?.message || e).toLowerCase().includes("jwt expired")
        ) {
          return res.status(401).json({
            success: false,
            error: "Session expired. Please log in again.",
          });
        }
        // Invalid token, not logged in as sub-agent
        if (isDebugAgentPricing) {
          console.log(`⚠️ Could not verify token for sub-agent check: ${e}`);
        }
      }
    }

    // Backward-compat: older frontends didn't send includeUnset=1.
    // If a Bearer token is present and *appears* to belong to this sub-agent, allow includeUnset
    // so AgentSetup can show enabled packages even before guest_price is set.
    // We only do this when user is a sub-agent and audience=guest, and only when Authorization header exists
    // (public BuyRequest links won't include Authorization).
    let effectiveIncludeUnset = includeUnset;
    if (!effectiveIncludeUnset && user.role === "sub-agent" && audience === "guest" && authHeader?.startsWith("Bearer ")) {
      const token = authHeader.split(" ")[1];
      try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET!) as any;
        const tokenUserId = decoded?.userId || decoded?.id;
        if (String(tokenUserId) === String(agentId)) {
          effectiveIncludeUnset = true;
        }
      } catch {
        const decoded = jwt.decode(token) as any;
        const tokenUserId = decoded?.userId || decoded?.id;
        if (String(tokenUserId) === String(agentId)) {
          effectiveIncludeUnset = true;
        }
      }
    }

    // For sub-agents:
    // - When audience=guest (Buy Request page): use sub-agent's own guest_price
    // - When audience=subagent (in-app): use referrer's sub_agent_price (inherited)
    // - When audience=agent: use referrer's prices (for buying)
    if (user.role === 'sub-agent' && user.referrer_id) {
      if (audience === 'guest') {
        // Buy Request page OR AgentSetup page - use sub-agent's own guest prices
        useSubAgentOwnPrices = true;
        actualAgentId = agentId; // Use sub-agent's own ID
      } else {
        // For subagent/agent audiences, use referrer's prices
        const referrerCheck = await query(
          `SELECT id, role 
           FROM users 
           WHERE id = $1 AND role = 'agent'`,
          [user.referrer_id]
        );

        if (referrerCheck.rows.length > 0) {
          actualAgentId = user.referrer_id;
        }
      }
    }

    // Get all packages.
    // - For agents/sub-agents (in-app): we want to show even inactive ones (marked as unavailable).
    // - For guests (Buy Request page): we'll filter out inactive packages later in code.
    const packagesResult = await query(
      `SELECT id, name, size, network, base_price, guest_price, tier_prices, sunday_price, is_active
       FROM data_packages
       ORDER BY network, base_price ASC, name`
    );

    // Get agent's custom prices
    // For sub-agents with guest audience: get sub-agent's own guest_price
    // Otherwise: get referrer agent's prices (for sub-agent buying) or agent's own prices
    debugAgentPricingLog(
      `🔍 Loading agent prices for agent_id=${actualAgentId}, useSubAgentOwnPrices=${useSubAgentOwnPrices}, audience=${audience}`
    );
    const agentPricesResult = await query(
      `SELECT package_id, price, guest_price, sub_agent_price
       FROM agent_package_prices
       WHERE agent_id = $1 AND is_active = true`,
      [actualAgentId]
    );
    debugAgentPricingLog(`   Found ${agentPricesResult.rows.length} pricing records for agent ${actualAgentId}`);
    
    // For sub-agents: ALWAYS load referrer's sub_agent_price as their cost baseline
    // This is needed for both audience=guest (AgentSetup) and audience=subagent (AgentPricing)
    let referrerSubAgentPrices: Map<string, number> = new Map();
    if (user.role === 'sub-agent' && user.referrer_id) {
      debugAgentPricingLog(`🔍 Loading referrer sub-agent prices for sub-agent ${agentId}, referrer ${user.referrer_id}`);
      // Query all packages where referrer has set sub_agent_price > 0 (must be greater than 0 to be valid)
      const referrerPricesResult = await query(
        `SELECT package_id,
                COALESCE(sub_agent_price, price) AS effective_sub_agent_price
         FROM agent_package_prices
         WHERE agent_id = $1
           AND is_active = true
           AND COALESCE(sub_agent_price, price) IS NOT NULL
           AND COALESCE(sub_agent_price, price) > 0`,
        [user.referrer_id]
      );
      debugAgentPricingLog(
        `   Found ${referrerPricesResult.rows.length} packages with valid referrer sub-agent prices (> 0, falls back to legacy price)`
      );
      referrerPricesResult.rows.forEach((row: any) => {
        const price = Number(row.effective_sub_agent_price);
        if (price > 0) {
          referrerSubAgentPrices.set(row.package_id, price);
          debugAgentPricingLog(`   Package ${row.package_id}: referrer sub_agent_price = GHS ${price}`);
        }
      });
    }
    
    // Debug logging for sub-agent price retrieval
    if (audience === "subagent") {
      debugAgentPricingLog(
        `🔍 Sub-agent price lookup for agent ${actualAgentId}: Found ${agentPricesResult.rows.length} pricing records`
      );
      agentPricesResult.rows.forEach((row: any) => {
        debugAgentPricingLog(
          `   Package ${row.package_id}: sub_agent_price=${row.sub_agent_price} (type: ${typeof row.sub_agent_price}), legacy price=${row.price}`
        );
      });
    }

    // Create a map of agent prices
    const agentPriceMap = new Map();
    agentPricesResult.rows.forEach((row: any) => {
      const subAgentPriceRaw = row.sub_agent_price;
      const subAgentPrice = subAgentPriceRaw !== null && subAgentPriceRaw !== undefined ? Number(subAgentPriceRaw) : null;
      
      // Debug logging for sub-agent price retrieval
      if (audience === "subagent") {
        debugAgentPricingLog(
          `🔍 Price lookup for package ${row.package_id}: sub_agent_price (raw)=${subAgentPriceRaw}, sub_agent_price (parsed)=${subAgentPrice}, legacy=${row.price}`
        );
      }
      
      agentPriceMap.set(row.package_id, {
        legacy: row.price !== null && row.price !== undefined ? Number(row.price) : null,
        guest: row.guest_price !== null && row.guest_price !== undefined ? Number(row.guest_price) : null,
        subagent: subAgentPrice, // Use parsed value directly
      });
    });

    // Combine packages with agent prices
    let packages = packagesResult.rows.map((pkg: any) => {
      const agentPrice = agentPriceMap.get(pkg.id) as
        | { legacy: number | null; guest: number | null; subagent: number | null }
        | undefined;
      const base = Number(pkg.base_price || 0);
      const platformGuestPrice = pkg.guest_price !== null && pkg.guest_price !== undefined 
        ? Number(pkg.guest_price) 
        : null;
      // For sub-agents with guest audience: use their own guest_price, NOT platform prices
      // agentPrice?.guest is the sub-agent's own guest_price from agent_package_prices
      // agentPrice?.legacy is the legacy price column (also set to guest_price for sub-agents)
      const agentGuestPrice = agentPrice?.guest ?? agentPrice?.legacy ?? null;
      
      // Debug logging for sub-agents, especially MTN packages
      if (useSubAgentOwnPrices) {
        const isMTN = pkg.network?.toLowerCase() === 'mtn';
        if (isMTN || agentPrice) {
          debugAgentPricingLog(
            `   Package ${pkg.id} (${pkg.network} ${pkg.name || pkg.size}): agentPrice=${
              agentPrice ? JSON.stringify(agentPrice) : "NOT FOUND"
            }, agentGuestPrice=${agentGuestPrice}, platformGuestPrice=${platformGuestPrice}`
          );
          if (!agentPrice && isMTN) {
            if (isDebugAgentPricing) {
              console.warn(
                `   ⚠️ MTN package ${pkg.id} has NO agent price record for agent ${actualAgentId}`,
              );
            }
          }
        }
      }
      // CRITICAL: For sub-agents, ONLY use sub_agent_price - NEVER fallback to legacy
      // Legacy price fallback was causing sub-agents to see wrong prices
      const subAgentPrice = agentPrice?.subagent ?? null; // NO fallback to legacy for sub-agents
      
      const isActive = pkg.is_active === true || pkg.is_active === "true";

      // Determine display price based on audience
      // For regular customers (guest): use PLATFORM guest_price (set by admin), NOT agent-specific prices
      // For sub-agents: ONLY show packages where their agent has set sub_agent_price
      // For agents viewing: show base_price (what they pay)
      let displayPrice = base; // Default fallback for display
      if (audience === "subagent") {
        // CRITICAL: Sub-agents MUST ONLY see packages where their agent has set sub_agent_price
        // They should NEVER see base_price/platform prices or legacy prices
        if (subAgentPrice !== null && subAgentPrice !== undefined && subAgentPrice > 0) {
          displayPrice = Number(subAgentPrice);
        } else {
          // If no sub_agent_price is set, return null to filter this package out
          return null;
        }
      } else if (audience === "agent") {
        // Agents see base_price when buying (what they pay)
        displayPrice = base;
      } else {
        // guest audience - distinguish between Buy Request page vs regular users in-app
        // Buy Request page (guests via agent link): use agent's guest_price
        // Regular users logged into app: use platform guest_price
        
        if (isLoggedInRegularUser) {
          // Regular user logged into app - always use platform guest_price
          // Regular app customers should never see inactive packages
          if (!isActive) {
            return null;
          }

          if (platformGuestPrice !== null && platformGuestPrice > 0) {
            displayPrice = platformGuestPrice;
            debugAgentPricingLog(
              `✅ Regular user (logged in) pricing: Using platform guest_price GHS ${platformGuestPrice.toFixed(
                2
              )} for package ${pkg.id}`
            );
          } else {
            // Fallback: default to base * 1.15 but log warning
            displayPrice = base * 1.15;
            if (isDebugAgentPricing) {
              console.warn(
                `⚠️ Package ${pkg.id} missing platform guest_price, using default (base * 1.15)`,
              );
            }
          }
        } else {
          // Buy Request page (guest, not logged in) - ONLY show packages where agent/sub-agent has set guest_price
          // Guests should also not see inactive packages
          if (!isActive) {
            return null;
          }

          if (useSubAgentOwnPrices) {
            // Sub-agent's QR link: use sub-agent's own guest_price
            // Must also check that referrer has set sub_agent_price for this package
            const referrerSubAgentPrice = referrerSubAgentPrices.get(pkg.id);
            const isMTN = pkg.network?.toLowerCase() === 'mtn';
            
            if (referrerSubAgentPrice === undefined) {
              // Referrer hasn't set sub_agent_price - filter out this package for sub-agents
              // Sub-agents should NEVER see packages where their referrer hasn't set prices
              if (isMTN) {
                debugAgentPricingLog(
                  `   MTN Package ${pkg.id} (${pkg.name || pkg.size}): Referrer agent hasn't set sub_agent_price, filtering out`
                );
              } else {
                debugAgentPricingLog(
                  `   Package ${pkg.id} (${pkg.network}): Referrer hasn't set sub_agent_price, filtering out`
                );
              }
              return null; // Filter out - don't show to sub-agents
            }
            
              if (agentGuestPrice !== null && agentGuestPrice > 0) {
              // Sub-agent has set guest_price - use it (show on both Buy Request and AgentSetup)
              displayPrice = agentGuestPrice;
              debugAgentPricingLog(
                `   Package ${pkg.id}: Sub-agent has set guest_price = GHS ${agentGuestPrice}, using it`
              );
            } else {
              // Sub-agent hasn't set guest_price yet
              if (isLoggedInAsSubAgent || effectiveIncludeUnset) {
                // AgentSetup page: show package so sub-agent can set price, use referrer's price as display
                // BUT: return null for guest_price in response so frontend doesn't pre-fill with wrong value
                displayPrice = referrerSubAgentPrice;
                debugAgentPricingLog(
                  `   Package ${pkg.id}: Sub-agent hasn't set guest_price yet, using referrer's sub_agent_price = GHS ${referrerSubAgentPrice} as display`
                );
                // IMPORTANT: Set agentGuestPrice to null so frontend doesn't pre-fill with platform price
                // The response will have guest_price: null, and frontend should show empty field
              } else {
                // Buy Request page: filter out packages where sub-agent hasn't set guest_price
                debugAgentPricingLog(
                  `   Package ${pkg.id}: Sub-agent hasn't set guest_price, filtering out from Buy Request`
                );
                return null;
              }
            }
          } else {
            // Regular agent's QR link: use agent's guest_price
            if (agentGuestPrice !== null && agentGuestPrice > 0) {
              // Agent has set a custom guest_price - use it (Buy Request page scenario)
              displayPrice = agentGuestPrice;
            } else {
              // Agent hasn't set a price - filter this package out from Buy Request page
              return null;
            }
          }
        }
      }
      
      // For sub-agents, ALWAYS include referrer's sub_agent_price as their cost baseline
      // This is needed regardless of audience (guest for AgentSetup, subagent for AgentPricing)
      const referrerSubAgentPriceForResponse = user.role === 'sub-agent'
        ? referrerSubAgentPrices.get(pkg.id) ?? null
        : null;
      
      // if (useSubAgentOwnPrices && referrerSubAgentPriceForResponse) {
      //   console.log(`   ✅ Returning package ${pkg.id} with referrer_sub_agent_price = GHS ${referrerSubAgentPriceForResponse}`);
      // }
      
      // CRITICAL: For sub-agents with guest audience, guest_price MUST be their own price, NOT platform price
      // If sub-agent has set a price, use it. If not, return null (don't use platform price as fallback)
      const responseGuestPrice = useSubAgentOwnPrices 
        ? agentGuestPrice  // Sub-agent's own guest_price (null if not set yet) - NEVER use platform price
        : agentGuestPrice; // For agents, use their guest_price
      
      // Additional safety check: if useSubAgentOwnPrices is true, NEVER return platform price
      if (useSubAgentOwnPrices && responseGuestPrice === null && platformGuestPrice !== null) {
        if (isDebugAgentPricing) {
          console.warn(
            `   ⚠️ Sub-agent ${agentId} package ${pkg.id} (${pkg.network}): agentGuestPrice is null, but platformGuestPrice exists (${platformGuestPrice}). Returning null to prevent showing platform price.`,
          );
        }
      }
      
      // Final validation: For sub-agents, ensure we NEVER return platform price as guest_price
      let finalGuestPrice = responseGuestPrice;
      if (useSubAgentOwnPrices && responseGuestPrice === null && platformGuestPrice !== null) {
        // Sub-agent hasn't set price yet - return null, NOT platform price
        finalGuestPrice = null;
        const isMTN = pkg.network?.toLowerCase() === 'mtn';
        if (isMTN) {
          if (isDebugAgentPricing) {
            console.log(
              `   ✅ MTN package ${pkg.id}: Sub-agent hasn't set price, returning null (NOT platform price ${platformGuestPrice})`,
            );
          }
        }
      }
      
      return {
        ...pkg,
        base_price: base,
        platform_guest_price: platformGuestPrice, // Platform-wide guest price (for regular customers) - DO NOT USE for sub-agents
        guest_price: finalGuestPrice, // Sub-agent's own guest_price (null if not set) - NEVER use platform price here
        sub_agent_price: subAgentPrice, // null if not set
        // For sub-agents setting QR prices, expose their referrer's sub-agent price
        referrer_sub_agent_price: referrerSubAgentPriceForResponse,
        displayPrice: Number(displayPrice),
      };
    }).filter((pkg: any) => pkg !== null); // Filter out packages where sub-agent has no price set

    // Sort packages by network, then by display price (lowest to highest), then by name
    packages.sort((a: any, b: any) => {
      // First sort by network
      if (a.network !== b.network) {
        return (a.network || '').localeCompare(b.network || '');
      }
      // Then by display price (lowest to highest)
      const priceA = Number(a.displayPrice || 0);
      const priceB = Number(b.displayPrice || 0);
      if (priceA !== priceB) {
        return priceA - priceB;
      }
      // Finally by name
      return (a.name || '').localeCompare(b.name || '');
    });

    // Check if agent has no prices set (for guest audience)
    // This helps show a helpful message in the frontend
    let hasNoPricesSet = false;
    if (audience === "guest" && user.role === 'agent') {
      // Agent viewing packages to buy - check if they have any guest prices set
      const hasAnyGuestPrices = packages.some((pkg: any) => 
        pkg.guest_price !== null && pkg.guest_price !== undefined
      );
      hasNoPricesSet = !hasAnyGuestPrices && packages.length > 0;
    }

    res.json({
      success: true,
      data: packages,
      hasNoPricesSet, // Flag to show setup message for agents
    });
  } catch (error: any) {
    console.error("Error fetching packages with agent prices:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch packages",
    });
  }
}



