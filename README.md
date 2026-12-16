# LastCall: a synthetic stock desk on Gno.land

Practise trading US stocks with up to 10× on Gno.land: test money, three price updaters on separate keys (any two form a price), two price sources, and every trade fills on the first price observed after you place it.

Spot, perpetuals, limit orders and a fee pool for five synthetic stocks (sNVDA, sAAPL, sTSLA, sMSFT, sAMZN), settled in a test dollar (tUSD) by one Gno realm on the Onyx testnet.

The rule behind the name: **if a quote is older than ten minutes, last call has passed.** The realm itself refuses every trade that moves value against it. A dead updater or a dead price source stops the desk instead of leaving it trading on old numbers. And no trade fills on a price its sender could already see: orders and closes wait in the realm for the next price. The one exception is a small perp opened while the US market is closed, which fills on the official close everyone knows: the desk takes at most $2,500 of those per account and $25,000 in all on each side of a market, and a position that was open at the close leaves only on the first price after the open.

- **Mainnet realm** (gnoland-1): [`gno.land/r/g1p8v5lkq5mqp7r8h8stcv4fgrwrx3zupvww9m85/lastcall`](https://gno.land/r/g1p8v5lkq5mqp7r8h8stcv4fgrwrx3zupvww9m85/lastcall), the same code, priced by two updater keys that must both agree, every ten minutes while the US market is open and hourly while it is closed; the app and the demo wallet run on Onyx
- **Realm** (Onyx testnet): [`gno.land/r/g1p8v5lkq5mqp7r8h8stcv4fgrwrx3zupvww9m85/lastcall/v10`](https://onyx.testnets.gno.land/r/g1p8v5lkq5mqp7r8h8stcv4fgrwrx3zupvww9m85/lastcall/v10) (the gnoweb page renders markets, quote state, pending orders, market hours, the pool, the updaters and the keys)
- **App**: https://lastcall.unitynodes.com
- **Demo video** (1:43): https://youtu.be/h_2Vh8ftELk, or with chapters at https://lastcall.unitynodes.com/demo
- **Wallet**: [Adena](https://adena.app), or another Gno wallet that exposes `window.adena`
- **Chain**: Onyx (`onyx-1`), RPC `https://rpc.onyx.testnets.gno.land`

Everything here is test money. Nothing is a security or grants rights in any company.

![LastCall perpetuals page with an open position on Onyx](docs/perps.jpg)

## Try it

**Without a wallet:** open [the Perps page](https://lastcall.unitynodes.com/perps#try) and press **Try a long** or **Try a short**. A demo wallet on the server places one real order on Onyx ($100 test margin at 2×). It fills on the next desk price, usually within a minute, even on a weekend. The page shows the block and transaction, and the position closes when you ask or after 10 minutes. Each visitor gets 3 tries an hour and 6 a day, 40 a day for everyone.

**With a wallet:**

1. Get GNOT for gas from https://faucet.gno.land (choose Onyx). A few GNOT covers fees and storage deposits.
2. Open the app, connect Adena, press **Get 10,000** on the Faucet page.
3. Buy a stock on **Spot**, open a long or short on **Perps**, deposit on **Earn**.

Every market and pool figure is readable without connecting anything and comes straight from the chain; the charts are Yahoo candles the keeper publishes. Spot and Perps count down the seconds left before the current quote hits last call. Portfolio lists your past trades from the public Onyx indexer.

## Agents

The realm needs no LastCall code to be traded: an agent with [gnomcp](https://github.com/gnoverse/gno-mcp) can open and close a position with two calls, using its own key. [tools/gnomcp](tools/gnomcp/README.md) has a small client and the transactions of a recorded run on Onyx. Every step emits a chain event with the owner (`OrderPlace`, `OrderFill`, `OrderRefund`, `CloseRequest`, `CloseExpire`, `PerpOpen`, `PerpClose`, `MarginAdd`, `Buy`, `Sell`, `PoolDeposit`, `PoolWithdraw`), so an agent or indexer can rebuild any account's history.

## How it fits together

```
 Yahoo ─┐                                       ┌─ Adena wallet ── you
 Nasdaq ┴─► keeper (Yahoo first) ─┐  SetPrices  │       │ orders, closes, margin
            quoter (Nasdaq first) ┤             │       │
            witness (Yahoo first) ┴──────────► realm lastcall/v10 on Onyx
                │  ▲      keeper: FillOrders,  │  ▲   (quorum 2 of 3, halts on a
                │  │      FillCloses, stops,   │  │    price 10 min old)
                │  └─ indexer: new request? ───┘  │
                └─► candles.json ─► web app ──────┘ reads RPC + indexer
                                      └─► /api/try demo wallet (signs one $100 2× perp)
```

Every rule that moves value (price quorum, next-price fills, caps, cuts, halts) lives in the realm. The bots only quote and fill what the realm says is ready; the web app only reads and asks the wallet to sign.

## What the desk does

| Feature | Rule |
|---|---|
| Next-price fills | a buy, sell, perp order, close or partial close is recorded first and filled by anyone (in practice the keeper) on the first desk price whose quotes were all observed at least 10 s after it; a market order, buy or sell is refunded if that price moved more than 2% against it, if a later price replaces it before it is filled, or after 15 minutes, and a close request lapses the same way, so nobody can wait for a better price than the next one; limits and stops fill on the current price once it reaches them |
| Spot | mint on buy, burn on sell, 0.30% each side; a buy escrows its cost at the 2% band and gets the rest back; buys and sells are taken only while the US market is open, since the closed-market price is a close everyone already knows |
| Perpetuals | long or short, up to 10× while the US market is open and 2× while it is closed, counted on the entry price after skew impact; while it is closed new perps are also capped at $2,500 of notional per account and $25,000 in all on each side of a market (a close frees its share; a limit over the cap waits for the open and can be cancelled meanwhile), and a position that was open at the close, or a stop set on it after the close, waits for the first price after the open; isolated margin, 0.10% per side, 10%/yr borrow fee; margin can be added at any time; one account holds one side of a market at a time; a partial close is at least 0.001 share and leaves at least 0.001 open |
| Closed-market cut | while the market is closed, anyone may cut a position held above 2× back to 2× (`Delever`, or `DeleverMany` for up to 25 at once); the cut part settles like a close and its payout stays in the position as margin. The keeper sends cuts, stops and liquidations in batches, largest position first |
| Limit orders | margin and fee locked up front; never filled past the limit once skew impact is added; the fee is charged on the size actually filled; above 2× they wait for a price observed after the open; cancellable unless they would fill at the current price or at an updater quote already pending |
| Stop-loss and take-profit | per position, executed by anyone on a price observed after they were set; refused while the reserve cannot pay the position in full |
| Liquidation | permissionless at 10% of margin left, counted after the accrued borrow fee |
| Open interest | $250,000 per side per market by default, of which one account may hold $50,000; the side that deepens the skew pays up to 1% on entry, priced on the open interest as it stood when the fill's price formed; each position releases exactly the open interest it added |
| Locked reserve | open margin and order escrow are set aside; profit and spot sales are paid only from what is left; pool withdrawals only from what is left after each open position's profit, the spot shares held and the sales waiting for a price, all at the current price; pool deposits pause while that is smaller than the pool |
| Fee pool | share-based; collects the desk's fees, which reach the share price evenly over 24 hours; smallest holding is 0.1 share; when what traders are owed leaves the reserve smaller than the pool, every withdrawal pays the same share of what is left |
| Price | the median of the updaters' quotes that agree within 1%, formed once a quorum (2 of 3 on Onyx) has quoted within two minutes of each other |
| Market hours | the market opens only on a quorum of open votes and closes only on a quorum of closed votes |
| Last call | quotes older than 600 s block every fill, close, liquidation, stop and cut |
| Keeper lists | ready orders, closes, stops, liquidations and cuts are read in pages of up to 200 |

All amounts are `int64` micro-units (6 decimals). Every multiply-then-divide goes through a 128-bit `mulDiv`, because the Gno VM wraps `int64` overflow silently.

## Trust model and limits

- **Prices come from three updaters, and any two form a price.** Each has its own key: the keeper quotes Yahoo checked against Nasdaq, the quoter Nasdaq checked against Yahoo, the witness Yahoo checked against Nasdaq, and none pushes a quote its second source contradicts by more than 2% (5% while the market is closed). The realm forms a price only when a quorum of updaters (2 of 3 on Onyx, up to 7 supported) have quoted after the last price, and takes the median of the quotes within 1% of that median (with two quotes they can sit up to 2% apart). All updaters quote at the same slot and stamp their quotes with it, so a third quote for a slot that already has a price adds nothing. One updater that stops, or one source that fails, does not stop prices, and no updater can set a price alone; paired with an honest quote it can shift the median by at most the 1% band, and it cannot wait to see several honest quotes and pick one, because the realm keeps an updater's first pending quote and ignores newer ones for two minutes. One updater cannot open or close the market alone either. All three run on one server for now, so they guard against a failed bot or source, not a failed server. Updater keys can set prices and vote on market hours; they cannot move funds or change roles. The admin adds and removes updaters and sets the quorum.
- **No trade fills on a price its sender could see.** Every buy, sell, perp order, close and stop waits for a price whose every input was observed at least 10 s after the request, so a quote already sent but not yet in a block cannot fill it; a quote stamped ahead of the block time is lowered to it. What remains is the source's own delay: someone with a faster feed than Yahoo and Nasdaq knows the next desk price a few seconds early. A limit cannot be cancelled while a pending quote would fill it. A real-money version would still need a spread.
- **The ten minutes measure the updaters, not the market.** Outside US hours the sources return the last close; small perps keep trading on it at up to 2× and spot waits for the open. Updaters quote every 60 s while the market is open and every 480 s while it is closed, and never more than 480 s after the desk price. Both updaters schedule from that one on-chain stamp rather than from their own clocks, so an early quote or a slow cycle cannot pull them apart, and a pair still lands inside the 600 s limit, and within about 45 s when the indexer shows a new order or close request (at most 20 extra quotes an hour), so a trade does not wait for the slow cadence.
- **Gap risk is capped at 2×.** With isolated margin and no funding, an equal long and short held in two accounts would gain from a large gap between the close and the next open: the losing side stops at its margin while the winner is paid. While the market is closed every position above 2× is cut to 2× on a price observed after the close (or its owner adds margin), and a limit above 2× fills only on a price observed after the open, so a gap must exceed 50% before either side of a pair runs out of margin. A trader who reads weekend news cannot load up on the known close either: perps opened while the market is closed are capped at $25,000 per side of a market, so a 10% gap costs the pool at most about $2,500 per market, and a position that rode into the close cannot leave on that close. One account cannot hold both sides of a market, and each account may hold at most a fifth of a side's open interest, which bounds how much a pair split across accounts can stake on a gap. A real-money desk would still want net exposure limits or funding.
- **The admin seeds the reserve** and it is the counterparty. The fee pool earns fees only; trader wins and losses settle against the reserve and do not change the pool share price.
- **If the free reserve runs short**, a close, take-profit or closed-market cut waits until the reserve can pay it in full (a close request lapses after 15 minutes and the position stays open), and a spot sale is refunded.
- **No bank run on the pool, and no run ahead of a winner.** A withdrawal is paid only from the reserve left after what traders are owed at the current price (the profit of each open position, the value of the spot shares held and the sales waiting for a price), so an LP cannot leave with a winner's profit. While that is smaller than the pool, a withdrawal pays its shares' slice of it rather than of the pool, so leaving first pays no more than leaving last; what an early leaver leaves behind stays with the depositors who wait. `PoolWithdraw` takes a minimum payout so the haircut is never a surprise.
- **Fill order does not change entries.** Skew impact is priced on the open interest as it stood when the fill's price formed, plus what the same account opened on that side since, so the order in which a block fills different accounts' orders changes no one's entry and splitting one order into many does not avoid the impact. Splitting across accounts still does, within the per-account cap.
- **Storage deposits go to whoever frees the storage.** Placing an order locks about 0.54 GNOT of the owner's storage deposit. The keeper fills the open and the close, so Gno refunds the freed storage to the keeper, as it would to anyone who fills, stops or liquidates.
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
node --test bot/*.test.mjs ops/*.test.mjs web/src/lib/*.test.mjs
```

123 contract tests and 103 JavaScript tests. The contract tests include role checks and full caller flows: one updater unable to set or drag the price, an old or future-stamped quote, orders and closes that wait for the next price, a limit that cannot fill on the pre-open price, one updater unable to close the market or pick among honest quotes, a quote inside the 10 s lag, a limit that cannot be cancelled on a visible pending quote, the closed-market cut on a price after the close and a hedged pair that cannot farm a gap after it, one account unable to take the whole open interest, hold both sides or wait on both sides and keep the winner, at most five orders waiting per account, batch fills, cuts, stops and liquidations that skip what is not ready, spot that waits for the open, closed-market perps capped per account and per side and the cap freed by a close, partial close or liquidation, a limit over that cap that can still be cancelled while the market is closed, five accounts unable to load a known close, a position held into the close that leaves only on the first price after the open, a stop set after the close that waits for the open, a long at top leverage that stays within it at its skewed entry, partial closes that leave no dust and open interest that returns to zero, two orders on one price that get the same entry whatever their fill order, an order split in pieces that pays the same impact as one, two LPs who get the same share of a short reserve whoever leaves first, an LP who cannot leave with a winner's profit (even beside a loser on the same side), the money behind spot shares or a sale waiting for its price, a market order, spot buy or close that is refunded or dropped rather than filled on a later, better price, a close request that a cut drops, large deposits and positions that used to wrap, an instant skew round trip that must not profit, liquidation, pool share inflation, fee capture by a last-second deposit and a reserve that cannot cover a winner.

## Deploy your own

Set the module path in `gno/r/lastcall/gnomod.toml` to your own address, put your keybase in `.gnokey/` and its password in `.gnokey.pass` (both are gitignored), then:

```bash
UPDATERS=<keeper address>,<quoter address> bash deploy.sh
```

`UPDATERS` hands the price role to those keys, sets the quorum to all of them (or `QUORUM`) and removes the deployer as an updater; without it the deployer stays the only one. Rerun it with `SKIP_ADDPKG=1 SKIP_SEED=1` to change the set later. Update `desk` in `web/src/lib/chain.js`; `ops/ship.sh` reads the module path from `gnomod.toml` and hands it to every service. Publishing the realm costs about 27 GNOT, almost all of it storage deposit (100 ugnot a byte); keep 35 GNOT on the deploy key, because when the key cannot pay the deposit Onyx still reports the `addpkg` as a success but stores nothing. A price push uses about 12M gas, or 15M for the push that forms the price, and is sent with a 16M limit (0.0192 GNOT): roughly 10 GNOT a weekday and 3.5 GNOT a weekend day for each updater (60 s open, 480 s closed), plus one extra push per trade while the market is closed. Trade calls are sent with a 40M gas limit (0.048 GNOT): on a local chain with 160 open positions and 160 limit orders, opening a position used 20M and filling a limit order 26M.

`ops/ship.sh` expects three keystores, each with its own password, in `~/.config/lastcall` (the folder is `KEYS`): the keeper in `keeper-keys` and `keeper.password`, the quoter in `quoter-keys` and `quoter.password`, the demo wallet in `try-keys` and `try.password`. Each service gets only its own keystore, copied in when it starts; none can read a home directory.

`ops/ship.sh` also installs `lastcall-watch.timer`: every 5 minutes it checks the three services and Caddy, `IsFresh` for each market (an alert after two stale checks in a row), the four key balances, `/` and `/api/try`, and the bots' journal for a failed price push or faucet refusal. It asks the faucet for any key below its keep level at most every 6 hours, and posts new problems and recoveries to a Discord webhook set as `DISCORD_WEBHOOK` in `/etc/lastcall/watch.env` (at most once an hour per problem).

## Credits

Built for the Gnome Tavern hackathon. Charts by [Lightweight Charts](https://github.com/tradingview/lightweight-charts); the bell mark is `bell-ringing` from [Phosphor Icons](https://phosphoricons.com) (MIT).

## License

MIT © Unity Nodes. See [LICENSE](LICENSE).
