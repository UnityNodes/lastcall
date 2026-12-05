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
R=gno.land/r/g1p8v5lkq5mqp7r8h8stcv4fgrwrx3zupvww9m85/lastcall/v3
GNOMCP_BIN=/path/to/gnomcp node tools/gnomcp/trade.mjs '[
  ["gno_key_generate", {"profile":"testnet"}],
  ["gno_faucet_fund",  {"profile":"testnet"}],
  ["gno_eval", {"profile":"testnet","path":"'$R'","expr":"IsFresh(\"NVDA\")"}],
  ["gno_call", {"profile":"testnet","realm":"'$R'","func":"FaucetUSD","args":[]}],
  ["gno_call", {"profile":"testnet","realm":"'$R'","func":"OpenPerp","args":["NVDA","true","720000","50000000"]}]
]'
```

`OpenPerp` takes the ticker, long (`true`) or short, the size in millionths of a
share and the margin in millionths of a tUSD. It returns the position id. Read it
back with `PerpsOf("<address>")` and close it with `ClosePerp` and the id. If the
quote is older than ten minutes the realm refuses the call. While the US market
is closed the realm accepts up to 2× (`OIOf("NVDA")` ends with the current cap).

## Recorded run, 2026-12-05 on Onyx (realm v3, a Saturday)

The agent generated its own key with `gno_key_generate` and funded it from the
agent faucet. It is not a key LastCall uses anywhere else.

| Step | Result |
|---|---|
| `gno_key_generate` | `g1rmjyzfq3s8qvusy3m7a3ewsgyjqd70a6n6lwa5` |
| `gno_faucet_fund` | tx `f8082a8156f8419ddfa2b46780c2f3fc62132ac4629f864222b2c648a2561599` |
| `IsFresh("NVDA")`, `OIOf("NVDA")` | `true`, cap `2` (market closed) |
| `gno_call FaucetUSD` | tx `7855491b6d354e69cac13d1262560ac71a224b540a148590faed1f3a519cd135`, height 1648741 |
| `gno_call OpenPerp(NVDA, true, 720000, 50000000)` | position 2, tx `5519a637b4851d61ed45865a944c8cc33b04557eb9d3aac32d6b5156631ab6b6`, height 1648742, gas 15301688 |
| `PerpsOf` | `2,NVDA,L,720000,138810000,50000000,138810000,0,76310000,0,0` |
| `gno_call ClosePerp(2)` | tx `ed8b1eb36f40da1f18f791d6b294152084dc78e903fb6d6793a0e19427a6bba8`, height 1648745 |
| `PerpsOf` | empty |
| `gno_call OpenPerp(NVDA, true, 2200000, 100000000)`, about 3× | refused in simulation: `desk: over this market's max leverage` |

The open and the close also emitted `PerpOpen` and `PerpClose` events with the
agent as owner.
