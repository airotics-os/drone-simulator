import { NextRequest, NextResponse } from "next/server";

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
 */
export const dynamic = "force-dynamic";

let relayUrl: string | null = null;
let updatedAt = 0;

const STALE_MS = 90_000;
const TOKEN = process.env.RELAY_TOKEN ?? "";

export async function GET() {
  const fresh = relayUrl !== null && Date.now() - updatedAt < STALE_MS;
  return NextResponse.json({
    url: fresh ? relayUrl : null,
    ageMs: fresh ? Date.now() - updatedAt : null,
  });
}

export async function POST(req: NextRequest) {
  if (TOKEN && req.headers.get("x-relay-token") !== TOKEN) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const url = (body as { url?: unknown })?.url;
  if (typeof url !== "string" || !/^wss?:\/\/.+/.test(url)) {
    return NextResponse.json(
      { error: "body.url must be a ws:// or wss:// URL" },
      { status: 400 },
    );
  }

  relayUrl = url;
  updatedAt = Date.now();
  return NextResponse.json({ ok: true });
}
