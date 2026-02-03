# DEX Modules

This directory contains independent modules for each DEX integration.

## Structure

Each DEX module:
- Is self-contained with all its dependencies and helper functions
- Exports a single async function: `get{DexName}Positions(config)`
- Can be easily copied to add new DEX support
- Contains documentation and parameter descriptions

## Existing Modules

### hyperliquid.js
Fetches positions from Hyperliquid perpetual DEXes.
- **Function**: `getHyperliquidPositions(userAddress)`
- **Parameters**: HL_ACCOUNT_ADDRESS from .env
- **Features**: Supports multiple DEXes, automatic DEX discovery

### extended.js
Fetches positions from Extended DEX on StarkNet.
- **Function**: `getExtendedPositions(extendedApiKey)`
- **Parameters**: EXTENDED_API_KEY from .env
- **Features**: Single DEX, simple API

### ethereal.js
Fetches positions from Ethereal DEX.
- **Function**: `getEtherealPositions(config)`
- **Parameters**: Config object with sender, subaccountName, tokens, DEXes, debug flag
- **Features**: Selective token fetching, subaccount support, debug logging

### nado.js
Fetches positions from Nado DEX.
- **Function**: `getNadoPositions(config)`
- **Parameters**: Config object with subaccount, endpoint, token DEXes
- **Features**: Isolated positions, symbol caching, flexible subaccount format

## Adding a New DEX

1. Copy `template.example.js` to your new file (e.g., `myneweex.js`)
2. Implement the `get{DexName}Positions(config)` function
3. Ensure it returns positions in the standard format
4. Import the function in `perp_delta_check.js`
5. Call it from `getAllPositions()` in the main file
6. Add environment variables to `.env.example` if needed

## Position Format

All modules return positions with this structure:

```javascript
{
  source: "dex-name",      // Lowercase DEX identifier
  dex: "dex-name",         // Same as source
  token: "SYMBOL",         // Token symbol/identifier
  side: "LONG" | "SHORT",  // Position side
  size: 123.45,            // Position size (negative for SHORT)
  positionValue: 5000,     // USD value of position
  entryPx: 40.5,           // Entry price
  markPx: 41.2,            // Current market price
  uPnl: 35.5,              // Unrealized PnL in USD
  // Optional fields for specific DEXes:
  liquidationPx: 38.0,     // Liquidation price (if available)
  leverage: 10,            // Leverage (if applicable)
}
```

## Configuration Pattern

Modules receive configuration via a config object:

```javascript
{
  apiKey: "...",           // API credentials
  userAddress: "0x...",    // User address if needed
  tokenA: "ETH",           // Token A being monitored
  tokenADex: "ethereal",   // DEX for Token A
  tokenB: "BTC",           // Token B being monitored
  tokenBDex: "ethereal",   // DEX for Token B
  debug: false,            // Debug logging flag
  endpoint: "https://...", // Custom endpoint if needed
}
```

Not all modules need all parameters. Each module documents which parameters it uses.

## Tips

- Keep modules independent and self-contained
- Use in-memory caching for frequently-accessed data (see Nado symbols cache)
- Include error handling and informative console messages
- Use helper functions to keep main export function clean
- Add JSDoc comments to exported function for documentation
