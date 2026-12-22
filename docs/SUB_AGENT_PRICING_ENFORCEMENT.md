# Sub-Agent Pricing Enforcement

## Overview
Sub-agents now **ONLY** see and can purchase packages where their referrer agent has set prices. They will **NEVER** see platform/base prices.

## Changes Made

### 1. Package Filtering (`server/routes/agent-pricing.ts`)

**Before:**
- Sub-agents saw ALL packages
- If agent hadn't set a price, sub-agents saw base_price (platform price)
- Fallback to platform prices was allowed

**After:**
- Sub-agents **ONLY** see packages where their referrer agent has set `sub_agent_price`
- Packages without agent prices are **filtered out** completely
- No fallback to platform/base prices

**Code Change:**
```typescript
if (audience === "subagent") {
  // CRITICAL: Sub-agents MUST ONLY see packages where their agent has set sub_agent_price
  // They should NEVER see base_price/platform prices
  if (subAgentPrice !== null && subAgentPrice !== undefined) {
    displayPrice = Number(subAgentPrice);
  } else {
    // If no sub_agent_price is set, return null to filter this package out
    return null;
  }
}
```

### 2. Order Creation Enforcement (`server/routes/data-orders.ts`)

**Before:**
- If agent hadn't set a price, sub-agents could still purchase using base_price
- Fallback logic allowed platform prices

**After:**
- **REJECTS** orders if agent hasn't set a price
- **NO** fallback to base_price
- Clear error message directing sub-agents to contact their agent

**Code Change:**
```typescript
if (subAgentPrice !== null && subAgentPrice > 0) {
  // Use agent's price
  amount = subAgentPrice;
} else {
  // CRITICAL: Sub-agents MUST NOT use platform/base prices
  return res.status(400).json({
    success: false,
    error: `Your referrer agent has not set a price for this package. Sub-agents can only purchase packages where their agent has set prices.`,
  });
}
```

### 3. Price Mismatch Handling

**Before:**
- If frontend showed a different price, backend would use frontend price if "reasonable"

**After:**
- **STRICT** enforcement: backend price (agent's price) is the only valid price
- If mismatch occurs, order is rejected with clear error
- Frontend should never show wrong prices (packages are filtered)

## User Experience

### For Sub-Agents:
1. **Package List**: Only shows packages where their referrer agent has set prices
2. **No Platform Prices**: Never see base_price/platform prices
3. **Clear Errors**: If somehow they try to purchase a package without agent price, they get a clear error message

### For Agents:
- Must set `sub_agent_price` for packages they want their sub-agents to see
- Sub-agents will only see packages where prices are set

## Database Requirements

For sub-agents to see a package, the `agent_package_prices` table must have:
- `agent_id` = referrer agent's ID
- `package_id` = package ID
- `sub_agent_price` = price (NOT NULL)
- `is_active` = true

## Error Messages

**When agent hasn't set price:**
```
Your referrer agent has not set a price for this package. 
Sub-agents can only purchase packages where their agent has set prices. 
Please contact your agent or choose a different package.
```

**When price mismatch occurs:**
```
Price mismatch: The displayed price (GHS X.XX) does not match your agent's price (GHS Y.YY). 
Please refresh the page and try again.
```

## Testing Checklist

- [ ] Sub-agent only sees packages where their agent has set prices
- [ ] Sub-agent cannot see packages without agent prices
- [ ] Sub-agent cannot purchase packages without agent prices (order rejected)
- [ ] Sub-agent sees correct agent-set prices (not platform prices)
- [ ] Error messages are clear and helpful
- [ ] No fallback to base_price occurs
