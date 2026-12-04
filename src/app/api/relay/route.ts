import { NextRequest, NextResponse } from "next/server";
import { createBridgeToken, safeEqual } from "@/lib/auth";

/**
 * Runtime registry for the live telemetry relay URL.
 *
 * An always-on local bridge (mavlink/run-railway-bridge.sh) exposes its
 * WebSocket through a Cloudflare quick tunnel whose hostname changes on each
 * restart. Rather than baking that URL into the frontend at build time
 * (NEXT_PUBLIC_*), the bridge POSTs its current URL here and the telemetry
 * client GETs it at runtime — so the tunnel can change with no rebuild.
 *
 * State is in-memory (single Railway instance). It resets on redeploy/cold
 * start, but the bridge re-publishes on a heartbeat, so it self-heals. Entries
 * older than STALE_MS are treated as gone so a dead bridge falls back to env.
 *
 * Security:
 *   GET  requires an operator session (enforced in src/proxy.ts) and also
 *        returns a short-lived token the bridge WebSocket requires.
 *   POST requires RELAY_TOKEN; with no RELAY_TOKEN configured it is refused.
 *        Only hosts matching RELAY_ALLOWED_HOSTS (default *.trycloudflare.com)
 *        are accepted, so a leaked token cannot point operators anywhere.
 */
export const dynamic = "force-dynamic";

let relayUrl: string | null = null;
let updatedAt = 0;

const STALE_MS = 90_000;

function allowedHost(host: string): boolean {
  const patterns = (process.env.RELAY_ALLOWED_HOSTS ?? "*.trycloudflare.com")
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const h = host.toLowerCase();
  return patterns.some((p) =>
    p.startsWith("*.") ? h.endsWith(p.slice(1)) : h === p,
  );
}

export async function GET() {
  const fresh = relayUrl !== null && Date.now() - updatedAt < STALE_MS;
  return NextResponse.json({
    url: fresh ? relayUrl : null,
    ageMs: fresh ? Date.now() - updatedAt : null,
    token: await createBridgeToken(),
  });
}

export async function POST(req: NextRequest) {
  const token = process.env.RELAY_TOKEN ?? "";
  if (!token) {
    return NextResponse.json(
      { error: "relay publishing disabled: RELAY_TOKEN is not set" },
      { status: 503 },
    );
  }
  if (!safeEqual(req.headers.get("x-relay-token") ?? "", token)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const raw = (body as { url?: unknown })?.url;
  let parsed: URL | null = null;
  try {
    parsed = typeof raw === "string" ? new URL(raw) : null;
  } catch {
    parsed = null;
  }
  if (!parsed || parsed.protocol !== "wss:" || !allowedHost(parsed.hostname)) {
    return NextResponse.json(
      { error: "body.url must be a wss:// URL on an allowed relay host" },
      { status: 400 },
    );
  }

  relayUrl = `${parsed.protocol}//${parsed.host}`;
  updatedAt = Date.now();
  return NextResponse.json({ ok: true });
}
