# Paystack Transfer Setup Guide

## Account Requirements

**⚠️ IMPORTANT:** Paystack Transfers require a **paid account plan** (not Starter).

### Account Plans That Support Transfers:
- ✅ **Standard Plan** - Supports transfers
- ✅ **Premium Plan** - Supports transfers
- ❌ **Starter Plan** - Does NOT support transfers

### Error: "You cannot initiate third party payouts as a starter business"

If you see this error, your Paystack account is on the **Starter plan** which doesn't support transfers.

## How to Enable Transfers

### Option 1: Upgrade Your Paystack Account

1. Log in to [Paystack Dashboard](https://dashboard.paystack.com)
2. Go to **Settings** → **Business**
3. Review your current plan
4. Upgrade to **Standard** or **Premium** plan
5. Contact Paystack support if you need assistance: support@paystack.com

### Option 2: Contact Paystack Support

Email Paystack support and request:
- Account upgrade to enable transfers
- Information about transfer requirements
- Transfer limits and fees

**Support Email:** support@paystack.com

## Transfer Fees

Paystack charges a small fee per transfer:
- **Ghana (GHS):** ~10 Pesewas per transfer
- Fees are deducted from your Paystack balance

## Verification Requirements

Before transfers are enabled, Paystack may require:
- Business verification documents
- Bank account verification
- KYC (Know Your Customer) compliance

## Testing Transfers

Once your account is upgraded:

1. **Test Mode:** Use test keys (`sk_test_...`) to test transfers
2. **Live Mode:** Use live keys (`sk_live_...`) for production transfers

## Alternative: Manual Payments

If transfers are not available, you can:
1. Use the **legacy manual payment flow** (already implemented)
2. Admin approves withdrawal → manually sends payment via MoMo/Bank
3. System marks withdrawal as approved

The system automatically detects if transfers are unavailable and falls back to manual approval.

## Troubleshooting

### Error: "transfer_unavailable"
- **Cause:** Account is on Starter plan
- **Solution:** Upgrade Paystack account plan

### Error: "Insufficient balance"
- **Cause:** Not enough funds in Paystack balance
- **Solution:** Top up your Paystack balance

### Error: "Invalid recipient"
- **Cause:** Recipient code is invalid or expired
- **Solution:** User needs to set up payout details again

## Support

For Paystack account issues:
- **Email:** support@paystack.com
- **Phone:** Check Paystack website for your region
- **Dashboard:** Use the support chat in Paystack Dashboard
