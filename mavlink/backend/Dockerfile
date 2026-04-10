# ── Node.js MAVLink Backend ────────────────────────────────────
# Lightweight Node.js service that:
#   1. Connects to ArduPilot SITL via MAVLink UDP
#   2. Parses MAVLink messages (HEARTBEAT, GPS, ATTITUDE, etc.)
#   3. Broadcasts parsed telemetry over WebSocket to the frontend
#
# The frontend connects to ws://localhost:3001 and receives
# structured JSON telemetry matching the DroneTelemetry interface.

# Use Debian-based image for better network stability
FROM node:20

# Set working directory
WORKDIR /app

# Install system dependencies (optional but useful for native modules)
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
    ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Configure npm for reliability
RUN npm config set registry https://registry.npmjs.org/ \
 && npm config set fetch-retries 5 \
 && npm config set fetch-retry-mintimeout 20000 \
 && npm config set fetch-retry-maxtimeout 120000 \
 && npm cache clean --force

# Copy dependency files first (for caching)
COPY package.json package-lock.json* ./

# Install dependencies (stable for Docker)
RUN npm ci --omit=dev

# Copy application source
COPY src/ ./src/

# Expose WebSocket port
EXPOSE 3001

# Start backend
CMD ["node", "src/index.js"]