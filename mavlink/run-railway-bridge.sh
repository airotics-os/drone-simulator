#!/usr/bin/env bash
#
# run-railway-bridge.sh — bridge a real RosettaDrone Mini 2 into the
# Railway-deployed simulator frontend, designed to run always-on.
#
# Railway's public networking is HTTPS/TCP only and will not accept the
# phone's MAVLink UDP. So we run the MAVLink->WebSocket backend LOCALLY
# (on the same Wi-Fi as the phone, which CAN send it UDP) and expose only
# its WebSocket publicly through a Cloudflare quick tunnel. The tunnel URL
# changes each run, so instead of rebuilding the frontend we PUBLISH the
# current URL to the frontend's /api/relay endpoint on a heartbeat; the
# frontend resolves it at runtime (see src/app/api/relay/route.ts).
#
#   DJI Mini 2 -> RC-N1 -> phone (RosettaDrone)
#        --UDP :14550-->  this machine (mavlink/backend, same Wi-Fi)
#        --WebSocket :3001-->  cloudflared  --wss://-->  Railway frontend
#
# Usage:
#   ./run-railway-bridge.sh            # phone address auto-learned
#   ./run-railway-bridge.sh <PHONE_IP> # optional hint (rarely needed)
#
# Env:
#   FRONTEND_URL   deployed frontend origin, e.g. https://your-app.example (required)
#   RELAY_TOKEN    must match RELAY_TOKEN set on the Railway frontend
#   BRIDGE_SECRET  must match BRIDGE_SECRET on the frontend; the public
#                  WebSocket rejects any client without a token signed by it
#   PHONE_IP       optional: pin MAVLink to this phone IP (else first sender)
#   WS_PORT        local WebSocket port (default 3001)
set -euo pipefail

PHONE_IP="${1:-}"
WS_PORT="${WS_PORT:-3001}"
MAVLINK_PORT="${MAVLINK_PORT:-14550}"
FRONTEND_URL="${FRONTEND_URL:-}"
RELAY_TOKEN="${RELAY_TOKEN:-}"
BRIDGE_SECRET="${BRIDGE_SECRET:-}"
LOG_DIR="${LOG_DIR:-$HOME/Library/Logs/rd-bridge}"
mkdir -p "$LOG_DIR" && chmod 700 "$LOG_DIR"

# The WebSocket below is published to the internet; never run it open.
if [[ -z "$FRONTEND_URL" ]]; then
  echo "FRONTEND_URL is not set — point it at your deployed frontend origin." >&2
  exit 1
fi
if [[ -z "$BRIDGE_SECRET" ]]; then
  echo "BRIDGE_SECRET is not set — refusing to expose an unauthenticated bridge." >&2
  echo "Set it to the same value as BRIDGE_SECRET on the frontend." >&2
  exit 1
fi
if [[ -z "$RELAY_TOKEN" ]]; then
  echo "RELAY_TOKEN is not set — the frontend would reject the tunnel URL." >&2
  exit 1
fi
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$SCRIPT_DIR/backend"

command -v cloudflared >/dev/null || { echo "cloudflared not found — install with: brew install cloudflared" >&2; exit 1; }

# LAN IP of THIS machine — what you enter as 'GCS IP address' in RosettaDrone.
LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')"

echo "── RosettaDrone → Railway bridge ─────────────────────────────"
echo " On the phone, in RosettaDrone → Settings:"
echo "   GCS IP address : ${LAN_IP:-this-host-Wi-Fi-IP}"
echo "   Telemetry port : ${MAVLINK_PORT}"
echo "   (Video IP same, port 5600 — optional)"
echo " The phone's command address is auto-learned; no phone IP needed."
echo "──────────────────────────────────────────────────────────────"

cleanup() { kill "${BACK_PID:-}" "${TUNNEL_PID:-}" "${HB_PID:-}" 2>/dev/null || true; }
trap cleanup EXIT INT TERM

# Prefer the backend's venv (pymavlink/websockets); fall back to $PYTHON/python3.
PYBIN="$BACKEND_DIR/venv/bin/python"
[[ -x "$PYBIN" ]] || PYBIN="${PYTHON:-python3}"

# 1. MAVLink->WS backend in RosettaDrone mode (commands auto-routed to the phone).
(
  cd "$BACKEND_DIR"
  MAVLINK_TARGET=rosettadrone BRIDGE_SECRET="$BRIDGE_SECRET" \
  MAVLINK_SOURCE_IP="$PHONE_IP" WS_HOST=127.0.0.1 \
  SITL_CMD_HOST="${PHONE_IP:-0.0.0.0}" SITL_CMD_PORT="$MAVLINK_PORT" \
  MAVLINK_PORT="$MAVLINK_PORT" WS_PORT="$WS_PORT" \
    "$PYBIN" main.py
) &
BACK_PID=$!

# 2. Public WSS tunnel to the local WebSocket (Cloudflare quick tunnel).
CF_LOG="$LOG_DIR/cloudflared.log"
: >"$CF_LOG"
cloudflared tunnel --url "http://localhost:$WS_PORT" --no-autoupdate >"$CF_LOG" 2>&1 &
TUNNEL_PID=$!

# 3. Resolve the public URL from cloudflared's log.
echo "Waiting for Cloudflare tunnel..."
WSS_URL=""
for _ in $(seq 1 30); do
  URL="$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' "$CF_LOG" 2>/dev/null | head -1 || true)"
  if [[ -n "$URL" ]]; then WSS_URL="${URL/https:/wss:}"; break; fi
  sleep 1
done

if [[ -z "$WSS_URL" ]]; then
  echo "Could not read the Cloudflare tunnel URL — check $CF_LOG" >&2
  wait "$BACK_PID"
  exit 1
fi

echo
echo "════════════════════════════════════════════════════════════════"
echo " Telemetry WebSocket (public):  $WSS_URL"
echo " Publishing this URL to $FRONTEND_URL/api/relay every 30s."
echo " The frontend resolves it at runtime — no rebuild, no fixed domain."
echo "════════════════════════════════════════════════════════════════"

# 4. Heartbeat: keep the frontend pointed at the current tunnel URL.
publish() {
  curl -s -o /dev/null -m 10 -X POST "$FRONTEND_URL/api/relay" \
    -H "Content-Type: application/json" \
    -H "x-relay-token: $RELAY_TOKEN" \
    --data "{\"url\":\"$WSS_URL\"}" || true
}
(
  while kill -0 "$BACK_PID" 2>/dev/null; do
    publish
    sleep 30
  done
) &
HB_PID=$!

echo "Bridge running. Ctrl-C to stop."
wait "$BACK_PID"
