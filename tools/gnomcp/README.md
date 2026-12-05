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
R=gno.land/r/g1p8v5lkq5mqp7r8h8stcv4fgrwrx3zupvww9m85/lastcall/v4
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
fills on the first desk price observed after it, usually within a minute, which
the keeper does without any further call from the agent. `OrderStatus(<id>)`
then reads `filled:<position id>` (or `refunded:<reason>` if the price moved more
than 2% against it). Read the position with `PerpsOf("<address>")` and close it
with `ClosePerp` and the position id; the close settles on the next price the
same way. If the quote is older than ten minutes the realm refuses the call.
While the US market is closed the realm accepts up to 2× (`OIOf("NVDA")` ends
with the current cap).

## Recorded run, 2026-12-05 on Onyx (realm v4, a Saturday)

The agent uses its own key, generated earlier with `gno_key_generate` and funded
from the agent faucet. It is not a key LastCall uses anywhere else.

| Step | Result |
|---|---|
| agent key | `g1rmjyzfq3s8qvusy3m7a3ewsgyjqd70a6n6lwa5` |
| `IsFresh("NVDA")`, `IsMarketOpen()` | `true`, `false` |
| `gno_call FaucetUSD` | tx `67d00db1942889f93f6d3ea8e0b695dd0b3c13ecb2a48399576b89a51d52621b`, height 1651961 |
| `gno_call OpenPerp(NVDA, true, 720000, 50000000)` | order 2, tx `637f3a5eca36ca69c4953147ba482420fda85a625ad43bf66d9861acb6e19918`, height 1651962, gas 15013864 |
| keeper `FillOrder(2)`, 42 s later | tx `bf50d162054aa6137d60ecde77714d0e9bacb6522c4eaa8564f2490e2ee63b0f`, height 1651974 |
| `OrderStatus(2)` | `filled:2` |
| `PerpsOf` | `2,NVDA,L,720000,138720000,50000000,138720000,0,76220000,0,0,0` |
| `gno_call ClosePerp(2)` | tx `cb112c515072bdb89c5def72e46d409e9b377ef0ee33a04805b46bf92dadbb85`, height 1651977 |
| keeper `FillClose(2)`, 16 s later | tx `a5661924c983e7d97d5ed9b52702857cb5e0f06b3b1aa480269e09585014d4d2`, height 1651983 |
| `PerpsOf` | empty |
| `gno_call OpenPerp(NVDA, true, 2200000, 100000000)`, about 3× | refused in simulation: `desk: over this market's max leverage` |

The agent's own calls emitted `OrderPlace` and `CloseRequest`; the keeper's fills
emitted `OrderFill`, `PerpOpen` and `PerpClose`, all with the agent as owner.
