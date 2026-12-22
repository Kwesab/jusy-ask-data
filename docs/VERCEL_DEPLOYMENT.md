# Vercel Frontend Deployment

This project hosts the **React SPA on Vercel** and keeps the **Express API on Render**.
Vercel never runs the backend — `vercel.json` proxies every `/api/*` request to Render.

```
Browser ──► https://billiontechnest.com      (Vercel: static SPA from dist/spa)
                    │
                    └── /api/*  ──rewrite──►  https://data-site-lzls.onrender.com/api/*
```

## Why a proxy rewrite (and not just an API URL)

The client reaches the API two different ways:

| Call style | Count | Resolves to in prod |
|---|---|---|
| `getApiUrl("/...")` / `apiRequest()` | 186 | `/api/...` (relative, see `client/utils/api-config.ts`) |
| raw `fetch("/api/...")` | 8 | `/api/...` (e.g. `errorSafeFetch` in `AdminDashboard.tsx`) |

Because production defaults to a **relative** `/api` base, the API must be reachable on the
frontend's own origin. The `/api/:path*` rewrite in `vercel.json` does that, so **no client
code changes are needed** and the browser never makes a cross-origin request (therefore CORS
is not part of the critical path).

## vercel.json

| Setting | Value | Why |
|---|---|---|
| `buildCommand` | `npm run build:client` | Overrides Vercel's Vite preset, which would run `npm run build` → this also runs `build:server` (Express bundle) that Vercel does not need |
| `outputDirectory` | `dist/spa` | Vite preset defaults to `dist`, but `vite.config.ts` sets `outDir: "dist/spa"` |
| `framework` | `vite` | Enables Vite-aware build defaults |
| `rewrites[0]` | `/api/:path*` → Render `/api/:path*` | API proxy (order matters — must precede the SPA fallback) |
| `rewrites[0].respectOriginCacheControl` | `false` | Disables CDN caching for the API rewrite. Balance/order/wallet responses must never be served stale |
| `rewrites[1]` | `/:path*` → `/index.html` | SPA fallback so deep links work: `/wallet?payment=success`, `/check-order`, `/buy/:username` (used by Paystack redirects and QR links) |
| `headers` | `no-store` on `/api/*`, immutable on `/assets/*` | Second layer of cache safety + long caching for hashed bundles |

> `.vercelignore` excludes `backend/`, `dist/`, `.env*` and the report/doc files so
> the upload only contains what the frontend build needs and never a local `.env`.
>
> **Backend host changes:** the Render service URL appears in exactly three places —
> `vercel.json` (the `/api` rewrite destination and the CSP `connect-src`) and the
> `preconnect` hint in `index.html`. If Render ever renames the service, update those three;
> no application code hardcodes the host (the client always uses a relative `/api`).

## Setup Steps

### 1. Import the project

> **Commit the config first.** `vercel.json` and `.vercelignore` must exist **in the repository**,
> not just on disk — Vercel reads them from the Git commit it builds. Check with
> `git status --short`: if they show as `??` (untracked), the importer has nothing to read and
> falls back to auto-detection (see the pitfall below).

1. Vercel → **Add New… → Project** → import `gideonapppau/data-site`.
2. Framework preset: **Vite** (detected automatically; `vercel.json` overrides build settings anyway).
3. Root directory: **leave blank** (repository root). If the importer prefilled a subdirectory
   (e.g. `client`), **clear it** — see the Root Directory pitfall below.
4. Build & Output Settings (expand the section and turn **Override** on for each): `vercel.json`
   remains the source of truth, but setting these explicitly protects against an importer prefill:

   | Field | Value |
   |---|---|
   | Build Command | `npm run build:client` |
   | Output Directory | `dist/spa` |
   | Install Command | `npm install` |

5. If **Project → Settings → Build & Development Settings** shows a yellow **Production Overrides**
   banner, open it and remove the Output/Root Directory overrides — a stale override pins the
   expected output path and reproduces the same missing-output failure even with the values above.
6. Environment Variables: `VITE_SITE_URL=https://billiontechnest.com` **only** (see `ENV_SETUP.md`).

#### Pitfall: the importer prefills a Root Directory

Vercel resolves `vercel.json` **only inside the configured Root Directory** — "Your app will not be
able to access files outside of that directory". If the field is prefilled with a subdirectory
(e.g. `client`, because the React sources live there), Vercel never sees the repository-root
`vercel.json`, falls back to Project Settings, expects `<root dir>/dist/spa`, and fails with:

```text
Error: No Output Directory named "spa" found after the Build completed. Configure the Output
Directory in your Project Settings. Alternatively, configure vercel.json#outputDirectory.
```

Two details identify this exact failure (both verified against Vercel's builder,
`packages/static-build/src/index.ts`):

- The quoted name is only the **basename** of the expected Output Directory (`dist/spa` → `"spa"`).
  A folder named `spa` is never expected — `path.basename(distDir)` is what gets printed.
- The "Configure the Output Directory in your Project Settings" wording is used **only when the
  builder finds no `vercel.json` containing a `buildCommand` at its working directory**. Our
  committed `vercel.json` does have one, so that message is proof the root config was invisible to
  the build (not a problem with `vercel.json` itself).

The build can still succeed in this state, which is what makes the failure look contradictory:

- The build command executes with the Root Directory as its CWD, and **npm walks up** to the nearest
  `package.json` — the one at the repository root. So Vite actually runs at `/vercel/path0` and the
  log shows a healthy `dist/spa/index.html 3.73 kB`.
- The builder then validates `<Root Directory>/outputDirectory` (e.g. `/vercel/path0/client/dist/spa`),
  which never exists. **A green build immediately followed by this error is the signature of a wrong
  Root Directory** — the source of the mismatch is the directory Vercel *validates*, not the build.

The dangerous side effect: if `vercel.json` is not read, the `/api` proxy rewrite and the SPA
fallback are not applied either, so a "successful" deploy still 404s on `/api/*` and deep links.

**Fix:** Root Directory can only be changed in the dashboard (**Project → Settings → Build and
Deployment → Root Directory** — it cannot be set from `vercel.json`), so set it back to blank /
repository root, clear any *Production Overrides*, save, then **Redeploy** the failed deployment
(Vercel re-applies project settings on retry). Verify afterwards that `/api/ping` returns JSON and a
freshly pasted `/check-order` deep link renders the SPA — both come from `vercel.json` and neither
works while it is unread.

#### Pitfall: the importer offers a multi-service “Services” setup

Vercel's importer scans for runnable services. `backend/package.json` makes it count `backend/` as a
**second (Node) service at `/api`**, so the import screen can insist on a multi-service
`vercel.json` and generate one whose `services` block plus
`{ "type": "service", "service": "backend", "path": … }` rewrites route `/api` to a Vercel-hosted
Express app. **Reject that template** — it deploys the backend on Vercel instead of leaving it on Render.

Frontend-only is achieved by:

- **Application Preset → Vite** (not “Services”), **Root Directory** = `./`.
- Confirming the build/output preview lists **only the frontend** (root `.`, Vite). If a `backend`
  Web Service is still listed, do not deploy — use the fallback below.
- Letting the committed `vercel.json` (which has **no** `services` key) define the single app.

> ⚠️ **Never delete or move `backend/` to silence the detector.** It is not dead code: Render's
> Start Command is `cd backend && npm start`, and `backend/server.ts` is the launcher that imports
> `createServer` from `../server/index.ts` (see `backend/RENDER_DEPLOY.md`). Removing it breaks the
> live API.

**Fallback — if the project is already locked into Services mode**, replace `vercel.json` with a
`services` block that declares **only** the frontend (`services.<name>` requires `root` and accepts
`framework`/`buildCommand`/`outputDirectory`; a rewrite `destination` may be a plain string or a
`{ "type": "service", … }` object — here it stays a string pointing at Render):

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "services": {
    "frontend": {
      "root": ".",
      "framework": "vite",
      "buildCommand": "npm run build:client",
      "outputDirectory": "dist/spa"
    }
  },
  "rewrites": [
    {
      "source": "/api/:path*",
      "destination": "https://data-site-lzls.onrender.com/api/:path*",
      "respectOriginCacheControl": false
    },
    { "source": "/:path*", "destination": "/index.html" }
  ]
}
```

Revert to the plain single-app config (see `## vercel.json`) once the project is out of Services mode.

### 2. Environment variables

Project → **Settings → Environment Variables** (set for **Production**, and Preview if wanted):

| Name | Value | Notes |
|---|---|---|
| `VITE_SITE_URL` | `https://billiontechnest.com` | SEO canonical/OG URLs + absolute links (`client/seo/site.ts`). Same value Netlify used |
| `VITE_API_BASE_URL` | *(leave unset)* | Unset → prod default `/api` → hits the rewrite proxy. Recommended |
| `VITE_USE_INTEGRATED_BACKEND` | *(leave unset)* | Must NOT be `true` on Vercel; it is a dev-only switch |
| `VITE_BACKEND_URL` | *(leave unset)* | Legacy alias of `VITE_API_BASE_URL` (`client/utils/api-config.ts`). Only set it if you set the other |
| `VITE_PENDING_REQUESTS_POLL_INTERVAL_MS` | *(optional)* | Dashboard poll interval in ms (`client/pages/Dashboard.tsx`). Unset → `30000` (30s) |

That is the **entire** frontend surface: `git grep "import.meta.env" client/ index.html` returns only these five
plus Vite's built-in `DEV`. Anything else named `VITE_*` is dead config, and **any secret must never take a
`VITE_` prefix** — every `VITE_*` value is inlined into the public JS bundle at build time.

Payments need **no** frontend key: `BuyRequest.tsx` / `Wallet.tsx` call the backend
(`/customer-requests/paystack/initialize`, `/paystack/initialize/:userId`) and redirect to the returned
`authorization_url`. `PAYSTACK_PUBLIC_KEY`/`PAYSTACK_SECRET_KEY` stay on Render.

> Alternative (direct cross-origin calls): set `VITE_API_BASE_URL=https://data-site-lzls.onrender.com`.
> Requests then bypass the rewrite and go straight to Render, so Render's `FRONTEND_URL`/
> `ALLOWED_ORIGINS` **must** include the Vercel domain. The proxy approach avoids this coupling.

`VITE_*` values are inlined at **build time** — changing them requires a redeploy, not a restart.

### 3. Backend (Render) settings

Only needed for the cross-origin alternative, but harmless and useful to set:

```
FRONTEND_URL=https://billiontechnest.com,https://www.billiontechnest.com,https://<project>.vercel.app
ALLOWED_ORIGINS=<same list>
```

Server-side CORS is configured in `server/index.ts` from `FRONTEND_URL` (comma-separated).
Paystack **webhooks** are delivered directly to Render (configured in the Paystack dashboard),
so they are unaffected by frontend hosting.

### 4. Domain cutover (Namecheap → Vercel)

`billiontechnest.com` is registered at **Namecheap** and uses **Namecheap BasicDNS**, so the DNS
zone stays at Namecheap and only two records change. There is no need to delegate nameservers to
Vercel (`ns1/ns2.vercel-dns.com`) — that would mean recreating MX/TXT in Vercel DNS and loses the
ability to switch back by editing a single record at the registrar.

> **Do not touch DNS until the Vercel deployment is green.** (Historical note: at cutover time
> Netlify was still serving production — that site has since been deleted, so the only fallback
> today is Vercel's previous deployment.) Pointing DNS at a failing (or `404: NOT_FOUND`) Vercel
> deployment takes the site down. Prove the whole checklist on `https://<project>.vercel.app` first.

1. **Add the domains in Vercel** — Project → **Settings → Domains** → **Add Domain**, entering
   `billiontechnest.com` (Vercel offers to add `www` too) **before** any DNS change: this is what
   puts Vercel in a state of expecting those hostnames.
2. **Copy the records from the domain card** — each domain row lists the record it verifies.
   Vercel checks for the *exact* value it expects, so copy from the card rather than from any guide:

   | Type | Host | Value | Notes |
   |---|---|---|---|
   | `A` | `@` (apex) | `76.76.21.21` on most projects; newer projects get a pooled anycast IP such as `216.198.79.1` | The card is the source of truth |
   | `CNAME` | `www` | unique per-project hostname, e.g. `d1d4fc829fe7bc7c.vercel-dns-017.com` (older projects: `cname.vercel-dns.com`) | An apex domain can never use a CNAME |

3. **Edit the records at Namecheap** — Domain List → `billiontechnest.com` → **Advanced DNS**:
   - **Delete the Netlify records**: `A @ → 75.2.60.5`, any `ALIAS`/`ANAME @ →
     apex-loadbalancer.netlify.com`, and `CNAME www → <site>.netlify.app`.
   - **Delete Namecheap's own defaults** that would win instead of the new records: `CNAME www →
     parkingpage.namecheap.com` and any **`URL Redirect @`** row (the "Redirect Domain" feature).
     A URL Redirect on `@` overrides the A record and silently serves a Namecheap page.
   - **Add** `A @ → <card value>` and `CNAME www → <card value>` (TTL **Automatic** ≈ 5 min).
   - **Leave MX/TXT/_dmarc/CAA alone** — those carry `support@billiontechnest.com` mail and any
     verification records; deleting them breaks email, not the website.
   - **No `AAAA` on the apex**: Vercel doesn't use IPv6 for custom domains on third-party DNS, and a
     stray AAAA splits traffic between hosts and can stall SSL provisioning.
4. **Wait for verification** — the domain row moves from *Invalid Configuration* to **Valid
   Configuration** and the certificate to **Issued** (usually minutes). Confirm with
   `nslookup billiontechnest.com` and `nslookup www.billiontechnest.com`.
5. **Choose the primary domain** — keep `billiontechnest.com` primary with `www` redirecting to it,
   matching the canonical tags (`VITE_SITE_URL` → `client/seo/site.ts`) and `public/_redirects`.
   Reversing this means also changing `VITE_SITE_URL` and the Render CORS list. **The primary domain
   is whichever domain has no redirect** — see *Setting the primary domain* below for the clicks.
6. **After cutover** — update Render `FRONTEND_URL` / `ALLOWED_ORIGINS` to include the custom domain
   (§3) and redeploy the frontend so build-time absolute URLs match. Rollback is now **Vercel-side
   only** — Deployments → *Promote to Production* on a previous build: the Netlify fallback is gone,
   because the Netlify site was deleted on 2026-09-24 and its config removed from the repo. Never
   point DNS back there — see **Custom domain TLS** for why it recreates the certificate error.
7. **Optional — avoid any SSL gap**: Vercel → domain page → *Pre-generate SSL Certificates*, add the
   offered `TXT _acme-challenge` record at Namecheap (DNS still on Netlify), verify, then do step 3.
8. **Optional — redirect the raw Vercel host to the apex**. Add to `vercel.json`, replacing `your-project.vercel.app` with the real
   project hostname:

```json
{
  "redirects": [
    {
      "source": "/:path*",
      "has": [{ "type": "host", "value": "your-project.vercel.app" }],
      "destination": "https://billiontechnest.com/:path*",
      "permanent": true
    }
  ]
}
```

The Netlify site was deleted on 2026-09-24, so the live rollback path is Vercel's previous
deployment (see **Rollback**).

#### Setting the primary domain (apex vs `www`)

The **primary domain is whichever domain has no redirect** — there is no separate "set as primary"
switch. Vercel's default is `www`-primary (apex **308** → `www`); this project wants the opposite,
because the prerendered HTML, `VITE_SITE_URL`, `public/sitemap.xml` and `public/_redirects` all name
the apex as canonical. On a `www`-primary setup the pages served on `www` advertise
`https://billiontechnest.com` in `<link rel="canonical">` and `og:url` — the URL and its own canonical
tag contradict each other.

1. Project → **Settings → Domains**.
2. On the **`billiontechnest.com`** row → **Edit** → set the **Redirect to** dropdown to
   **No Redirect** → Save. (Left alone, it keeps 308-ing to `www` — which is exactly what it does
   today.)
3. On the **`www.billiontechnest.com`** row → **Edit** → **Redirect to** = `billiontechnest.com`,
   status **308 Permanent Redirect** → Save. Vercel sometimes applies this by itself once the other
   domain stops redirecting, so check the row afterwards.
4. Verify from a terminal (this bypasses your browser cache, so it shows the *server* truth):

```bash
curl -sS -o /dev/null -D - --max-redirs 0 https://billiontechnest.com/     | head -3  # expect 200 OK
curl -sS -o /dev/null -D - --max-redirs 0 https://www.billiontechnest.com/ | head -3  # expect 308 → apex
curl -sS https://billiontechnest.com/ | grep -o 'rel="canonical" href="[^"]*"'        # expect apex
```

> **⚠️ Do the apex first.** Setting `www` → apex while the apex still 308s to `www` is an endless
> cycle, not a chain: `apex → www → apex → …` and every visitor gets `ERR_TOO_MANY_REDIRECTS`.
>
> **⚠️ Expect a short, harmless flare-up afterwards.** The apex→`www` redirect has been live as a
> **308 (permanent)**, so browsers that already cached it replay it locally: `apex → (cached) www → 308
> → apex → (cached) www …` until that cache entry expires, which looks like the same
> `ERR_TOO_MANY_REDIRECTS` for some returning visitors. A hard reload / clearing site data fixes it
> per-device. Do **not** flip back in a panic — confirm with the `curl` commands above (browser cache
> can't lie to them) and let the cache age out.

Both hosts hold valid certificates throughout (`billiontechnest.com` **and** `www.billiontechnest.com`
are already *Issued*), so nothing goes insecure during the switch. Last step: make sure **both** hosts
are in the Render `FRONTEND_URL` / `ALLOWED_ORIGINS` list (§3) — that allow-list is an exact match, so a
host that is missing simply gets no CORS headers.

## Post-Deploy Checklist

- [ ] `https://<project>.vercel.app/` loads the SPA
- [ ] `GET /api/ping` (proxied) returns JSON, not the SPA HTML
- [ ] Deep link works when pasted fresh: `/check-order` and `/wallet?payment=success`
- [ ] Login works (auth token round-trip through the proxy)
- [ ] Wallet balance renders (proves the `Authorization` header survives the proxy)
- [ ] A test Paystack payment returns and the callback page resolves
- [ ] Admin dashboard loads orders (the 8 raw `/api/...` calls work)
- [ ] Paystack webhook still hits Render (`/api/paystack/webhook` logs on Render)
- [ ] Paystack dashboard webhook URL points at the authoritative service (`https://data-site-lzls.onrender.com/api/paystack/webhook`). Webhooks go **straight to Render** and never through Vercel, so this must be correct independently of the frontend migration
- [ ] Canonical/OG tags show `https://billiontechnest.com`
- [ ] **Domain row shows _Valid Configuration_** and the certificate **_Issued_** for both the apex and `www`
- [ ] `https://billiontechnest.com` serves the Vercel deployment with **No Redirect** (apex is the primary domain); `https://www.billiontechnest.com` 308s to it
- [ ] `https://billiontechnest.com/api/ping` returns JSON (the rewrite works on the custom domain too, not just on `*.vercel.app`)
- [ ] `nslookup billiontechnest.com` shows the domain card's A value, with **no AAAA** on the apex
- [ ] `support@billiontechnest.com` still receives mail (MX/TXT survived the cutover)
- [ ] From a phone **on mobile data**, `https://billiontechnest.com` and `https://www.billiontechnest.com` both open with no TLS warning (see **Custom domain TLS**)

## Troubleshooting

| Symptom | Cause / Fix |
|---|---|
| API calls return **HTML** instead of JSON | The `/api` rewrite is missing/misordered — it must come **before** the SPA fallback in `rewrites` |
| `/api/*` returns 404 from Vercel | Rewrite not deployed: confirm the latest commit included `vercel.json`, then redeploy |
| Build fails on `build:server` / native modules | Dashboard Build Command was set to `npm run build`; it must be `npm run build:client` |
| Blank page, `dist` not found | Output directory must be `dist/spa` (not `dist`) |
| `No Output Directory named "spa" found after the Build completed` | The quoted name is the **basename** of the expected output dir (`dist/spa` → `spa`). If the message continues "Configure the Output Directory in your Project Settings", the builder never saw the root `vercel.json` → Root Directory is not blank, or the built commit predates the `vercel.json` commit. Clear Root Directory + Production Overrides and redeploy |
| Build passes but `/api/*` and deep links 404 | `vercel.json` was not read — the `/api` rewrite and the SPA fallback live only there, never in the SPA bundle. Same causes as the row above |
| `VITE_*` change had no effect | Env vars are build-time inlined — redeploy |
| First request takes ~50 s | Render free-tier cold start; the Vercel proxy waits it out. A paid Render instance or a keep-alive ping removes it |
| Stale wallet/order data | Verify `respectOriginCacheControl: false` is still on the `/api` rewrite |
| CORS error (only with absolute `VITE_API_BASE_URL`) | Add the Vercel domain to Render's `FRONTEND_URL` |
| Import screen demands a multi-service `vercel.json` | `backend/package.json` was detected as a second service. Set Application Preset to **Vite**, keep Root Directory `./`, and make sure a non-`services` `vercel.json` is **committed** (untracked files are invisible to the importer) |
| `/api` served by a Vercel function instead of Render | The Services template added a `backend` service. Restore the committed single-app `vercel.json` (or the frontend-only fallback in §1) and redeploy |
| Render API goes down after a “clean-up” commit | `backend/` was deleted or renamed — Render runs `cd backend && npm start`. Restore the directory |
| Custom domain stuck on **Invalid Configuration** | The A/CNAME value differs from the domain card, or a competing record survives (Netlify `A @ 75.2.60.5`, Namecheap `URL Redirect @`, `CNAME www → parkingpage.namecheap.com`). Vercel verifies an exact match |
| Apex shows a Namecheap parking/"domain registered" page | A `URL Redirect @` (or parking CNAME) record overrides the A record — delete it in Advanced DNS |
| Certificate never issues / "domain not verified" | Stray `AAAA` on the apex, or traffic proxied (e.g. Cloudflare orange cloud) instead of reaching Vercel directly |
| `404: NOT_FOUND` on the custom domain while `*.vercel.app` works | The domain is attached to a different Vercel project, or that project has no production deployment yet |
| Still sees the old (Netlify) site after the change | Old TTL cache on your resolver/ISP, or Vercel's domain is aliased to an older deployment. Check from a phone on mobile data, then re-check the domain's deployment assignment |
| Login spins for ~1 min (then fails) on the first visit of the day | Not a code bug: Render free-tier cold start (~30–60 s) plus the serverless Postgres wake-up. Warm round-trips measure ~1 s — see **Keeping the API awake** below |
| Blank white page instead of the login form | Same cold start. `MaintenanceGuard` used to render `null` until `/api/system/status` answered (no timeout at all). It now shows a spinner and fails open after 6 s |
| **`NET::ERR_CERT_COMMON_NAME_INVALID`** / “Your connection is not private” on a phone, while the site loads elsewhere | The device is still reaching the **old Netlify** deployment, whose certificate only covers `*.netlify.app`. See **Custom domain TLS** below |
| `https://billiontechnest.com` 308-redirects to `www`, but the canonical tags say apex | Vercel Domains has `www` marked primary. Make the **apex** primary so the URL actually served matches `sitemap.xml`, the `<link rel="canonical">` and `VITE_SITE_URL` (§4 step 5) |
| Cross-origin call to the API missing `Access-Control-Allow-Origin` (e.g. after setting `VITE_API_BASE_URL` to the Render URL) | Render's `FRONTEND_URL`/`ALLOWED_ORIGINS` list only one of the two hosts, matched exactly. See **CORS** below — the apex is currently the only allowed origin |
| Maintenance mode is ON and the admin cannot get back in | Fixed in the guard: `MaintenanceGuard` no longer hides `/login` and now accepts an admin session from the stored `user` blob **or** a live admin JWT. Sign in at `/login` → **Admin → System Config** → toggle maintenance off. See **Maintenance mode** below |

## Custom domain TLS: “Your connection is not private”

Symptom: a phone (often on mobile data, sometimes only on one Wi-Fi network) shows
**`NET::ERR_CERT_COMMON_NAME_INVALID`** / “Your connection is not private” for
`billiontechnest.com`, while the same URL loads fine on a laptop or from another network.

### What it means

The certificate delivered to that device does not name the host that was requested. The
certificate is chosen by whichever server the device actually reaches, so a name mismatch means
the device is **not** talking to Vercel:

| The device resolves `billiontechnest.com` to | Certificate it receives | Result |
|---|---|---|
| Vercel — `A @ 216.198.79.1`, `CNAME www → <id>.vercel-dns-017.com` | `CN=billiontechnest.com` / `CN=www.billiontechnest.com` (Let's Encrypt, **Issued**) | ✅ works |
| The old **Netlify** edge — `75.2.60.5`, `63.176.8.218`, `apex-loadbalancer.netlify.com`, or any cached Netlify address | `CN=*.netlify.app, O="Netlify, Inc"` (DigiCert) — Netlify has no certificate for the custom domain | ❌ `ERR_CERT_COMMON_NAME_INVALID` |

That is why it is intermittent: it depends on which resolver the device is using at that moment
(Wi-Fi vs mobile data, carrier DNS cache vs public resolver) and how long the old answer is
cached.

**Deleting the Netlify site does not clear this symptom.** Netlify's shared anycast edge still
answers TLS on its own IPs and still presents its wildcard `*.netlify.app` certificate for any SNI
it does not recognise — confirmed here against both `75.2.60.5` and `63.176.8.218` *after*
`billiontechnest.netlify.app` was deleted. Deleting the site is still correct hygiene (nothing can
render there any more), but the error only disappears once the *cached DNS answer on the failing
device/resolver* expires. Verified 2026-09-24: the apex resolves to `216.198.79.1` from
Namecheap's authoritative `dns1/dns2.registrar-servers.com` **and** from `8.8.8.8` **and**
`1.1.1.1`, with **no AAAA** and no Netlify record anywhere. So when the error still appears, the
stale answer is local to that device or its resolver — not to DNS.

### Confirming it (from any machine, bypasses the browser)

```powershell
# 1. Which server is the name pointing at right now?
Resolve-DnsName billiontechnest.com -Type A
nslookup www.billiontechnest.com

# 2. Which certificate does that server present? (connect to an IP, send SNI, read the cert)
$tcp = New-Object System.Net.Sockets.TcpClient('75.2.60.5', 443)          # Netlify's old IP
$ssl = New-Object System.Net.Security.SslStream($tcp.GetStream(), $false, ({ $true }))
$ssl.AuthenticateAsClient('billiontechnest.com')
(New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($ssl.RemoteCertificate)).Subject
```

`CN=*.netlify.app` ⇒ that address is still Netlify (stale cache on the device/resolver, or a
record that was never removed). `CN=billiontechnest.com` ⇒ Vercel, the healthy case.

Resolver/TTL sanity check (all three should agree before you blame DNS):

```powershell
# Authoritative answer, straight from the registrar's nameservers
Resolve-DnsName billiontechnest.com -Type A -Server dns1.registrar-servers.com -DnsOnly

# What Google / Cloudflare hold right now — includes the seconds of TTL left
curl.exe -s "https://dns.google/resolve?name=billiontechnest.com&type=A"
curl.exe -s -H "accept: application/dns-json" "https://cloudflare-dns.com/dns-query?name=billiontechnest.com&type=A"
```

The apex TTL is 30 minutes (`"TTL":1799`), so a stale answer on a carrier resolver or on a phone
must expire within roughly half an hour of the last request that fetched it. If a device still
fails *days* later, on more than one network, the cause is on the device: a “private DNS”/
DoH-filtering app (AdGuard, a free VPN), a pinned/hosts-level entry, or the network's transparent
proxy — not this deployment.

### Fixing it

1. **Namecheap → Advanced DNS** must hold exactly the values from the Vercel domain card:
   `A @ → 216.198.79.1` (or whatever the card shows) and
   `CNAME www → <id>.vercel-dns-017.com`. Delete every Netlify-era leftover
   (`A @ → 75.2.60.5`, `ALIAS/ANAME @ → apex-loadbalancer.netlify.com`,
   `CNAME www → <site>.netlify.app`), Namecheap's `CNAME www → parkingpage.namecheap.com`,
   and any `URL Redirect @`. Keep no `AAAA` on the apex.
2. **Detach the domain from Netlify** (Netlify → the site → *Domain management* → remove
   `billiontechnest.com` and `www`, or delete the now-unused site). ⚠️ This is required cleanup,
   but on its own it does **not** stop the error: Netlify's shared edge keeps serving
   `*.netlify.app` from the same IPs, so a device that still holds the old DNS answer keeps
   failing until its cache expires. Do not treat “Netlify site deleted” as “issue closed” —
   re-test on the affected device, and if it still fails, inspect the answer *that device* gets
   (step 3) instead of the answer DNS gives.
3. **Clear the stale answer on the affected phones** — the caches in play are separate, so work
   through them in this order (the first two are the ones that actually hold a DNS answer):
   - **Toggle the network** — turn on Airplane mode for ~10 s, or switch between Wi-Fi and mobile
     data. Android drops its system resolver cache (`netd`) on every network change, so this is the
     single fastest fix. A reboot does the same thing.
   - **Force-stop Chrome** (Settings → Apps → Chrome → *Force stop*) before reopening. Chrome keeps
     its own DNS cache per process, and it survives “Clear browsing data”.
   - Android → Settings → Network & internet → **Private DNS** → `dns.google` (or `1.1.1.1`) so the
     phone stops using a carrier resolver that still holds the old record. Keep it on while testing.
   - Chrome → ⋮ → *History* → **Clear browsing data** → “Cached images and files”. This does **not**
     clear a DNS cache (nor does Incognito — it shares the same one), but it clears the stored
     document and the dismissed certificate interstitial.
   - Test mobile data and Wi-Fi separately — whichever still fails is the leg with the stale answer.
     Router/ISP caches can hold an A record for hours, and some carriers run transparent proxies.
4. **Never “fix” this by pointing DNS back at Netlify.** The frontend rollback path is Vercel's
   *Promote to Production*, not DNS (§ Rollback).

> On a captive/limited-data connection (MTN “free browsing” sessions, hotspot portals, corporate
> proxies) the certificate can also belong to the portal rather than either host. Load any other
> HTTPS site: if that warns too, the problem is the network, not this deployment.

## Keeping the API awake (why login sometimes takes ~1 minute)

`POST /api/auth/login` is served by the Render API, reached through the `/api` rewrite. On
Render's **free** plan the instance sleeps after ~15 minutes without traffic and the next request
must boot it (~30–60 s, see `backend/RENDER_DEPLOY.md`); the serverless Postgres behind it can
wake up in the same window. A warm login round-trip measures about **1 s**, so the delay is
entirely the wake-up.

Options, best first:

1. **Paid Render instance** (Starter) — no spin-down, and the delay disappears for every user.
2. **External keep-alive** — schedule a request to
   `https://data-site-lzls.onrender.com/api/ping` every **5–10 minutes** (cron-job.org,
   UptimeRobot, a GitHub Actions schedule, …). `/api/ping` is exempt from the maintenance gate
   and touches no database, so it is free and side-effect-free. Keep the interval below 15
   minutes or the instance sleeps again anyway.
3. **Faster boot (optional)** — Render starts the API with `cd backend && npm start`, i.e.
   `tsx server.ts`, which compiles TypeScript on every boot. Prebuilding once
   (`npm run build` → `dist/server/node-build.mjs`) and starting that file with `node` removes
   seconds from every cold start.
4. **Fail fast on a stalled database (optional tuning)** — `server/database.ts` uses
   `connectionTimeoutMillis: 60000`, so a sleep-walking Postgres can hold a request for a full
   minute before it errors. Lowering it (e.g. to 15 s) converts that into a quick, retryable
   error. The value is global to the pool, so change it deliberately.

The SPA now degrades gracefully on top of whichever option you pick:

- `MaintenanceGuard` shows a spinner and **fails open after 6 s** (`FIRST_CHECK_TIMEOUT_MS`,
  `client/components/MaintenanceGuard.tsx`) — a sleeping API can no longer leave a blank page,
  because the first `/api/system/status` call is aborted instead of gating the app forever.
- Login has a **75 s** budget (`LOGIN_TIMEOUT_MS`, `client/pages/Login.tsx`) with the button switching
  to “Waking up server…” after 4 s. If it still times out, the message says the server was waking
  up; the timed-out request already started the boot, so tapping **Sign In** again is fast.
- Every page load, focus, and the 15 s poll in `MaintenanceGuard` re-issues a cached status call,
  which doubles as the keep-alive probe while the site is open.

## CORS: which origins the API trusts

The SPA calls `/api` **relatively** (`VITE_API_BASE_URL` unset), so requests are same-origin through
the Vercel rewrite and CORS never applies. CORS only matters for the documented alternative —
pointing the SPA straight at Render — and for any other browser client.

The allow-list is `FRONTEND_URL` (comma-separated) plus `ALLOWED_ORIGINS`, matched **exactly**
(`server/index.ts` uses the `cors` package; the prefix matching that used to live in
`backend/server.ts` was replaced with exact matching, which also closed an origin-spoofing hole —
`https://billiontechnest.com.evil.example` used to be reflected back with
`Access-Control-Allow-Credentials: true`).

Probe what the live service actually allows:

```powershell
foreach ($o in @('https://billiontechnest.com','https://www.billiontechnest.com','https://billiontechnest.com.evil.example')) {
  Write-Output "== $o"
  curl.exe -sS -D - -o NUL "https://www.billiontechnest.com/api/ping" -H "Origin: $o" |
    Select-String -Pattern 'HTTP/|access-control-allow-origin'
}
```

Observed 2026-09-24: only the **apex** is allowed — `www` returns no `Access-Control-Allow-Origin`
(and the spoofed origin is correctly refused). That is harmless while the SPA uses the same-origin
rewrite, but it would break the “direct to Render” option from `www`. Set both hosts on Render:

```
FRONTEND_URL=https://billiontechnest.com,https://www.billiontechnest.com
ALLOWED_ORIGINS=https://billiontechnest.com,https://www.billiontechnest.com
```

and remove the retired `https://billiontechnest.netlify.app` entry. Render must be redeployed for
the `backend/server.ts` change to take effect.

## Maintenance mode (and why it can never lock the admins out)

Turning on maintenance writes `platform_settings.maintenance_mode`, after which
`maintenanceGate` (`server/services/maintenance.ts`) answers **503** with
`code: "MAINTENANCE_MODE"` for every `/api/*` request that is not explicitly allowed
through. So that the site is always reopenable, there are escape hatches at three
levels, and they have to stay in sync:

| Layer | Rule |
|---|---|
| Server — allow-list (`MAINTENANCE_ALLOW_PREFIXES`) | `/api/ping`, `/api/system/status`, everything under `/api/admin/` (each route self-authenticates), and `/api/auth/{login,verify,refresh,logout}` always pass |
| Server — JWT | Any request whose token carries `role: "admin"` bypasses the gate. Tokens are signed with `JWT_SECRET`, which is the same secret the gate verifies with |
| Client — `MaintenanceGuard` | `isAdminSession()` renders the app for an admin (stored `user` blob **or** a live admin JWT, see `client/utils/admin-session.ts`), and `/login` is exempt from the guard |

Why the `/login` exemption matters: `fetchWithSilentTokenRefresh` deletes
`token`/`user`/`refreshToken` when a 401 cannot be renewed, and a new device / cleared
browser has no `user` blob at all. Because the guard sits *around* `<Routes>`, those
admins previously saw only the maintenance screen — including the login form they
needed to sign back in, which made maintenance impossible to switch off from the UI.
The API was never the blocker: `POST /api/admin/maintenance-mode` self-authenticates
and was allow-listed all along.

To end maintenance: sign in at `/login` as an admin → **Admin → System Config →
Maintenance Mode** → toggle off (or
`POST /api/admin/maintenance-mode` with `{ "enabled": false, "reason": "…" }`, minimum
10-character reason). The session rules have unit tests in
`client/utils/admin-session.spec.ts`.

## Rollback

Deployments are immutable — Vercel → **Deployments → … → Promote to Production** on a previous
build. No backend change is required to roll back the frontend. There is no **DNS** rollback path any
more: the Netlify site was deleted on 2026-09-24, and re-pointing DNS at Netlify's edge would bring
the `ERR_CERT_COMMON_NAME_INVALID` failures straight back, since that edge only holds a
`*.netlify.app` certificate. Roll back to an older **Vercel** build instead; if the break is in the
API, roll back the Render deploy.

## Host config files: which one governs what

| File | Host | Purpose |
|---|---|---|
| `vercel.json` | Vercel | Build command, output dir, `/api` proxy, SPA fallback, cache + security headers (incl. report-only CSP) |
| `.vercelignore` | Vercel | Keeps `backend/`, `dist/`, `.env` and docs out of the deployment |
| `backend/package.json` | Render | `npm start` → `tsx server.ts`, which runs the Express app in `server/` |

Netlify and Apache config (`netlify.toml`, `netlify/`, `public/_redirects`, `public/.htaccess`)
were removed after Netlify was decommissioned — `vercel.json` is the single source of truth for routing.
