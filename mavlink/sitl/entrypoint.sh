#!/bin/bash
# ── SITL Entrypoint ────────────────────────────────────────────
set -e

LAT="${LAT:-33.9425}"
LON="${LON:--118.4081}"
ALT="${ALT:-10}"
HEADING="${HEADING:-270}"
SPEEDUP="${SPEEDUP:-1}"

HOME_STR="${LAT},${LON},${ALT},${HEADING}"

echo "============================================"
echo "  ArduPilot SITL - ArduCopter"
echo "  Home: ${HOME_STR}"
echo "  Speed: ${SPEEDUP}x"
echo "============================================"

cd /ardupilot

# sim_vehicle.py launches SITL + MAVProxy together.
# MAVProxy needs a terminal; we use 'screen' (installed in Dockerfile).
# --out forwards MAVLink to the backend container over UDP.
# SITL_BINARY is set so sim_vehicle.py doesn't try to rebuild.
export SITL_BINARY=/ardupilot/build/sitl/bin/arducopter
export PATH="/ardupilot/Tools/autotest:$PATH"

# Run sim_vehicle.py in foreground with screen providing the pty
exec screen -D -m -L bash -c "python3 Tools/autotest/sim_vehicle.py \
    -v ArduCopter \
    --custom-location='${HOME_STR}' \
    -S '${SPEEDUP}' \
    --no-rebuild \
    --out='udp:backend:14550' \
    --out='udp:host.docker.internal:14551' \
    --out='udpin:0.0.0.0:14560' \
    --no-extra-ports \
    -w 2>&1 | tee /proc/1/fd/1"
