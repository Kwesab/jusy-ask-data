import express from "express";
import cors from "cors";
import compression from "compression";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { initializeDatabase, isDatabaseAvailable, query } from "./database";
import { maintenanceGate } from "./services/maintenance";
import { checkAdminAuth } from "./utils/admin-auth";
import { checkRateLimit } from "./utils/rate-limiter";

/** When this process started — surfaced on /api/ping so restarts are easy to spot. */
const SERVER_STARTED_AT = new Date();

// Shared guard for admin-only diagnostic/internal routes mounted directly on `app`
// (not behind a router that already checks auth). These expose provider account
// balances/catalogues or trigger real provider calls, so they must never be public.
async function requireAdminRoute(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
) {
  // Fresh read: a frozen or demoted admin is locked out on the next request.
  const check = await checkAdminAuth(req, { fresh: true });
  if (check.ok === false) {
    return res.status(check.status).json({ success: false, error: check.error });
  }
  return next();
}

// Get the directory of the current file
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables from project root
// Use process.cwd() which always points to project root, regardless of bundling
// Try multiple paths to handle both dev (Vite temp dirs) and production builds
const possibleEnvPaths = [
  path.resolve(process.cwd(), ".env"),        // Project root (most reliable)
  path.resolve(__dirname, "../.env"),         // One level up from server/ (fallback)
  ".env",                                       // Default location
];

let envLoaded = false;
for (const envPath of possibleEnvPaths) {
  try {
    // override:false — orchestrator-provided env (Render secrets) always wins
    // over any .env file that happens to be present.
    const result = dotenv.config({ path: envPath, override: false });
    if (!result.error) {
      console.log(`✅ Loaded .env from: ${envPath}`);
      envLoaded = true;
      break;
    }
  } catch (err) {
    // Continue to next path
  }
}

if (!envLoaded) {
  // Final fallback - try default location (env still wins over file)
  const fallbackResult = dotenv.config({ override: false });
  if (fallbackResult.error) {
    console.warn(`⚠️ Could not load .env file. Tried: ${possibleEnvPaths.join(", ")}`);
    console.warn(`   Current working directory: ${process.cwd()}`);
    console.warn(`   __dirname: ${__dirname}`);
  } else {
    console.log(`✅ Loaded .env from default location`);
  }
}

// Log that Paystack key is loaded (without exposing the full key)
if (process.env.PAYSTACK_SECRET_KEY) {
  console.log(`✅ Paystack secret key is configured`);
} else {
  console.warn(`⚠️ PAYSTACK_SECRET_KEY is not set in environment variables`);
}
import { handleLogin, handleLogout, handleVerifyToken, handleSignup, handleRefreshToken } from "./routes/auth";
import {
  getNotifications,
  createNotification,
  updateNotification,
  deleteNotification,
} from "./routes/notifications";
import {
  getOrders,
  createOrder,
  approveOrder,
  rejectOrder,
  getOrdersByStatus,
  getOrdersByNetwork,
  getPendingOrdersByNetwork,
  autoCompleteOrder,
} from "./routes/orders";
import adminRoutes from "./routes/admin";
import developerApiRouter from "./routes/developer-api";
import developerKeysRouter from "./routes/developer-keys";
import { handleMtnCheck } from "./routes/mtn-check";
import { adminStoreCardsRouter, getStoreCardImage, listPublicStoreCards } from "./routes/store-cards";

/**
 * Node releases that carry the October 2026 security fixes (Brotli decoder
 * RCE CVE-2026-111497 and the TLS/DNS hostname bugs). Older ones are
 * reachable through our own outgoing fetch calls to payment/data providers.
 */
const PATCHED_NODE: Record<number, [number, number]> = { 22: [23, 4], 24: [22, 1], 26: [12, 1] };

export function isPatchedNode(version = process.version): boolean {
  const [major, minor, patch] = version.replace(/^v/, "").split(".").map(Number);
  const fixed = PATCHED_NODE[major];
  if (!fixed) return major > 26;
  return minor > fixed[0] || (minor === fixed[0] && patch >= fixed[1]);
}

export async function createServer() {
  const app = express();

  if (isPatchedNode()) {
    console.log(`🟢 Node ${process.version} (has the October 2026 security fixes)`);
  } else {
    console.error(
      `🔴 Node ${process.version} is missing the October 2026 security fixes. Use 22.23.4+, 24.22.1+ or 26.12.1+ (see .node-version).`,
    );
  }

  // Behind Render/Vercel the socket IP is the proxy's — without this every
  // req.ip-based rate-limit key collapses to one bucket for all users.
  app.set("trust proxy", 1);

  // Middleware - CORS configuration
  // credentials:true + reflected origin would let ANY site read credentialed
  // responses. Production requires an explicit allowlist (FRONTEND_URL);
  // only local dev falls back to reflection.
  const isProd = process.env.NODE_ENV === "production";
  if (isProd && !process.env.FRONTEND_URL) {
    console.error(
      "❌ CORS MISCONFIGURATION: NODE_ENV=production but FRONTEND_URL is unset — " +
      "all cross-origin API traffic will be rejected. Set FRONTEND_URL=https://justaskdata.com on Render now."
    );
  }
  const corsOptions = {
    origin: process.env.FRONTEND_URL
      ? process.env.FRONTEND_URL.split(",").map((url: string) => url.trim())
      : isProd
        ? false // fail closed: misconfigured prod serves no cross-origin traffic
        : true, // local dev convenience only
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "x-api-key"],
  };
  
  app.use(cors(corsOptions));

  // Compress all responses > 1kb — reduces API payload sizes by ~70%
  app.use(compression());

  // Baseline security headers (no CSP yet — Paystack/fonts need an audited policy).
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-DNS-Prefetch-Control", "off");
    res.setHeader("X-Download-Options", "noopen");
    res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (isProd) {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
    }
    next();
  });

  // ── Maintenance mode gate ─────────────────────────────────────────────────
  // When maintenance is ON, every customer-facing /api/* request gets a 503.
  // Mounted BEFORE all routes (incl. the Paystack webhook) — Paystack retries
  // failed webhook deliveries, so blocking during maintenance loses nothing.
  // Signed-in admins and the allowlist in services/maintenance.ts pass through.
  app.use(maintenanceGate);
  
  // Webhook route MUST be registered BEFORE express.json() to capture raw body for signature verification
  // Paystack webhook route (needs raw body before JSON parsing)
  app.post(
    "/api/paystack/webhook",
    express.raw({ type: "application/json" }),
    async (req: express.Request, res: express.Response, next: express.NextFunction) => {
      // Store raw body for signature verification
      (req as any).rawBody = req.body;
      // Parse JSON for event handling
      try {
        req.body = JSON.parse(req.body.toString());
      } catch (e) {
        return res.status(400).json({ error: "Invalid JSON" });
      }
      try {
        const { handlePaystackWebhook } = await import("./routes/paystack");
        return await handlePaystackWebhook(req, res);
      } catch (webhookError: any) {
        console.error("❌ Paystack webhook handler threw:", webhookError?.message || webhookError);
        // 200 would lie (Paystack stops retrying); 500 keeps honest retries.
        // handlePaystackWebhook is idempotent, so redelivery is safe.
        return res.status(500).json({ received: false, error: "Webhook processing failed" });
      }
    }
  );
  
  // AFA Portal signed order callbacks: the signature is over the raw body.
  app.post(
    "/api/webhooks/afaportal",
    express.raw({ type: "*/*", limit: "256kb" }),
    async (req: express.Request, res: express.Response) => {
      const { handleAfaPortalWebhook } = await import("./routes/afa-webhook");
      return handleAfaPortalWebhook(req, res);
    },
  );

  // Small default: only the document intakes carry base64 photos.
  // Parsing 12mb on every request burns CPU and lets accidental huge bodies
  // block the event loop before auth even runs. The big parser below runs
  // first for document paths, so the small one must skip them — otherwise a
  // 5MB photo would 413 on the 100kb parser before reaching its own limit.
  const bigBodyPaths = ["/api/admin/store-cards"];
  const smallJson = express.json({ limit: "100kb" });
  const smallUrlencoded = express.urlencoded({ extended: true, limit: "100kb" });
  app.use((req, res, next) => {
    if (bigBodyPaths.some((p) => req.path === p || req.path.startsWith(`${p}/`))) {
      next();
      return;
    }
    smallJson(req, res, (err?: any) => {
      if (err) {
        next(err);
        return;
      }
      smallUrlencoded(req, res, next);
    });
  });
  app.use(
    bigBodyPaths,
    express.json({ limit: "12mb" }),
    express.urlencoded({ extended: true, limit: "12mb" }),
  );

  // Body-parser failures (413 too large, malformed JSON) must be JSON — an
  // HTML error page makes every client treat it as a mystery failure.
  // Registered right after the parsers so all routes below are covered.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use(
    (
      err: any,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (err?.type === "entity.too.large") {
        res.status(413).json({
          success: false,
          error: "Your photos are too large to send. Please retake them and try again.",
        });
        return;
      }
      if (err instanceof SyntaxError && "body" in err) {
        res.status(400).json({ success: false, error: "Invalid request format." });
        return;
      }
      next(err);
    },
  );

  // Lightweight in-memory request metrics to help identify hot endpoints.
  // This does NOT affect responses and uses minimal CPU/memory. Keys are
  // bounded: attacker-controlled paths must never grow this map forever.
  const requestCounts: Record<string, number> = {};
  const MAX_METRIC_KEYS = 2000;
  let lastMetricsLog = Date.now();
  const METRICS_LOG_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes

  app.use((req, _res, next) => {
    try {
      const path = req.path;
      if (requestCounts[path] === undefined && Object.keys(requestCounts).length >= MAX_METRIC_KEYS) {
        // Too many distinct paths (scanner traffic) — drop the detail,
        // keep counting under one overflow bucket instead of growing forever.
        requestCounts["__overflow__"] = (requestCounts["__overflow__"] || 0) + 1;
      } else {
        requestCounts[path] = (requestCounts[path] || 0) + 1;
      }

      const now = Date.now();
      if (now - lastMetricsLog >= METRICS_LOG_INTERVAL_MS) {
        lastMetricsLog = now;
        const topEntries = Object.entries(requestCounts)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10);

        console.log("📊 Request metrics (top endpoints since startup):");
        topEntries.forEach(([p, count]) => {
          console.log(`   ${p}: ${count} requests`);
        });
      }
    } catch {
      // Never block requests due to metrics errors
    }
    next();
  });

  // Initialize database - require connection
  // Runs in the background: routes are registered immediately so /api/ping
  // (Render health check) answers even while Neon is still waking up.
  // Handlers already refuse gracefully via isDatabaseAvailable() until init
  // succeeds, so a slow DB delays traffic, not the process boot.
  import("./database").then(({ initializeDatabaseAsync }) =>
    initializeDatabaseAsync()
      .catch((err) => {
        console.error("❌ Database initialization failed:", err.message);
        console.log("🔄 Application requires database connection to function properly");
      })
      // Keep order statuses in step with the data providers (each pass
      // re-checks the database, so a slow start just means a later first run).
      .then(() => import("./services/order-status-poller"))
      .then(({ startOrderStatusPoller }) => startOrderStatusPoller())
      // Provider keys saved on the dashboard (refreshed every minute).
      .then(() => import("./services/provider-keys"))
      .then(({ startProviderKeyRefresh }) => startProviderKeyRefresh())
      // Airtime orders that came back 202 (or timed out) settle here.
      .then(() => import("./services/airtime-status-poller"))
      .then(({ startAirtimeStatusPoller }) => startAirtimeStatusPoller())
      .catch((err) => console.error("❌ Order status checker failed to start:", err?.message || err)),
  );

  // Health check routes
  // The commit/uptime fields make it obvious which build is live — useful when a
  // deploy looks like it did not happen (Render also sets RENDER_GIT_COMMIT).
  app.get("/api/ping", (_req, res) => {
    const revision =
      process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || "";
    const commit = revision.slice(0, 7);
    res.json({
      message: "Just Ask Data API is running!",
      database: isDatabaseAvailable() ? "connected" : "disconnected",
      commit: commit || "unknown",
      startedAt: SERVER_STARTED_AT.toISOString(),
      uptimeSeconds: Math.round((Date.now() - SERVER_STARTED_AT.getTime()) / 1000),
    });
  });

  // Content-Security-Policy-Report-Only violations (header set in vercel.json /
  // netlify.toml). Logged so the policy can be tightened, then enforced.
  app.post(
    "/api/csp-report",
    express.json({ type: ["application/csp-report", "application/reports+json"], limit: "10kb" }),
    (req, res) => {
      if (checkRateLimit(`csp_report:${req.ip}`, 20, 60_000).allowed) {
        const r = req.body?.["csp-report"] ?? req.body?.[0]?.body ?? {};
        console.warn(
          `🛡️ CSP violation: ${r["violated-directive"] ?? r.effectiveDirective ?? "?"} ` +
            `blocked=${r["blocked-uri"] ?? r.blockedURL ?? "?"} page=${r["document-uri"] ?? r.documentURL ?? "?"}`,
        );
      }
      res.status(204).end();
    },
  );

  // Authentication routes
  app.post("/api/auth/login", handleLogin);
  app.post("/api/auth/signup", handleSignup);
  app.post("/api/auth/logout", handleLogout);
  app.get("/api/auth/verify", handleVerifyToken);
  app.post("/api/auth/refresh", handleRefreshToken);
  {
    const { requestPasswordReset, confirmPasswordReset } = await import("./routes/password-reset");
    app.post("/api/auth/password-reset/request", requestPasswordReset);
    app.post("/api/auth/password-reset/confirm", confirmPasswordReset);
  }

  // Notification routes
  app.get("/api/notifications", getNotifications);
  app.post("/api/notifications", createNotification);
  app.put("/api/notifications/:id", updateNotification);
  app.delete("/api/notifications/:id", deleteNotification);

  // Other services (everyone sees them; admin manages them)
  const agentServices = await import("./routes/agent-services");
  app.get("/api/agent-services", agentServices.getAgentServices);
  app.get("/api/admin/agent-services", agentServices.adminListAgentServices);
  app.post("/api/admin/agent-services/groups", agentServices.adminCreateServiceGroup);
  app.put("/api/admin/agent-services/groups/:id", agentServices.adminUpdateServiceGroup);
  app.delete("/api/admin/agent-services/groups/:id", agentServices.adminDeleteServiceGroup);
  app.post("/api/admin/agent-services/services", agentServices.adminCreateService);
  app.put("/api/admin/agent-services/services/:id", agentServices.adminUpdateService);
  app.delete("/api/admin/agent-services/services/:id", agentServices.adminDeleteService);

  // Orders routes (legacy set — no client callers; admin-gated throughout)
  app.get("/api/orders", requireAdminRoute, getOrders);
  app.post("/api/orders", requireAdminRoute, createOrder);
  app.post("/api/orders/:orderId/approve", requireAdminRoute, approveOrder);
  app.post("/api/orders/:orderId/reject", requireAdminRoute, rejectOrder);
  app.post("/api/orders/:orderId/auto-complete", requireAdminRoute, autoCompleteOrder);
  app.get("/api/orders/status/:status", requireAdminRoute, getOrdersByStatus);
  app.get("/api/orders/network/:network", requireAdminRoute, getOrdersByNetwork);
  app.get("/api/orders/pending/by-network", requireAdminRoute, getPendingOrdersByNetwork);

  // Admin routes
  // Store home page cards the admin adds (image, description, button).
  app.get("/api/store/cards", listPublicStoreCards);
  app.get("/api/store/cards/:id/image", getStoreCardImage);
  app.use("/api/admin/store-cards", requireAdminRoute, adminStoreCardsRouter);

  // Owner dashboard routes (summary, audit log, reconciliation, agent balances, supplier performance)
  const ownerDashboardRouter = (await import("./routes/owner-dashboard")).default;
  app.use("/api/admin/owner", requireAdminRoute, ownerDashboardRouter);
  // The audit log is also accessible at the shorter path for convenience
  app.get("/api/admin/audit-log", requireAdminRoute, (req, res, next) => {
    req.url = "/audit-log";
    ownerDashboardRouter(req, res, next);
  });

  // MoMo funding routes (agents submit, finance approves)
  const momoFunding = (await import("./routes/momo-funding")).default;
  app.use("/api/wallet", momoFunding);
  app.use("/api", momoFunding);

  // Storefront routes (public + agent-managed)
  const storefrontRouter = (await import("./routes/storefront")).default;
  app.use("/api", storefrontRouter);

  // Phone blocking (admin)
  const phoneBlockingRouter = (await import("./routes/phone-blocking")).default;
  app.use("/api/admin/blocked-phones", requireAdminRoute, phoneBlockingRouter);

  // Commission transfer + payout
  const commissionTransferRouter = (await import("./routes/commission-transfer")).default;
  app.use("/api/commission", commissionTransferRouter);
  app.use("/api/admin/commission", requireAdminRoute, commissionTransferRouter);

  // Storefront cleanup (runs in background)
  import("./services/storefront-cleanup").then(({ startStorefrontCleanup }) => startStorefrontCleanup()).catch(() => {});

  // Contact & Payment settings (super-admin only save, admin can read)
  const { getContactSettings, saveContactSettings, getPublicPaymentNumbers } = await import("./routes/contact-settings");
  app.get("/api/admin/contact-settings", requireAdminRoute, getContactSettings);
  app.post("/api/admin/contact-settings", requireAdminRoute, saveContactSettings);
  app.get("/api/public/payment-numbers", getPublicPaymentNumbers);

  // Bulk order routes
  const bulkOrdersRouter = (await import("./routes/bulk-orders")).default;
  app.use("/api/bulk-orders", bulkOrdersRouter);

  // Tier management routes
  const tiersRouter = (await import("./routes/tiers")).default;
  app.use("/api/tiers", tiersRouter);
  app.use("/api/admin/tiers", tiersRouter);

  // SMS broadcast routes
  const broadcastsRouter = (await import("./routes/broadcasts")).default;
  app.use("/api/admin/broadcasts", broadcastsRouter);

  // Internal messaging routes
  const messagingRouter = (await import("./routes/messaging")).default;
  app.use("/api/messages", messagingRouter);
  app.get("/api/admin/messages/threads", messagingRouter);

  app.use("/api/admin", requireAdminRoute, adminRoutes);
  
  // AT Fuse routes (for compatibility with frontend)
  app.get("/api/at-fuse/admin/transactions", requireAdminRoute, async (req, res) => {
    const adminRoutes = await import("./routes/admin");
    // This will be handled by the admin router, but we need a direct route
    const { query, isDatabaseAvailable } = await import("./database");
    try {
      if (!isDatabaseAvailable()) {
        return res.json({ success: true, data: [] });
      }
      const result = await query(
        `SELECT
           wt.id, wt.user_id, wt.amount, wt.transaction_id, wt.created_at, wt.description, wt.status, wt.type,
           u.phone, u.first_name, u.last_name
         FROM wallet_transactions wt
         JOIN users u ON wt.user_id = u.id
         WHERE wt.type = 'debit'
           AND wt.description LIKE '%AT Fuse%'
         ORDER BY wt.created_at DESC
         LIMIT 100`
      );
      res.json({ success: true, data: result.rows });
    } catch (error) {
      console.error("Error fetching AT Fuse transactions:", error);
      res.status(500).json({ success: false, error: "Failed to fetch AT Fuse transactions" });
    }
  });
  
  // AFA minutes transactions route (for compatibility with frontend)
  app.get("/api/afa/admin/minutes-transactions", requireAdminRoute, async (req, res) => {
    const { query, isDatabaseAvailable } = await import("./database");
    try {
      if (!isDatabaseAvailable()) {
        return res.json({ success: true, data: [] });
      }
      const result = await query(
        `SELECT
           wt.id, wt.user_id, wt.amount, wt.transaction_id, wt.created_at, wt.description, wt.status, wt.type,
           u.phone, u.first_name, u.last_name
         FROM wallet_transactions wt
         JOIN users u ON wt.user_id = u.id
         WHERE wt.type = 'debit'
           AND wt.description LIKE '%AFA Minutes%'
         ORDER BY wt.created_at DESC
         LIMIT 100`
      );
      res.json({ success: true, data: result.rows });
    } catch (error) {
      console.error("Error fetching AFA minutes transactions:", error);
      res.status(500).json({ success: false, error: "Failed to fetch AFA minutes transactions" });
    }
  });

  // XrayGH API routes
  const {
    initiateXrayGHTransaction,
    getXrayGHHistory,
    purchaseData,
  } = await import("./routes/xraygh");
  app.post("/api/xraygh/initiate", initiateXrayGHTransaction);
  app.get("/api/xraygh/history", requireAdminRoute, getXrayGHHistory);

  // Unified data purchase route (routes to XrayGH or Bisdel GH based on network)
  app.post("/api/data-purchase", purchaseData);

  // Public MTN number check, so people know before they pay
  app.post("/api/mtn-check", handleMtnCheck);

  // Bisdel GH admin diagnostic routes
  app.get("/api/bisdel/balance", requireAdminRoute, async (_req, res) => {
    try {
      const bisdelGhService = (await import("./services/bisdel-gh-api")).default;
      const result = await bisdelGhService.getWalletBalance();
      res.json({ success: true, data: result.data });
    } catch (error: any) {
      console.error("Bisdel GH balance check failed:", error);
      res.status(500).json({ success: false, error: error.message || "Failed to fetch Bisdel GH wallet balance" });
    }
  });

  app.get("/api/bisdel/products", requireAdminRoute, async (_req, res) => {
    try {
      const bisdelGhService = (await import("./services/bisdel-gh-api")).default;
      const products = await bisdelGhService.fetchProducts(true); // force-refresh
      res.json({ success: true, count: products.length, data: products });
    } catch (error: any) {
      console.error("Bisdel GH products fetch failed:", error);
      res.status(500).json({ success: false, error: error.message || "Failed to fetch Bisdel GH products" });
    }
  });

  // DataBossHub admin diagnostic routes (mirror of Bisdel above — previously
  // only reachable via POST /api/admin/test-provider balance check)
  app.get("/api/databosshub/balance", requireAdminRoute, async (_req, res) => {
    try {
      const svc = (await import("./services/databosshub-api")).default;
      const { balance, raw } = await svc.getWalletBalance();
      res.json({ success: true, data: { balance, raw } });
    } catch (error: any) {
      console.error("DataBossHub balance check failed:", error);
      res.status(500).json({ success: false, error: error.message || "Failed to fetch DataBossHub balance" });
    }
  });

  app.get("/api/databosshub/products", requireAdminRoute, async (_req, res) => {
    try {
      const mod = await import("./services/databosshub-api");
      const svc = mod.default;
      const bundles = await svc.fetchBundles(true); // force-refresh

      // The catalogue mixes several MTN-family networks (MTN, Express(MTN),
      // MTN Unverified) at different prices. Report them separately so admins
      // can see exactly which product auto-fulfilment will buy.
      // mtnFulfilmentNetwork is the network a real order would resolve to
      // (plain "MTN" first; "MTN Unverified" is never auto-selected).
      const byNetwork = bundles.reduce<Record<string, any[]>>((acc, b: any) => {
        const key = String(b.bundle_network || "(unknown)");
        (acc[key] = acc[key] || []).push(b);
        return acc;
      }, {});
      const sellableMtn = bundles
        .filter((b: any) => mod.mtnNetworkRank(b.bundle_network) >= 0)
        .sort(
          (a: any, b: any) =>
            mod.mtnNetworkRank(a.bundle_network) - mod.mtnNetworkRank(b.bundle_network),
        );

      res.json({
        success: true,
        count: bundles.length,
        networks: Object.fromEntries(
          Object.entries(byNetwork).map(([name, list]) => [name, list.length]),
        ),
        mtnCount: bundles.filter((b: any) =>
          String(b.bundle_network || "").toUpperCase().includes("MTN"),
        ).length,
        mtnPriority: mod.MTN_NETWORK_PRIORITY,
        mtnFulfilmentNetwork: sellableMtn[0]?.bundle_network ?? null,
        mtnSellableCount: sellableMtn.length,
        mtnPlans: sellableMtn.map((b: any) => ({
          bundle_network: b.bundle_network,
          data_plan: b.data_plan,
          price: b.price,
          available: b.available,
        })),
        data: bundles,
      });
    } catch (error: any) {
      console.error("DataBossHub products fetch failed:", error);
      res.status(500).json({ success: false, error: error.message || "Failed to fetch DataBossHub bundles" });
    }
  });

  // AFA registrations routes
  const {
    getMyAFARegistration,
    createAFARegistration,
    getMyAFARegistrations,
    reconcileAfaProviderStatuses,
    approveAFARegistration,
    rejectAFARegistration,
    purchaseAFAMinutes,
  } = await import("./routes/afa");

  app.get("/api/afa/registrations/me", getMyAFARegistration);
  app.get("/api/afa/registrations/mine", getMyAFARegistrations);
  // User-initiated AFA registration (creates pending wallet transaction)
  app.post("/api/afa/registrations", createAFARegistration);
  app.post("/api/afa/minutes-purchase", purchaseAFAMinutes);
  // Guest registration (public — card / Mobile Money, no account needed)
  const {
    initializeGuestAfaRegistration,
    verifyGuestAfaRegistration,
    getGuestAfaRegistrationStatus,
  } = await import("./routes/afa-guest");
  app.post("/api/afa/guest/initialize", initializeGuestAfaRegistration);
  app.post("/api/afa/guest/verify", verifyGuestAfaRegistration);
  app.get("/api/afa/guest/status/:reference", getGuestAfaRegistrationStatus);

  // Admin list AFA registrations for dashboard
  app.get("/api/afa/admin/registrations", requireAdminRoute, async (req, res) => {
    const { query, isDatabaseAvailable } = await import("./database");
    try {
      if (!isDatabaseAvailable()) {
        return res.json({ success: true, data: [] });
      }
      const result = await query(
        `SELECT
           wt.id,
           wt.user_id,
           wt.amount,
           wt.transaction_id,
           wt.created_at,
           wt.description,
           wt.type,
           wt.metadata,
           CASE
             WHEN wt.description ILIKE '%approved%' THEN 'completed'
             WHEN wt.description ILIKE '%rejected%' THEN 'rejected'
             WHEN wt.description ILIKE '%pending%' THEN 'pending'
             ELSE 'completed'
           END AS status,
           u.phone,
           u.first_name,
           u.last_name
         FROM wallet_transactions wt
         LEFT JOIN users u ON wt.user_id = u.id
         WHERE wt.type = 'debit'
           AND (
             wt.description LIKE '%AFA registration%' 
             OR wt.description LIKE '%MTN AFA registration%' 
             OR wt.description LIKE '%registration fee%'
           )
         ORDER BY wt.created_at DESC
         LIMIT 100`,
      );
      res.json({ success: true, data: result.rows });
    } catch (error) {
      console.error("Error fetching AFA registrations:", error);
      res
        .status(500)
        .json({ success: false, error: "Failed to fetch AFA registrations" });
    }
  });

  // Admin approve / reject AFA registrations (admin-only + in-handler check)
  app.post(
    "/api/afa/admin/registrations/:transactionId/approve",
    requireAdminRoute,
    approveAFARegistration,
  );
  app.post(
    "/api/afa/admin/registrations/:transactionId/reject",
    requireAdminRoute,
    rejectAFARegistration,
  );
  app.post(
    "/api/afa/admin/reconcile-provider",
    requireAdminRoute,
    reconcileAfaProviderStatuses,
  );

  // ── Public Developer API (v1) — requires X-API-Key header ──────────────────
  app.use("/api/v1", developerApiRouter);

  // ── Admin: Developer key management ────────────────────────────────────────
  app.use("/api/admin/developer-keys", developerKeysRouter);


  // System routes
  const { getSystemConfig, updateSystemConfig, getPublicPaymentSettings, getMaintenanceStatus, setMaintenanceMode } =
    await import("./routes/system");
  app.get("/api/system/config", getSystemConfig);
  app.put("/api/system/config", updateSystemConfig);
  // Public endpoint for payment settings (MoMo number/name for manual topup)
  app.get("/api/public/payment-settings", getPublicPaymentSettings);
  // Public maintenance status + admin kill switch
  app.get("/api/system/status", getMaintenanceStatus);
  app.post("/api/admin/maintenance-mode", setMaintenanceMode);

  // User management routes
  const usersRouter = express.Router();
  const {
    getUsers,
    getUserById,
    createUser,
    updateUser,
    deleteUser,
    updateProfile,
    changePassword,
    adminResetUserPassword,
    verifyAdminPassword,
  } = await import("./routes/users");
  usersRouter.get("/", requireAdminRoute, getUsers);
  // Self-or-admin: the signed-in agent reads their own record here (the
  // Commissions page loads commission_balance + payout details from it).
  usersRouter.get("/:userId", getUserById);
  usersRouter.post("/", requireAdminRoute, createUser);
  usersRouter.put("/:userId", requireAdminRoute, updateUser);
  usersRouter.delete("/:userId", requireAdminRoute, deleteUser);
  // Self-service: ownership enforced inside the handlers (token userId must match).
  usersRouter.put("/:userId/profile", updateProfile);
  usersRouter.post("/:userId/password/admin-reset", requireAdminRoute, adminResetUserPassword);
  usersRouter.put("/:userId/password", changePassword);
  app.use("/api/users", usersRouter);

  // Admin password verification route (admin UI confirms identity before sensitive actions)
  app.post("/api/admin/verify-password", requireAdminRoute, verifyAdminPassword);

  // Data packages routes (reads public; every mutator admin-gated)
  const packagesRouter = express.Router();
  const {
    getPackages,
    getAdminPackages,
    getPackagesCount,
    createPackage,
    updatePackage,
    deletePackage,
    getPackageById,
    togglePackageStatus,
    clearAllPackages,
  } = await import("./routes/packages");
  const { updateMTNPackages } = await import("./routes/admin-packages-update");
  packagesRouter.get("/count", getPackagesCount);
  packagesRouter.get("/admin", requireAdminRoute, getAdminPackages);
  packagesRouter.post("/admin/update-mtn", requireAdminRoute, updateMTNPackages);
  packagesRouter.get("/", getPackages);
  packagesRouter.post("/", requireAdminRoute, createPackage);
  packagesRouter.delete("/clear-all", requireAdminRoute, clearAllPackages);
  packagesRouter.get("/:packageId", getPackageById);
  packagesRouter.put("/:packageId", requireAdminRoute, updatePackage);
  packagesRouter.delete("/:packageId", requireAdminRoute, deletePackage);
  packagesRouter.patch("/:packageId/toggle", requireAdminRoute, togglePackageStatus);
  app.use("/api/packages", packagesRouter);

  // Wallet operations routes
  const walletRouter = express.Router();
  const {
    getWallet,
    submitTopUpRequest,
    getPendingTopUps,
    approveTopUp,
    rejectTopUp,
    getTotalDeposits,
    getAllWalletTransactions,
    adminTopUpUser,
  } = await import("./routes/wallet");
  walletRouter.get("/:userId", getWallet);
  walletRouter.post("/:userId/topup", submitTopUpRequest);
  walletRouter.get("/admin/pending", requireAdminRoute, getPendingTopUps);
  walletRouter.post("/admin/topup/:userId", requireAdminRoute, adminTopUpUser);
  walletRouter.post("/admin/approve/:transactionId", requireAdminRoute, approveTopUp);
  walletRouter.post("/admin/reject/:transactionId", requireAdminRoute, rejectTopUp);
  walletRouter.get("/admin/deposits", requireAdminRoute, getTotalDeposits);
  walletRouter.get("/admin/all", requireAdminRoute, getAllWalletTransactions);
  
  // Wallet reconciliation routes (admin only)
  const {
    reconcileUserWallet,
    getUserWalletStatistics,
    verifyAllTransactionAmounts,
    inspectWalletByPhone,
    applyWalletReconciliation,
  } = await import("./routes/wallet-reconciliation");
  walletRouter.get("/admin/reconcile/:userId", requireAdminRoute, reconcileUserWallet);
  walletRouter.post("/admin/reconcile/:userId/apply", requireAdminRoute, applyWalletReconciliation);
  walletRouter.get("/admin/statistics/:userId", requireAdminRoute, getUserWalletStatistics);
  walletRouter.get("/admin/verify-amounts", requireAdminRoute, verifyAllTransactionAmounts);
  walletRouter.get("/admin/inspect-by-phone/:phone", requireAdminRoute, inspectWalletByPhone);
  
  app.use("/api/wallet", walletRouter);

  // Airtime top-ups (DataSika, face value). The provider key never leaves the server.
  app.use("/api/airtime", (await import("./routes/airtime")).default);

  // Aggregate summaries (SQL SUM/COUNT over full tables — list feeds stay capped)
  const {
    getAdminDashboardSummary,
    getMyDashboardSummary,
    getCommissionHistory,
    getWalletAdminSummary,
  } = await import("./routes/summaries");
  app.get("/api/admin/dashboard-summary", getAdminDashboardSummary);
  app.get("/api/dashboard/summary", getMyDashboardSummary);
  app.get("/api/commissions/history", getCommissionHistory);
  app.get("/api/wallet/admin/summary", getWalletAdminSummary);

  // Paystack payment routes
  const {
    initializePaystackTransaction,
    verifyPaystackTransaction,
    verifyTopUpByReference,
  } = await import("./routes/paystack");
  app.post("/api/paystack/initialize/:userId", initializePaystackTransaction);
  app.post("/api/paystack/verify", verifyPaystackTransaction);
  app.post("/api/paystack/verify-topup/:reference", verifyTopUpByReference);
  // Note: Webhook route is registered above (before express.json()) to capture raw body

  // Paystack Transfers payout (banks, resolve, setup recipient) – agent only
  const {
    getPaystackBanks,
    resolvePayoutAccount,
    setupPayout,
    getBalanceAdmin,
  } = await import("./routes/paystack-payout");
  app.get("/api/paystack/banks", getPaystackBanks);
  app.post("/api/paystack/resolve-account", resolvePayoutAccount);
  app.post("/api/paystack/setup-payout", setupPayout);
  app.get("/api/paystack/balance", getBalanceAdmin);

  // Admin endpoint to fix failed Paystack transactions
  const { fixFailedTransactions } = await import("./routes/fix-paystack-transactions");
  app.post("/api/paystack/admin/fix-failed", requireAdminRoute, fixFailedTransactions);

  // Data orders routes
  const dataOrdersRouter = express.Router();
  const {
    createDataOrder,
    getDataOrders,
    getUserOrders,
    getOrderForReceipt,
    getAllOrders,
    getAllOrdersForAdmin,
    getOrderProcessingData,
    copyOrderForProcessing,
    updateOrderStatus,
    getOrderStats,
    getAdminStats,
    completeOrder,
    completeOrderForProcessing,
    confirmManualFulfilment,
    changeOrderRecipient,
    reconcileCommissions,
    extendOrderDeliveryTime,
    rejectDataOrder,
    copyOrder,
    syncOrderStatus,
    checkOrderOnMtn,
  } = await import("./routes/data-orders");
  dataOrdersRouter.get("/", getDataOrders); // For API status check
  dataOrdersRouter.post("/", createDataOrder);
  dataOrdersRouter.get("/user/:userId", getUserOrders);
  dataOrdersRouter.get("/:orderId/receipt", getOrderForReceipt);
  // Everything below is back-office: admin-gated at the router (handlers
  // for approve/reject/complete move real money and change live orders).
  dataOrdersRouter.get("/admin", requireAdminRoute, getAllOrdersForAdmin); // For API status check
  dataOrdersRouter.get("/admin/all", requireAdminRoute, getAllOrdersForAdmin);
  dataOrdersRouter.get("/admin/processing", requireAdminRoute, getOrderProcessingData);
  dataOrdersRouter.post("/admin/copy/:orderId", requireAdminRoute, copyOrderForProcessing);
  dataOrdersRouter.post("/admin/complete/:orderId", requireAdminRoute, completeOrderForProcessing);
  dataOrdersRouter.post("/admin/confirm-manual/:orderId", requireAdminRoute, confirmManualFulfilment);
  dataOrdersRouter.post("/admin/:orderId/recipient", requireAdminRoute, changeOrderRecipient);
  dataOrdersRouter.post("/admin/reconcile-commissions", requireAdminRoute, reconcileCommissions);
  dataOrdersRouter.post("/admin/extend/:orderId", requireAdminRoute, extendOrderDeliveryTime);
  dataOrdersRouter.get("/admin/stats", requireAdminRoute, getAdminStats);
  dataOrdersRouter.patch("/:orderId/status", requireAdminRoute, updateOrderStatus);
  dataOrdersRouter.post("/admin/reject/:orderId", requireAdminRoute, rejectDataOrder);
   // On-demand external status sync — customers sync their own orders from
   // the Orders page (ownership enforced in-handler); admins sync any.
  dataOrdersRouter.post("/:orderId/status-sync", syncOrderStatus);
  dataOrdersRouter.post("/:orderId/mtn-check", checkOrderOnMtn);
  app.use("/api/data-orders", dataOrdersRouter);

  // AFA bundles routes
  const afaBundlesRouter = express.Router();
  const {
    getAFABundles,
    createAFABundle,
    updateAFABundle,
    deleteAFABundle,
    toggleAFABundleStatus,
  } = await import("./routes/afa-bundles");
  afaBundlesRouter.get("/", getAFABundles);
  afaBundlesRouter.post("/", requireAdminRoute, createAFABundle);
  afaBundlesRouter.put("/:bundleId", requireAdminRoute, updateAFABundle);
  afaBundlesRouter.delete("/:bundleId", requireAdminRoute, deleteAFABundle);
  afaBundlesRouter.patch("/:bundleId/toggle", requireAdminRoute, toggleAFABundleStatus);
  app.use("/api/afa-bundles", afaBundlesRouter);

  // SMS service routes
  app.get("/api/sms/balance", requireAdminRoute, async (req, res) => {
    try {
      const smsService = (await import("./services/sms")).default;
      const result = await smsService.checkBalance();
      res.json(result);
    } catch (error) {
      res.status(500).json({ success: false, error: "SMS service error" });
    }
  });

  // Customer requests routes (QR-based agent requests)
  const {
    createCustomerRequest,
    getAgentPendingRequests,
    approveCustomerRequest,
    rejectCustomerRequest,
    getAgentByUsername,
    initializePaystackCustomerRequest,
    verifyPaystackCustomerRequest,
    getPaystackRequestStatus,
  } = await import("./routes/customer-requests");
  app.post("/api/customer-requests", createCustomerRequest);
  app.get("/api/customer-requests/agent/:agentId", getAgentPendingRequests);
  app.post("/api/customer-requests/:requestId/approve", approveCustomerRequest);
  app.post("/api/customer-requests/:requestId/reject", rejectCustomerRequest);
  app.post("/api/customer-requests/paystack/initialize", initializePaystackCustomerRequest);
  app.post("/api/customer-requests/paystack/verify", verifyPaystackCustomerRequest);
  // Public (no-auth): guest QR buyers track their order by Paystack reference.
  app.get("/api/customer-requests/paystack/status/:reference", getPaystackRequestStatus);
  app.get("/api/agent/by-username/:username", getAgentByUsername);

  // Agent pricing routes
  const {
    getAgentPricing,
    getAgentPackagePrice,
    setAgentPackagePrice,
    deleteAgentPackagePrice,
    getPackagesWithAgentPrices,
    setAgentPricesBulk,
  } = await import("./routes/agent-pricing");
  app.get("/api/agent/:agentId/pricing", getAgentPricing);
  app.get("/api/agent/:agentId/pricing/:packageId", getAgentPackagePrice);
  app.post("/api/agent/:agentId/pricing", setAgentPackagePrice);
  app.post("/api/agent/:agentId/pricing/bulk", setAgentPricesBulk);
  app.delete("/api/agent/:agentId/pricing/:packageId", deleteAgentPackagePrice);
  app.get("/api/agent/:agentId/packages-with-prices", getPackagesWithAgentPrices);

  // Referral system routes
  const {
    promoteToAgent,
    getUserReferralCode,
    getReferralStats,
  } = await import("./routes/referral");
  app.post("/api/referral/promote/:userId", promoteToAgent);
  app.get("/api/referral/code/:userId", getUserReferralCode);
  app.get("/api/referral/stats/:userId", getReferralStats);
  // Withdrawal request routes
  const {
    createWithdrawalRequest,
    getAgentWithdrawals,
    getPendingWithdrawals,
    approveWithdrawal,
    rejectWithdrawal,
    syncWithdrawal,
  } = await import("./routes/withdrawals");
  app.post("/api/withdrawals", createWithdrawalRequest);
  app.post("/api/withdrawals/request", createWithdrawalRequest); // alias used by Dashboard
  app.get("/api/withdrawals/my", getAgentWithdrawals);           // agent sees their own (uses token userId)
  app.get("/api/withdrawals/agent/:agentId", getAgentWithdrawals);
  app.get("/api/withdrawals/pending", getPendingWithdrawals);
  app.post("/api/withdrawals/:requestId/approve", approveWithdrawal);
  app.post("/api/withdrawals/:requestId/reject", rejectWithdrawal);
  // Manual "check with Paystack" for a transfer stuck in processing
  app.post("/api/withdrawals/:requestId/sync", syncWithdrawal);

  // Admin user lookup (secure: Support View, Wallet Adjust, Freeze, Audit)
  const {
    suggestUsers,
    supportView,
    walletAdjust,
    freezeUser,
    unfreezeUser,
    getAuditLogs,
  } = await import("./routes/admin-user-lookup");
  app.get("/api/admin/user-suggest", suggestUsers);
  app.get("/api/admin/support-view", supportView);
  app.post("/api/admin/wallet-adjust", walletAdjust);
  app.post("/api/admin/users/:userId/freeze", freezeUser);
  app.post("/api/admin/users/:userId/unfreeze", unfreezeUser);
  app.get("/api/admin/audit-logs", getAuditLogs);

  // User issue / support ticket routes
  const issuesRouter = (await import("./routes/issues")).default;
  app.use("/api/issues", issuesRouter);

  // Result checker routes (manual stock: admin loads codes, customers buy instantly)
  const {
    getCheckerProducts,
    buyChecker,
    getMyCheckers,
    initializeGuestCheckerOrder,
    verifyGuestCheckerOrder,
    getGuestCheckerOrder,
    getAdminCheckerProducts,
    updateCheckerProduct,
    getAdminBulkOffers,
    createBulkOffer,
    updateBulkOffer,
    deleteBulkOffer,
    getAdminCheckerPins,
    addCheckerPin,
    bulkAddCheckerPins,
    deleteCheckerPin,
    getAdminCheckerSales,
  } = await import("./routes/checkers");
  app.get("/api/checkers", getCheckerProducts);
  app.post("/api/checkers/buy", buyChecker);
  app.get("/api/checkers/my/:userId", getMyCheckers);
  // Admin: bulk pricing tiers
  app.get("/api/checkers/admin/bulk-offers", getAdminBulkOffers);
  app.post("/api/checkers/admin/bulk-offers", createBulkOffer);
  app.put("/api/checkers/admin/bulk-offers/:offerId", updateBulkOffer);
  app.delete("/api/checkers/admin/bulk-offers/:offerId", deleteBulkOffer);
  // Guest checkout (public — buyers never need an account)
  app.post("/api/checkers/guest/initialize", initializeGuestCheckerOrder);
  app.post("/api/checkers/guest/verify", verifyGuestCheckerOrder);
  app.get("/api/checkers/guest/status/:reference", getGuestCheckerOrder);
  app.get("/api/checkers/admin/products", getAdminCheckerProducts);
  app.put("/api/checkers/admin/products/:type", updateCheckerProduct);
  app.get("/api/checkers/admin/pins", getAdminCheckerPins);
  app.post("/api/checkers/admin/pins", addCheckerPin);
  app.post("/api/checkers/admin/pins/bulk", bulkAddCheckerPins);
  app.delete("/api/checkers/admin/pins/:id", deleteCheckerPin);
  app.get("/api/checkers/admin/sales", getAdminCheckerSales);

  // JSON 404 + global error handler: keeps the {success:false} contract for
  // unknown routes and uncaught errors (no Express HTML error pages).
  app.use("/api", (_req: express.Request, res: express.Response) => {
    res.status(404).json({ success: false, error: "Endpoint not found" });
  });

  // ── Serve built frontend (production & local preview) ──────────────────────
  // When dist/spa exists, serve it on the same port as the API so the whole
  // app runs from one URL — no Vite dev server needed.
  const spaDir = path.join(__dirname, "../dist/spa");
  try {
    const { existsSync } = await import("fs");
    if (existsSync(spaDir)) {
      app.use(express.static(spaDir, {
        maxAge: "1y",
        immutable: true,
        index: false,
      }));
      app.get("*", (_req, res) => {
        res.setHeader("Cache-Control", "no-cache");
        res.sendFile(path.join(spaDir, "index.html"));
      });
      console.log(`✅ Serving built frontend from dist/spa`);
    }
  } catch { /* dist/spa missing in dev — fine */ }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error("❌ Unhandled API error:", err?.message || err);
    if (res.headersSent) return;
    const status = Number(err?.status) >= 400 && Number(err?.status) < 600 ? err.status : 500;
    res.status(status).json({ success: false, error: "Something went wrong. Please try again." });
  });

  return app;
}
