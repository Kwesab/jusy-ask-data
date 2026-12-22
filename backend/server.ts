import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables from backend directory or project root
const envPaths = [
  path.resolve(__dirname, ".env"),           // backend/.env
  path.resolve(__dirname, "../.env"),        // project root .env
  path.resolve(process.cwd(), ".env"),        // current working directory .env
  ".env",                                      // relative .env
];

let envLoaded = false;
let loadedPath = "";

for (const envPath of envPaths) {
  try {
    // override:false — Render secrets (process env) always win over files.
    const result = dotenv.config({ path: envPath, override: false });
    if (!result.error && result.parsed && Object.keys(result.parsed).length > 0) {
      console.log(`✅ Loaded .env from: ${envPath}`);
      console.log(`   Found ${Object.keys(result.parsed).length} environment variables`);
      envLoaded = true;
      loadedPath = envPath;
      break;
    }
  } catch (err) {
    // Continue to next path
  }
}

if (!envLoaded) {
  // Try default location as last resort
  const defaultResult = dotenv.config();
  if (defaultResult.parsed && Object.keys(defaultResult.parsed).length > 0) {
    console.log(`✅ Loaded .env from default location`);
    envLoaded = true;
  } else {
    console.warn(`⚠️  No .env file found. Tried:`);
    envPaths.forEach(p => console.warn(`   - ${p}`));
    console.warn(`   Please create a .env file with DATABASE_URL or DB_* variables`);
  }
}

// Check if DATABASE_URL is set
if (!process.env.DATABASE_URL && !process.env.NEON_DATABASE_URL) {
  console.warn(`⚠️  DATABASE_URL not found. Will try individual DB_* variables.`);
}

function buildAllowedOrigins({
  frontendUrl,
  allowedOriginsEnv,
  nodeEnv,
}: {
  frontendUrl: string;
  allowedOriginsEnv?: string;
  nodeEnv?: string;
}): Set<string> {
  const origins = new Set<string>();
  const addOrigins = (value?: string) => {
    value?.split(",").forEach((origin) => {
      const normalized = origin.trim().replace(/\/$/, "");
      if (normalized) origins.add(normalized);
    });
  };

  addOrigins(frontendUrl);
  addOrigins(allowedOriginsEnv);

  if (nodeEnv !== "production") {
    addOrigins("http://localhost:8080");
    addOrigins("http://localhost:3000");
  }

  return origins;
}

function isOriginAllowed(origin: string | undefined, allowedOrigins: Set<string>): boolean {
  return !!origin && allowedOrigins.has(origin.replace(/\/$/, ""));
}

async function startBackendServer() {
  // Load the shared server entry point at runtime so TypeScript does not treat
  // the sibling directory as part of the backend project's rootDir.
  const serverModulePath = path.resolve(__dirname, "../server/index.js");
  const { createServer } = await import(serverModulePath);
  const app = await createServer();
  const port = process.env.PORT || 3001;
  
  // Get frontend URL from environment variable
  // In production, set FRONTEND_URL to your frontend domain (e.g., "https://your-frontend.com")
  // In development, defaults to localhost:8080
  const frontendUrl = process.env.FRONTEND_URL || "http://localhost:8080";
  
  console.log(`📋 Configuration:`);
  console.log(`   Backend Port: ${port}`);
  console.log(`   Frontend URL: ${frontendUrl}`);

  // Enhanced CORS configuration for separate frontend
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    
    // Allow-list built from FRONTEND_URL (comma-separated) + ALLOWED_ORIGINS.
    // Origins are compared in full — see server/utils/origin-allowlist.ts for why a prefix
    // match is unsafe.
    const allowedOrigins = buildAllowedOrigins({
      frontendUrl,
      allowedOriginsEnv: process.env.ALLOWED_ORIGINS,
      nodeEnv: process.env.NODE_ENV,
    });

    if (isOriginAllowed(origin, allowedOrigins)) {
      res.setHeader("Access-Control-Allow-Origin", origin as string);
    }

    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, PATCH, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, x-api-key");
    res.setHeader("Access-Control-Allow-Credentials", "true");

    if (req.method === "OPTIONS") {
      return res.status(200).end();
    }

    next();
  });

  const server = app.listen(port, "::", () => {
    console.log(`🚀 Backend API server running on port ${port} (IPv4 + IPv6)`);
    console.log(`🔧 API Base URL: http://localhost:${port}/api`);
    console.log(`🌐 Frontend URL: ${frontendUrl}`);
    console.log(`✅ CORS enabled for: ${frontendUrl}`);
  });

  // Keep proxied connections warm across the load balancer's idle window,
  // and bound the worst case well above the slowest provider retry chain.
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  server.requestTimeout = 120000;

  // Graceful shutdown
  process.on("SIGTERM", () => {
    console.log("🛑 Received SIGTERM, shutting down gracefully");
    process.exit(0);
  });

  process.on("SIGINT", () => {
    console.log("🛑 Received SIGINT, shutting down gracefully");
    process.exit(0);
  });
}

startBackendServer().catch((error) => {
  console.error("❌ Failed to start backend server:", error);
  process.exit(1);
});
