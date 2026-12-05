#!/usr/bin/env bash
#
# install-bridge-service.sh — install the RosettaDrone→Railway bridge as an
# always-on macOS launchd agent (auto-start at login, restart on crash).
#
# Prereqs: cloudflared (brew install cloudflared), plus FRONTEND_URL (your
# deployed frontend origin) and RELAY_TOKEN / BRIDGE_SECRET matching the values
# set on that frontend.
#
# Usage:
#   FRONTEND_URL=https://… RELAY_TOKEN=xxxx BRIDGE_SECRET=yyyy ./install-bridge-service.sh
#   ./install-bridge-service.sh uninstall                 # stop + remove
set -euo pipefail

LABEL="${BRIDGE_LAUNCHD_LABEL:-org.drone-simulator.rd-bridge}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BRIDGE="$SCRIPT_DIR/run-railway-bridge.sh"
BACKEND_DIR="$SCRIPT_DIR/backend"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
FRONTEND_URL="${FRONTEND_URL:-}"

# Remove agents installed under an older/different label that run this same
# bridge script, so a relabelled install never leaves two bridges running.
remove_other_bridge_agents() {
  local f
  for f in "$HOME"/Library/LaunchAgents/*rd-bridge*.plist; do
    [[ -e "$f" && "$f" != "$PLIST" ]] || continue
    grep -qF "run-railway-bridge.sh" "$f" || continue
    launchctl unload "$f" 2>/dev/null || true
    rm -f "$f"
    echo "Removed previous bridge agent: $(basename "$f")"
  done
}

if [[ "${1:-}" == "uninstall" ]]; then
  remove_other_bridge_agents
  launchctl unload "$PLIST" 2>/dev/null || true
  rm -f "$PLIST"
  echo "Uninstalled $LABEL."
  exit 0
fi

command -v cloudflared >/dev/null || { echo "Install cloudflared first: brew install cloudflared" >&2; exit 1; }
if [[ -z "$FRONTEND_URL" || -z "${RELAY_TOKEN:-}" || -z "${BRIDGE_SECRET:-}" ]]; then
  echo "Set FRONTEND_URL, RELAY_TOKEN and BRIDGE_SECRET (same values as on the frontend):" >&2
  echo "  FRONTEND_URL=https://your-frontend.example RELAY_TOKEN=xxxx BRIDGE_SECRET=yyyy ./install-bridge-service.sh" >&2
  exit 1
fi
LOG_DIR="$HOME/Library/Logs/rd-bridge"
mkdir -p "$LOG_DIR" && chmod 700 "$LOG_DIR"

# 1. Ensure the MAVLink backend has its deps in a venv.
if [[ ! -x "$BACKEND_DIR/venv/bin/python" ]]; then
  echo "Creating backend venv + installing deps..."
  python3 -m venv "$BACKEND_DIR/venv"
  "$BACKEND_DIR/venv/bin/pip" install -q -r "$BACKEND_DIR/requirements.txt"
fi

# XML-escape values written into the plist (secrets may contain & < > " ').
xml_escape() {
  local s="$1"
  s="${s//&/&amp;}"; s="${s//</&lt;}"; s="${s//>/&gt;}"
  s="${s//\"/&quot;}"; s="${s//\'/&apos;}"
  printf '%s' "$s"
}

# 2. Write the LaunchAgent. PATH includes Homebrew so cloudflared resolves.
# umask 077: the plist holds secrets and must never be readable by others,
# not even briefly before a chmod.
umask 077
BREW_BIN="$(dirname "$(command -v cloudflared)")"
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>$BRIDGE</string>
  </array>
  <key>WorkingDirectory</key><string>$SCRIPT_DIR</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>RELAY_TOKEN</key><string>$(xml_escape "$RELAY_TOKEN")</string>
    <key>BRIDGE_SECRET</key><string>$(xml_escape "$BRIDGE_SECRET")</string>
    <key>LOG_DIR</key><string>$LOG_DIR</string>
    <key>FRONTEND_URL</key><string>$(xml_escape "$FRONTEND_URL")</string>
    <key>PATH</key><string>$BREW_BIN:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$LOG_DIR/out.log</string>
  <key>StandardErrorPath</key><string>$LOG_DIR/err.log</string>
</dict>
</plist>
EOF
# The plist holds secrets: owner-only.
chmod 600 "$PLIST"

# 3. (Re)load it.
remove_other_bridge_agents
launchctl unload "$PLIST" 2>/dev/null || true
launchctl load "$PLIST"

echo "Installed + started $LABEL."
echo "  logs:      tail -f $LOG_DIR/out.log $LOG_DIR/err.log"
echo "  status:    launchctl list | grep -F \"$LABEL\""
echo "  stop:      ./install-bridge-service.sh uninstall"
echo
echo "Note: runs while this Mac is awake. Disable App Nap / enable 'prevent"
echo "sleep' (caffeinate) for true 24/7."
