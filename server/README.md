# Rust services

Cargo workspace for the simulator's backend services.

| Crate   | Binary      | What it does                                                              |
| ------- | ----------- | ------------------------------------------------------------------------- |
| `api`   | `drone-api` | HTTP API under `/api`, operator auth, and the static host for the UI      |
| `route` | (library)   | `drone-route`: terrain-aware 3-D route planning over a DSM, used by `api` |

Building needs GDAL 3.x with headers, and libclang (the GDAL bindings are
generated at build time): `brew install gdal llvm`, or
`apt install libgdal-dev libclang-dev pkg-config`.

## `drone-api`

Serves the API, gates every page and route behind the operator session, and
serves the built frontend (`dist/`) with a single-page-app fallback:

| Route                                                     | Purpose                                                     |
| --------------------------------------------------------- | ----------------------------------------------------------- |
| `POST /api/auth/login`                                    | Operator login (rate-limited), sets the `ds_session` cookie |
| `POST /api/auth/logout`                                   | Clears the session                                          |
| `GET /api/auth/session`                                   | Who is logged in                                            |
| `GET/POST /api/relay`                                     | Bridge tunnel URL registry + short-lived bridge tokens      |
| `POST /api/chat`                                          | AI assistant proxy to the Anthropic Messages API            |
| `GET /api/geocode`                                        | Place lookup via Nominatim                                  |
| `GET/POST/DELETE /api/flight-logs`                        | Flight logs on local disk                                   |
| `GET/POST /api/auto-route`, `POST /api/auto-route/stream` | Terrain route planning (`drone-route`), see below           |

Everything except `/`, static files, `/api/auth/*` and the bridge's
`POST /api/relay` needs a valid session. Unknown non-API paths serve
`STATIC_DIR/index.html`, so client-side routes work on reload.

The chat system prompt and tool definitions are in
[`api/assets/`](api/assets/) and compiled into the binary.

### Run

Run it from the **repository root**: the default `STATIC_DIR` (`dist`) and
`FLIGHT_LOGS_DIR` (`mavlink/backend/flight-logs`) and the DSMs (`data/*.tif`)
are relative to the working directory.

```bash
APP_ENV=development cargo run --manifest-path server/Cargo.toml -p drone-api   # http://127.0.0.1:8080
```

It reads the same variables as the rest of the project (see
[`../.env.example`](../.env.example)). Specific to this service:

| Variable             | Default                       | Meaning                                                  |
| -------------------- | ----------------------------- | -------------------------------------------------------- |
| `APP_ENV`            | production                    | `development` disables login when no credentials are set |
| `HOST` / `PORT`      | `127.0.0.1` / `8080`          | Listen address (use `HOST=0.0.0.0` in containers)        |
| `STATIC_DIR`         | `dist`                        | Built UI to serve                                        |
| `FLIGHT_LOGS_DIR`    | `mavlink/backend/flight-logs` | Where flight logs are read and written                   |
| `ANTHROPIC_MODEL`    | `claude-haiku-4-5-20251001`   | Model for the assistant                                  |
| `ANTHROPIC_BASE_URL` | `https://api.anthropic.com`   | API endpoint                                             |
| `GEOCODE_URL`        | Nominatim search              | Geocoder endpoint                                        |

An unset `APP_ENV` counts as production, so a
deployment without `AUTH_SECRET` and `OPERATOR_PASSWORD` fails closed.

### Test

```bash
cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

The tests drive the real router in-process against mock Anthropic and
Nominatim servers, and route over small GeoTIFFs they generate.

## `drone-route`

A port of the former Python/FastAPI planner. For each segment between
checkpoints (start → via points → end) it:

1. crops the DSM to the segment's bounding box plus 500 px;
2. builds a cost grid: cells whose surface is at or above `max_altitude`
   (above the lowest ground in the window, for `relative_altitude` regions)
   and no-fly zones are blocked; elsewhere higher surfaces cost more (1–10);
3. runs A\* or D\* Lite (8-connected, octile heuristic);
4. downsamples to ≤ 200 points, smooths them (Savitzky–Golay, window 15,
   order 3), and sets altitude = surface + `safety_altitude`, clamped to
   `[safety, max]` and never dropping more than `safety` metres per step.

Output is `[lon, lat, alt_msl]`. The batch endpoint returns a GeoJSON
`FeatureCollection` with one `LineString`; the stream endpoint sends
server-sent events: `start`, then per segment `segment_start`, `frontier` and
`progress` while searching, `raw_path`, `segment_done`, and finally `done`
(or `error`). Closing the stream stops the search. D\* Lite keeps the last
few searches for 10 minutes so a repeat of a route replans incrementally.

Regions and their DSMs are listed in `REGIONS` in
[`route/src/lib.rs`](route/src/lib.rs); limits come from `ROUTE_MAX_*`
(see [`../.env.example`](../.env.example)).

### Checking against the Python planner

`route/examples/route_json.rs` runs a JSON array of requests through both
endpoints and prints the results:

```bash
cargo run --release -p drone-route --example route_json < cases.json
```

It was compared with the Python planner (last in git at commit `a6ce6a4`,
`backend/`) on 16 cases across both DSMs (A\*, D\* Lite, via points, no-fly
zones, a blocked route, out-of-bounds and invalid input). The streamed events
were identical. The batch route matched Python's path cost exactly; Python's
batch endpoint used the `pathfinding` library, which sometimes picks a
different path of equal cost.
