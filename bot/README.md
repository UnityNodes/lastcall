# LastCall keeper

One Node process, no dependencies. Every cycle it:

1. fetches the five reference prices from Yahoo and checks each against Nasdaq; a quote the two disagree on by more than 2% (`PRICE_TOLERANCE`) is skipped, a quote only one of them returns is used;
2. pushes the ones it kept in a single `SetPrices` transaction, and sets the market-hours flag (`SetMarketOpen`) from the regular US session, which caps new perps at 2× while it is closed;
3. liquidates positions listed by `AllLiquidatable(offset, count)`, runs ready stops and limit orders, reading every list in pages of 200. Anyone can create orders that look ready and always abort, so each list gets at most 8 attempts and 30 seconds a cycle, untried ids go first and failed ones wait longer each time. A failed price push is retried twice, 30 seconds apart;
4. writes `candles.json` for the charts.

If it stops, or every price source fails, nothing is pushed. After 10 minutes the
realm refuses every trade that moves value.

```bash
cp bot/.env.example bot/.env
node bot/pricebot.mjs
node --test bot/*.test.mjs
```

The signing key is the realm's updater (`SetUpdater`), separate from the admin
key. Keep its keybase and password file out of git; point `GNOKEY_HOME` and
`GNOKEY_PASS_FILE` at them. On the server `ops/lastcall-keeper.service` copies
them in at start and the process cannot read any home directory.

# Demo wallet service

`try.mjs` lets a visitor without a wallet make one real trade. It listens on
127.0.0.1 only; Caddy forwards `/api/*` to it for requests that arrive through
Cloudflare.

| Route | Does |
|---|---|
| `GET /api/try` | demo address, margin and leverage |
| `POST /api/try` `{ticker, side}` | opens a $100, 2× perp and returns its id, block, transaction and a one-off close key |
| `POST /api/try/close` `{id, key}` | closes that position |

The visitor chooses only the market and the side.
The service runs as a throwaway systemd user (`DynamicUser`) that cannot see any home
directory and receives only the demo keystore and its password as credentials.
Requests that can be refused without the chain are refused before the queue, one
request per client at a time, because the keeper shares the server's RPC allowance. Limits: 3 opens per client per
hour, 40 per day in total, 8 positions open at once, every position closed after
10 minutes, one transaction at a time, and no new trades once the wallet holds
less than 3 GNOT. It signs with its own key, never the realm's admin key.

Environment: `DEMO_ADDR`, `GNOKEY`, `GNOKEY_HOME`, `GNOKEY_PASS_FILE`,
`PKGPATH`, `FAUCET_URL`. See `ops/lastcall-try.service`.
