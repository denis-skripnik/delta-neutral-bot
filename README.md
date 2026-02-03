# Delta-neutral monitor (ethereal + extended + hyperliquid + nado + pacifica + paradex + standx)

This script monitors two perp positions ("legs") across supported perp DEXes and decides whether to keep holding or to wind down based on simple rules.

It is designed to be UI-light: you can run it headless and get Telegram alerts only when action is needed.

My support chat: [t.me/blind_dev_chat](https://t.me/blind_dev_chat)

## What it does

- Fetches your open positions from:
  - Hyperliquid (all perp dex namespaces returned by `perpDexs`)
  - Extended (via API key)
  - Nado (via gateway query for `isolated_positions`)
  - Ethereal (via `subaccount` + `product` lookup + `position/active`)
  - Pacifica (via account query to `/api/v1/positions` + mark prices)
  - Paradex (via read-only JWT token, `/v1/positions`)
  - StandX (via API Token, `/api/query_positions`)
- Finds two target legs configured in Telegram (Dex A and Dex B)
- Computes:
  - `diffPct`: notional difference between legs (as a fraction, example 0.03 = 3%)
  - `sumPnl`: sum of unrealized PnL across both legs (USD)
- Position directions (LONG/SHORT) are shown in reports for reference, but are not enforced by the decision logic.
- Outputs a text report and sends a Telegram message only when decision is `WIND DOWN`.

## Decisions

- `HOLD`
  - within limits
- `WARNING`
  - notional difference is above `warnDiffPct`
- `WIND DOWN`
  - one leg is missing, or
  - notional difference is above `failDiffPct`, or
  - total PnL is below `-maxLossUsd`, or
  - hold time exceeds `maxHoldHours`

Hold time starts when both legs are present (first moment when the script sees both legs at the same time).

## Configuration model

- Secrets and accounts live in `.env` (API tokens, wallet addresses).
- Legs and strategy settings live in `config.json`.
- `config.json` is created automatically on first run and can be edited via Telegram UI:
  - `/start` -> "Dex A settings"
  - `/start` -> "Dex B settings"
  - `/start` -> "Strategy settings"

If `config.json` is missing, it is created from environment defaults.
If `config.json` is invalid JSON, it is renamed to `config.json.broken.<timestamp>` and recreated.

## Symbol formats (what you type in Telegram)

You will set two legs in Telegram:
- Leg A: dex + symbol
- Leg B: dex + symbol

Symbol formats by DEX:

### Hyperliquid
Use the exact coin string that HL uses, for example:
- `xyz:GOLD`
- `BTC`
- `ETH`

### Extended
Usually base asset is enough:
- `XAU`
- `BTC`
- `ETH`

If your setup uses full markets, those also work:
- `XAU-USD`
- `BTC-USD`

### Nado
Preferred: use symbol from `/symbols`, for example:
- `BTC-PERP`
- `ETH-PERP`
Or
- `BTC`
- `ETH`

Fallback (do not change this pattern, it is used for reliability in edge cases):
- `product:<id>` (example: `product:40`)

### Ethereal
Use ticker like:
- `ETH`
- `BTC`
- `XAU`

Lowercase and dashes are ok:
- `eth`
- `eth-usd`
- `ethusd`
- `ETHUSD`

### Pacifica
Use base asset symbol:
- `BTC`
- `ETH`
- `SOL`

Must match `symbol` returned by Pacifica API.

### Paradex
Use:
- `BTC`
- `ETH`

### StandX
Use base asset:
- `BTC`
- `ETH`

## Setup

### 1) Install dependencies

```bash
npm i
```


### 2) Create `.env`

Copy the provided `.env.example` into `.env` and fill values.

Notes:
- This tool never requires private wallet keys.
- API tokens are read-only and used only to fetch open positions.

### Authentication overview (per DEX)

Different DEXes use different authentication methods.
This section explains which credentials are required and where to get them.

### DEXes without API tokens

The following DEXes do not require API tokens.
Positions are fetched using a public account or wallet address already defined in `.env`.

- Hyperliquid (wallet address)
- Ethereal (wallet address + subaccount name)
- Nado (subaccount)
- Pacifica (account)

### DEXes requiring API tokens

The following DEXes require read-only API tokens generated in the UI.
These tokens are used only to fetch open positions.

#### Extended

Required:
- API key (`EXTENDED_API_KEY`)

Where to get it:
- Open Extended UI
- Select a trading account (not a vault)
- Click "More"
- Choose "Generate API Key"

Notes:
- Do not use a vault account (vaults are liquidity pools, not trading accounts)
- Keep existing product id fallbacks unchanged

#### Paradex

Required:
- Read-only JWT token (`PARADEX_READONLY_TOKEN`)

Where to get it:
- Open Paradex UI
- Click your account address
- Go to "Settings"
- Open "Key Management"
- Click "+ Add new key"
- Select "Read-only"
- Set a name and expiration period

Notes:
- IMPORTANT: the key must be read-only
- This is not a private key
- No signing or SDK is required for read-only access

#### StandX

Required:
- API Token (`STANDX_API_TOKEN`)

Where to get it:
- Open StandX UI
- Click your wallet address or email
- Go to "Sessions"
- Click "Generate API Token"

Notes:
- Token expires after 7 days
- A new token must be generated after expiration
- Token is used for Perps HTTP API

#### Pacifica (optional)

No API token is required for this tool.
Positions are fetched by account.

If your Pacifica UI offers API keys, you do not need them here.

### 3) Run

```bash
node perp_delta_check.js
```

The script runs in a loop with interval `checkIntervalMin` from `config.json`.

### 4) Configure legs in Telegram

- Open the bot chat
- Run `/start`
- Set:
  - Dex A settings -> dex + symbol
  - Dex B settings -> dex + symbol
  - Strategy settings -> thresholds and interval

## Telegram

- Create bot with BotFather
- Put token into `BOT_API_KEY`
- Put your chat id into `TG_CHAT_ID`

The script sends alerts only for `WIND DOWN` and only once until the situation becomes normal again.

## Troubleshooting

- If you get `MISSING_LEG`, check:
  - symbol spelling and DEX name
  - that you actually have positions open
  - that the correct account/subaccount is configured in `.env`

- If the bot does not find positions after you changed dex/symbol:
  - open `/report`
  - tap "Settings"
  - verify Dex A / Dex B values

## Safety note

This script does not trade. It only monitors and notifies.
You still execute wind down manually in the DEX UI or your own execution tooling.
