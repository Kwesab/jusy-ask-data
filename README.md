# Billion Tech Nest

Data bundles, AFA registration, result checkers and document services (certificates, passports)
for customers, agents and sub-agents in Ghana. Live at <https://billiontechnest.com>.

## Stack

- **Frontend** — React 18 + React Router SPA, Vite, TailwindCSS 4, Radix UI (`client/`)
- **API** — Express + PostgreSQL (Neon) (`server/`), types shared via `shared/`
- **Payments** — Paystack (card/MoMo checkout, webhooks, transfers for agent payouts)
- **Hosting** — Vercel (frontend) + Render (API). See [docs/VERCEL_DEPLOYMENT.md](docs/VERCEL_DEPLOYMENT.md).

## Getting started

```bash
npm install
cp .env.example .env   # fill in values — see docs/ENV_SETUP.md
npm run dev            # http://localhost:8080
```

Use a **Neon branch, not the production database**, for `DATABASE_URL` in local development —
the server runs schema migrations on startup.

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server (with the API mounted when `VITE_USE_INTEGRATED_BACKEND=true`) |
| `npm test` | Vitest suite (no database needed) |
| `npm run typecheck` | TypeScript check |
| `npm run build` | Client + server production build |
| `npm run create-admin` | Create an admin user |
| `npm run reconcile:withdrawals` | Settle withdrawals stuck in processing against Paystack |

## Layout

```
client/    React app — pages/, components/ (ui/ = Radix primitives, app/ = design-system kit)
server/    Express API — routes/, services/ (Paystack, data providers), utils/, database.ts
shared/    Types and constants used by both sides
backend/   Render entrypoint (runs server/ with tsx)
docs/      Setup, deployment, payments and business-logic docs
```

## Docs

- Setup: [ENV_SETUP](docs/ENV_SETUP.md), [LOCAL_DEV_SETUP](docs/LOCAL_DEV_SETUP.md)
- Deploy: [VERCEL_DEPLOYMENT](docs/VERCEL_DEPLOYMENT.md), [backend/RENDER_DEPLOY](backend/RENDER_DEPLOY.md)
- Payments: [PAYSTACK_SETUP](docs/PAYSTACK_SETUP.md), [PAYSTACK_TRANSFER_SETUP](docs/PAYSTACK_TRANSFER_SETUP.md), [WEBHOOK_SETUP](docs/WEBHOOK_SETUP.md)
- Business logic: [WALLET_SYSTEM](docs/WALLET_SYSTEM.md), [COMMISSION_LOGIC](docs/COMMISSION_LOGIC.md), [SUB_AGENT_PRICING_ENFORCEMENT](docs/SUB_AGENT_PRICING_ENFORCEMENT.md), [QR_DATA_PURCHASE_FLOW](docs/QR_DATA_PURCHASE_FLOW.md)
- UI: [DESIGN_STANDARD](docs/DESIGN_STANDARD.md)
