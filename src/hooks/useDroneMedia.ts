"use client";
import { useEffect, useRef } from "react";
import { useDroneStore } from "@/context/droneStore";
import { useMediaStore, type VideoStreamType } from "@/context/mediaStore";
import { fetchRelay, withBridgeToken } from "@/lib/bridgeRelay";

/**
 * Registers a live camera feed for the active drone so <LiveVideoFeed> can play
 * it in the FPV minimap and CCTV tiles.
 *
 * Stream URL resolution, in priority order:
 *   1. NEXT_PUBLIC_DRONE_VIDEO_URL — an explicit feed (ws/wss fMP4, mp4, hls,
 *      mjpeg). Type from NEXT_PUBLIC_DRONE_VIDEO_TYPE (default "auto").
 *   2. The RosettaDrone bridge: derive a "/video" WebSocket from the same relay
 *      URL the telemetry client uses (/api/relay), so live video rides the same
 *      Cloudflare tunnel. Only used when NEXT_PUBLIC_TELEMETRY_SOURCE=mavlink.
 *
 * The feed is attached to the live MAVLink-owned drone if there is one, else to
 * the currently selected drone (lets an explicit env URL be demoed on any
 * drone). With no URL resolvable, the FPV view falls back to the simulated map.
 */

const ENV_URL = process.env.NEXT_PUBLIC_DRONE_VIDEO_URL?.trim() || "";
const ENV_TYPE = (process.env.NEXT_PUBLIC_DRONE_VIDEO_TYPE?.trim() ||
  "auto") as VideoStreamType;
const TELEMETRY_SOURCE = process.env.NEXT_PUBLIC_TELEMETRY_SOURCE;

/** True when `url` is a WebSocket on the MAVLink bridge's host. */
function isBridgeUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "ws:" && u.protocol !== "wss:") return false;
    const bridge = new URL(
      process.env.NEXT_PUBLIC_MAVLINK_WS_URL || "ws://localhost:3001",
    );
    return u.host === bridge.host;
  } catch {
    return false;
  }
}

/** Turn a relay WS origin (wss://host) into its "/video" sibling path. */
function deriveVideoUrl(relayUrl: string): string {
  try {
    const u = new URL(relayUrl);
    u.pathname = "/video";
    return u.toString();
  } catch {
    return relayUrl.replace(/\/+$/, "") + "/video";
  }
}

async function resolveVideoUrl(): Promise<{
  url: string;
  type: VideoStreamType;
} | null> {
  if (ENV_URL) {
    // An explicit feed served by the bridge itself (e.g. ws://host:3001/video)
    // needs the bridge token too. Only attach it for the bridge's own host so
    // the token is never sent to a third-party video server.
    if (isBridgeUrl(ENV_URL)) {
      const { token } = await fetchRelay();
      return { url: withBridgeToken(ENV_URL, token), type: ENV_TYPE };
    }
    return { url: ENV_URL, type: ENV_TYPE };
  }
  if (TELEMETRY_SOURCE !== "mavlink") return null;
  const { url, token } = await fetchRelay();
  if (!url) return null;
  return { url: withBridgeToken(deriveVideoUrl(url), token), type: "ws-mp4" };
}

export function useDroneMedia() {
  const resolvedRef = useRef<{ url: string; type: VideoStreamType } | null>(
    null,
  );
  const targetRef = useRef<string | null>(null);

  useEffect(() => {
    // Simulation-only with no explicit feed: nothing to register.
    if (!ENV_URL && TELEMETRY_SOURCE !== "mavlink") return;

    let disposed = false;

    const applyStream = () => {
      if (disposed) return;
      const resolved = resolvedRef.current;
      const store = useDroneStore.getState();
      // Prefer the live MAVLink-owned aircraft; else the selected drone.
      const target =
        store.drones.find((d) => d.telemetrySource === "mavlink")?.id ??
        store.selectedDroneId ??
        null;

      const media = useMediaStore.getState();
      // Target changed — drop the stale stream binding.
      if (targetRef.current && targetRef.current !== target) {
        media.removeStream(targetRef.current);
      }
      targetRef.current = target;

      if (target && resolved) {
        media.setStream(target, {
          url: resolved.url,
          type: resolved.type,
          label: "LIVE",
        });
      }
    };

    // Resolve the URL now and refresh periodically (the bridge tunnel URL can
    // change). setStream is a no-op when the config is unchanged.
    const refresh = async () => {
      const resolved = await resolveVideoUrl();
      if (disposed) return;
      resolvedRef.current = resolved;
      applyStream();
    };
    refresh();
    const poll = setInterval(refresh, 30_000);

    // Re-evaluate the target drone as the fleet/selection changes.
    const unsub = useDroneStore.subscribe(applyStream);

    return () => {
      disposed = true;
      clearInterval(poll);
      unsub();
      if (targetRef.current) {
        useMediaStore.getState().removeStream(targetRef.current);
        targetRef.current = null;
      }
    };
  }, []);
}
