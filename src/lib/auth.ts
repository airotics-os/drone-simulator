/**
 * Minimal operator authentication: one operator account configured by env,
 * HMAC-signed session cookies, and short-lived bridge tokens.
 *
 * Uses only Web Crypto so it runs in both the proxy and route handlers.
 *
 * Env:
 *   AUTH_SECRET        HMAC key for session cookies (required in production)
 *   OPERATOR_EMAIL     login email (default "operator")
 *   OPERATOR_PASSWORD  login password (required in production)
 *   BRIDGE_SECRET      shared with the MAVLink bridge; signs WebSocket tokens
 *
 * When AUTH_SECRET / OPERATOR_PASSWORD are unset, auth is disabled in
 * development (with a warning) and every protected route fails closed in
 * production.
 */

export const SESSION_COOKIE = "ds_session";
export const SESSION_TTL_S = 12 * 60 * 60;
export const BRIDGE_TOKEN_TTL_S = 60 * 60;

const enc = new TextEncoder();

export function authConfigured(): boolean {
  return Boolean(process.env.AUTH_SECRET && process.env.OPERATOR_PASSWORD);
}

/** Dev convenience: no auth configured outside production → open. */
export function authDisabled(): boolean {
  return !authConfigured() && process.env.NODE_ENV !== "production";
}

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): string {
  const pad = s.length % 4 ? "=".repeat(4 - (s.length % 4)) : "";
  return atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
}

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(
    await crypto.subtle.sign("HMAC", key, enc.encode(data)),
  );
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  let diff = ab.length ^ bb.length;
  const n = Math.max(ab.length, bb.length);
  for (let i = 0; i < n; i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

export interface Session {
  sub: string;
  exp: number;
}

export async function createSession(sub: string): Promise<string> {
  const secret = process.env.AUTH_SECRET!;
  const payload: Session = {
    sub,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_S,
  };
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = b64url(await hmac(secret, `session.${body}`));
  return `${body}.${sig}`;
}

export async function verifySession(
  token: string | undefined,
): Promise<Session | null> {
  const secret = process.env.AUTH_SECRET;
  if (!secret || !token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = b64url(await hmac(secret, `session.${body}`));
  if (!safeEqual(sig, expected)) return null;
  try {
    const payload = JSON.parse(b64urlDecode(body)) as Session;
    if (typeof payload.exp !== "number") return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function checkOperatorCredentials(
  email: string,
  password: string,
): Promise<boolean> {
  const wantEmail = (process.env.OPERATOR_EMAIL ?? "operator").toLowerCase();
  const wantPassword = process.env.OPERATOR_PASSWORD ?? "";
  if (!wantPassword) return false;
  // Compare both fields every time so timing does not reveal which was wrong.
  const emailOk = safeEqual(email.trim().toLowerCase(), wantEmail);
  const passOk = safeEqual(password, wantPassword);
  return emailOk && passOk;
}

/**
 * Bridge WebSocket token: "<exp>.<hex hmac>" signed with BRIDGE_SECRET over
 * "bridge:<exp>". Verified by mavlink/backend/auth.py. Returns null when no
 * BRIDGE_SECRET is configured (local SITL dev with an open bridge).
 */
export async function createBridgeToken(): Promise<string | null> {
  const secret = process.env.BRIDGE_SECRET;
  if (!secret) return null;
  const exp = Math.floor(Date.now() / 1000) + BRIDGE_TOKEN_TTL_S;
  return `${exp}.${toHex(await hmac(secret, `bridge:${exp}`))}`;
}
