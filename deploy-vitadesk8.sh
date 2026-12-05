#!/usr/bin/env bash
# One-shot deploy for vitadesk8.
# Pre-reqs: deployer g1dhf7qvq8v8nx7vcr2huvgs2ppeujvc8caqcd2n has >= 30 GNOT on Onyx.
# Run from the project root:
#   bash deploy-vitadesk8.sh

set -e
ROOT="$(cd "$(dirname "$0")" && pwd)"
STAGE="$ROOT/.stage/vitadesk8"
KEY="deskdev"
HOME_DIR="$ROOT/.gnokey"
PASS_FILE="$ROOT/.gnokey.pass"
REMOTE="https://rpc.onyx.testnets.gno.land:443"
CHAIN="onyx-1"
PKG="gno.land/r/g1dhf7qvq8v8nx7vcr2huvgs2ppeujvc8caqcd2n/vitadesk8"
GNOKEY="${GNOKEY:-gnokey}"

say() { echo ""; echo "=== $* ==="; }

say "deployer balance"
"$GNOKEY" query "bank/balances/g1dhf7qvq8v8nx7vcr2huvgs2ppeujvc8caqcd2n" -remote "$REMOTE" | grep data

say "re-stage package (no _test.gno)"
rm -rf "$STAGE"; mkdir -p "$STAGE"
for f in "$ROOT/gno/r/desk"/*.gno; do
  case "$f" in *_test.gno) ;; *) cp "$f" "$STAGE"/;; esac
done
printf 'module = "%s"\ngno = "0.9"\n' "$PKG" > "$STAGE/gnomod.toml"
ls "$STAGE"

say "addpkg vitadesk8"
tr -d '\r\n' < "$PASS_FILE" | { cat; printf '\n'; } | "$GNOKEY" maketx addpkg \
  -insecure-password-stdin \
  -pkgpath "$PKG" \
  -pkgdir "$STAGE" \
  -gas-fee 1000000ugnot -gas-wanted 90000000 \
  -broadcast -chainid "$CHAIN" -remote "$REMOTE" \
  -home "$HOME_DIR" "$KEY"

say "wait for realm to go live (~20s)"
sleep 25

say "seed tUSD reserve ($1M into realm)"
tr -d '\r\n' < "$PASS_FILE" | { cat; printf '\n'; } | "$GNOKEY" maketx call \
  -insecure-password-stdin \
  -pkgpath "$PKG" -func SeedUSD -args 1000000000000 \
  -gas-fee 400000ugnot -gas-wanted 8000000 \
  -broadcast -chainid "$CHAIN" -remote "$REMOTE" \
  -home "$HOME_DIR" "$KEY"

say "deploy done — next: price bot seeds the 5 prices, then flip frontend to vitadesk8"
echo "  1) edit web/src/lib/chain.js  desk: '$PKG'"
echo "  2) edit bot/pricebot.mjs      pkgpath: '$PKG'"
echo "  3) node bot/pricebot.mjs  (or set ONCE=1 for one cycle)"
