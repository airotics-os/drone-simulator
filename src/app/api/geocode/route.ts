import { NextRequest, NextResponse } from "next/server";
import { clientKey, rateLimit, tooManyRequests } from "@/lib/rateLimit";

// Nominatim's usage policy asks for an identifying User-Agent and at most
// ~1 request/second; GEOCODE_USER_AGENT should name your deployment + contact.
const USER_AGENT =
  process.env.GEOCODE_USER_AGENT ??
  "drone-simulator (https://github.com/airotics-os/drone-simulator)";

export async function GET(req: NextRequest) {
  const retry = rateLimit("geocode", clientKey(req), 30, 60_000);
  if (retry !== null) return tooManyRequests(retry);

  const query = req.nextUrl.searchParams.get("q")?.slice(0, 200);
  if (!query) {
    return NextResponse.json(
      { error: "Missing query parameter 'q'" },
      { status: 400 },
    );
  }

  try {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.set("q", query);
    url.searchParams.set("format", "json");
    url.searchParams.set("limit", "1");

    const res = await fetch(url.toString(), {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
    });

    if (!res.ok) {
      return NextResponse.json(
        { error: `Nominatim error: ${res.status}` },
        { status: 502 },
      );
    }

    const results = await res.json();

    if (!results || results.length === 0) {
      return NextResponse.json(
        { error: `No results found for "${query}"` },
        { status: 404 },
      );
    }

    const best = results[0];
    return NextResponse.json({
      latitude: parseFloat(best.lat),
      longitude: parseFloat(best.lon),
      display_name: best.display_name,
    });
  } catch (error) {
    console.error("Geocode error:", error);
    return NextResponse.json({ error: "Geocoding failed" }, { status: 502 });
  }
}
