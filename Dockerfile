# One service: drone-api (Rust) serving the built React app, /api and the
# terrain route planner (GDAL).
#   docker build -t drone-simulator .
#   docker run -p 8080:8080 -e AUTH_SECRET=… -e OPERATOR_PASSWORD=… drone-simulator

# ── 1. Frontend (web/, Vite) ──────────────────────────────────────────────────
FROM node:22-slim AS web
# Same layout as the repo, so vite.config.ts's envDir (..) is /src, which has
# no .env: settings come from the build args below.
WORKDIR /src/web
RUN corepack enable
COPY web/package.json web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY web/index.html web/vite.config.ts web/tsconfig.json ./
COPY web/public ./public
COPY web/src ./src
# VITE_* values are baked into the bundle at build time (they are public).
ARG VITE_CESIUM_ION_TOKEN
ARG VITE_OPENWEATHER_API_KEY
ARG VITE_TELEMETRY_SOURCE
ARG VITE_MAVLINK_WS_URL
ARG VITE_DRONE_VIDEO_URL
ARG VITE_DRONE_VIDEO_TYPE
# Old Next.js names, declared only so vite.config.ts can reject them with a
# "rename to VITE_*" error instead of building without them.
ARG NEXT_PUBLIC_CESIUM_ION_TOKEN
ARG NEXT_PUBLIC_OPENWEATHER_API_KEY
ARG NEXT_PUBLIC_TELEMETRY_SOURCE
ARG NEXT_PUBLIC_MAVLINK_WS_URL
ARG NEXT_PUBLIC_DRONE_VIDEO_URL
ARG NEXT_PUBLIC_DRONE_VIDEO_TYPE
RUN pnpm exec vite build

# ── 2. API server (server/, Rust) ────────────────────────────────────────────────
FROM rust:1-slim-bookworm AS api
# GDAL headers + libclang: gdal-sys generates its bindings at build time.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgdal-dev libclang-dev clang pkg-config \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY server ./server
RUN cargo build --release --locked --manifest-path server/Cargo.toml -p drone-api

# ── 3. Runtime ──────────────────────────────────────────────────────────
FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates libgdal32 \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --home /app app
WORKDIR /app
COPY --from=api /src/server/target/release/drone-api /usr/local/bin/drone-api
COPY --from=web /src/web/dist ./dist
# DSMs are not baked in: point DSM_PATH / DSM_PATH_<REGION> at bucket COGs
# (/vsis3/… with AWS_*), or mount files under /app/data.
# Flight logs saved through /api/flight-logs. Without a volume they are lost
# on redeploy; a volume mounted here must be writable by uid 10001.
RUN mkdir -p /app/flight-logs && chown app /app/flight-logs
USER app
ENV HOST=0.0.0.0 \
    PORT=8080 \
    STATIC_DIR=/app/dist \
    FLIGHT_LOGS_DIR=/app/flight-logs
EXPOSE 8080
CMD ["drone-api"]
