# Billion Tech Nest — UI / UX / CX Design Standard

> **Status:** v1 · derived from the certificate-intake rebuild (`/certificates`, `/admin/certificates`)
> **Applies to:** every customer-facing screen, every admin screen, every empty/loading/error state
> **How to use it:** read §2 before you build anything; run §7 (Definition of Done) before you say "done".

This document exists because the certificates work produced a set of judgement calls that turned a
form nobody finished into a flow people complete on a phone. Those calls are worth more than the
code, so they are written down here as rules the whole site follows.

---

## 1. The case study: what the certificates rebuild actually fixed

| # | What we found | The judgement call we made | The rule it became |
|---|---|---|---|
| 1 | A 33-field paper form dumped on one screen; people scrolled past required fields and gave up | Split it into **4–5 short screens**, one decision each, with a progress bar and a "1 of 12 done" counter | **§3.1 Guided steps** — never render a long form as one page |
| 2 | A typo or a closed tab lost everything | **Autosave** every answer on the device (700 ms debounce), restore it with a banner and a "Start over" escape | **§3.2 Nothing is ever lost** |
| 3 | Error messages appeared after submitting, far away from the offending field | Validate **the screen you are on**, show the message under the field, scroll/focus the first problem | **§3.3 Fail where the user is looking** |
| 4 | People retyped the same street address three times | **"My home is at my shop address"** / "Same city & region as my home" copy buttons | **§3.4 Type once** |
| 5 | Ghana Card and phone numbers were free text; the API rejected them later | **Masks while typing** (`GHA-123456789-0`, `055 035 6817`), the right keyboard, a green tick when valid | **§3.5 Forgive the input, not the user** |
| 6 | The admin had to open each application, then decide, then type a reason from scratch | **One button per row** doing the next obvious thing with a **pre-written note**; ready-made templates for the awkward cases | **§3.6 One obvious next action** |
| 7 | Nothing told the applicant what "processing" meant or what to do next | A **status map** in plain language ("Ready for collection — come with your Ghana Card") plus a 4-step timeline | **§3.7 Say it in the customer's words** |
| 8 | The admin could not see which applications were being ignored | Queue sorted **oldest-first** with a red "Waiting 3 days" badge past the SLA | **§3.8 Make waiting visible** |
| 9 | An admin had to copy details by hand into WhatsApp | **Copy summary**, **Call**, **WhatsApp** (prefilled with the reference), all one tap | **§3.9 Meet people where they already are** |
| 10 | Success was a toast that vanished | A **success screen**: big reference number + copy button + "What happens next" + two obvious next steps | **§3.10 Close the loop** |
| 11 | The status list was a dense table that broke on a phone | **Cards on mobile, queue on desktop**, skeleton loading, and an empty state that offers the next action | **§3.11 Mobile is the primary device** |
| 12 | Withdrawals looked "broken" because a stuck `processing` row blocked the agent forever, invisibly | **Self-healing reads** + surface the stuck row to the admin with a "Check with Paystack" button + a maintenance script | **§3.12 No dead ends, ever** |
| 13 | Notifications were stored in a module variable, so every restart wiped them | Move state to the database; if it must survive, it does not live in memory | **§6.1** |
| 14 | `POST /api/notifications` had no auth — anyone could broadcast to every customer | Admin-only by default; unauthenticated writes are bugs, not features | **§6.2** |
| 15 | A failed request was swallowed; the UI just did nothing | Every failure surfaces a human sentence, and the page tells you what to do next | **§3.13 Never fail silently** |

---

## 2. The ten principles

1. **One decision per screen.** A screen asks one question. If a screen has two jobs, it is two screens.
2. **Plain words, no jargon.** "Come to the office with your Ghana Card", not "Ready for collection (KYC verified)".
3. **Nothing is ever lost.** Autosave drafts, keep filters in the URL/state, never wipe a form on a failed submit.
4. **Fail where the user is looking.** Inline, next to the field, in the user's language, and jump to it.
5. **Forgive the input.** Masks, keyboards, smart defaults, copy buttons, and sensible prefill from the account.
6. **One obvious next action.** Every row, card and status has exactly one primary button; everything else is secondary.
7. **Make waiting visible.** Show age/SLA, sort oldest-first, never let work rot silently.
8. **No dead ends.** Every empty state offers the action that fixes it; every stuck record has a recovery path.
9. **Mobile is the primary device.** Assume one thumb, a slow connection and a phone that may ring mid-flow.
10. **Never fail silently.** A failed call always produces a sentence a non-technical person can act on.

---

## 3. The pattern library

Each pattern below is implemented in code — reuse it, don't reinvent it.

### 3.1 Guided steps (long forms)
- Break a form into steps of **2–6 fields**; each step is one question.
- Show: `Step 2 of 5`, a title, a one-sentence subtitle, a progress bar, a `%` and an `x of y done` counter.
- Steps are tappable **backwards** (never forwards past an unvalidated step).
- The last step is always **"Check & send"**: a read-only review with a **Fix** link on every group.
- Reference: `client/components/certificates/CertificateWizard.tsx`; step definitions in
  `client/utils/certificate-forms.ts` (`certificateSteps`).

### 3.2 Nothing is ever lost
- Debounce-save to `localStorage` under a key that names the user and the object:
  `certificate-draft:business:<userId>`.
- On return, restore it and say so: *"We brought back the answers you saved earlier (30 Sep, 09:14)"* — always with **Start over**.
- Clear the draft only after the server confirms success.

### 3.3 Fail where the user is looking
- Validate per step; the message sits **under the field**, in red, with an icon.
- One sentence, imperative and specific: *"Enter a valid 10-digit Ghana phone number"*.
- On "Continue" with problems: toast the count, then **scroll to and focus** the first bad field.
- Never complain about a field the user has not reached yet.

### 3.4 Type once
- Anything that repeats (address, contact) gets a **copy button** that fills only empty targets.
- Prefill from the account (name, phone, email) so the first screen is already partly done.

### 3.5 Forgive the input
- Masks: `formatFieldInput` in `client/utils/certificate-inputs.ts` (`GHA-123456789-0`, `055 035 6817`).
- `inputMode` (`tel` / `email` / `numeric`) and `autoCapitalize` per field.
- Dates use `type="date"`. Region/sex/status use selects with real options — never free text.
- Photos: **"Take photo"** (camera capture) *and* "Choose file"; compress before upload; preview with Replace/Remove.
- Required fields get `*`; optional fields say **"optional"** — never leave the user guessing.

### 3.6 One obvious next action
- **Queues:** one primary button per row that performs the next workflow step, with a pre-written note
  (`primaryActionLabel`, `defaultNoteFor` in `client/utils/certificate-workflow.ts`).
- **Awkward actions** (reject, refund, delete) open a dialog with **reason templates as chips**
  (`CERTIFICATE_NOTE_TEMPLATES`) plus a free-text box.
- "Save & next" walks the whole queue without going back to the list.

### 3.7 Say it in the customer's words
- One status map, two voices: admin wording (`Pending / Processing / Ready / Completed / Needs attention`)
  and customer wording (`Received / Being processed / Ready for collection / Collected / Needs your attention`).
- Every status carries a label, a one-sentence explanation and **what the customer should do next**.
- Never show a raw enum, a database value or a code to a customer.

### 3.8 Make waiting visible
- Sort work **oldest-first** within a status group.
- Past the SLA add a red badge: *"Waiting 3 days"* (`isOverdue`, `ageLabel`, `SLA_DAYS`).

### 3.9 Meet people where they already are
- Phone numbers are actionable: **Call** (`tel:`) and **WhatsApp** (`wa.me`, prefilled with the reference) —
  helpers `telLink`, `whatsappLink`, `applicationMessage`.
- **Copy summary** puts a clean plain-text record on the clipboard for email, WhatsApp or a paper file.
- Normalise Ghana numbers to `233XXXXXXXXX`; never render a broken `wa.me/` link.

### 3.10 Close the loop
- After a successful write, show a **result screen or panel**, not just a toast: the identifier in a large
  monospace block, a copy button, "What happens next", and two buttons (primary next step + "do another").
- Toasts confirm small actions; they are never the only evidence that something important succeeded.

### 3.11 Mobile is the primary device
- Cards on small screens; tables only where columns are genuinely tabular.
- Primary buttons **44 px** (`h-11`), secondary `h-10`; nothing below 40 px on touch surfaces.
- Multi-step flows get a sticky bottom action bar (`sticky bottom-0` + `backdrop-blur`).
- Skeletons match the final layout — never a spinner on a blank page.

### 3.12 No dead ends
- Every empty state: icon + one-line explanation + **the action that resolves it**.
- Every long-running record has a recovery path: a manual "Check now", a retry, or a script
  (e.g. `POST /api/withdrawals/:id/sync` + `npm run reconcile:withdrawals`).
- Reads that can be stale **self-heal on load**.

### 3.13 Never fail silently
- Every `fetch` checks `response.ok` **and** `data.success`; on failure it toasts the server's sentence
  (or a friendly fallback) and leaves the UI usable.
- Never `catch {}` without a user-visible outcome.
- Network failures say what to do: *"Network problem — check your connection and try again."*

---

## 4. Voice and tone

Write like a helpful person at the counter, not like software.

| Do | Don't |
|---|---|
| "Your certificate is ready for collection." | "Status: READY" |
| "Come to the office with your Ghana Card." | "KYC document required" |
| "We could not send your application. Please try again." | "Error 500" / "Something went wrong" |
| "Almost there — please fix 2 items." | "Validation failed" |
| "Nothing waiting — nice work." | "No records found." |
| "Sent to the office ✔" | "Operation successful" |

Rules: sentence case · second person ("you", "your") · short sentences · numbers with `GHS` and two decimals
(`GHS 118.00`) · dates as `30 Sep 2026, 14:05` (`en-GB`) · never blame the user · never expose internals
(table names, ids, stack traces, enum values).

---

## 5. Visual system

**Spacing** — 4 px scale via Tailwind. Page rhythm: `space-y-5` between blocks, `p-4 sm:p-6` inside cards,
`gap-4` inside form grids.

**Radius** — `rounded-xl` for controls, `rounded-2xl` for cards/panels, `rounded-full` for pills and dots.

**Elevation** — flat by default (`border border-neutral-200`), `shadow-sm` on interactive cards,
`shadow-md` on hover, `shadow-lg` only for overlays (dialogs, sticky bars).

**Typography**
| Role | Class |
|---|---|
| Page title | `text-2xl font-bold text-neutral-900` |
| Section title | `text-sm font-semibold text-neutral-900` |
| Body | `text-sm text-neutral-700` |
| Supporting | `text-xs text-neutral-500` |
| Eyebrow / overline | `text-xs font-semibold uppercase tracking-wider text-neutral-400` |
| Money | `font-semibold tabular-nums` |
| Reference / code | `font-mono text-sm` |

**Colour** — brand is the warm yellow (`--color-primary`); use it sparingly for primary actions.
Semantic only: amber = waiting, blue = in progress, violet = ready, green = success/complete,
red = needs attention/error. **Never** use colour as the only signal — always pair with a word or icon.

**Focus & motion** — visible focus ring on every interactive element (`focus-visible:ring-2 ring-offset-2`);
respect `prefers-reduced-motion`; transitions ≤ 200 ms; no infinite spinners outside loading states.

**Tables** — `sm:` and up only, sticky header, `p-2` cells, right-align numbers, and a card fallback on mobile.

---

## 6. Anti-patterns (banned)

These are real defects found in this codebase. Do not reintroduce them.

### 6.1 State that lives in the process
`server/routes/notifications.ts` kept notices in `let notifications = []`, so every restart wiped them.
**Rule:** anything a user creates lives in Postgres. In-memory is allowed only for caches that can be
rebuilt, and caches must expire in seconds — not 10 minutes.

### 6.2 Unauthenticated writes
`POST/PUT/DELETE /api/notifications` had no auth: anyone could broadcast to every customer.
**Rule:** every mutating endpoint verifies the caller (admin or owner) and returns 401/403.

### 6.3 Swallowed errors
```ts
if (response.ok) { /* ... */ }   // ❌ no else, no message
catch (error) { console.error(error); }   // ❌ user sees nothing
```
**Rule:** every branch ends in a `notify.success` or `notify.error` with a human sentence.

### 6.4 Hardcoded API paths
`fetch("/api/withdrawals/…")` breaks the moment the API is not same-origin.
**Rule:** always `getApiUrl(...)`.

### 6.5 `window.confirm` / `window.alert`
Blocks the thread, cannot be styled, is unreadable on mobile and unlocalisable.
**Rule:** use `useConfirm()` (`client/components/app/ConfirmDialog.tsx`) for destructive actions,
toasts for outcomes.

### 6.6 Raw tables as queues
A dense table of 200 rows with no sorting, no SLA and no next action.
**Rule:** §3.6 + §3.8. Cards on mobile, oldest-first, one primary action per row.

### 6.7 Hidden states
A record in `processing` that no screen lists (withdrawals) or a notice that disappears when switched off
(notifications).
**Rule:** every state a record can be in is reachable and visible to whoever must act on it.

### 6.8 Silent truncation / no feedback for long operations
**Rule:** show progress or a busy state, and always allow the user to see what happened afterwards.

---

## 7. Definition of Done — run this before calling a screen "done"

**Functionality**
- [ ] Reads and writes go through `getApiUrl()`; `response.ok` **and** `data.success` are both checked.
- [ ] Every failure path shows a sentence a customer could act on (`notify.error`).
- [ ] Loading, empty, error and populated states all exist and look intentional.
- [ ] No `window.confirm` / `window.alert`; destructive actions use `useConfirm()`.

**Customer experience (CX)**
- [ ] The screen answers: where am I, what is this, what do I do next.
- [ ] Every status is human wording, with what happens next (§3.7).
- [ ] Money uses `formatMoney`; dates use `formatDateTime` / `formatRelative`.
- [ ] Phone numbers are Call/WhatsApp-able; identifiers are copyable.
- [ ] Success leaves evidence (reference/result panel), not just a toast (§3.10).

**User experience (UX)**
- [ ] One primary action per row/panel; the next step is obvious (§3.6).
- [ ] Long forms are stepped, validated per step, and cannot lose data (§3.1–3.3).
- [ ] Inputs are masked/typed correctly; required vs optional is explicit (§3.5).
- [ ] Queues are sorted oldest-first and flag anything past the SLA (§3.8).

**Interface (UI)**
- [ ] Uses `PageHeader` + `PageContainer`; typography follows §5.
- [ ] Works at 360 px wide with one thumb; primary buttons ≥ 44 px.
- [ ] Keyboard focus is visible; `prefers-reduced-motion` respected.
- [ ] No colour-only signals; contrast holds on the light theme.
- [ ] Skeletons match the final layout.

**Evidence**
- [ ] `npx tsc --noEmit`, `npx vitest --run`, `npx vite build` all clean.
- [ ] A render smoke test exists for new screens (`*.render.spec.tsx`).
- [ ] Tested in a browser at 360 px and 1440 px.

---

## 8. Rollout plan

The standard lands in waves so the site improves continuously without a big-bang rewrite.
Each wave must leave the app working, tested and deployed.

| Wave | Scope | Status |
|---|---|---|
| **0** | The standard itself + shared primitives (`client/components/app/*`, `client/lib/format.ts`) | ✅ this change |
| **0** | App shell: `Layout`, `AdminLayout`, `global.css` tokens (focus, motion, scrollbars) | ✅ this change |
| **1** | Money paths customers touch daily: **Dashboard, Wallet, Orders, DataPackages/Packages, BuyRequest** | 🔜 next |
| **2** | Admin work queues: **AdminOrders, AdminOrderProcessing, AdminWithdrawals, AdminManualPayments, AdminUsers** | 🔜 |
| **3** | Admin catalogues & config: **AdminPackages, AdminPromotions, AdminCheckers, AdminAFARegistrations, AdminAgents, AdminSystemConfig, AdminDeveloperAPI, AdminRevenueAnalytics, AdminTransactionHistory, AdminUserLookup, AdminIssues** | 🔜 |
| **4** | Customer self-service: **Profile, Settings, Commissions, AgentPricing, AgentSetup, ReportIssue, CheckOrderStatus, AFAMinutes, AFARegistration, Checkers, APIIntegration** | 🔜 |
| **5** | Public/marketing: **Index, Login, Signup, DeveloperDocs, PrivacyPolicy, TermsOfService, NotFound** | 🔜 |
| **done** | **CertificateApplications, AdminCertificateApplications, AdminNotifications, AdminWithdrawals (queue), PassportApplications, AdminPassportApplications** | ✅ already follow the standard |

Per-page migration recipe (mechanical, ~15–30 min per page):

1. Wrap the content in `<PageContainer>` and replace the local header with `<PageHeader title description actions>`.
2. Replace ad-hoc loading/empty/error blocks with `<DataState>` or `<SkeletonList>`, and empty states with `<EmptyState>`.
3. Replace `toFixed(2)` / `new Date(...).toLocaleString()` with `formatMoney` / `formatDateTime` / `formatRelative`.
4. Replace `window.confirm` with `useConfirm()`; replace silent catches with `notify.success` / `notify.error`.
5. Any queue: add oldest-first sort, an SLA badge, and one primary action per row.
6. Any long form: split into steps, autosave the draft, validate per step.
7. Run §7, then commit as `ui(<area>): apply design standard to <page>`.

---

## 9. Where the pieces live

| Need | Import |
|---|---|
| Formatted money / dates / relative time | `@/lib/format` |
| Page shell, headers, sections | `@/components/app/PageHeader`, `SectionCard` |
| Empty / loading / error states | `@/components/app/DataState`, `EmptyState`, `SkeletonList` |
| Status pills and timelines | `@/components/app/StatusPill`, `@/components/certificates/shared.tsx` |
| Toolbars (search + filters + `/` shortcut) | `@/components/app/Toolbar` |
| Destructive confirmations | `@/components/app/ConfirmDialog` (`useConfirm`) |
| Toasts with standard copy | `@/components/app/notify` |
| Wizard, autosave, review, success | `@/components/certificates/*` |
| Passport wizard, tracking, admin queue | `@/components/passports/*`, `@/pages/PassportApplications`, `@/pages/AdminPassportApplications` |
| Passport form specs + status wording | `@/utils/passport-forms`, `@/utils/passport-workflow` |
| Admin-set document fees (birth/business/passport) | `server/utils/document-fees`, System Config → Pricing tab |
| Ghana input masks | `@/utils/certificate-inputs` |
| Call / WhatsApp / copy helpers | `@/utils/certificate-workflow` |

> When you add a primitive, add it here **and** in §3 so the next person finds it instead of rebuilding it.
