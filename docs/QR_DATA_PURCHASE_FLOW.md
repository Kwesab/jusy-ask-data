# QR Data Purchase Flow (Paystack)

## Overview

When a public guest uses an agent's QR code link to buy data and pays via Paystack, the flow ensures:
1. **Platform-funded**: Customer pays Paystack → platform pays for data from main API (no agent wallet deduction)
2. Order is created and data is delivered
3. Commission is credited to the agent (or split between sub-agent and referrer agent)

**Key benefit:** Guests can always buy regardless of agent's wallet balance. The platform bears the cost; the agent earns commission.

## The Problem (Now Fixed)

Previously, verification **only** happened when the customer returned to the callback URL (`/buy/:username?payment=success&reference=xxx`). If the customer:
- Closed the browser/tab after paying
- Had a network drop before redirect
- Navigated away before redirect completed
- Never loaded the callback page

Then **the API was never called** to deduct the agent's balance. Paystack had the money, but the order was never processed.

## The Solution

**Paystack webhook** now processes `charge.success` for QR data purchases. When Paystack sends the webhook (server-to-server), we process the payment **even if the user never returns** to the callback URL.

## Flow Diagram

```
1. Guest visits /buy/:username (BuyRequest page)
   └─> Loads agent info and packages

2. Guest selects package, enters phone, clicks "Pay via Paystack"
   └─> POST /api/customer-requests/paystack/initialize
       - Creates customer_request (status: pending)
       - Returns Paystack authorization_url
   └─> Frontend redirects to Paystack payment page

3. Guest pays on Paystack
   └─> Paystack deducts money from customer

4a. Paystack redirects user to callback URL
    /buy/:username?payment=success&reference=CUST_REQ_xxx&packageId=yyy&phone=zzz
    └─> Frontend calls POST /api/customer-requests/paystack/verify { reference }
        └─> processCustomerRequestPayment(reference)
            - Platform pays for data (main API)
            - Creates order
            - Delivers data
            - Credits agent commission

4b. Paystack webhook (SIMULTANEOUS - server-to-server)
    POST /api/paystack/webhook
    event: charge.success, reference: CUST_REQ_xxx
    └─> If reference starts with CUST_REQ_:
        └─> processCustomerRequestPayment(reference)
            - Same logic as 4a (idempotent - skips if already processed)
```

## Key Points

1. **Dual processing**: Both the redirect callback (4a) and webhook (4b) can fire. The `processCustomerRequestPayment` function is **idempotent** - it checks if the order already exists before processing, so double-processing is avoided.

2. **Webhook is critical**: If the user never returns (4a fails), the webhook (4b) ensures the order is still processed.

3. **Paystack webhook URL** must be configured in the Paystack dashboard:
   - Production: `https://your-domain.com/api/paystack/webhook`
   - Paystack sends `charge.success` events to this URL when payment completes

## API Endpoints

| Endpoint | Purpose |
|----------|---------|
| `POST /api/customer-requests/paystack/initialize` | Create Paystack transaction, store pending customer_request |
| `POST /api/customer-requests/paystack/verify` | Verify payment and process (called by frontend redirect callback) |
| `POST /api/paystack/webhook` | Receive Paystack events; processes CUST_REQ_ charge.success |

## Reference Format

QR data purchases use reference format: `CUST_REQ_{agentId}_{timestamp}_{random}`

This allows the webhook to identify and route customer request payments vs wallet top-ups.
