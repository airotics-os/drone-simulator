# Rust services

Cargo workspace for the simulator's backend services.

| Crate | Binary      | What it does                                                         |
| ----- | ----------- | -------------------------------------------------------------------- |
| `api` | `drone-api` | HTTP API under `/api`, operator auth, and the static host for the UI |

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
| `GET/POST /api/auto-route`, `POST /api/auto-route/stream` | Proxy to the route planner (`backend/`)                     |

Everything except `/`, static files, `/api/auth/*` and the bridge's
`POST /api/relay` needs a valid session. Unknown non-API paths serve
`STATIC_DIR/index.html`, so client-side routes work on reload.

The chat system prompt and tool definitions are in
[`api/assets/`](api/assets/) and compiled into the binary.

### Run

Run it from the **repository root**: the default `STATIC_DIR` (`dist`) and
`FLIGHT_LOGS_DIR` (`mavlink/backend/flight-logs`) are relative to the working
directory.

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

The tests drive the real router in-process against mock Anthropic,
Nominatim and route-planner servers.
