# Environment Variables Setup

This document explains how to configure environment variables for both frontend and backend.

## Quick Reference

### Frontend Environment Variables (`.env` in project root)

```env
# Backend API URL
# Development: http://localhost:3001
# Production: https://your-backend-domain.com
VITE_API_BASE_URL=http://localhost:3001
```

### Backend Environment Variables (`backend/.env`)

```env
# Database
DATABASE_URL=postgresql://user:password@host:port/database

# Server
PORT=3001
NODE_ENV=development

# Frontend URL (for CORS)
# Development: http://localhost:8080
# Production: https://your-frontend-domain.com
FRONTEND_URL=http://localhost:8080

# Additional allowed origins (comma-separated, optional)
# ALLOWED_ORIGINS=https://yoursite.com,https://www.yoursite.com

# Paystack
PAYSTACK_SECRET_KEY=sk_test_your_secret_key
PAYSTACK_PUBLIC_KEY=pk_test_your_public_key

# JWT
JWT_SECRET=your-super-secret-jwt-key
```

## Production Setup

### Frontend Production (.env or platform environment variables)

```env
VITE_API_BASE_URL=https://data-site-lzls.onrender.com
```

**For Vercel:**
1. Go to Project settings → Environment variables (Production)
2. Add: `VITE_SITE_URL` = `https://billiontechnest.com` (SEO canonical/OG tags)
3. Leave `VITE_API_BASE_URL` **unset** (recommended). Production then falls back to the
   relative `/api`, which the `/api` rewrite in the committed `vercel.json` proxies to
   Render — same-origin, so no CORS is involved.
   - `VITE_API_BASE_URL=http://localhost:3001` never works in production.
   - `VITE_API_BASE_URL=https://data-site-lzls.onrender.com` switches to cross-origin
     calls and then requires your Vercel domain in Render's `FRONTEND_URL`.
4. Paste-ready frontend values: **`vercel-frontend.env.example`**. Never paste backend
   secrets (DATABASE_URL, JWT_SECRET, PAYSTACK_*) into Vercel — the importer pre-fills
   those names from `.env.example` because they appear there; delete them.
5. Redeploy after changing any `VITE_*` value — they are inlined at build time.

### Backend Production (backend/.env or platform environment variables)

```env
DATABASE_URL=postgresql://user:password@prod-host:5432/prod_db
PORT=3001
NODE_ENV=production
FRONTEND_URL=https://yoursite.com
ALLOWED_ORIGINS=https://yoursite.com,https://www.yoursite.com
PAYSTACK_SECRET_KEY=sk_live_your_live_secret_key
PAYSTACK_PUBLIC_KEY=pk_live_your_live_public_key
JWT_SECRET=your-production-jwt-secret-min-32-characters
```

**For Railway/Render/DigitalOcean:**
- Add all variables in your platform's environment variables dashboard
- Make sure `FRONTEND_URL` matches your frontend domain exactly

## Environment Variable Reference

| Variable | Location | Required | Description | Example |
|----------|----------|----------|-------------|---------|
| `VITE_SITE_URL` | Frontend | No (recommended) | Public site origin for canonical/OG tags | `https://billiontechnest.com` |
| `VITE_API_BASE_URL` | Frontend | No | Backend API URL. Leave **unset** for the same-origin `/api` proxy (recommended on Vercel) | *(unset)* or `https://data-site-lzls.onrender.com` |
| `FRONTEND_URL` | Backend | Yes | Frontend URL for CORS | `https://yoursite.com` |
| `ALLOWED_ORIGINS` | Backend | No | Additional CORS origins | `https://yoursite.com,https://admin.yoursite.com` |
| `DATABASE_URL` | Backend | Yes | PostgreSQL connection string | `postgresql://user:pass@host:5432/db` |
| `PORT` | Backend | No | Backend server port (default: 3001) | `3001` |
| `NODE_ENV` | Backend | No | Environment (development/production) | `production` |
| `PAYSTACK_SECRET_KEY` | Backend | Yes | Paystack secret key | `sk_live_...` |
| `PAYSTACK_PUBLIC_KEY` | Backend | Yes | Paystack public key | `pk_live_...` |
| `JWT_SECRET` | Backend | Yes | JWT signing secret | `your-secret-key` |

## Setup Instructions

### 1. Frontend Setup

Create `.env` file in project root:
```bash
# In project root
echo "VITE_API_BASE_URL=http://localhost:3001" > .env
```

For production, update to your backend URL:
```bash
VITE_API_BASE_URL=https://api.yoursite.com
```

### 2. Backend Setup

Create `backend/.env` file:
```bash
cd backend
cat > .env << EOF
DATABASE_URL=postgresql://user:password@host:port/database
PORT=3001
NODE_ENV=development
FRONTEND_URL=http://localhost:8080
PAYSTACK_SECRET_KEY=sk_test_your_secret_key
PAYSTACK_PUBLIC_KEY=pk_test_your_public_key
JWT_SECRET=your-super-secret-jwt-key
EOF
```

For production, update `FRONTEND_URL` to your frontend domain:
```env
FRONTEND_URL=https://yoursite.com
```

## Verification

### Check Frontend Configuration

The frontend will log the API base URL in development:
```
🔗 API Base URL: http://localhost:3001
```

### Check Backend Configuration

The backend will log configuration on startup:
```
📋 Configuration:
   Backend Port: 3001
   Frontend URL: http://localhost:8080
✅ CORS enabled for: http://localhost:8080
```

## Troubleshooting

### CORS Errors
- Ensure `FRONTEND_URL` in backend matches your frontend domain exactly
- Check `ALLOWED_ORIGINS` includes all necessary domains
- Verify no trailing slashes in URLs

### API Connection Errors
- Verify `VITE_API_BASE_URL` is set correctly
- Check backend is running and accessible
- Ensure backend CORS allows your frontend origin

### Environment Variables Not Loading
- Make sure `.env` files are in the correct locations
- Restart dev servers after changing `.env` files
- For production, verify variables are set in platform dashboard
