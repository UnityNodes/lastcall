#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GNOKEY_BIN="${GNOKEY_BIN:-$(command -v gnokey)}"
NODE_BIN="${NODE_BIN:-$(readlink -f "$(command -v node)")}"
KEYS="${KEYS:-$HOME/.config/lastcall}"

cd "$ROOT/web"
pnpm install --frozen-lockfile
pnpm build

sudo install -d -o "$USER" -g "$USER" /var/www/lastcall /opt/lastcall /opt/lastcall/bot /opt/lastcall/ops
rsync -a --delete "$ROOT/web/dist/" /var/www/lastcall/
install -m 0644 "$ROOT"/bot/{pricebot,lib,gno,try,trylib}.mjs /opt/lastcall/bot/
install -m 0644 "$ROOT"/ops/{watch,watchlib}.mjs /opt/lastcall/ops/
install -m 0755 "$GNOKEY_BIN" /opt/lastcall/gnokey
install -m 0755 "$NODE_BIN" /opt/lastcall/node

PKG="$(sed -n 's/^module = "\(.*\)"$/\1/p' "$ROOT/gno/r/lastcall/gnomod.toml")"
sudo install -d -m 0755 /etc/lastcall
echo "PKGPATH=$PKG" | sudo tee /etc/lastcall/pkg.env >/dev/null

# Each service gets only its own keystore, copied in at start; neither sees $HOME.
for svc in keeper quoter witness try; do
  tar -C "$KEYS/$svc-keys" -cf - . | sudo sh -c "umask 077; cat > /etc/lastcall/$svc-keys.tar"
  sudo install -m 0600 "$KEYS/$svc.password" "/etc/lastcall/$svc.password"
done

UNITS=(lastcall-keeper lastcall-quoter lastcall-witness lastcall-try)
for unit in "${UNITS[@]}"; do
  sudo install -m 0644 "$ROOT/ops/$unit.service" "/etc/systemd/system/$unit.service"
done
sudo systemctl daemon-reload
sudo systemctl enable "${UNITS[@]}" >/dev/null
sudo systemctl restart "${UNITS[@]}"
for f in lastcall-watch.service lastcall-watch.timer; do
  sudo install -m 0644 "$ROOT/ops/$f" "/etc/systemd/system/$f"
done
sudo systemctl daemon-reload
sudo systemctl enable --now lastcall-watch.timer >/dev/null

BACKUP="/etc/caddy/lastcall.caddy.bak-$(date +%s)"
[ -f /etc/caddy/lastcall.caddy ] && sudo cp /etc/caddy/lastcall.caddy "$BACKUP"
SITE="$(mktemp)"
"$NODE_BIN" "$ROOT/ops/csp.mjs" "$ROOT/web/dist" "$ROOT/ops/lastcall.caddy" > "$SITE"
sudo install -m 0644 "$SITE" /etc/caddy/lastcall.caddy
rm -f "$SITE"
if ! grep -q '^import /etc/caddy/lastcall.caddy$' /etc/caddy/Caddyfile; then
  sudo cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak-lastcall-$(date +%s)"
  echo 'import /etc/caddy/lastcall.caddy' | sudo tee -a /etc/caddy/Caddyfile >/dev/null
fi
if ! sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null; then
  [ -f "$BACKUP" ] && sudo cp "$BACKUP" /etc/caddy/lastcall.caddy
  echo "Caddy rejected ops/lastcall.caddy; the previous site file is back in place" >&2
  exit 1
fi
sudo systemctl reload caddy
