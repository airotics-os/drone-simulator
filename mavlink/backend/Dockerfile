# ── Node.js MAVLink Backend (TypeScript) ──────────────────────
# Lightweight Node.js service that:
#   1. Connects to ArduPilot SITL via MAVLink UDP
#   2. Parses MAVLink messages (HEARTBEAT, GPS, ATTITUDE, etc.)
#   3. Broadcasts parsed telemetry over WebSocket to the frontend
#
# Multi-stage build: compile TS with full devDeps, then ship a lean
# runtime image with only production deps and the compiled `dist/`.

# ── Build stage ───────────────────────────────────────────────
FROM node:20 AS builder
WORKDIR /app

RUN npm config set registry https://registry.npmjs.org/ \
 && npm config set fetch-retries 5 \
 && npm config set fetch-retry-mintimeout 20000 \
 && npm config set fetch-retry-maxtimeout 120000

COPY package.json package-lock.json* ./
RUN npm install

COPY tsconfig.json ./
COPY src/ ./src/
RUN npm run build

# ── Runtime stage ─────────────────────────────────────────────
FROM node:20
WORKDIR /app

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*

RUN npm config set registry https://registry.npmjs.org/ \
 && npm config set fetch-retries 5 \
 && npm config set fetch-retry-mintimeout 20000 \
 && npm config set fetch-retry-maxtimeout 120000

COPY package.json package-lock.json* ./
RUN npm install --omit=dev

COPY --from=builder /app/dist ./dist

EXPOSE 3001

CMD ["node", "dist/index.js"]
