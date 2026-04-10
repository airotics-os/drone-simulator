import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const LOGS_DIR = path.join(
  process.cwd(),
  "mavlink",
  "backend",
  "flight-logs",
);

/**
 * GET /api/flight-logs
 *   → List all flight logs (metadata only, no telemetry array)
 *
 * GET /api/flight-logs?id=flight-2026-04-10_14-30-00-sys1
 *   → Full flight log with telemetry
 */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");

  // Ensure logs directory exists
  if (!fs.existsSync(LOGS_DIR)) {
    return NextResponse.json({ logs: [] });
  }

  // ── Single log by ID ──
  if (id) {
    // Sanitize: only allow alphanumeric, dash, underscore
    const safe = id.replace(/[^a-zA-Z0-9_-]/g, "");
    const filepath = path.join(LOGS_DIR, `${safe}.json`);

    if (!fs.existsSync(filepath)) {
      return NextResponse.json({ error: "Log not found" }, { status: 404 });
    }

    try {
      const raw = fs.readFileSync(filepath, "utf-8");
      const log = JSON.parse(raw);
      return NextResponse.json(log);
    } catch {
      return NextResponse.json(
        { error: "Failed to read log" },
        { status: 500 },
      );
    }
  }

  // ── List all logs (summary only) ──
  try {
    const files = fs
      .readdirSync(LOGS_DIR)
      .filter((f) => f.endsWith(".json"))
      .sort()
      .reverse(); // newest first

    const logs = files.map((file) => {
      try {
        const raw = fs.readFileSync(path.join(LOGS_DIR, file), "utf-8");
        const log = JSON.parse(raw);
        // Return summary without the large telemetry array
        const { telemetry, ...summary } = log;
        return {
          ...summary,
          telemetrySamples: telemetry?.length || 0,
        };
      } catch {
        return { flightId: file.replace(".json", ""), error: "parse_error" };
      }
    });

    return NextResponse.json({ logs });
  } catch {
    return NextResponse.json(
      { error: "Failed to list logs" },
      { status: 500 },
    );
  }
}

/**
 * POST /api/flight-logs
 *   → Save a simulation flight log
 */
/**
 * DELETE /api/flight-logs?id=flight-2026-04-10_14-30-00-sys1
 *   → Delete a flight log by ID
 */
export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing id parameter" }, { status: 400 });
  }

  const safe = id.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safe) {
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  }

  const filepath = path.join(LOGS_DIR, `${safe}.json`);

  if (!fs.existsSync(filepath)) {
    return NextResponse.json({ error: "Log not found" }, { status: 404 });
  }

  try {
    fs.unlinkSync(filepath);
    return NextResponse.json({ ok: true, deleted: safe });
  } catch {
    return NextResponse.json(
      { error: "Failed to delete log" },
      { status: 500 },
    );
  }
}

/**
 * POST /api/flight-logs
 *   → Save a simulation flight log
 */
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const flightId = body.flightId as string;
  if (!flightId || typeof flightId !== "string") {
    return NextResponse.json({ error: "Missing flightId" }, { status: 400 });
  }

  // Sanitize filename
  const safe = flightId.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safe) {
    return NextResponse.json({ error: "Invalid flightId" }, { status: 400 });
  }

  // Ensure directory exists
  if (!fs.existsSync(LOGS_DIR)) {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
  }

  const filepath = path.join(LOGS_DIR, `${safe}.json`);

  try {
    fs.writeFileSync(filepath, JSON.stringify(body, null, 2), "utf-8");
    return NextResponse.json({ ok: true, flightId: safe });
  } catch {
    return NextResponse.json(
      { error: "Failed to write log" },
      { status: 500 },
    );
  }
}
