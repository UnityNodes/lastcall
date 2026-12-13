# LastCall price updaters

One Node process, no dependencies, run once per updater key. `ROLE=keeper` (the
default) quotes and keeps the desk moving; `ROLE=quoter` only quotes, as another
updater the realm can form a price from. On Onyx three run with quorum 2, each
with its own key: the keeper and the witness take Yahoo as primary, the quoter
Nasdaq (`PRICE_PRIMARY`).

Every cycle an updater:

1. fetches the five reference prices from its primary source and checks each against the other; a quote the two disagree on by more than 2% (`PRICE_TOLERANCE`, 5% while the market is closed) is skipped, and a quote only one of them returns is used only within 10% of the desk price;
2. votes on market hours (`SetMarketOpen`) from the regular US session Yahoo reports whenever its recorded vote (`MarketVoteOf`) differs (on the closed cadence it also wakes at the first 30 s mark of that session, so the market opens on time, and retries a failed open vote every 30 s while that session runs), then pushes the quotes it kept in a single `SetPrices` transaction, stamped with the slot the cycle woke for, which every updater shares;
3. as the keeper, waits until the desk price has moved past this cycle (the realm forms it once the quorum has quoted), then fills what is ready: `ReadyOrders`, `ReadyCloses`, `ReadyStops`, `AllLiquidatable` and, while the market is closed, `Overleveraged` (positions above 2× to cut back), reading every list in pages of 200. Anyone can create orders that look ready and always abort, so each list gets at most 8 attempts and 30 seconds a cycle, untried ids go first and failed ones wait longer each time. A failed price push is retried twice, 30 seconds apart;
4. as the keeper, writes `candles.json` for the charts.

Cycles are scheduled from the desk price stamp: every `POLL_SEC` (60) while the market is open,
every `POLL_CLOSED_SEC` (480) while it is closed, and never more than `QUOTE_WITHIN_SEC` (480) after the desk price. Both updaters read that stamp (`GetPrice`) every `DEMAND_SEC` and schedule from it, not from their own last cycle, so they quote in pairs even after one ran late. Every `DEMAND_SEC` (30) in
between, each updater asks the Onyx indexer for the newest `OrderPlace` or
`CloseRequest`; when there is a new one, all of them wait 12 seconds (the realm fills only on
quotes observed 10 s after a request) and quote at that same mark, at most 20
times an hour, so a trade fills in about a minute even on a weekend and gas is
spent only when someone trades. The fee is the chain's own gas price plus 20%,
read every 10 minutes.

If the updaters stop, or every price source fails, no price forms. After 10
minutes the realm refuses every fill, close, liquidation, stop and cut.

```bash
cp bot/.env.example bot/.env
node bot/pricebot.mjs
node --test bot/*.test.mjs
```

Each signing key is a realm updater (`AddUpdater`, set by `deploy.sh`), separate
from the admin key. Keep its keybase and password file out of git; point
`GNOKEY_HOME` and `GNOKEY_PASS_FILE` at them, and `KEEPER_ADDR` at its address
(low-gas log, faucet top-up, vote check). Both roles watch their balance. On the server
`ops/lastcall-keeper.service` and `ops/lastcall-quoter.service` copy them in at
start and the process cannot read any home directory.

# Demo wallet service

`try.mjs` lets a visitor without a wallet make one real trade. It listens on
127.0.0.1 only; Caddy forwards `/api/*` to it for requests that arrive through
Cloudflare.

| Route | Does |
|---|---|
| `GET /api/try` | demo address, margin and leverage |
| `POST /api/try` `{ticker, side}` | places a $100, 2× perp order and returns the order id, block, transaction and a one-off close key; the position opens on the next desk price |
| `POST /api/try/close` `{id, key}` | asks to close that position; it settles on the next desk price |

The visitor chooses only the market and the side.
The service runs as a throwaway systemd user (`DynamicUser`) that cannot see any home
directory and receives only the demo keystore and its password as credentials.
Requests that can be refused without the chain are refused before the queue, one
request per client at a time, because the updaters share the server's RPC allowance. Limits: 3 opens per client per
hour and 6 per day (IPv6 clients counted per /48), 40 per day in total, 8 positions open at once, every position closed after
10 minutes, at most 6 close requests per client in 10 minutes, one transaction at a time, and no new trades once the wallet holds
less than 3 GNOT. It signs with its own key, never the realm's admin key.

Environment: `DEMO_ADDR`, `GNOKEY`, `GNOKEY_HOME`, `GNOKEY_PASS_FILE`,
`PKGPATH`, `FAUCET_URL`. See `ops/lastcall-try.service`.

Every bot, the demo service, the watch and the web app read and write through the official Onyx RPC and fall back to Onbloc's RPC (`https://onyx.rpc.onbloc.xyz`), then the public BonyNode RPC (`https://gno-onyx-rpc.bonynode.online`), when it does not answer; a realm refusal never moves to the other RPC, and the official one is tried again after five minutes. `REMOTES` (comma-separated) replaces the list.
