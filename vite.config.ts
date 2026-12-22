import { defineConfig, Plugin, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
// NOTE: server is lazy-imported inside configureServer so `vite build`
// (e.g. Netlify frontend-only builds with no DATABASE_URL) never loads backend code.
import tailwindcss from "@tailwindcss/vite";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // Load env file based on `mode` in the current working directory.
  const env = loadEnv(mode, process.cwd(), "");
  
  return {
    server: {
      host: "::",
      port: 8080,
      proxy: {
        // When running separate servers, proxy /api to the Express backend.
        // This is ignored when VITE_USE_INTEGRATED_BACKEND=true (Express runs
        // inside Vite via the expressPlugin below).
        ...(env.VITE_USE_INTEGRATED_BACKEND !== "true" ? {
          "/api": {
            target: env.VITE_API_BASE_URL || "http://localhost:3001",
            changeOrigin: true,
            secure: false,
          },
        } : {}),
      },
    },
    build: {
      outDir: "dist/spa",
      chunkSizeWarningLimit: 600,
      rollupOptions: {
        output: {
          manualChunks(id) {
            // React core — cached separately, changes rarely
            if (id.includes("node_modules/react") || id.includes("node_modules/react-dom") || id.includes("node_modules/react-router-dom")) {
              return "vendor";
            }
            // Heavy chart/export libraries — only admin pages need them
            if (id.includes("recharts") || id.includes("d3-") || id.includes("victory")) {
              return "charts";
            }
            if (id.includes("exceljs") || id.includes("pdfkit") || id.includes("file-saver")) {
              return "export";
            }
            // Radix UI components
            if (id.includes("@radix-ui")) {
              return "radix";
            }
          },
        },
      },
    },
    plugins: [tailwindcss(), react(), expressPlugin(env)],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./client"),
        "@shared": path.resolve(__dirname, "./shared"),
      },
    },
  };
});

function expressPlugin(env: Record<string, string>): Plugin {
  return {
    name: "express-plugin",
    apply: "serve", // Only apply during development (serve mode)
    async configureServer(server) {
      // Only use integrated backend if VITE_USE_INTEGRATED_BACKEND is true
      // Otherwise, use separate backend server
      // Never under Vitest: booting the server connects to DATABASE_URL and
      // runs startup migrations, so `npm test` would write to that database.
      const useIntegratedBackend =
        env.VITE_USE_INTEGRATED_BACKEND === "true" && !process.env.VITEST;
      
      if (useIntegratedBackend) {
        const { createServer } = await import("./server");
        const app = await createServer();
        // Add Express app as middleware to Vite dev server
        server.middlewares.use(app);
      }
      // When VITE_USE_INTEGRATED_BACKEND=false, Vite's built-in proxy
      // (configured in server.proxy above) handles /api forwarding.
      // No custom middleware needed.
    },
  };
}
