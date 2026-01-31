# ── Node.js MAVLink Backend ────────────────────────────────────
# Lightweight Node.js service that:
#   1. Connects to ArduPilot SITL via MAVLink UDP
#   2. Parses MAVLink messages (HEARTBEAT, GPS, ATTITUDE, etc.)
#   3. Broadcasts parsed telemetry over WebSocket to the frontend
#
# The frontend connects to ws://localhost:3001 and receives
# structured JSON telemetry matching the DroneTelemetry interface.

FROM node:20-alpine

WORKDIR /app

# Install dependencies first (layer caching)
COPY package.json package-lock.json* ./
RUN npm install --production

# Copy source code
COPY src/ ./src/

EXPOSE 3001

CMD ["node", "src/index.js"]
