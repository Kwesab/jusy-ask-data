# Airtime (DataSika / Techlink GH)

Recipients top up MTN, Telecel or AirtelTigo from their wallet at
`/airtime`. Orders live in `airtime_orders` and never touch `orders`, so data
bundle profit and agent commissions stay clean.

The admin chooses the provider on **Admin → Airtime**. The choice is saved in
`platform_settings.airtime_provider` and copied onto each new order, so
switching never moves an order that is already open.

## Provider setup

- **DataSika**: key `DATASIKA_API_KEY` on Render, or save it on **Admin →
  Developer API → DataSika (airtime)**. It is encrypted at rest and never
  returned to a browser.
- **Techlink GH**: key `TECHLINK_API_KEY` on Render, or save it on **Admin →
  Developer API → Techlink GH (airtime)**. It is sent as the `x-api-key`
  header and never returned to a browser.
- Each key needs its provider wallet funded. That float pays the telco;
  customer wallets pay us.
- DataSika's `GET /api-catalog` supplies the min/max per network. Techlink
  does not publish a catalog, so the page uses the same conservative fallback
  rules and Techlink re-checks the amount on its side.
- A timeout or 5xx is **ambiguous** for both providers. DataSika is retried
  with the same `Idempotency-Key`; Techlink has no documented idempotency key,
  so an ambiguous Techlink order is flagged for review instead of retried.

## Money and profit

- DataSika charges **face value**: GHS 20 of airtime costs the DataSika wallet
  exactly GHS 20.
- Techlink charges **face value plus its service fee** to the Techlink wallet.
  Set that fee from Techlink's current schedule with `TECHLINK_FEE_PERCENT`
  and `TECHLINK_FEE_FLAT`.
- The customer pays face value plus our fee (`AIRTIME_FEE_PERCENT`,
  `AIRTIME_FEE_FLAT`). The fee is stored separately on each order.
- Profit per delivered top-up = **our fee − the provider's fee**. The admin
  dashboard shows fees, provider fees and profit separately. Face value is
  money passing through, not revenue.
- Provider fees in the admin summary are an estimate: the configured
  `TECHLINK_FEE_*` rate applied to delivered face value. If Techlink changes
  its schedule, update the rate so the estimate stays honest.
- To guarantee a margin, set the customer fee so it covers the provider fee
  plus the target margin. For example, if Techlink charges 1% + GHS 0.10 and
  you want about 1% net, set `AIRTIME_FEE_PERCENT=2` and `AIRTIME_FEE_FLAT=0.10`.
- Airtime pays **no agent commission**.

## Flow and failure handling

### Paying from the wallet

1. Validate the number/network and amount against the catalog.
2. Debit the wallet and insert the order in one transaction, recording the
   provider that will take it.
3. Call the provider:
   - DataSika `POST /api-buy-airtime` with a unique `Idempotency-Key`.
   - Techlink `POST /airtime` with `{ network, phone, amount }`.
4. DataSika `delivered` → mark delivered. `202/processing` → poll
   `/api-order-status`. A clear rejection → refund the customer exactly once.
   Techlink `201 Created` only means **accepted**: poll `GET /orders/{id}` and
   mark delivered only when the status says so. A clear rejection → refund.
5. A timeout, dropped connection or 5xx is **ambiguous**:
   - DataSika: the order stays open and the poller re-sends the **same key**,
     which DataSika replays instead of charging twice.
   - Techlink: the order is flagged `needs_review` and **not retried**, because
     Techlink has no documented idempotency key and a retry could send a second
     top-up. An admin checks the Techlink dashboard before refunding.
   Neither provider is ever auto-refunded from an unknown outcome.

### Card checkout

Airtime is **wallet-only**. `POST /api/airtime/paystack/initialize` returns
`403 WALLET_ONLY`; a card is never used to buy airtime. The Paystack verify
route and the historical card-order fields remain so old orders can still be
read and reconciled, but no new card airtime order can be created.

The background poller runs every 60s (`AIRTIME_STATUS_POLL=off` to disable).
It asks the provider recorded on each order for its status. After 8 unconfirmed
sends or 30 minutes it flags the order `needs_review` instead of retrying
forever. An admin checks that provider's dashboard, then uses **Refund** on
`/admin/airtime` only if the airtime was not delivered.

## Endpoints

| Method | Path | Who |
| --- | --- | --- |
| GET | `/api/airtime/catalog` | signed-in user |
| POST | `/api/airtime/purchase` | signed-in user (wallet) |
| POST | `/api/airtime/paystack/initialize` | signed-in user (disabled, wallet-only) |
| POST | `/api/airtime/paystack/verify` | owner or admin (legacy card orders) |
| GET | `/api/airtime/orders` | signed-in user (own) |
| GET | `/api/airtime/orders/:id` | owner or admin |
| GET | `/api/airtime/admin/orders` | admin |
| GET | `/api/airtime/admin/provider` | admin |
| POST | `/api/airtime/admin/provider` | admin |
| POST | `/api/airtime/admin/orders/:id/refund` | admin |

Purchases are limited to 6/minute per user and 40/minute globally, below both
providers' buy limits.
