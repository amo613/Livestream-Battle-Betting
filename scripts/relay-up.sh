#!/usr/bin/env bash
# Feed-Relay + Cloudflare-Quick-Tunnel auf diesem Mac starten und die Railway-Engine auf die neue Adresse zeigen.
# Aufruf aus dem Repo: npm run relay:up   (Stoppen: npm run relay:down). Läuft weiter, wenn das Terminal zugeht;
# nach Schlaf/Neustart des Macs erneut aufrufen, weil ein Quick-Tunnel dann eine neue Adresse bekommt.
set -euo pipefail
cd "$(dirname "$0")/.."
LOG="${TMPDIR:-/tmp}/cbm-relay"; mkdir -p "$LOG"
pkill -f "src/relay.ts" 2>/dev/null || true
pkill -f "cloudflared tunnel --url" 2>/dev/null || true
sleep 1
nohup npm run relay > "$LOG/relay.log" 2>&1 &
nohup cloudflared tunnel --url http://localhost:3220 > "$LOG/tunnel.log" 2>&1 &
url=""
for _ in $(seq 1 30); do
  url=$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG/tunnel.log" | head -1 || true)
  [ -n "$url" ] && break
  sleep 2
done
[ -z "$url" ] && { echo "Keine Tunnel-Adresse bekommen, siehe $LOG/tunnel.log"; exit 1; }
sleep 3
code=$(curl -s -o /dev/null -w '%{http_code}' "$url/health" || true)
[ "$code" = "200" ] || { echo "Relay über den Tunnel nicht erreichbar (HTTP $code), siehe $LOG/relay.log"; exit 1; }
railway variable set --service @cbm/engine "TIKTOK_FEED_RELAY_URL=$url" > /dev/null
echo "Relay läuft: $url  (Logs: $LOG). Railway-Engine deployt jetzt mit der neuen Adresse neu."
