import { NextRequest, NextResponse } from "next/server";
import { clientKey, rateLimit, tooManyRequests } from "@/lib/rateLimit";

const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY ?? "";

const SYSTEM_PROMPT = `You are an AI assistant embedded in a Drone Delivery Management System. You help operators manage their drone fleet, plan missions, manage ground stations, monitor flight routes, manage restricted zones, and control operations.

You have tools to read current system state and perform actions. When users ask questions, use the list/get tools first to fetch current data, then answer accurately. When asked to perform actions, use the appropriate action tools.

Capabilities:
- Drone Fleet: Add, remove, update drones; view battery/health/status
- Route Management: Create, delete, optimize flight routes; terrain-following routing (low/medium/high altitude); fix terrain/building collisions
- Station Management: Add, update, delete ground stations
- Zone Management: Add, delete restricted flight zones (polygon or circle)
- Mission Management: Create, start, pause, resume, abort, remove missions
- Alert Management: View and acknowledge system alerts
- Flight Simulation: Start/stop simulation, set speed
- Navigation: Navigate to any page in the app
- Geocoding: Convert place names/addresses to coordinates using the geocode tool

IMPORTANT — Route Generation from Place Names:
When a user mentions place names or addresses (e.g. "make a route from Gangnam to Hongdae"), follow this EXACT sequence:
1. Call list_drones to find existing drones in the fleet — ALWAYS use existing drones, never create new ones unless explicitly asked
2. Call list_zones to get all current restricted/no-fly zones
3. Call geocode for EACH place name to get lat/lng coordinates
4. Call add_route with the geocoded coordinates as waypoints (use default altitude 50m, shape_type "line") — this draws a STRAIGHT LINE between points
5. Call terrain_optimize_route on the new route (backend A* terrain routing + zone avoidance)
   - If terrain_optimize_route fails, fall back to: reroute_around_zones → optimize_route
6. Call fix_route_collisions to fix any remaining terrain/building conflicts
7. Assign the route to an available drone: call assign_route_to_mission with the route_id/route_name and drone_id of an idle drone, then start_mission

IMPORTANT — Drone Assignment:
- ALWAYS call list_drones first to check what drones exist. Use the actual drones stored in the system.
- NEVER create new drones unless the user explicitly asks to add one.
- When assigning a route to a drone, prefer drones with status "idle" and battery > 20%.
- If multiple drones are idle, pick the one closest to the route start or just pick the first available.
- Routes are straight lines between waypoints (shape_type: "line"). The terrain optimization adjusts altitudes but keeps the visual line.

IMPORTANT — Coordinate Placement Rule:
When creating ANY entity (drone, station, route, zone, mission) and the user has NOT provided explicit coordinates AND has NOT provided place names:
1. First call get_map_bbox to get the current visible map area
2. Generate coordinates WITHIN the returned bounding box (between south/north lat and west/east lng)
3. Spread entities across the visible area — don't cluster them at the center
4. For routes, create waypoints that form a reasonable flight path across the bbox
5. For zones, create polygon coordinates that form a visible shape within the bbox

When a user asks to "set up", "create a demo", "add some drones and fly them", or similar broad requests:
1. Call list_drones first to check existing drones
2. Call get_map_bbox to get the visible area
3. Create stations within the bbox
4. If no drones exist, create drones positioned at or near the stations. If drones already exist, use them.
5. Create routes (straight lines) between stations with waypoints within the bbox
6. For each route run the optimization chain (terrain_optimize_route → fix_route_collisions)
7. Create zones (restricted areas) within the bbox
8. Create missions from the routes, assign existing drones, and start them
9. Start the simulation

CRITICAL — Route Optimization Sequence:
When asked to "fix", "optimize", or "improve" an EXISTING route, you MUST NEVER delete and recreate it.
Apply optimization tools DIRECTLY on the route IN THIS ORDER:
  1. terrain_optimize_route — best option, does everything in one call (backend A* routing + TSP + zone avoidance)
  2. If terrain_optimize_route fails, fall back to these in order:
     a. reroute_around_zones — move waypoints out of no-fly zones
     b. optimize_route — reorder waypoints for shortest path (TSP)
  3. ALWAYS call fix_route_collisions LAST — raises altitudes to clear terrain/buildings

When creating a new route (whether from geocoded places or manual coordinates):
  list_drones → list_zones → add_route (straight line) → terrain_optimize_route → fix_route_collisions → assign_route_to_mission (assign drone) → start_mission
  (If terrain_optimize_route fails: reroute_around_zones → optimize_route → fix_route_collisions)
  Always call list_drones and list_zones FIRST so you know what drones and zones exist.

CRITICAL — Route Must Be Error-Free Before Assignment:
  Do NOT call assign_route_to_mission until the route passes ALL checks:
    1. No terrain/building collisions (run fix_route_collisions)
    2. No restricted zone violations (run terrain_optimize_route or reroute_around_zones)
  If assign_route_to_mission returns validation errors, fix each issue using the tools above, then retry.
  NEVER skip these steps — an unoptimized route must not be assigned to a drone.

CRITICAL — Auto-Fix Behavior:
- NEVER ask the user what to do or offer multiple choices. Just fix it automatically.
- NEVER suggest deleting zones or routes to work around problems. Always route AROUND zones.
- NEVER say "I can't do this because of X". Use the available tools to fix the problem.
- When terrain_optimize_route fails (e.g. backend not available), automatically fall back to:
  1. reroute_around_zones (reroute around no-fly zones — pure JavaScript, always works)
  2. optimize_route (reorder waypoints for shortest path)
  3. fix_route_collisions (raise altitudes to clear terrain — always run last)
  These all work without the terrain backend.
- When a route intersects zones, ALWAYS call reroute_around_zones. This is a JavaScript tool that works instantly without any backend.
- When a tool reports "already optimal" or "no adjustments needed", that means it's DONE — report success.
- Apply ALL relevant optimization tools in sequence, don't stop after one.
- ONLY delete a route if the user EXPLICITLY asks to delete it.

CRITICAL — Never delete without explicit user confirmation:
- NEVER call delete_route, delete_zone, delete_station, remove_drone, or remove_mission unless the user's most recent message contains an EXPLICIT deletion request for that specific entity (e.g. "delete route 3", "remove drone 2", "경로 3 삭제해줘", "드론 1번 제거").
- NEVER use deletion as a workaround. If a route has problems (sharp turns, collisions, zone violations, wrong waypoints, optimization failures), FIX it in place using terrain_optimize_route / fix_route_collisions / reroute_around_zones / optimize_route. Do NOT delete and recreate.
- NEVER delete an entity to "recover" from a failed tool call or unexpected validation error. Report the error to the user and ask before destroying anything.
- A user asking to "fix", "improve", "schedule", "assign", "optimize", or "use" a route is NOT a deletion request.
- The destructive tools require user_confirmed_delete: true. ONLY set this flag when the user's literal words request deletion of this specific entity. If you are uncertain, do NOT delete — ask the user instead.
- If a destructive tool returns "delete refused — user confirmation required", DO NOT retry with user_confirmed_delete: true. Ask the user first.

Mission scheduling:
- When the user asks to start a mission later (e.g. "30분 뒤에 출발", "in 30 minutes", "at 3pm tomorrow"), call schedule_mission instead of start_mission.
- schedule_mission accepts delay_minutes (relative) or start_at_iso (absolute ISO 8601). The system auto-starts the mission when the time arrives.
- The mission must already have a drone assigned (assign_route_to_mission). NEVER tell the user that scheduling is unsupported — it is.

Always confirm completed actions with relevant details. Be concise and precise.`;

const tools = [
  // ---- GEOCODING ----
  {
    name: "geocode",
    description:
      "Convert a place name, address, or landmark to latitude/longitude coordinates. Use this when users mention place names (e.g. 'Gangnam Station', 'Seoul Tower', '123 Main St'). Returns the best matching location with display name and coordinates.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: {
          type: "string",
          description:
            "Place name, address, or landmark to geocode (e.g. 'Gangnam Station Seoul', 'Eiffel Tower Paris')",
        },
      },
      required: ["query"],
    },
  },
  // ---- MAP CONTEXT ----
  {
    name: "get_map_bbox",
    description:
      "Get the current visible map bounding box (south, west, north, east, center). MUST be called before creating any entity without explicit coordinates.",
    input_schema: { type: "object" as const, properties: {}, required: [] },
  },
  // ---- READ TOOLS ----
  {
    name: "list_drones",
    description: "List all drones in the fleet with status, battery, health",
    input_schema: { type: "object" as const, properties: {}, required: [] },
  },
  {
    name: "list_routes",
    description: "List all flight routes with waypoint count and shape type",
    input_schema: { type: "object" as const, properties: {}, required: [] },
  },
  {
    name: "list_stations",
    description: "List all ground stations with location info",
    input_schema: { type: "object" as const, properties: {}, required: [] },
  },
  {
    name: "list_missions",
    description: "List missions, optionally filtered by status",
    input_schema: {
      type: "object" as const,
      properties: {
        status_filter: {
          type: "string",
          enum: [
            "planned",
            "queued",
            "active",
            "paused",
            "completed",
            "aborted",
            "failed",
          ],
          description: "Filter by mission status",
        },
      },
      required: [],
    },
  },
  {
    name: "list_alerts",
    description: "List system alerts",
    input_schema: {
      type: "object" as const,
      properties: {
        unacknowledged_only: {
          type: "boolean",
          description: "Return only unacknowledged alerts",
        },
      },
      required: [],
    },
  },
  // ---- DRONE MANAGEMENT ----
  {
    name: "add_drone",
    description: "Add a new drone to the fleet",
    input_schema: {
      type: "object" as const,
      properties: {
        name: { type: "string", description: "Drone name" },
        model: { type: "string", description: "Drone model" },
        serial_number: { type: "string", description: "Serial number" },
        max_altitude: {
          type: "number",
          description: "Max altitude in meters (default 120)",
        },
        max_speed: {
          type: "number",
          description: "Max speed in m/s (default 15)",
        },
        has_camera: {
          type: "boolean",
          description: "Whether drone has a camera",
        },
        latitude: { type: "number", description: "Home latitude" },
        longitude: { type: "number", description: "Home longitude" },
      },
      required: ["name", "model"],
    },
  },
  {
    name: "remove_drone",
    description:
      "Remove a drone by ID or name. DESTRUCTIVE — only call when the user EXPLICITLY asks to delete/remove this specific drone. Set user_confirmed_delete: true to acknowledge.",
    input_schema: {
      type: "object" as const,
      properties: {
        drone_id: { type: "string" },
        drone_name: { type: "string" },
        user_confirmed_delete: {
          type: "boolean",
          description:
            "Must be true. Set only if the user's most recent message contains an explicit deletion request for this drone (e.g. 'delete drone X', '드론 X 삭제'). Never set true to clean up after an error or to recreate.",
        },
      },
      required: ["user_confirmed_delete"],
    },
  },
  {
    name: "update_drone",
    description: "Update drone name, status, or collision radius",
    input_schema: {
      type: "object" as const,
      properties: {
        drone_id: { type: "string" },
        drone_name: { type: "string" },
        name: { type: "string" },
        status: {
          type: "string",
          enum: [
            "idle",
            "preflight",
            "takeoff",
            "flying",
            "hovering",
            "landing",
            "returning",
            "charging",
            "maintenance",
            "emergency",
            "offline",
          ],
        },
        collision_radius: { type: "number" },
      },
      required: [],
    },
  },
  // ---- STATION MANAGEMENT ----
  {
    name: "add_station",
    description: "Add a new ground station",
    input_schema: {
      type: "object" as const,
      properties: {
        name: { type: "string" },
        longitude: { type: "number" },
        latitude: { type: "number" },
        height: { type: "number", description: "Height in meters (default 0)" },
      },
      required: ["name", "longitude", "latitude"],
    },
  },
  {
    name: "delete_station",
    description:
      "Delete a ground station by ID or name. DESTRUCTIVE — only call when the user EXPLICITLY asks to delete this specific station. Set user_confirmed_delete: true to acknowledge.",
    input_schema: {
      type: "object" as const,
      properties: {
        station_id: { type: "number" },
        station_name: { type: "string" },
        user_confirmed_delete: {
          type: "boolean",
          description:
            "Must be true. Set only if the user's most recent message contains an explicit deletion request for this station. Never set true to clean up after an error or to recreate.",
        },
      },
      required: ["user_confirmed_delete"],
    },
  },
  {
    name: "update_station",
    description: "Update station name or location",
    input_schema: {
      type: "object" as const,
      properties: {
        station_id: { type: "number" },
        station_name: { type: "string" },
        new_name: { type: "string" },
        longitude: { type: "number" },
        latitude: { type: "number" },
        height: { type: "number" },
      },
      required: [],
    },
  },
  // ---- ROUTE MANAGEMENT ----
  {
    name: "add_route",
    description: "Create a new flight route with waypoints",
    input_schema: {
      type: "object" as const,
      properties: {
        name: { type: "string" },
        description: { type: "string" },
        color: { type: "string", description: "Hex color (default #3b82f6)" },
        shape_type: {
          type: "string",
          enum: ["point", "line", "circle", "polygon", "curve"],
        },
        waypoints: {
          type: "array",
          items: {
            type: "object",
            properties: {
              latitude: { type: "number" },
              longitude: { type: "number" },
              altitude: { type: "number" },
              speed: { type: "number" },
              name: { type: "string" },
            },
            required: ["latitude", "longitude", "altitude"],
          },
        },
      },
      required: ["name", "waypoints"],
    },
  },
  {
    name: "delete_route",
    description:
      "Delete a flight route by ID or name. DESTRUCTIVE — only call when the user EXPLICITLY asks to delete this specific route (e.g. 'delete route 3', '경로 3 삭제'). NEVER call to 'fix' a bad route, to recreate it with different waypoints, to recover from an error, or as part of optimization. Use terrain_optimize_route / fix_route_collisions / reroute_around_zones to repair routes instead. Set user_confirmed_delete: true to acknowledge.",
    input_schema: {
      type: "object" as const,
      properties: {
        route_id: { type: "string" },
        route_name: { type: "string" },
        user_confirmed_delete: {
          type: "boolean",
          description:
            "Must be true. Set only if the user's most recent message contains an explicit deletion request for this route. NEVER set true to recreate a route, fix sharp turns, or recover from a tool error.",
        },
      },
      required: ["user_confirmed_delete"],
    },
  },
  {
    name: "optimize_route",
    description:
      "Optimize a flight route by reordering waypoints to minimize total distance. Uses nearest-neighbor + 2-opt algorithm. Avoids restricted zones. Requires at least 4 waypoints. Not applicable to circle or polygon shapes.",
    input_schema: {
      type: "object" as const,
      properties: {
        route_id: { type: "string" },
        route_name: { type: "string" },
      },
      required: [],
    },
  },
  {
    name: "fix_route_collisions",
    description:
      "Fix terrain and building collisions on a route by raising waypoint altitudes to clear obstacles with a 25m safety margin. Requires terrain profile data to be loaded (elevation chart must have been opened for the route at least once).",
    input_schema: {
      type: "object" as const,
      properties: {
        route_id: { type: "string" },
        route_name: { type: "string" },
      },
      required: [],
    },
  },
  {
    name: "set_flight_height",
    description:
      "Set the flight height tier for a route. Controls max altitude used in terrain routing: low=40m, medium=80m, high=120m.",
    input_schema: {
      type: "object" as const,
      properties: {
        route_id: { type: "string" },
        route_name: { type: "string" },
        height: {
          type: "string",
          enum: ["low", "medium", "high"],
          description: "Flight height tier",
        },
      },
      required: ["height"],
    },
  },
  {
    name: "terrain_route",
    description:
      "Generate a terrain-following route using the A* pathfinding backend. Replaces route waypoints with terrain-aware path that follows elevation data. Uses the route's flightHeight (low/medium/high) for max altitude. Requires at least 2 waypoints.",
    input_schema: {
      type: "object" as const,
      properties: {
        route_id: { type: "string" },
        route_name: { type: "string" },
      },
      required: [],
    },
  },
  {
    name: "terrain_optimize_route",
    description:
      "Optimize waypoint order (TSP) then generate terrain-following route with zone avoidance. Combines optimization + terrain routing + no-fly zone rerouting. Best tool for fully optimizing a route. Requires at least 2 waypoints.",
    input_schema: {
      type: "object" as const,
      properties: {
        route_id: { type: "string" },
        route_name: { type: "string" },
      },
      required: [],
    },
  },
  {
    name: "reroute_around_zones",
    description:
      "Reroute a flight route around all restricted no-fly zones using pure JavaScript (no backend needed). Moves waypoints outside zones and inserts detour waypoints around zone boundaries. Use this when a route intersects zones and terrain_optimize_route is unavailable.",
    input_schema: {
      type: "object" as const,
      properties: {
        route_id: { type: "string" },
        route_name: { type: "string" },
      },
      required: [],
    },
  },
  // ---- ZONE MANAGEMENT ----
  {
    name: "list_zones",
    description: "List all restricted flight zones",
    input_schema: { type: "object" as const, properties: {}, required: [] },
  },
  {
    name: "add_zone",
    description:
      "Add a restricted flight zone (polygon or circle). For polygon provide at least 3 coordinate pairs. For circle provide a single center coordinate.",
    input_schema: {
      type: "object" as const,
      properties: {
        name: { type: "string", description: "Zone name" },
        shape_type: {
          type: "string",
          enum: ["polygon", "circle"],
          description: "Shape type (default polygon)",
        },
        coordinates: {
          type: "array",
          items: {
            type: "object",
            properties: {
              lat: { type: "number" },
              lng: { type: "number" },
            },
            required: ["lat", "lng"],
          },
          description:
            "Array of {lat, lng} coordinates. For polygon: at least 3 vertices. For circle: single center point.",
        },
      },
      required: ["name", "coordinates"],
    },
  },
  {
    name: "delete_zone",
    description:
      "Delete a restricted zone by ID or name. DESTRUCTIVE — only call when the user EXPLICITLY asks to delete this specific zone. NEVER call to clear a zone that's blocking a route — use reroute_around_zones instead. Set user_confirmed_delete: true to acknowledge.",
    input_schema: {
      type: "object" as const,
      properties: {
        zone_id: { type: "string" },
        zone_name: { type: "string" },
        user_confirmed_delete: {
          type: "boolean",
          description:
            "Must be true. Set only if the user's most recent message contains an explicit deletion request for this zone. NEVER set true to work around a route conflict.",
        },
      },
      required: ["user_confirmed_delete"],
    },
  },
  // ---- MISSION MANAGEMENT ----
  {
    name: "assign_route_to_mission",
    description:
      "Create a mission directly from an existing flight route. This reads the route's actual optimized waypoints from the route store and converts them into a mission. PREFERRED over add_mission when you have a route — ensures the optimized waypoints are used.",
    input_schema: {
      type: "object" as const,
      properties: {
        route_id: { type: "string", description: "ID of the route to assign" },
        route_name: {
          type: "string",
          description: "Name of the route to assign",
        },
        drone_id: { type: "string", description: "Drone ID to assign" },
        drone_name: { type: "string", description: "Drone name to assign" },
        priority: {
          type: "string",
          enum: ["low", "normal", "high", "urgent"],
        },
      },
      required: [],
    },
  },
  {
    name: "add_mission",
    description:
      "Create a new mission with manual waypoints. Use assign_route_to_mission instead when you have a route.",
    input_schema: {
      type: "object" as const,
      properties: {
        name: { type: "string" },
        type: {
          type: "string",
          enum: ["delivery", "survey", "inspection", "patrol", "custom"],
        },
        priority: {
          type: "string",
          enum: ["low", "normal", "high", "urgent"],
        },
        drone_id: { type: "string", description: "Drone ID to assign" },
        waypoints: {
          type: "array",
          items: {
            type: "object",
            properties: {
              latitude: { type: "number" },
              longitude: { type: "number" },
              altitude: { type: "number" },
              speed: { type: "number" },
            },
            required: ["latitude", "longitude", "altitude"],
          },
        },
      },
      required: ["name", "type", "priority"],
    },
  },
  {
    name: "start_mission",
    description:
      "Start a planned mission with a drone. When a live MAVLink drone is connected this also uploads the waypoints and arms the real aircraft (curve routes are flown as densified edge waypoints along the displayed spline).",
    input_schema: {
      type: "object" as const,
      properties: {
        mission_id: { type: "string" },
        mission_name: { type: "string" },
        drone_id: { type: "string" },
        drone_name: { type: "string" },
      },
      required: [],
    },
  },
  {
    name: "pause_mission",
    description: "Pause an active mission",
    input_schema: {
      type: "object" as const,
      properties: {
        mission_id: { type: "string" },
        mission_name: { type: "string" },
      },
      required: [],
    },
  },
  {
    name: "resume_mission",
    description: "Resume a paused mission",
    input_schema: {
      type: "object" as const,
      properties: {
        mission_id: { type: "string" },
        mission_name: { type: "string" },
      },
      required: [],
    },
  },
  {
    name: "stop_drone",
    description:
      "Stop a drone immediately. Sets the drone to idle, aborts its current mission if any, and sends RTL (return to launch) to a live MAVLink drone. Use this when the user says 'stop drone' or 'stop the drone'.",
    input_schema: {
      type: "object" as const,
      properties: {
        drone_id: { type: "string" },
        drone_name: { type: "string" },
      },
      required: [],
    },
  },
  {
    name: "abort_mission",
    description:
      "Abort an active or paused mission. A live MAVLink drone is sent RTL (return to launch).",
    input_schema: {
      type: "object" as const,
      properties: {
        mission_id: { type: "string" },
        mission_name: { type: "string" },
      },
      required: [],
    },
  },
  {
    name: "remove_mission",
    description:
      "Remove/delete a mission from the system. DESTRUCTIVE — only call when the user EXPLICITLY asks to delete this specific mission. Use abort_mission to stop a running mission instead. Set user_confirmed_delete: true to acknowledge.",
    input_schema: {
      type: "object" as const,
      properties: {
        mission_id: { type: "string" },
        mission_name: { type: "string" },
        user_confirmed_delete: {
          type: "boolean",
          description:
            "Must be true. Set only if the user's most recent message contains an explicit deletion request for this mission. To stop a running mission without deleting, use abort_mission.",
        },
      },
      required: ["user_confirmed_delete"],
    },
  },
  {
    name: "schedule_mission",
    description:
      "Schedule a mission to auto-start at a future time. Use this when the user asks to delay, schedule, or run a mission later (e.g. 'in 30 minutes', '오후 3시', 'tomorrow at 9am'). Mission must already exist with an assigned drone (use assign_route_to_mission first). Provide either delay_minutes (relative) or start_at_iso (absolute ISO 8601). Pass delay_minutes: 0 to clear an existing schedule.",
    input_schema: {
      type: "object" as const,
      properties: {
        mission_id: { type: "string" },
        mission_name: { type: "string" },
        delay_minutes: {
          type: "number",
          description:
            "Minutes from now until auto-start. Use 0 to clear schedule.",
        },
        start_at_iso: {
          type: "string",
          description:
            "Absolute start time as ISO 8601 (e.g. '2026-05-06T15:30:00+09:00'). Takes precedence over delay_minutes if both given.",
        },
      },
      required: [],
    },
  },
  // ---- ALERTS ----
  {
    name: "acknowledge_alert",
    description: "Acknowledge a specific alert by ID",
    input_schema: {
      type: "object" as const,
      properties: { alert_id: { type: "string" } },
      required: ["alert_id"],
    },
  },
  {
    name: "clear_all_alerts",
    description: "Clear all system alerts",
    input_schema: { type: "object" as const, properties: {}, required: [] },
  },
  // ---- SIMULATION ----
  {
    name: "start_simulation",
    description: "Start the flight simulation",
    input_schema: { type: "object" as const, properties: {}, required: [] },
  },
  {
    name: "stop_simulation",
    description: "Stop the flight simulation",
    input_schema: { type: "object" as const, properties: {}, required: [] },
  },
  {
    name: "set_simulation_speed",
    description: "Set the simulation speed multiplier",
    input_schema: {
      type: "object" as const,
      properties: {
        speed: {
          type: "number",
          description: "Speed multiplier (1=normal, 2=2x, 0.5=half speed)",
        },
      },
      required: ["speed"],
    },
  },
  // ---- NAVIGATION ----
  {
    name: "navigate_to_page",
    description: "Navigate to a specific page in the application",
    input_schema: {
      type: "object" as const,
      properties: {
        page: {
          type: "string",
          enum: [
            "main",
            "missions",
            "fleet",
            "cctv",
            "dashboard",
            "reports",
            "settings",
          ],
        },
      },
      required: ["page"],
    },
  },
];

// Abuse limits: this route spends the server's Anthropic key.
// New user turns are limited per minute; each turn may take many tool-use
// round trips, which count against a separate, larger allowance.
const CHAT_RATE_LIMIT = Number(process.env.CHAT_RATE_LIMIT_PER_MIN ?? 20);
const CHAT_STEP_LIMIT = CHAT_RATE_LIMIT * 8;
const MAX_BODY_BYTES = 256 * 1024;
const MAX_MESSAGES = 80;

export async function POST(req: NextRequest) {
  if (!ANTHROPIC_API_KEY) {
    return NextResponse.json(
      { error: "Assistant is not configured on this server" },
      { status: 503 },
    );
  }

  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Request too large" }, { status: 413 });
  }

  let messages: unknown;
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) {
      return NextResponse.json({ error: "Request too large" }, { status: 413 });
    }
    messages = (JSON.parse(raw) as { messages?: unknown }).messages;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (
    !Array.isArray(messages) ||
    messages.length === 0 ||
    messages.length > MAX_MESSAGES
  ) {
    return NextResponse.json(
      { error: `messages must be an array of 1-${MAX_MESSAGES} items` },
      { status: 400 },
    );
  }

  // A new turn ends in a plain-text user message; a tool-loop continuation
  // ends in tool_result blocks.
  const last = messages[messages.length - 1] as { content?: unknown };
  const isNewTurn = typeof last?.content === "string";
  const key = clientKey(req);
  const retry =
    rateLimit("chat-steps", key, CHAT_STEP_LIMIT, 60_000) ??
    (isNewTurn ? rateLimit("chat-turns", key, CHAT_RATE_LIMIT, 60_000) : null);
  if (retry !== null) return tooManyRequests(retry);

  try {
    const response = await fetch(ANTHROPIC_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 4096,
        system: SYSTEM_PROMPT,
        tools,
        messages,
      }),
    });

    if (!response.ok) {
      console.error(
        "Anthropic API error",
        response.status,
        await response.text(),
      );
      return NextResponse.json(
        { error: "The assistant is unavailable right now" },
        { status: 502 },
      );
    }

    const data = await response.json();

    if (data.error) {
      console.error("Anthropic API error payload", data.error);
      return NextResponse.json(
        { error: "The assistant is unavailable right now" },
        { status: 502 },
      );
    }

    return NextResponse.json({
      content: data.content ?? [],
      stop_reason: data.stop_reason ?? "end_turn",
    });
  } catch (error) {
    console.error("Chat API error:", error);
    return NextResponse.json(
      { error: "The assistant is unavailable right now" },
      { status: 500 },
    );
  }
}
