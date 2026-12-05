# Security Policy

This project can command real aircraft (via the MAVLink bridge and
RosettaDrone). Please treat security issues seriously and report them
privately.

## Reporting a vulnerability

**Do not open a public issue.** Use GitHub's
[private vulnerability reporting](https://github.com/airotics-os/drone-simulator/security/advisories/new)
for this repository. Include:

- what is affected (frontend, MAVLink bridge, route planner, scripts)
- steps to reproduce or a proof of concept
- the impact you expect (e.g. unauthenticated drone control, data exposure)

We aim to acknowledge reports within 3 working days and to ship a fix or
mitigation for confirmed high-impact issues within 30 days. We will credit
reporters in the advisory unless you ask us not to.

## Supported versions

Only the latest `main` is supported. There are no maintained release branches.

## Scope

In scope:

- authentication and session handling in the Next.js app (`src/proxy.ts`,
  `src/lib/auth.ts`, `src/app/api/**`)
- the MAVLink→WebSocket bridge (`mavlink/backend/`): token checks, mission
  limits, UDP source locking, command flood guard
- the route-planner API (`backend/`)
- the bridge install/run scripts in `mavlink/`

Out of scope:

- deployments that ignore the documented security settings (for example
  running with `BRIDGE_ALLOW_NO_AUTH=1` or `ROUTE_ALLOW_NO_AUTH=1` on a public
  network, or without `AUTH_SECRET` / `OPERATOR_PASSWORD`)
- the local SITL docker stack, which binds to `127.0.0.1` and is meant for
  development only
- vulnerabilities in third-party services (map tile providers, Cloudflare
  tunnels, the Anthropic API) — report those upstream

## Operating safely

See the **Security model** section of the [README](README.md). In short:

- set `AUTH_SECRET`, `OPERATOR_PASSWORD`, `BRIDGE_SECRET`, `RELAY_TOKEN` and
  `ROUTE_API_KEY` to long random values in every deployment
- never expose the bridge WebSocket without `BRIDGE_SECRET`
- pin the drone's address with `MAVLINK_SOURCE_IP` when you can
- keep mission limits (`MISSION_MAX_*`, `MISSION_GEOFENCE`) appropriate to
  your local airspace rules

## Known advisories

`pnpm audit --prod` reports advisories in `image-size` (pulled in only by the
`texture-compressor` CLI) and `fast-xml-parser` (used only by deck.gl's WMS
loader, which this app does not use). Neither is reachable from the running
app.

This software is provided without warranty (see [LICENSE](LICENSE)). You are
responsible for flying legally and safely.
