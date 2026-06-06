#!/usr/bin/env bash
#
# fpv-test-feed.sh — fake a RosettaDrone H.264/RTP camera stream for the FPV view.
#
# The real source is the RosettaDrone phone (DJI Mini 2) sending H.264 over
# RTP to UDP:5600. When no drone is connected, run this to push a synthetic
# test pattern to the same port so the bridge's /video relay has something to
# mux — letting you demo or verify the FPV / CCTV panel end-to-end without a
# real aircraft.
#
# Pipeline this feeds:
#   this ffmpeg ──RTP/H.264 UDP:5600──▶ backend/video.py (VideoRelay)
#               ──fragmented MP4──▶ /video WebSocket :3001
#               ──MediaSource──▶ <video> in LiveVideoFeed (FPV minimap / CCTV)
#
# Prereqs:
#   • ffmpeg on PATH            (macOS: `brew install ffmpeg`)
#   • the bridge running        (cd mavlink/backend && python main.py)
#   • the frontend pointed at it: NEXT_PUBLIC_DRONE_VIDEO_URL=ws://localhost:3001/video
#     (or a published relay with NEXT_PUBLIC_TELEMETRY_SOURCE=mavlink)
#
# Then open http://localhost:3000/main → "Drone Monitor", select a drone, and a
# moving colour-bar test pattern should appear under the HUD with a LIVE badge.
#
# Usage:
#   ./fpv-test-feed.sh                 # default 1280x720 @ 30fps to 127.0.0.1:5600
#   HOST=192.168.1.50 ./fpv-test-feed.sh
#   SIZE=1920x1080 RATE=25 PORT=5600 ./fpv-test-feed.sh
#
# Stop with Ctrl-C (or: pkill -f 'rtp://.*:5600').

set -euo pipefail

HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-5600}"
SIZE="${SIZE:-1280x720}"
RATE="${RATE:-30}"
# Keyframe interval in frames. The relay starts new viewers on a keyframe, so a
# tight GOP (= RATE → one IDR/sec) makes the feed appear quickly.
GOP="${GOP:-$RATE}"

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "error: ffmpeg not found on PATH. Install it (macOS: brew install ffmpeg)." >&2
  exit 1
fi

# testsrc2 (moving pattern + colour bars) is preferred; fall back to testsrc if
# this ffmpeg build lacks it.
SRC="testsrc2=size=${SIZE}:rate=${RATE}"
if ! ffmpeg -hide_banner -f lavfi -i "$SRC" -t 0.01 -f null - >/dev/null 2>&1; then
  echo "note: testsrc2 unavailable, falling back to testsrc" >&2
  SRC="testsrc=size=${SIZE}:rate=${RATE}"
fi

echo "FPV test feed → rtp://${HOST}:${PORT}  (${SIZE} @ ${RATE}fps, GOP ${GOP})"
echo "Matches mavlink/backend/stream.sdp (payload type 96, H264). Ctrl-C to stop."

# -re paces output at real time; libx264 ultrafast/zerolatency keeps CPU + latency
# low; payload_type 96 + pkt_size 1200 match the SDP and avoid UDP fragmentation.
#
# The bitrate cap matters: an uncapped testsrc2 encodes at ~20-25 Mbps, which
# bursts RTP packets faster than the relay's ffmpeg drains them on localhost —
# they get dropped as "received too late", the muxed H.264 loses reference
# frames, and the browser decoder dies with a fatal error (bouncing the FPV
# panel back to the simulated map). ~2.5 Mbps mirrors a real DJI Mini 2 downlink
# and keeps the RTP flow smooth. main profile + no B-frames = broad MSE support.
BITRATE="${BITRATE:-2M}"
exec ffmpeg -hide_banner -loglevel warning -re \
  -f lavfi -i "$SRC" \
  -c:v libx264 -preset ultrafast -tune zerolatency -profile:v main -bf 0 \
  -pix_fmt yuv420p \
  -b:v "$BITRATE" -maxrate "$BITRATE" -bufsize "$BITRATE" \
  -g "$GOP" -keyint_min "$GOP" \
  -an -f rtp -payload_type 96 "rtp://${HOST}:${PORT}?pkt_size=1200"
