# Paystack Webhook Setup Guide

## Webhook Endpoint

**URL:** `POST /api/paystack/webhook`

## Configure in Paystack Dashboard

1. Log in to your [Paystack Dashboard](https://dashboard.paystack.com)
2. Go to **Settings** → **API Keys & Webhooks**
3. Click **Add Webhook URL**
4. Enter your webhook URL:
   - **Development:** `http://your-domain.com/api/paystack/webhook`
   - **Production:** `https://your-domain.com/api/paystack/webhook`
5. Select the events to listen for:
   - ✅ `charge.success` (for wallet top-ups and QR data purchases)
   - ✅ `transfer.success` (for withdrawal completions)
   - ✅ `transfer.failed` (for withdrawal failures - triggers automatic refund)

## Security: Webhook Signature Verification

The webhook handler verifies Paystack signatures using HMAC SHA512:

- **Production:** Signature verification is **enabled** (required)
- **Development:** Signature verification is **logged but not enforced** (for easier testing)

The signature is verified using your `PAYSTACK_SECRET_KEY` from environment variables.

## Events Handled

### 1. `charge.success`
- **Wallet Top-ups:** Credits user wallet when payment is successful
- **QR Data Purchases:** Processes customer request payments (CUST_REQ_xxx references)

### 2. `transfer.success`
- **Withdrawal Completion:** Updates withdrawal status to `completed`
- Finds withdrawal by `transfer_reference` stored in `withdrawal_requests` table

### 3. `transfer.failed`
- **Automatic Refund:** Refunds amount back to agent's `commission_balance`
- Updates withdrawal status to `failed`
- Creates audit transaction in `wallet_transactions`

## Testing Webhooks

### Using Paystack Test Mode

1. Use Paystack's webhook testing tool in the dashboard
2. Or use `ngrok` to expose your local server:
   ```bash
   ngrok http 8080
   ```
3. Use the ngrok URL in Paystack webhook settings

### Manual Testing

You can test webhook events using Paystack's API or webhook testing tools.

## Monitoring

Check server logs for webhook activity:
- ✅ `Paystack webhook: Signature verified` - Successful signature check
- ✅ `Paystack transfer.success: withdrawal #X completed` - Transfer completed
- ✅ `Paystack transfer.failed: withdrawal #X refunded` - Transfer failed, refunded
- ❌ `Paystack webhook: Invalid signature` - Security issue (check secret key)

## Troubleshooting

### Webhook Not Receiving Events

1. **Check Paystack Dashboard:** Verify webhook URL is correct and active
2. **Check Server Logs:** Look for incoming webhook requests
3. **Verify Signature:** Ensure `PAYSTACK_SECRET_KEY` matches your Paystack account
4. **Check Firewall:** Ensure webhook endpoint is accessible from Paystack servers

### Signature Verification Failing

- Ensure `PAYSTACK_SECRET_KEY` is set correctly in `.env`
- Verify the secret key matches your Paystack account (test vs live)
- Check that raw body middleware is working correctly

### Transfers Not Updating

- Check `transfer_reference` matches between withdrawal request and webhook
- Verify withdrawal status is `processing` (not `pending`) before webhook fires
- Check database logs for any transaction errors

## Important Notes

- **Always return 200 OK:** Webhook handler always returns 200 to prevent Paystack retries
- **Idempotency:** Webhook events are idempotent - processing the same event twice is safe
- **Error Handling:** Errors are logged but don't block webhook acknowledgment
- **Raw Body:** Webhook route uses `express.raw()` to capture raw body for signature verification
