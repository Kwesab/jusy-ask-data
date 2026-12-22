# Deploying Backend to Render

## Render Configuration

### Build Settings (IMPORTANT: Use Project Root)

**Root Directory:** (leave empty - project root) ⚠️ **REQUIRED**

1. **Root Directory:** (leave empty or `/` - project root)
2. **Build Command:** `npm install && cd backend && npm install`
3. **Start Command:** `cd backend && npm start`
4. **Node Version:** 22.x (or latest LTS)

**Why install in both places?**
- **Project root `npm install`**: Installs dependencies for `server/` directory (express, cors, pg, etc.)
- **Backend `npm install`**: Installs backend-specific dependencies (tsx, etc.)
- When `server/index.ts` imports `express`, it looks in project root `node_modules`
- When `backend/server.ts` runs, it uses `tsx` from `backend/node_modules`
- Both are needed for the imports to resolve correctly

**Why Project Root?**
- The backend imports from `../server` and `../shared`
- These parent directories must be accessible
- Using `backend` as root will cause "Cannot find module" errors

**Note:** The backend uses `tsx` to run TypeScript directly - **no compilation needed**. The build command just installs dependencies. TypeScript errors during build are ignored since we're not compiling.

### Environment Variables

Add these in Render dashboard under "Environment":

```
DATABASE_URL=postgresql://user:password@host:port/database
PORT=10000
NODE_ENV=production
FRONTEND_URL=https://your-frontend-domain.com
ALLOWED_ORIGINS=https://your-frontend-domain.com,https://www.your-frontend-domain.com
PAYSTACK_SECRET_KEY=sk_live_your_live_secret_key
PAYSTACK_PUBLIC_KEY=pk_live_your_live_public_key
JWT_SECRET=your-production-jwt-secret-min-32-characters
```

**Important Notes:**
- Render sets `PORT` automatically, but you can override it
- `FRONTEND_URL` must match your frontend domain exactly
- `ALLOWED_ORIGINS` is optional but recommended for multiple domains

## Troubleshooting

### Build Fails

If build fails, check:
1. Root directory is set correctly (project root recommended)
2. Build command includes `npm install`
3. All dependencies are in `package.json`
4. If using `backend` as root, ensure parent directories are accessible

### Module Not Found Errors

If you get "Cannot find module" errors:
1. Make sure root directory is set to project root (not `backend`)
2. The backend imports from `../server` and `../shared` which need to be accessible
3. If using `backend` as root, you may need to adjust the import paths

### Alternative: Set Root Directory to Project Root

If you continue having issues with `backend` as root directory:

1. **Root Directory:** (leave empty or set to project root)
2. **Build Command:** `cd backend && npm install`
3. **Start Command:** `cd backend && npm start`

This ensures the parent directories (`server`, `shared`) are accessible.
