import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  SESSION_COOKIE,
  authConfigured,
  authDisabled,
  verifySession,
} from "@/lib/auth";

/**
 * Gate every page and API route behind an operator session.
 *
 * Public: the login page ("/"), the auth endpoints, and the bridge's
 * POST /api/relay heartbeat (which carries its own RELAY_TOKEN).
 */
function isPublic(req: NextRequest): boolean {
  const { pathname } = req.nextUrl;
  if (pathname === "/") return true;
  if (pathname.startsWith("/api/auth/")) return true;
  if (pathname === "/api/relay" && req.method === "POST") return true;
  return false;
}

export async function proxy(req: NextRequest) {
  if (isPublic(req) || authDisabled()) return NextResponse.next();

  const isApi = req.nextUrl.pathname.startsWith("/api/");

  if (!authConfigured()) {
    // Production without AUTH_SECRET / OPERATOR_PASSWORD: fail closed.
    return isApi
      ? NextResponse.json(
          { error: "Authentication is not configured on this server" },
          { status: 503 },
        )
      : NextResponse.redirect(new URL("/", req.url));
  }

  const session = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  if (session) return NextResponse.next();

  return isApi
    ? NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    : NextResponse.redirect(new URL("/", req.url));
}

export const config = {
  // Everything except Next internals and static files (anything with an
  // extension, e.g. /Cesium/*.js, images, fonts).
  matcher: ["/((?!_next/static|_next/image|.*\\.[a-zA-Z0-9]+$).*)"],
};
