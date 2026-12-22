# Nest Egg — weekly bonus (design draft)

**Status:** idea / not built · **Drafted:** 2026-12-02 · **Owner:** Gideon

A weekly bonus scheme for Billion Tech Nest. The first pasted mock ("enter a
giveaway code, get an instant-withdrawable balance") was rejected as a generic
code box: nothing brand-specific, and easy to farm. This document records the
replacement concept so it can be picked up later without re-deriving it.

---

## 1. The concept

**Name:** Nest Egg — the Sunday Drop
**Positioning:** *"Every Sunday the Nest tops up. You don't hunt for a code — you
earn one."*

Everyone else runs a lottery. We run a loyalty drop. The bonus is tied to the
weekly rhythm we already have (Sunday pricing), the wallet we already have, and
the agent/sub-agent structure we already have.

## 2. Why this beats a code box

| Generic code box | Nest Egg |
|---|---|
| One shared code, leaks in WhatsApp groups | Personal single-use codes; a public code exists only for small capped drops |
| Random luck | Earned eligibility: one completed order, a referral, or a checker purchase that week |
| No reason to return | Streaks: 4 consecutive weeks raise the tier (1× → 1.25× → 1.5×) |
| "Trust us, you won" | Winners board with masked numbers and real amounts — trust asset in a scam-heavy market |
| Ignores the agent model | Agent boost: an agent's code tops up their active sub-agents, so agents promote it for us |
| Cash leaves immediately | Bonus is spend-first, so most of it returns as data sales |

## 3. User experience

1. **Locked (most of the week).** Dashboard card: sealed envelope,
   "This week's Nest Egg: GHS 500 · unlocks Sunday 00:00", plus a progress line —
   "You've qualified ✅" or "1 more completed order to qualify". This is the
   retention engine: it gives a reason to complete an order this week.
2. **Drop (Sunday, 48-hour window).** Envelope opens with a short reveal
   (amount, tier). Code entry stays as a fallback for people who got it on
   WhatsApp — not the primary path.
3. **Claimed.** Balance card + history, with an expiry countdown:
   "GHS 40 · use by 29 Dec".
4. **Winners board.** "Last Sunday: 37 claimed, GHS 1,240 paid", masked names
   (`Kofi A. · GHS 20`).

## 4. Money model

Two changes from the original mock, both deliberate:

- **Make it spendable.** A GHS 20 bonus redeemed for data costs ~GHS 16 of
  margin. A GHS 20 cash-out costs GHS 20 plus the MoMo/Paystack fee. Spend-first
  is cheaper and is what customers actually want.
- **"Instant" cash-out is a fraud magnet.** A brand-new account claiming and
  withdrawing in the same minute is a farming target.

Rules:

- One balance with two exits: **spend** (default, encouraged) or **withdraw**
  once the account is ≥ 7 days old, has ≥ 1 completed order, and the amount is
  above a small threshold (e.g. GHS 20) that covers fees.
- **Spend bonus first**, then wallet (bonus expires; wallet doesn't).
- **Expiry** after 30 days, visible countdown.
- Ledger: a `bonus` bucket *beside* `wallet_balance`, never mixed into it, with
  entries for claim / spend / withdraw / expire / reversal.
- Claims are transactionally idempotent — unique on `(user_id, campaign_id)` —
  so a double-tap cannot pay twice.
- Withdrawal reuses the existing Paystack payout pipeline. Do not build a second
  money path.

## 5. Admin experience

A **Giveaways** page in the admin:

- Create campaign: name, week, budget cap, tiers, eligibility rule, expiry days.
- Winners: manual allowlist (phone/email) **or** rule-based ("completed ≥ 1
  order this week"), then auto-generate one code per winner.
- **Hard budget cap**, alert at 80 %, one-click kill switch. If a code leaks,
  the cap is what saves us — not the code format.
- Live claims, CSV export, every action in the existing admin audit log.

## 6. Anti-abuse (non-negotiable)

- Codes stored **hashed**, never plaintext (same principle as the KYC
  encryption work).
- One claim per user per campaign, enforced by a DB unique constraint — not a UI
  check.
- Eligibility requires a real completed order; a refunded qualifying order
  **claws the bonus back** (reuse the refund plumbing).
- Rate-limit claim attempts. With an allowlist, brute force is pointless anyway.
- Cap per phone and per Ghana Card where available.
- Budget cap + audit trail so no single admin can mint money silently.

## 7. Compliance caution (Ghana)

If entry requires a purchase **and** winners are drawn at random, the Gaming
Commission can treat it as a lottery. Keep it a **reward for qualifying
behaviour** — everyone who qualifies receives a fixed tier — and get local
advice before running any random draw. For a draw: free-entry route, published
terms, consent for showing winners' names (mask phone numbers).

## 8. MVP scope (~1 week)

1. Campaign + allowlist + code generation + budget cap (admin).
2. `/bonus` page with the four states, spend-first balance, expiry.
3. Claims ledger with idempotency and audit.
4. Withdrawal gate rules on the existing payout pipeline.

**Defer to phase two:** streaks, winners board, agent team boost,
pot-that-grows, reveal animations.

## 9. Ready-to-use copy

> **Nest Egg**
> Every Sunday the Nest tops up. Complete one order this week to unlock yours.
> `Unlocks Sunday 00:00 · GHS 5–50 per member`
>
> **Your balance:** GHS 0.00 — spend it on data, checkers or documents, or cash
> out once you've had an order delivered.

## 10. Open decisions

- [ ] **Model:** A — earned + allowlist (recommended) · B — public weekly code,
      first N claimers · C — hybrid: small public code + bigger personal codes.
- [ ] **Cash-out:** must the bonus be withdrawable at all, or is store credit
      enough? This changes the ledger, the fraud rules and Paystack exposure.
- [ ] Budget size and per-member tiers.
- [ ] Sunday-only window vs 48-hour window.

## 11. What it will touch

- `users` / `wallet_transactions` — bonus bucket and ledger entries.
- `withdrawal_requests` + `server/routes/withdrawals` — cash-out gate.
- `platform_settings` — global on/off and campaign defaults.
- `admin_audit_logs` — campaign creation, code generation, claims review.
- `server/routes/data-orders.ts` — refund clawback hook.
- Admin UI: new Giveaways page; customer UI: `/bonus` + dashboard card.
