#!/usr/bin/env bash
#
# run-webrtc.sh — start the low-latency WebRTC video path for the real drone.
#
# Replaces the old fMP4-over-WebSocket (/video on :3001) FPV transport with
# WebRTC/WHEP served by mediamtx. The phone (RosettaDrone) still streams
# H.264/RTP to UDP :5600 on this machine exactly as before — only the browser
# transport changes.
#
#   DJI Mini 2 -> RC -> phone (RosettaDrone)
#        --H.264/RTP UDP:5600-->  this machine (ffmpeg copy, on-demand)
#        --RTSP :8554-->  mediamtx  --WebRTC/WHEP :8889-->  browser
#
# The browser plays from:  http://<this-machine>:8889/drone/whep
# which is what NEXT_PUBLIC_DRONE_VIDEO_URL should point at (type=webrtc).
#
# Telemetry is unchanged — keep the MAVLink backend (native or SITL) running
# separately for the WS :3001 telemetry feed.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG="$SCRIPT_DIR/mediamtx-drone.yml"

# Absolute path to the RTP SDP, derived from this script's location so the repo
# is portable across machines/checkouts. mediamtx expands ${DRONE_SDP} in the
# config's runOnDemand ffmpeg command.
export DRONE_SDP="$(cd "$SCRIPT_DIR/../backend" && pwd)/stream.sdp"

command -v mediamtx >/dev/null || {
  echo "mediamtx not found — install with: brew install mediamtx" >&2
  exit 1
}
command -v ffmpeg >/dev/null || {
  echo "ffmpeg not found — install with: brew install ffmpeg" >&2
  exit 1
}

LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo 127.0.0.1)"

echo "Starting mediamtx WebRTC relay"
echo "  RosettaDrone 'Video' target : ${LAN_IP}:5600  (H.264/RTP, same as before)"
echo "  Browser WHEP URL (local)    : http://localhost:8889/drone/whep"
echo "  Browser WHEP URL (LAN)      : http://${LAN_IP}:8889/drone/whep"
echo
echo "Set in drone-simulator/.env:"
echo "  NEXT_PUBLIC_DRONE_VIDEO_URL=http://localhost:8889/drone/whep"
echo "  NEXT_PUBLIC_DRONE_VIDEO_TYPE=webrtc"
echo

exec mediamtx "$CONFIG"
