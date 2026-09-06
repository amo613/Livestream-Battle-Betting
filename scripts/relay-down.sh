#!/usr/bin/env bash
# Feed-Relay und Quick-Tunnel auf diesem Mac beenden.
pkill -f "src/relay.ts" 2>/dev/null || true
pkill -f "cloudflared tunnel --url" 2>/dev/null || true
echo "Relay und Tunnel gestoppt. Die Railway-Engine findet bis zum nächsten relay:up keine neuen Battles."
