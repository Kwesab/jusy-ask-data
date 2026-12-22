# Paystack Integration Setup

This application uses Paystack for wallet top-up payments. Follow these steps to configure the integration.

## Environment Variables

Add the following environment variable to your `.env` file or environment configuration:

```bash
PAYSTACK_SECRET_KEY=sk_test_xxxxxxxxxxxxx  # For test mode
# or
PAYSTACK_SECRET_KEY=sk_live_xxxxxxxxxxxxx   # For production
```

## Getting Your Paystack Secret Key

1. Sign up or log in to your [Paystack Dashboard](https://dashboard.paystack.com)
2. Go to **Settings** → **API Keys & Webhooks**
3. Copy your **Secret Key** (starts with `sk_test_` for test mode or `sk_live_` for production)
4. Add it to your environment variables

## Testing

### Test Mode
- Use test API keys (starts with `sk_test_`)
- Use test cards from [Paystack's test cards page](https://paystack.com/docs/payments/test-payments/)
- Test mobile money: Use test phone numbers provided by Paystack

### Production Mode
- Switch to live API keys (starts with `sk_live_`)
- Ensure your callback URL is configured in Paystack dashboard
- Set up webhook URL for automatic payment verification

## Webhook Configuration (Recommended)

For automatic payment verification, configure a webhook in your Paystack dashboard:

1. Go to **Settings** → **API Keys & Webhooks**
2. Click **Add Webhook URL**
3. Enter your webhook URL: `https://yourdomain.com/api/paystack/webhook`
4. Select events to listen for: `charge.success`
5. Save the webhook

**Note**: The webhook allows automatic wallet credit even if the user doesn't return to the callback URL.

## Payment Flow

1. User clicks "Top Up Wallet" and enters amount and email
2. System initializes Paystack transaction
3. User is redirected to Paystack checkout page
4. User completes payment via card, mobile money, or bank transfer
5. Paystack redirects back to callback URL
6. System verifies payment and credits wallet
7. User sees confirmation and updated balance

## Supported Payment Methods

- Card payments (Visa, Mastercard, Verve)
- Mobile Money (MTN, Vodafone, AirtelTigo)
- Bank transfers
- USSD (where available)

## Security Features

- All transactions are verified server-side
- Duplicate payment prevention
- Amount validation
- Transaction reference tracking
- Database transaction safety

## Troubleshooting

### Payment Not Crediting
- Check if `PAYSTACK_SECRET_KEY` is set correctly
- Verify webhook is configured (if using webhooks)
- Check server logs for errors
- Verify transaction in Paystack dashboard

### Error: "Paystack secret key is not configured"
- Ensure `PAYSTACK_SECRET_KEY` is set in environment variables
- Restart the server after adding the environment variable

### Callback URL Issues
- Ensure callback URL is accessible
- Check that the route `/wallet` exists and is accessible
- Verify URL encoding for query parameters



