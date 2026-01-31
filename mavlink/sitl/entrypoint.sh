#!/bin/bash
# ── SITL Entrypoint ────────────────────────────────────────────
# Starts the ArduCopter SITL with configurable home location.
# Environment variables (set via docker-compose.yml):
#   VEHICLE   - Vehicle type (default: ArduCopter)
#   LAT       - Home latitude
#   LON       - Home longitude
#   ALT       - Home altitude (meters)
#   HEADING   - Home heading (degrees)
#   SPEEDUP   - Simulation speed multiplier

set -e

VEHICLE="${VEHICLE:-ArduCopter}"
LAT="${LAT:-33.9425}"
LON="${LON:--118.4081}"
ALT="${ALT:-10}"
HEADING="${HEADING:-270}"
SPEEDUP="${SPEEDUP:-1}"

HOME_STR="${LAT},${LON},${ALT},${HEADING}"

echo "============================================"
echo "  ArduPilot SITL - ${VEHICLE}"
echo "  Home: ${HOME_STR}"
echo "  Speed: ${SPEEDUP}x"
echo "============================================"

cd /ardupilot

# sim_vehicle.py handles launching the SITL binary + MAVProxy
# --out flags forward MAVLink to the backend container and host
python3 Tools/autotest/sim_vehicle.py \
    -v "${VEHICLE}" \
    --no-mavproxy \
    -L "" \
    --custom-location="${HOME_STR}" \
    -S "${SPEEDUP}" \
    --out="udp:0.0.0.0:14550" \
    --out="tcp:0.0.0.0:5760" \
    --no-rebuild
