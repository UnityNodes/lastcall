# Vita price bot

Pushes real stock reference prices to the desk realm on Onyx, and writes
`web/public/candles.json` (a real series the bot has seen) for the Trade chart.

## Run

1. Get a free Finnhub key: https://finnhub.io/register (30 s, no card).
2. `cp bot/.env.example bot/.env` and paste the key into `FINNHUB_KEY=`.
3. `node bot/pricebot.mjs`

It signs `SetPrice` with the `deskdev` updater key (password from `.gnokey.pass`,
home `.gnokey`), one market at a time, every `POLL_SEC` seconds. Prices show up
live on Trade and the landing within a cycle.

Without a key it falls back to Yahoo, which rate-limits heavily — fine for a
quick look, not for sustained polling.
