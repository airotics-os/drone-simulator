# AI Chatbot System

The drone simulator includes an AI-powered chatbot that can control drones, manage routes, create missions, and interact with all major subsystems through natural language.

---

## Architecture

```
┌─────────────────┐  Tool calls   ┌──────────────────┐  JSON/REST  ┌──────────────────┐
│  ChatBot.tsx    │ ────────────► │  useToolExecutor │ ──────────► │  Zustand Stores  │
│  (UI component) │               │  (client-side)   │             │  (app state)     │
│                 │  Messages     │                  │             │                  │
│                 │ ◄──────────── │                  │             │                  │
└────────┬────────┘               └──────────────────┘             └──────────────────┘
         │
         │  POST /api/chat
         ▼
┌─────────────────┐
│  Next.js API    │  ← Claude Haiku (claude-haiku-4-5-20251001)
│  route.ts       │  ← System prompt + 38 tool definitions
└─────────────────┘
```

### Key Files

| File                                       | Purpose                                          |
| ------------------------------------------ | ------------------------------------------------ |
| `src/components/chatbot/ChatBot.tsx`       | Floating chat widget UI (~1000 lines)             |
| `src/app/api/chat/route.ts`               | API route — Claude API call with tool definitions |
| `src/hooks/useToolExecutor.ts`             | Client-side tool execution against Zustand stores |

### Design Decisions

- **Tool execution is client-side**: the API route returns tool call requests from Claude, and `useToolExecutor` executes them by calling `store.getState()` directly in the browser. This avoids routing store mutations through the server.
- **Floating widget**: positioned bottom-right, hidden on the login page.
- **Model**: Claude Haiku for fast, low-cost responses.

---

## Available Tools (38 total)

### Geocoding

| Tool        | Description                     |
| ----------- | ------------------------------- |
| `geocode`   | Convert place name → lat/lon    |

### Map Context

| Tool           | Description                    |
| -------------- | ------------------------------ |
| `get_map_bbox` | Get current map viewport bounds |

### Drone Management

| Tool           | Description                |
| -------------- | -------------------------- |
| `add_drone`    | Add a new drone            |
| `remove_drone` | Remove a drone             |
| `update_drone` | Update drone properties    |
| `list_drones`  | List all drones            |

### Station Management

| Tool             | Description              |
| ---------------- | ------------------------ |
| `add_station`    | Add a ground station     |
| `delete_station` | Delete a ground station  |
| `update_station` | Update station properties |
| `list_stations`  | List all stations        |

### Route Management

| Tool                     | Description                                              |
| ------------------------ | -------------------------------------------------------- |
| `add_route`              | Create a new route with waypoints                        |
| `delete_route`           | Delete a route                                           |
| `list_routes`            | List all routes                                          |
| `optimize_route`         | Reorder waypoints via TSP (nearest-neighbor + 2-opt)     |
| `fix_route_collisions`   | Raise waypoints that collide with terrain/buildings      |
| `set_flight_height`      | Set altitude tier (low/medium/high)                      |
| `terrain_route`          | Generate A* terrain-following route via Python backend    |
| `terrain_optimize_route` | Combined: TSP + terrain routing + zone avoidance         |
| `reroute_around_zones`   | JavaScript-based zone avoidance (no backend needed)      |

### Zone Management

| Tool          | Description              |
| ------------- | ------------------------ |
| `add_zone`    | Add a restricted zone    |
| `delete_zone` | Delete a restricted zone |
| `list_zones`  | List all zones           |

### Mission Management

| Tool                       | Description                                                    |
| -------------------------- | -------------------------------------------------------------- |
| `add_mission`              | Create a new mission                                           |
| `remove_mission`           | Remove a mission                                               |
| `list_missions`            | List all missions                                              |
| `assign_route_to_mission`  | Assign a route's waypoints to a mission (preferred method)     |
| `start_mission`            | Start a mission                                                |
| `pause_mission`            | Pause a running mission                                        |
| `resume_mission`           | Resume a paused mission                                        |
| `abort_mission`            | Abort a mission                                                |
| `stop_drone`               | Stop a drone immediately                                       |

### Alert Management

| Tool                | Description            |
| ------------------- | ---------------------- |
| `list_alerts`       | List all active alerts |
| `acknowledge_alert` | Acknowledge an alert   |
| `clear_all_alerts`  | Clear all alerts       |

### Simulation Control

| Tool                   | Description                  |
| ---------------------- | ---------------------------- |
| `start_simulation`     | Start the simulation         |
| `stop_simulation`      | Stop the simulation          |
| `set_simulation_speed` | Change simulation speed      |

### Navigation

| Tool              | Description              |
| ----------------- | ------------------------ |
| `navigate_to_page`| Navigate to an app page  |

---

## Route Optimization Pipeline

When the chatbot handles route optimization, it follows a specific sequence:

1. **Fix collisions first** (`fix_route_collisions`) — raise any waypoints below terrain/building height
2. **Optimize order** (`optimize_route`) — TSP reordering to minimize distance
3. **Sharp turn removal** — detects and removes waypoints causing turns > 90°
4. **Validation** — verifies waypoint count and coordinates

For terrain-aware routing, `terrain_optimize_route` combines these steps with the Python A* backend, falling back to local JavaScript optimization if the backend is unavailable.

---

## Environment Variables

```env
ANTHROPIC_API_KEY=sk-ant-...   # Required — Claude API key for chatbot
```

The chatbot is always available when the API key is configured. No additional feature flags needed.
