/**
 * Shared WebSocket singleton for MAVLink backend communication.
 *
 * Used by both useMavLinkTelemetry (receives telemetry) and
 * useMavLinkCommands (sends flight commands) to avoid duplicate
 * connections to the same backend.
 */

let _ws: WebSocket | null = null;

export function getMavLinkWs(): WebSocket | null {
  return _ws;
}

export function setMavLinkWs(ws: WebSocket | null): void {
  _ws = ws;
}

/**
 * Send a JSON command to the MAVLink backend.
 * Silently drops the message if the WebSocket is not connected.
 */
export function sendMavLinkCommand(cmd: Record<string, unknown>): void {
  if (_ws && _ws.readyState === WebSocket.OPEN) {
    _ws.send(JSON.stringify(cmd));
  } else {
    console.warn("[MAVLink] Cannot send command — WebSocket not connected");
  }
}
