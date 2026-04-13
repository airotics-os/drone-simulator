# AI-Powered Route Planning

## What It Does

Our platform automatically generates safe, optimized drone flight paths. An operator simply drops a start point, an end point, and optional waypoints on a 3D map -- the AI engine handles everything else: terrain avoidance, building clearance, no-fly zone compliance, and route optimization.

---

## Core Capabilities

### 1. Terrain-Aware Pathfinding

The system ingests high-resolution **Digital Surface Model (DSM)** data -- real-world elevation maps that include terrain, vegetation, and man-made structures. The AI converts this into a navigable grid and offers two pathfinding algorithms:

- **A\* Search** -- a proven, complete pathfinding method used in robotics and autonomous vehicles. Computes the optimal route from scratch each time.
- **D\* Lite (Incremental)** -- an incremental replanning algorithm that caches previous search results. When waypoints are edited or obstacles change, D\* Lite updates only the affected portion of the route instead of recomputing from scratch, delivering **dramatically faster** interactive route updates.

The algorithm can be selected per-request or configured globally via the `ROUTING_ALGORITHM` environment variable (default: `astar`).

**Common capabilities:**

- Automatically avoids mountains, hills, and elevated terrain
- Prefers lower-altitude corridors to conserve battery life
- Compliant with South Korean flight ceiling regulations (120m default)

### 2. Building & Obstacle Awareness

Beyond raw terrain, the system detects **individual buildings and structures** using OpenStreetMap 3D building data. Every waypoint is checked against both ground elevation and building rooftop heights, ensuring the drone never clips a structure.

- Real-time building height sampling via 3D globe engine (CesiumJS)
- Dual-layer collision detection: terrain + buildings
- Automatic altitude correction with a 25m safety margin above any detected obstacle

### 3. No-Fly Zone Enforcement

Operators can define restricted airspace zones (military areas, airports, protected sites) directly on the map. The AI treats these as **hard constraints** -- routes are guaranteed to never enter a no-fly zone.

- Draw polygon-based restricted zones on the map
- Zones are embedded directly into the pathfinding grid as impassable areas
- Route optimization also penalizes paths that come close to zone boundaries

### 4. Smart Route Optimization

When a mission involves multiple waypoints, the system optimizes the visit order to minimize total flight distance and battery consumption, while still respecting all no-fly zones.

- Nearest-neighbor + 2-opt optimization (similar to Traveling Salesman solvers)
- Reduces unnecessary backtracking
- Locks takeoff and landing points while reordering intermediate stops

### 5. Real-Time Streaming Visualization

During route computation, the operator sees the AI "thinking" in real time -- the search frontier expands across the map, and the route materializes progressively. This provides transparency into the planning process and immediate visual feedback.

- Server-Sent Events (SSE) stream planning progress to the UI
- Live frontier visualization shows explored areas
- Path preview appears before final optimization completes

---

## How It Works (High Level)

```
Operator places waypoints on the 3D map
            |
    AI analyzes terrain, buildings, and no-fly zones
            |
    A* or D* Lite algorithm finds the safest, shortest path
            |
    Path is smoothed and altitude-optimized
            |
    Collision checks verify every waypoint is safe
            |
    Optimized route is ready for mission execution
```

---

## Key Technical Differentiators

| Capability                      | Description                                                        |
| ------------------------------- | ------------------------------------------------------------------ |
| **DSM-Based Planning**          | Uses real-world elevation data, not flat-map approximations        |
| **Dual Algorithm Support**      | A\* for full computation, D\* Lite for fast incremental replanning |
| **Sub-meter Accuracy**          | Bilinear interpolation provides precise altitude at every point    |
| **Path Smoothing**              | Savitzky-Golay filtering produces flyable, drone-friendly curves   |
| **Dual Collision Layers**       | Checks both raw terrain and 3D building geometry                   |
| **Regulatory Compliance**       | Built-in altitude ceiling and no-fly zone enforcement              |
| **Streaming UX**                | Real-time visualization of the AI planning process                 |
| **Multi-Waypoint Optimization** | Automatic route ordering to minimize flight time and energy        |
| **Via-Point Routing**           | Supports mandatory intermediate stops with full terrain awareness  |
| **Session Caching**             | D\* Lite caches planner state (10-min TTL) for instant replans     |

---

## Safety Architecture

Safety is layered, not single-point:

1. **Planning layer** -- A\* / D\* Lite avoids terrain and no-fly zones during route generation
2. **Altitude layer** -- every waypoint is clamped between a safety floor and legal ceiling
3. **Collision layer** -- post-planning scan detects any remaining terrain or building conflicts
4. **Auto-correction layer** -- detected collisions are automatically resolved by raising altitude
5. **Operator layer** -- interactive elevation profile chart lets operators manually adjust any waypoint

---

## Platform Stack

| Component              | Technology                                                                     |
| ---------------------- | ------------------------------------------------------------------------------ |
| 3D Map & Visualization | CesiumJS with global terrain + OSM 3D buildings                                |
| 2D Map & Visualization | MapLibre GL JS (switchable via Map Engine Switcher)                             |
| Frontend Application   | React / Next.js 16 with Zustand state management                               |
| Route Planning Engine  | Python (FastAPI)                                                               |
| Pathfinding Algorithm  | A\* with octile heuristic + D\* Lite incremental replanning on DSM raster grid |
| Elevation Data         | High-resolution Digital Surface Model (Korean TM projection)                   |
| AI Chatbot             | Claude API (Haiku) with 38 drone operation tools                               |
| MAVLink Integration    | Node.js backend bridging SITL/real drones via WebSocket                        |
| Localization           | English + Korean (i18n via React context)                                      |
| Communication          | REST API + Server-Sent Events for real-time streaming                          |
