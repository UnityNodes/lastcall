# An agent trading on LastCall through gnomcp

[gnomcp](https://github.com/gnoverse/gno-mcp) is the gno.land MCP server. Any MCP
agent that has it can read the desk and trade on it. No LastCall code or website
is involved: the agent talks to the realm only.

`trade.mjs` is a minimal MCP stdio client. It starts `gnomcp`, sends the tool
calls given as a JSON list, prints each result and stops at the first error.
Keys, sessions and the audit log go to `tools/gnomcp/.run/` (ignored by git), or
to `GNOMCP_RUN_DIR`.

## Run it

gnomcp was built from source (`gnoverse/gno-mcp@63d7844`,
`go build ./cmd/gnomcp`). Release 0.12.3 failed on Onyx with
`simulate: tx decode error`.

```bash
R=gno.land/r/g1p8v5lkq5mqp7r8h8stcv4fgrwrx3zupvww9m85/lastcall/v10
GNOMCP_BIN=/path/to/gnomcp node tools/gnomcp/trade.mjs '[
  ["gno_key_generate", {"profile":"testnet"}],
  ["gno_faucet_fund",  {"profile":"testnet"}],
  ["gno_eval", {"profile":"testnet","path":"'$R'","expr":"IsFresh(\"NVDA\")"}],
  ["gno_call", {"profile":"testnet","realm":"'$R'","func":"FaucetUSD","args":[]}],
  ["gno_call", {"profile":"testnet","realm":"'$R'","func":"OpenPerp","args":["NVDA","true","720000","50000000"]}]
]'
```

`OpenPerp` takes the ticker, long (`true`) or short, the size in millionths of a
share and the margin in millionths of a tUSD. It returns an order id: the order
fills on the first desk price observed at least 10 s after it, usually within a minute, which
the keeper does without any further call from the agent. `OrderStatus(<id>)`
then reads `filled:<position id>` (or `refunded:<reason>` if the price moved more
than 2% against it). Read the position with `PerpsOf("<address>")` and close it
with `ClosePerp` and the position id; the close settles on the next price the
same way. If the quote is older than ten minutes the realm refuses the call.
While the US market is closed the realm accepts up to 2× (`OIOf("NVDA")` ends
with the current cap, and `AccountOIOf("<address>", "NVDA")` shows what one
account may still open).

## Recorded run, 2026-12-06 on Onyx (realm v5, a Sunday)

The agent uses its own key, generated with `gno_key_generate` and funded from the
agent faucet in the same run. It is not a key LastCall uses anywhere else.

| Step | Result |
|---|---|
| agent key | `g1usrdwzh7fdz5kkyydkr2xzf4yjajywlzafveyh` |
| `IsFresh("NVDA")`, `IsMarketOpen()` | `true`, `false` |
| `gno_call FaucetUSD` | tx `c358f5dcdeb9df8796be94a131df472c6176d2ad9994a935d435a9524322fc78`, height 1661740 |
| `gno_call OpenPerp(NVDA, true, 720000, 50000000)` | order 2, tx `a0ea2a7dcedf869aad63bcbf6c0c67110c2a1612ea6a4d1d2a74ee99fb75897a`, height 1661741, gas 15488024 |
| keeper `FillOrder(2)`, 36 s later | tx `a0cb3c2c056b64cc2f1dabb14907ce8d2a4006db74a78c156ecfcee77794326c`, height 1661751 |
| `OrderStatus(2)` | `filled:2` |
| `PerpsOf` | `2,NVDA,L,720000,138720000,50000000,138720000,0,76220009,0,0,0` |
| `gno_call ClosePerp(2)` | tx `aaf82e0e4e47f7631cab2cc8ae6f79e57dd0d7f51b72fe711f631049710b7ad0`, height 1661758 |
| keeper `FillClose(2)`, 47 s later | tx `4fc50764fb35bbc7073f2f7e43991a74bfd02e50717948c1b84aa1b0561852de`, height 1661772 |
| `PerpsOf` | empty |
| `AccountOIOf(agent, "NVDA")` | `0,0,50000000000`: no open interest, a $50,000 cap for this account on each side |
| `gno_call OpenPerp(NVDA, true, 2200000, 100000000)`, about 3× | refused in simulation: `desk: over this market's max leverage` |

The agent's own calls emitted `OrderPlace` and `CloseRequest`; the keeper's fills
emitted `OrderFill`, `PerpOpen` and `PerpClose`, all with the agent as owner.
