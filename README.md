# Vita — synthetic stock desk on Gno.land

Spot + perps + earn pool + limit orders for synthetic stocks (sNVDA, sAAPL, sTSLA, sMSFT, sAMZN) backed by tUSD. Fully on-chain on the **Gno.land Onyx testnet**. Built for the Gnome Tavern Hackathon.

- **Live contract**: [`gno.land/r/g1dhf7…/vitadesk7`](https://onyx.testnets.gno.land/r/g1dhf7qvq8v8nx7vcr2huvgs2ppeujvc8caqcd2n/vitadesk7)
- **Wallet**: [Adena](https://adena.app) (or any Gno wallet exposing `window.adena`)
- **Chain**: Onyx (`onyx-1`), RPC `https://rpc.onyx.testnets.gno.land`

## What's in the box

| Feature | Live |
|---|---|
| Spot buy/sell against the desk (0.30% fee, 24/7) | ✅ |
| Perpetuals, long or short, up to 10×, isolated margin | ✅ |
| Limit orders (keeper-triggered) | ✅ |
| Partial close | ✅ |
| Liquidity pool (earn 100% of desk fees) | ✅ |
| Permissionless liquidation at 10% maintenance | ✅ |
| Live Yahoo price feed via off-chain keeper bot | ✅ |
| Avg entry on spot + draggable SL/TP on perps | 🟡 code in `vitadesk8`, not deployed |

## Architecture

```
┌───────────────────┐       ┌─────────────────────────┐
│  web/ (Vite SPA)  │──────▶│  Onyx RPC (abci_query)  │
│  Adena wallet     │       │                         │
└────────┬──────────┘       │   contract vitadesk7    │◀──┐
         │                  │   (12 .gno files)       │   │
         │ writes via       │                         │   │ SetPrice,
         ▼ Adena DoContract └─────────────────────────┘   │ TriggerLimit,
                                                          │ TriggerStop
┌───────────────────┐                                     │
│ bot/pricebot.mjs  │─────────────────────────────────────┘
│ (Yahoo + keeper)  │
└───────────────────┘
```

- **Static frontend** — Vite, vanilla JS, no backend. Reads RPC directly, signs via Adena.
- **Smart contract** — one Gno realm. Spot mints/burns GRC20 tokens; perps hold isolated margin in a tUSD reserve; LP pool earns fees pro-rata.
- **Keeper bot** — Node 18+, pushes prices every ~45 s and triggers limits + stops. Needs the admin key.

## Quickstart (local)

```bash
# frontend
cd web && pnpm install && pnpm dev
# http://localhost:5173, connect Adena

# bot (needs .gnokey/ and .gnokey.pass from Serhii)
cp bot/.env.example bot/.env    # paste your Finnhub key (optional)
node bot/pricebot.mjs
```

## Deploying

See **[HANDOFF.md](HANDOFF.md)** for the teammate checklist — contract / frontend / bot host decisions with step-by-step setup for Vercel, Oracle Cloud, Fly.io.

## Repo layout

```
gno-stocks/
├─ gno/r/desk/         # Smart contract (12 .gno + 7 test files)
│  ├─ desk.gno         #   admin, price oracle, Render
│  ├─ trade.gno        #   spot Buy / Sell / Quote
│  ├─ perp.gno         #   perp Open / Close / Liquidate
│  ├─ limit.gno        #   limit orders + keeper view
│  ├─ stops.gno        #   stop-loss / take-profit (vitadesk8)
│  ├─ cost.gno         #   spot cost basis + AvgEntry (vitadesk8)
│  ├─ vault.gno        #   liquidity pool (ERC-4626-like)
│  ├─ risk.gno         #   OI caps, max leverage, skew-priced entry
│  ├─ collateral.gno   #   tUSD GRC20
│  ├─ stocks.gno       #   stock GRC20 tokens
│  └─ market.gno       #   open/closed flag
├─ web/                # Vite frontend
│  ├─ index.html, trade.html, perp.html, earn.html, faucet.html, portfolio.html, docs.html
│  └─ src/
│     ├─ lib/chain.js  #   RPC + Adena bindings (change realm path here)
│     ├─ lib/deskchart.js  # price chart with draggable SL/TP
│     ├─ trade.js, perp.js, earn.js, portfolio.js, faucet.js, landing.js, docs.js
├─ bot/
│  ├─ pricebot.mjs     # price feeder + limit/stop keeper
│  ├─ .env.example
│  └─ README.md
├─ scripts/            # PowerShell helpers for maketx (Windows deploy)
├─ deploy-vitadesk8.sh # one-shot bash deploy for vitadesk8
├─ HANDOFF.md          # ← teammate checklist
└─ README.md           # ← you are here
```

## Testing the contract

```bash
cp -r gno/r/desk ${GNO_EXAMPLES}/gno.land/r/vdtest/vitadesk8
cd ${GNO_EXAMPLES}/gno.land/r/vdtest/vitadesk8
gno test -v -run "." .
# 16 tests, all passing
```

## Numbers

All amounts on-chain are stored as **int64 micro-units** (6 decimals), so `1_000000` = $1 and 1 share. The frontend and bot divide by `1e6` for display.

Constants (`gno/r/desk/`):
- Spot fee: **0.30%** each side (`feeBps = 30`)
- Perp fee: **0.10%** per open and per close (`perpFeeBps = 10`)
- Max leverage: **10×** (per-market override via `SetMaxLev`)
- Maintenance margin: **10%** (`maintBps = 1000`) — below this, anyone can `Liquidate`
- Borrow fee: **10%/yr** on notional (pool yield)
- Per-side OI cap: $250,000 default (per-market override via `SetOICap`)
- Skew impact: ±1.00% max (`skewImpactMaxBps = 100`), scale $500k

## Security notes

- Admin key (`deskdev`, `g1dhf7…`) signs `SetPrice`, `SetMarketOpen`, `SeedUSD`, `TriggerLimit`, `TriggerStop`, `Liquidate`, pool and risk admin. **Do not share** — see [HANDOFF.md](HANDOFF.md) § Security.
- `.gnokey/`, `.gnokey.pass`, `bot/.env` are gitignored. Verify before every push.
- Contract audited internally (16 unit tests + 3 cleanup passes); see [HANDOFF.md](HANDOFF.md) and `gno/r/desk/*_test.gno`.

## Links

- Contract on gnoweb: https://onyx.testnets.gno.land/r/g1dhf7qvq8v8nx7vcr2huvgs2ppeujvc8caqcd2n/vitadesk7
- Onyx faucet: https://faucet.gno.land
- Adena wallet: https://adena.app
- Gno docs: https://docs.gno.land

## License

MIT (add a `LICENSE` file before submission if your hackathon requires one).
