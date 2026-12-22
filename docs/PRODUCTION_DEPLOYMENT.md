# JEHUCAL E-Business Centre — Production Deployment Guide

## Architecture

```
Browser → Vercel (frontend, CDN)
              ↓ /api/* proxy
        Render (Express API + built frontend)
              ↓
        Neon PostgreSQL (managed database)
```

For the simplest setup, **serve everything from Render** (the backend serves `dist/spa` on the same port). No Vercel needed unless you want a global CDN.

---

## Option A — Single server on Render (recommended for launch)

1. Push source code to your GitHub repository (JEHUCAL-owned organization)

2. Create a new **Web Service** on [render.com](https://render.com):
   - **Build command:** `npm install && npm run build:client`
   - **Start command:** `npm run dev:backend`
   - **Node version:** `24` (set in Environment → `NODE_VERSION=24`)
   - **Plan:** Starter ($7/month) — prevents cold starts

3. Add these **Environment Variables** on Render:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | Your Neon connection string |
   | `JWT_SECRET` | Random 32+ char string |
   | `JWT_REFRESH_SECRET` | Different random 32+ char string |
   | `NODE_ENV` | `production` |
   | `FRONTEND_URL` | `https://your-render-url.onrender.com` |
   | `PAYSTACK_SECRET_KEY` | `sk_live_...` |
   | `PAYSTACK_PUBLIC_KEY` | `pk_live_...` |
   | `PORT` | `3001` |

4. After first deploy, run the pre-launch check:
   ```bash
   npm run prelaunch
   ```

5. Create the first admin account:
   ```bash
   # In Render Shell (Dashboard → your service → Shell)
   npm run create-admin -- 0241234567 YourStrongPassword
   ```

---

## Option B — Vercel (frontend) + Render (API)

Use this when you want Vercel's global CDN for the frontend.

### Frontend on Vercel

1. Import your GitHub repo into Vercel
2. Set **Build Command:** `npm run build:client`
3. Set **Output Directory:** `dist/spa`
4. Add environment variable: `VITE_SITE_URL=https://jehucal.com`
5. Update `vercel.json` → change the `/api/:path*` destination to your Render API URL

### Backend on Render

Same as Option A but set:
- `FRONTEND_URL=https://jehucal.com` (your Vercel domain)

---

## Custom domain

1. Buy `jehucal.com` from your domain registrar
2. In Vercel (or Render): Settings → Domains → Add `jehucal.com`
3. Add the DNS records your host provides
4. Update `FRONTEND_URL` on Render to `https://jehucal.com`
5. Update `vercel.json` to use your Render API URL

---

## Pre-launch checklist

Run this before opening to agents:

```bash
npm run prelaunch
```

Manually verify:
- [ ] Admin account created and can log in
- [ ] At least one data package added in Admin → Packages
- [ ] Paystack live keys configured and webhook URL set in Paystack dashboard
   - Webhook URL: `https://your-domain.com/api/paystack/webhook`
- [ ] MoMo receiving numbers set in Admin → System Config
- [ ] SMS provider configured and test SMS sent
- [ ] AFA Portal key configured (if using AFA registration)
- [ ] DataBossHub or AFA Portal key set for data orders
- [ ] At least one test order placed and confirmed
- [ ] Neon backup window confirmed at console.neon.tech
- [ ] GitHub repository is in JEHUCAL organization (owner controls it)
- [ ] Render service is in JEHUCAL account (owner controls it)

---

## Neon database backups

Neon provides continuous backups on all paid plans.

1. Go to [console.neon.tech](https://console.neon.tech)
2. Select your project → **Branches** → `production`
3. Confirm **Point-in-time restore** is available
4. Download a manual export monthly:
   - Neon Console → Tables → Export → Full database dump

---

## Rotating secrets

If a secret is ever exposed:

```bash
# 1. Generate new secrets
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# 2. Update on Render: Environment → JWT_SECRET / PAYSTACK_SECRET_KEY / etc.

# 3. All existing JWT tokens are immediately invalidated — agents must log in again
```

---

## Monitoring

- Render provides automatic restarts on crash
- The API exposes `GET /api/ping` for uptime monitoring
- Set up UptimeRobot (free) pointing to `https://your-domain.com/api/ping`
- Owner Dashboard → Financial reconciliation runs detect wallet discrepancies

---

## Developer API for external clients

External developers can register at `/developer` and get API keys from Admin → Developer API.

API base URL: `https://your-domain.com/api/v1`

Required header: `X-API-Key: your_key`
