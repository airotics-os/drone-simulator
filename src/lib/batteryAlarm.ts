/**
 * Tiered battery alarms + no-fly gate.
 *
 * Spec: first warning alarm at 50%, second at 40%, third at 30% (critical),
 * and a no-fly restriction below 25% — starting a flight/mission is blocked.
 * Alarms fire once per downward crossing (recharging above a threshold
 * re-arms it) and beep audibly; severity escalates per tier.
 */

import type { Alert } from "@/context/droneStore";

/** Below this battery %, starting a flight/mission is refused. */
export const BATTERY_NO_FLY_PERCENT = 25;

const TIERS: {
  threshold: number;
  severity: Alert["severity"];
  title: string;
  beeps: number;
}[] = [
  {
    threshold: 50,
    severity: "warning",
    title: "Battery Warning (1st)",
    beeps: 1,
  },
  {
    threshold: 40,
    severity: "warning",
    title: "Battery Warning (2nd)",
    beeps: 2,
  },
  {
    threshold: 30,
    severity: "critical",
    title: "Battery Warning (3rd)",
    beeps: 3,
  },
  {
    threshold: BATTERY_NO_FLY_PERCENT,
    severity: "critical",
    title: "Battery No-Fly",
    beeps: 4,
  },
];

type AlertPayload = Omit<Alert, "id" | "timestamp" | "acknowledged">;

/**
 * Returns the alert payloads for every tier crossed downward between
 * prevPercent → newPercent, and plays the alarm tone for the most severe one.
 */
export function batteryCrossingAlerts(
  droneId: string,
  droneName: string,
  prevPercent: number,
  newPercent: number,
): AlertPayload[] {
  if (!(newPercent < prevPercent)) return [];
  const crossed = TIERS.filter(
    (t) => prevPercent >= t.threshold && newPercent < t.threshold,
  );
  if (crossed.length === 0) return [];

  const worst = crossed[crossed.length - 1];
  playAlarm(worst.beeps, worst.severity === "critical");

  return crossed.map((t) => ({
    droneId,
    severity: t.severity,
    title: t.title,
    message:
      t.threshold === BATTERY_NO_FLY_PERCENT
        ? `${droneName} battery below ${t.threshold}% — new flights are blocked. Return and recharge.`
        : `${droneName} battery below ${t.threshold}%.`,
  }));
}

// ── Audible alarm (WebAudio, no assets) ─────────────────────────────────────

let audioCtx: AudioContext | null = null;

function playAlarm(beeps: number, critical: boolean): void {
  if (typeof window === "undefined") return;
  try {
    audioCtx ??= new AudioContext();
    // Browsers suspend AudioContext until a user gesture; resume is a no-op
    // if already running and the beep is silently skipped if still suspended.
    if (audioCtx.state === "suspended") void audioCtx.resume();
    const now = audioCtx.currentTime;
    for (let i = 0; i < beeps; i++) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "square";
      osc.frequency.value = critical ? 1175 : 880;
      const t0 = now + i * 0.28;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.12, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.22);
    }
  } catch {
    /* audio unavailable — alerts still show visually */
  }
}
