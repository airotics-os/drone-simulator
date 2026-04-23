# ── Python MAVLink Backend ────────────────────────────────────
# Service responsibilities:
#   1. Speak MAVLink over UDP to ArduPilot SITL (pymavlink)
#   2. Parse telemetry into per-drone state
#   3. Serve a WebSocket on :3001 for the Next.js frontend
#   4. Relay frontend commands back to SITL (arm, mode, mission upload)

FROM python:3.12-slim

WORKDIR /app

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
        ca-certificates \
        procps \
 && rm -rf /var/lib/apt/lists/*

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY *.py ./

EXPOSE 3001 3002

CMD ["python", "main.py"]
