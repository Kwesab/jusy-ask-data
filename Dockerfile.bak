# The API server (Express), for Corsa Cloud. The website itself stays on
# Vercel, which forwards /api to this container.
#
# Starts the same way Render did: `tsx backend/server.ts`, which loads
# server/index.ts. Settings come from the container's environment
# (tenants/apps/<slug>.env on the Corsa server), never from a file in here.
FROM node:24-slim

WORKDIR /app

# Install dependencies first so code changes don't redo them.
COPY package.json package-lock.json ./
RUN npm ci --include=dev --no-audit --no-fund
COPY backend/package.json backend/package-lock.json ./backend/
RUN cd backend && npm ci --include=dev --no-audit --no-fund

# The API needs server/, shared/ and backend/ (client/ is built by Vercel).
COPY server ./server
COPY shared ./shared
COPY backend ./backend
COPY tsconfig.json ./

ENV NODE_ENV=production \
    PORT=3000

# Caddy on the Corsa server sends traffic to port 3000.
EXPOSE 3000

# Health check used by Docker: the API's own ping.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/ping').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

WORKDIR /app/backend
CMD ["npx", "tsx", "server.ts"]
