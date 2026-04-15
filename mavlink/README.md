# MAVLink Integration

This folder contains the complete MAVLink stack for the drone simulator:

```
mavlink/
├── docker-compose.yml        # Orchestrates both services
├── README.md                 # You are here
│
├── backend/                  # Node.js MAVLink-to-WebSocket bridge
│   ├── Dockerfile
│   ├── package.json
│   └── src/
│       ├── index.js          # UDP listener + WebSocket server
│       └── mavlinkParser.js  # MAVLink v1/v2 binary parser
│
└── sitl/                     # ArduPilot SITL simulator
    ├── Dockerfile
    └── entrypoint.sh         # Configurable startup script
```

## Architecture

```
┌─────────────────┐  MAVLink/UDP  ┌─────────────────┐  JSON/WS   ┌─────────────────┐
│  ArduPilot SITL │ ────────────► │  Node.js Backend │ ─────────► │  Next.js App    │
│  (virtual drone)│               │  (mavlink-backend)│           │  (browser)      │
│  :14550         │               │  :3001           │            │  localhost:3000  │
└─────────────────┘               └─────────────────┘            └─────────────────┘
```

## Quick Start

```bash
# From this directory (mavlink/)
docker compose up --build

# The backend will be available at ws://localhost:3001
# SITL will be available at tcp://localhost:5760 (for Mission Planner/QGC)
```

## Connect the Frontend

In your `.env` file (project root):

```env
NEXT_PUBLIC_TELEMETRY_SOURCE=mavlink
NEXT_PUBLIC_MAVLINK_WS_URL=ws://localhost:3001
```

## Customizing the Home Location

Edit `docker-compose.yml` environment variables under the `sitl` service:

```yaml
environment:
  - LAT=28.6139 # New Delhi
  - LON=77.2090
  - ALT=200
  - HEADING=0
```

## Connecting a Real GCS

With the stack running, you can also connect Mission Planner or QGroundControl:

- **TCP**: `localhost:5760`
- **UDP**: `localhost:14550`

## Multi-Drone Setup

To simulate multiple drones, duplicate the `sitl` service in `docker-compose.yml`
with different container names, ports, and system IDs. The backend already tracks
drones by their MAVLink system ID.

## Development (without Docker)

```bash
# Run the backend locally
cd backend
npm install
npm run dev

# Then start SITL separately (requires ArduPilot installed locally)
sim_vehicle.py -v ArduCopter --out=udp:127.0.0.1:14550
```

# Watch docker logs mavlink-backend -f for the command flow

docker logs ardupilot-sitl --tail 20
docker logs mavlink-backend --tail 20

You can also quick-test the WebSocket from your browser console:
new WebSocket("ws://localhost:3001").onmessage = e => console.log(JSON.parse(e.data))

If you see telemetry JSON flowing, both are working.

Open your frontend in the browser, press F12 → Console tab, paste:

const ws = new WebSocket('ws://localhost:3001');
ws.onmessage = (e) => {
const msg = JSON.parse(e.data);
if (msg.type === 'telemetry') console.table(msg.drones['1']);
};
