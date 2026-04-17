"use client";

import { sendMavLinkCommand } from "@/lib/mavlinkWs";
import type { Waypoint } from "@/context/droneStore";

const isMavLinkEnabled = process.env.NEXT_PUBLIC_TELEMETRY_SOURCE === "mavlink";

/**
 * Returns functions to send flight commands to the SITL drone.
 * Commands are sent as JSON over WebSocket → Node.js backend → MAVLink UDP.
 *
 * Works with any user-created drone when TELEMETRY_SOURCE=mavlink.
 */
export function useMavLinkCommands() {
  function uploadAndStartMission(waypoints: Waypoint[]) {
    if (!isMavLinkEnabled) return;
    sendMavLinkCommand({
      type: "ARM_AND_START",
      systemId: 1,
      waypoints: waypoints.map((wp) => ({
        latitude: wp.latitude,
        longitude: wp.longitude,
        altitude: wp.altitude,
        mslAltitude: wp.mslAltitude,
        holdTime: wp.holdTime ?? 0,
        speed: wp.speed,
        action: wp.action,
        waypointAction: wp.waypointAction,
        yaw: wp.yaw,
        gimbalPitch: wp.gimbalPitch,
      })),
    });
  }

  function pause() {
    if (!isMavLinkEnabled) return;
    sendMavLinkCommand({ type: "PAUSE", systemId: 1 });
  }

  function resume() {
    if (!isMavLinkEnabled) return;
    sendMavLinkCommand({ type: "RESUME", systemId: 1 });
  }

  function abort() {
    if (!isMavLinkEnabled) return;
    sendMavLinkCommand({ type: "ABORT", systemId: 1 });
  }

  function land() {
    if (!isMavLinkEnabled) return;
    sendMavLinkCommand({ type: "LAND", systemId: 1 });
  }

  return {
    uploadAndStartMission,
    pause,
    resume,
    abort,
    land,
    isMavLinkEnabled,
  };
}
