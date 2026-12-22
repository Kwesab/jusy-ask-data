# Commission Logic - Who Gets What

## Overview

Commissions are credited to agents and sub-agents based on the sale type. All commission credits go to `users.commission_balance` and are tracked in `wallet_transactions`.

## Sale Scenarios & Commission Flow

### 1. Agent QR Sale (Paystack) – Platform-funded

**Flow:** Guest uses agent's QR link → pays guest_price via Paystack → **platform** pays for data (main API) → agent gets commission

| Who | Gets | Amount |
|-----|------|--------|
| Agent (link owner) | Commission | guest_price - base_price |
| Referrer agent | — | N/A |

**When:** `processCustomerRequestPayment` – No agent wallet deduction; platform fulfills.

---

### 2. Sub-agent QR Sale (Paystack) – Platform-funded

**Flow:** Guest uses sub-agent's QR link → pays via Paystack → **platform** pays for data → commission split

| Who | Gets | Amount |
|-----|------|--------|
| Sub-agent (link owner) | Commission | guest_price - referrer's sub_agent_price |
| Referrer agent | Commission | referrer's sub_agent_price - base_price |

**When:** Same as above – Platform-funded, no agent wallet deduction.

---

### 2b. Agent/Sub-agent QR Sale (Cash)

**Flow:** Guest pays cash to agent → agent approves → agent's wallet debited (base_price or sub_agent_price) → data delivered when admin completes

**When:** `approveCustomerRequest` + `processCommissionForCompletedOrder` – Cash flow still deducts from agent.

---

### 3. Sub-agent Direct Purchase (In-app)

**Flow:** Sub-agent buys for themselves in-app → pays referrer's sub_agent_price

| Who | Gets | Amount |
|-----|------|--------|
| Sub-agent | — | N/A (they're the buyer) |
| Referrer agent | Commission | sub_agent_price - base_price |

**When:** `processCommissionForCompletedOrder` (after data purchase completes)

---

### 4. Agent Direct Purchase (In-app)

**Flow:** Agent buys for themselves in-app → pays base_price only

| Who | Gets | Amount |
|-----|------|--------|
| Agent | — | No commission (they're buying at cost) |

---

### 5. Customer with Referrer (In-app) **[FIXED]**

**Flow:** Customer (referred by agent) buys in-app → pays platform guest_price

| Who | Gets | Amount |
|-----|------|--------|
| Referrer agent | Commission | platform_guest_price - base_price |

**When:** `processCommissionForCompletedOrder` - now correctly credits when buyer.role === 'customer' and buyer.referrer_id exists (referrer must be role='agent')

**Note:** This was previously broken - commission was calculated but never credited. Now fixed.

---

### 6. Customer without Referrer (In-app)

**Flow:** Regular customer buys in-app → pays platform guest_price

| Who | Gets | Amount |
|-----|------|--------|
| — | — | No commission |

---

## Double-Credit Prevention

`processCommissionForCompletedOrder` checks for existing commission credits (wallet_transactions with `description ILIKE '%commission%'` and order_id) before processing. This prevents:
- Paystack webhook + redirect callback both firing
- Admin completing same order twice

## Commission Crediting Locations

1. **customer-requests.ts** `processCustomerRequestPayment` – Paystack QR sales (and webhook)
2. **data-orders.ts** `processCommissionForCompletedOrder` – Cash QR sales, in-app purchases, admin completion
