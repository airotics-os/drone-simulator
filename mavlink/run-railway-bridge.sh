#!/usr/bin/env bash
#
# run-railway-bridge.sh — bridge a real RosettaDrone Mini 2 into the
# Railway-deployed simulator frontend.
#
# Railway's public networking is HTTPS/TCP only and will not accept the
# phone's MAVLink UDP. So we run the MAVLink->WebSocket backend LOCALLY
# (on the same Wi-Fi as the phone, which CAN send it UDP) and expose only
# its WebSocket publicly through a Cloudflare Tunnel. The deployed frontend
# then consumes that tunnel URL.
#
#   DJI Mini 2 -> RC-N1 -> phone (RosettaDrone)
#        --UDP :14550-->  this machine (mavlink/backend, same Wi-Fi)
#        --WebSocket :3001-->  cloudflared  --wss://-->  Railway frontend
#
# Usage:
#   ./run-railway-bridge.sh <PHONE_LAN_IP>
#     PHONE_LAN_IP  the phone's Wi-Fi IP (RosettaDrone Settings -> Local IP),
#                   so backend command output is routed back to the drone.
#
# Then set the deployed frontend's NEXT_PUBLIC_MAVLINK_WS_URL to the printed
# wss:// URL and redeploy (NEXT_PUBLIC_* is inlined at build time — see
# ROSETTADRONE_BRIDGE.md "Cloud frontend + local telemetry relay").
set -euo pipefail

PHONE_IP="${1:-}"
WS_PORT="${WS_PORT:-3001}"
MAVLINK_PORT="${MAVLINK_PORT:-14550}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$SCRIPT_DIR/backend"

if [[ -z "$PHONE_IP" ]]; then
  echo "usage: $0 <PHONE_LAN_IP>   (the Mini 2 phone's Wi-Fi IP)" >&2
  exit 1
fi
command -v cloudflared >/dev/null || { echo "cloudflared not found — install with: brew install cloudflared" >&2; exit 1; }

# LAN IP of THIS machine — what you enter as 'GCS IP address' in RosettaDrone.
LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')"

echo "── RosettaDrone → Railway bridge ─────────────────────────────"
echo " On the phone, in RosettaDrone → Settings:"
echo "   GCS IP address : ${LAN_IP:-this-host-Wi-Fi-IP}"
echo "   Telemetry port : ${MAVLINK_PORT}"
echo "   (Video IP same, port 5600 — optional)"
echo "──────────────────────────────────────────────────────────────"

cleanup() { kill "${BACK_PID:-}" "${TUNNEL_PID:-}" 2>/dev/null || true; }
trap cleanup EXIT INT TERM

# 1. MAVLink->WS backend in RosettaDrone mode (commands routed to the phone).
(
  cd "$BACKEND_DIR"
  MAVLINK_TARGET=rosettadrone \
  SITL_CMD_HOST="$PHONE_IP" SITL_CMD_PORT="$MAVLINK_PORT" \
  MAVLINK_PORT="$MAVLINK_PORT" WS_PORT="$WS_PORT" \
    python main.py
) &
BACK_PID=$!

# 2. Public WSS tunnel to the local WebSocket (Cloudflare quick tunnel — no
#    account needed). For a STABLE hostname, see the named-tunnel note below.
CF_LOG=/tmp/cf-bridge.log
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

echo
echo "════════════════════════════════════════════════════════════════"
if [[ -n "$WSS_URL" ]]; then
  echo " Telemetry WebSocket (public):  $WSS_URL"
  echo
  echo " Point the deployed frontend at it (build-time var) and redeploy:"
  echo "   railway variables --service frontend --set \"NEXT_PUBLIC_MAVLINK_WS_URL=$WSS_URL\""
  echo "   railway up --service frontend --ci"
  echo
  echo " Tip: a quick-tunnel URL changes every run. For a one-time wiring,"
  echo " create a NAMED cloudflared tunnel bound to your own domain:"
  echo "   cloudflared tunnel login"
  echo "   cloudflared tunnel create rd-bridge"
  echo "   cloudflared tunnel route dns rd-bridge rd.example.com"
  echo "   cloudflared tunnel run --url http://localhost:$WS_PORT rd-bridge"
  echo " then set NEXT_PUBLIC_MAVLINK_WS_URL=wss://rd.example.com once."
else
  echo " Could not read the Cloudflare tunnel URL — check $CF_LOG"
fi
echo "════════════════════════════════════════════════════════════════"
echo "Ctrl-C to stop the bridge."
wait "$BACK_PID"
