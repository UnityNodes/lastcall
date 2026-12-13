#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
REMOTE="${REMOTE:-https://rpc.onyx.testnets.gno.land:443}"
CHAIN="${CHAINID:-onyx-1}"
KEY="${GNOKEY_KEY:-deploy}"
KEY_HOME="${GNOKEY_HOME:-$ROOT/.gnokey}"
PASS_FILE="${GNOKEY_PASS_FILE:-$ROOT/.gnokey.pass}"
GNOKEY="${GNOKEY:-gnokey}"
PKG="${PKG:-$(sed -n 's/^module = "\(.*\)"$/\1/p' "$ROOT/gno/r/lastcall/gnomod.toml")}"
SIMULATE="${SIMULATE:-test}"
ADDPKG_GAS="${ADDPKG_GAS:-150000000}"
SEED_USD="${SEED_USD:-1000000000000}"

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
find "$ROOT/gno/r/lastcall" -maxdepth 1 \( -name '*.gno' ! -name '*_test.gno' -o -name gnomod.toml \) -exec cp {} "$STAGE" \;
sed -i "s|^module = .*|module = \"$PKG\"|" "$STAGE/gnomod.toml"

tx() {
  "$GNOKEY" maketx "$@" -broadcast -simulate "$SIMULATE" -chainid "$CHAIN" -remote "$REMOTE" \
    -insecure-password-stdin -home "$KEY_HOME" "$KEY" < "$PASS_FILE"
}

fee() { echo "$(( $1 / 1000 * 12 / 10 ))ugnot"; }

if [ "${SKIP_ADDPKG:-0}" != "1" ]; then
  echo "addpkg $PKG"
  tx addpkg -pkgpath "$PKG" -pkgdir "$STAGE" -gas-wanted "$ADDPKG_GAS" -gas-fee "$(fee "$ADDPKG_GAS")"
fi

if [ "$SIMULATE" = "only" ]; then
  echo "simulate only: nothing was broadcast"
  exit 0
fi

if [ "${SKIP_SEED:-0}" != "1" ]; then
  echo "waiting for the package to go live"
  for _ in $(seq 1 60); do
    if "$GNOKEY" query vm/qfuncs -data "$PKG" -remote "$REMOTE" 2>/dev/null | grep -q SeedUSD; then break; fi
    sleep 10
  done
  tx call -pkgpath "$PKG" -func SeedUSD -args "$SEED_USD" -gas-wanted 20000000 -gas-fee "$(fee 20000000)"
fi

if [ -n "${UPDATERS:-}" ]; then
  call() { tx call -pkgpath "$PKG" -func "$1" "${@:2}" -gas-wanted 10000000 -gas-fee "$(fee 10000000)"; }
  current() { "$GNOKEY" query vm/qeval -data "$PKG.Updaters()" -remote "$REMOTE" | sed -n 's/^data: ("\(.*\)" string)$/\1/p'; }
  IFS=, read -ra WANT <<< "$UPDATERS"
  for u in "${WANT[@]}"; do
    if ! current | tr , '\n' | grep -qx "$u"; then
      echo "price updater + $u"
      call AddUpdater -args "$u"
    fi
  done
  QUORUM="${QUORUM:-${#WANT[@]}}"
  echo "quorum $QUORUM"
  call SetQuorum -args "$QUORUM"
  for u in $(current | tr , ' '); do
    if ! printf '%s\n' "${WANT[@]}" | grep -qx "$u"; then
      echo "price updater - $u"
      call RemoveUpdater -args "$u"
    fi
  done
  echo "updaters: $(current)"
fi
