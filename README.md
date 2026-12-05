# LastCall: a synthetic stock desk on Gno.land

Practise trading US stocks with up to 10× on Gno.land: test money, two independent price updaters, and every trade fills on the first price observed after you place it.

Spot, perpetuals, limit orders and a fee pool for five synthetic stocks (sNVDA, sAAPL, sTSLA, sMSFT, sAMZN), settled in a test dollar (tUSD) by one Gno realm on the Onyx testnet.

The rule behind the name: **if a quote is older than ten minutes, last call has passed.** The realm itself refuses every trade that moves value against it. A dead updater or a dead price source stops the desk instead of leaving it trading on old numbers. And no trade ever fills on a price its sender could already see: orders and closes wait in the realm for the next price.

- **Realm**: [`gno.land/r/g1p8v5lkq5mqp7r8h8stcv4fgrwrx3zupvww9m85/lastcall/v4`](https://onyx.testnets.gno.land/r/g1p8v5lkq5mqp7r8h8stcv4fgrwrx3zupvww9m85/lastcall/v4) (the gnoweb page renders markets, quote state, pending orders, market hours, the pool, the updaters and the keys)
- **App**: https://lastcall.unitynodes.com
- **Wallet**: [Adena](https://adena.app), or another Gno wallet that exposes `window.adena`
- **Chain**: Onyx (`onyx-1`), RPC `https://rpc.onyx.testnets.gno.land`

Everything here is test money. Nothing is a security or grants rights in any company.

![LastCall perpetuals page with an open position on Onyx](docs/perps.jpg)

## Try it

**Without a wallet:** open [the Perps page](https://lastcall.unitynodes.com/perp.html#try) and press **Try a long** or **Try a short**. A demo wallet on the server places one real order on Onyx ($100 test margin at 2×). It fills on the next desk price, usually within a minute, even on a weekend. The page shows the block and transaction, and the position closes when you ask or after 10 minutes. Each visitor gets 3 tries an hour, 40 a day for everyone.

**With a wallet:**

1. Get GNOT for gas from https://faucet.gno.land (choose Onyx). A few GNOT covers fees and storage deposits.
2. Open the app, connect Adena, press **Get 10,000** on the Faucet page.
3. Buy a stock on **Spot**, open a long or short on **Perps**, deposit on **Earn**.

Every market, chart and pool figure is readable without connecting anything; they come straight from the chain. Spot and Perps count down the seconds left before the current quote hits last call. Portfolio lists your past trades from the public Onyx indexer.

## Agents

The realm needs no LastCall code to be traded: an agent with [gnomcp](https://github.com/gnoverse/gno-mcp) can open and close a position with two calls, using its own key. [tools/gnomcp](tools/gnomcp/README.md) has a small client and the transactions of a recorded run on Onyx. Every step emits a chain event with the owner (`OrderPlace`, `OrderFill`, `OrderRefund`, `CloseRequest`, `CloseExpire`, `PerpOpen`, `PerpClose`, `MarginAdd`, `Buy`, `Sell`, `PoolDeposit`, `PoolWithdraw`), so an agent or indexer can rebuild any account's history.

## What the desk does

| Feature | Rule |
|---|---|
| Next-price fills | a buy, sell, perp order, close or partial close is recorded first and filled by anyone (in practice the keeper) on the first desk price observed after it; a market order is refunded if that price moved more than 2% against it, and expires after 15 minutes |
| Spot | mint on buy, burn on sell, 0.30% each side; a buy escrows its cost at the 2% band and gets the rest back |
| Perpetuals | long or short, up to 10× while the US market is open and 2× while it is closed, isolated margin, 0.10% per side, 10%/yr borrow fee; margin can be added at any time |
| Closed-market cut | while the market is closed, anyone may cut a position held above 2× back to 2× (`Delever`); the cut part settles like a close and its payout stays in the position as margin |
| Limit orders | margin and fee locked up front; never filled past the limit once skew impact is added; the fee is charged on the size actually filled; above 2× they wait for a price observed after the open; cancellable unless they would fill at the current price |
| Stop-loss and take-profit | per position, executed by anyone on a price observed after they were set; refused while the reserve cannot pay the position in full |
| Liquidation | permissionless at 10% of margin left, counted after the accrued borrow fee |
| Open interest | $250,000 per side per market by default; the side that deepens the skew pays up to 1% on entry |
| Locked reserve | open margin and order escrow are set aside; profit, spot sales and pool withdrawals are paid only from what is left; pool deposits pause while what is left is smaller than the pool |
| Fee pool | share-based; collects the desk's fees, which reach the share price evenly over 24 hours; smallest holding is 0.1 share |
| Price | the median of the updaters' quotes that agree within 1%, formed once a quorum (2 of 2 on Onyx) has quoted within two minutes of each other |
| Last call | quotes older than 600 s block every fill, close, liquidation, stop and cut |
| Keeper lists | ready orders, closes, stops, liquidations and cuts are read in pages of up to 200 |

All amounts are `int64` micro-units (6 decimals). Every multiply-then-divide goes through a 128-bit `mulDiv`, because the Gno VM wraps `int64` overflow silently.

## Trust model and limits

- **Prices come from two updaters, not one.** Each has its own key and its own primary source: the keeper quotes Yahoo checked against Nasdaq, the quoter Nasdaq checked against Yahoo, and neither pushes a quote its second source contradicts by more than 2%. The realm forms a price only when a quorum of updaters (2 of 2 on Onyx, up to 7 supported) have quoted after the last price, and takes the median of the quotes within 1% of each other. One updater can delay a price but cannot set one alone; paired with an honest quote it can shift the median by at most the 1% band. Updater keys can set prices and vote on market hours; they cannot move funds or change roles. The admin adds and removes updaters and sets the quorum.
- **No trade fills on a price its sender could see.** Every buy, sell, perp order, close and stop waits for a price whose every input was observed after the request; a quote stamped ahead of the block time is lowered to it. What remains is the source's own delay: someone with a faster feed than Yahoo and Nasdaq knows the next desk price a few seconds early. A real-money version would still need a spread.
- **The ten minutes measure the updaters, not the market.** Outside US hours the sources return the last close and the desk keeps trading on it at up to 2×. Updaters quote every 60 s while the market is open and every 300 s while it is closed, and within 30 s when the indexer shows a new order or close request, so a trade does not wait for the slow cadence.
- **Gap risk is capped at 2×.** With isolated margin and no funding, an equal long and short would gain from a large gap between the close and the next open: the losing side stops at its margin while the winner is paid. While the market is closed every position above 2× is cut to 2× (or its owner adds margin), and a limit above 2× fills only on a price observed after the open, so a gap must exceed 50% before either side of a pair runs out of margin. A real-money desk would still want net exposure limits or funding.
- **The admin seeds the reserve** and it is the counterparty. The fee pool earns fees only; trader wins and losses settle against the reserve and do not change the pool share price.
- **If the free reserve runs short**, a winning perp closed by its owner pays back the margin plus whatever is free, a take-profit and a closed-market cut wait, and a spot sale is refunded.
- **Storage deposits go to whoever frees the storage.** Opening a position locks about 0.55 GNOT of the owner's storage deposit; if someone else closes it through a stop or liquidation, Gno refunds that deposit to the caller.
- **The tUSD faucet is unlimited** by design on testnet.

## Layout

```
gno/r/lastcall/   the realm and its tests
web/              Vite multi-page app, vanilla JS; reads the RPC and the Onyx indexer directly
bot/              price updaters (keeper: quotes, fills, closes, stops, liquidations, cuts, candles; quoter: quotes only) and the demo wallet service
tools/gnomcp/     a minimal MCP client for trading the realm as an agent
ops/              systemd units, Caddy site and ship script
deploy.sh         publish the realm, seed the reserve, set the updaters and quorum
```

## Run it

Frontend:

```bash
cd web
pnpm install
pnpm dev
```

`VITE_RPC=http://127.0.0.1:26657` points a build at a local `gnodev` chain.

An updater (needs its own updater key; `ROLE=quoter` for a second one):

```bash
cp bot/.env.example bot/.env
node bot/pricebot.mjs
```

## Test

Contract (gno v1.8.0):

```bash
gno test -C gno/r/lastcall .
```

Keeper, demo wallet and countdown:

```bash
node --test bot/*.test.mjs web/src/lib/*.test.mjs
```

73 contract tests and 35 JavaScript tests. The contract tests include role checks and full caller flows: one updater unable to set or drag the price, an old or future-stamped quote, orders and closes that wait for the next price, a limit that cannot fill on the pre-open price, the closed-market cut and a hedged pair that cannot farm a gap after it, large deposits and positions that used to wrap, an instant skew round trip that must not profit, liquidation, pool share inflation, fee capture by a last-second deposit and a reserve that cannot cover a winner.

## Deploy your own

Set the module path in `gno/r/lastcall/gnomod.toml` to your own address, put your keybase in `.gnokey/` and its password in `.gnokey.pass` (both are gitignored), then:

```bash
UPDATERS=<keeper address>,<quoter address> bash deploy.sh
```

`UPDATERS` hands the price role to those keys, sets the quorum to all of them (or `QUORUM`) and removes the deployer as an updater; without it the deployer stays the only one. Rerun it with `SKIP_ADDPKG=1 SKIP_SEED=1` to change the set later. Update `desk` in `web/src/lib/chain.js`; `ops/ship.sh` reads the module path from `gnomod.toml` and hands it to every service. Publishing the realm costs about 20 GNOT, mostly storage deposit. A price push uses about 12M gas and is sent with a 16M limit (0.0192 GNOT): roughly 11.5 GNOT a weekday and 5.5 GNOT a weekend day for each updater, plus one extra push per trade while the market is closed. Trade calls are sent with a 40M gas limit (0.048 GNOT): on a local chain with 160 open positions and 160 limit orders, opening a position used 20M and filling a limit order 26M.

`ops/ship.sh` expects three keystores, each with its own password, in `~/.config/lastcall` (the folder is `KEYS`): the keeper in `keeper-keys` and `keeper.password`, the quoter in `quoter-keys` and `quoter.password`, the demo wallet in `try-keys` and `try.password`. Each service gets only its own keystore, copied in when it starts; none can read a home directory.

## Credits

Built for the Gnome Tavern hackathon. Charts by [Lightweight Charts](https://github.com/tradingview/lightweight-charts); the bell mark is `bell-ringing` from [Phosphor Icons](https://phosphoricons.com) (MIT).

## License

MIT © Unity Nodes. See [LICENSE](LICENSE).
