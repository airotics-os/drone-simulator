"use client";
import { useEffect, useRef } from "react";
import { useDroneStore } from "@/context/droneStore";

/**
 * Fighter-jet-style Head-Up Display overlaid on the FPV video.
 *
 * Renders an artificial horizon with a roll/pitch-driven pitch ladder, a
 * center waterline symbol, speed / altitude boxes, a heading readout and a
 * status row (battery, GPS, flight mode, signal) — the aircraft state from
 * the Stabilize screen displayed together with the live feed.
 *
 * All telemetry updates mutate DOM refs directly from a store subscription
 * (no React re-renders at telemetry rate), matching the FPV panel's pattern.
 */

const PX_PER_DEG = 2.6; // pitch ladder scale
const HUD_GREEN = "#4ade80";

const mono: React.CSSProperties = {
  fontFamily: "'JetBrains Mono', 'Fira Code', 'Consolas', monospace",
  color: HUD_GREEN,
  textShadow: "0 0 4px rgba(74,222,128,0.7)",
  lineHeight: 1,
};

const box: React.CSSProperties = {
  ...mono,
  fontSize: 11,
  fontWeight: 700,
  padding: "3px 6px",
  border: `1px solid rgba(74,222,128,0.8)`,
  background: "rgba(0,0,0,0.45)",
  borderRadius: 2,
  minWidth: 52,
  textAlign: "center",
};

/** One rung of the pitch ladder at `deg` (negative = below horizon). */
function LadderRung({ deg }: { deg: number }) {
  const major = deg % 10 === 0;
  const width = deg === 0 ? 150 : major ? 70 : 36;
  const gap = deg === 0 ? 26 : 22; // center gap so the reticle stays clear
  const dashed = deg < 0;
  const line: React.CSSProperties = {
    width: (width - gap) / 2,
    borderTop: `${deg === 0 ? 2 : 1.5}px ${dashed ? "dashed" : "solid"} ${HUD_GREEN}`,
    boxShadow: "0 0 3px rgba(74,222,128,0.6)",
  };
  return (
    <div
      style={{
        position: "absolute",
        left: "50%",
        top: `calc(50% - ${deg * PX_PER_DEG}px)`,
        transform: "translateX(-50%)",
        display: "flex",
        alignItems: "center",
        gap,
      }}
    >
      {major && deg !== 0 && (
        <span style={{ ...mono, fontSize: 8, position: "absolute", left: -18 }}>
          {Math.abs(deg)}
        </span>
      )}
      <div style={line} />
      <div style={line} />
      {major && deg !== 0 && (
        <span
          style={{ ...mono, fontSize: 8, position: "absolute", right: -18 }}
        >
          {Math.abs(deg)}
        </span>
      )}
    </div>
  );
}

const RUNGS: number[] = [];
for (let d = -30; d <= 30; d += 5) RUNGS.push(d);

export function FighterHUD({ droneId }: { droneId: string }) {
  const ladderRef = useRef<HTMLDivElement>(null);
  const hdgRef = useRef<HTMLDivElement>(null);
  const spdRef = useRef<HTMLDivElement>(null);
  const altRef = useRef<HTMLDivElement>(null);
  const vsRef = useRef<HTMLDivElement>(null);
  const batRef = useRef<HTMLSpanElement>(null);
  const gpsRef = useRef<HTMLSpanElement>(null);
  const modeRef = useRef<HTMLSpanElement>(null);
  const sigRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const apply = () => {
      const drone = useDroneStore.getState().droneMap[droneId];
      if (!drone) return;
      const t = drone.telemetry;

      if (ladderRef.current) {
        // Roll rotates the whole ladder; pitch slides it vertically. The
        // ladder moves opposite the nose (nose up → horizon drops).
        ladderRef.current.style.transform = `rotate(${-t.roll}deg) translateY(${
          t.pitch * PX_PER_DEG
        }px)`;
      }
      if (hdgRef.current) {
        hdgRef.current.textContent = `${Math.round(
          ((t.heading % 360) + 360) % 360,
        )
          .toString()
          .padStart(3, "0")}°`;
      }
      if (spdRef.current) {
        spdRef.current.textContent = t.groundSpeed.toFixed(1);
      }
      if (altRef.current) {
        altRef.current.textContent = t.altitude.toFixed(1);
      }
      if (vsRef.current) {
        const arrow =
          t.verticalSpeed > 0.2 ? "▲" : t.verticalSpeed < -0.2 ? "▼" : "—";
        vsRef.current.textContent = `${arrow} ${Math.abs(t.verticalSpeed).toFixed(1)}`;
      }
      if (batRef.current) {
        const pct = Math.round(t.batteryPercent);
        batRef.current.textContent = `BAT ${pct}%`;
        batRef.current.style.color =
          pct <= 30 ? "#ef4444" : pct <= 50 ? "#f59e0b" : HUD_GREEN;
      }
      if (gpsRef.current) {
        gpsRef.current.textContent = `GPS ${t.gpsSatellites}`;
      }
      if (modeRef.current) {
        modeRef.current.textContent =
          t.flightMode || drone.status.toUpperCase();
      }
      if (sigRef.current) {
        sigRef.current.textContent = `SIG ${Math.round(t.signalStrength)}%`;
      }
    };
    apply();
    const unsub = useDroneStore.subscribe(apply);
    return () => unsub();
  }, [droneId]);

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        zIndex: 3,
        overflow: "hidden",
      }}
    >
      {/* Pitch ladder / artificial horizon */}
      <div
        ref={ladderRef}
        style={{
          position: "absolute",
          inset: 0,
          willChange: "transform",
        }}
      >
        {RUNGS.map((d) => (
          <LadderRung key={d} deg={d} />
        ))}
      </div>

      {/* Waterline (aircraft reference) symbol — fixed at screen center */}
      <svg
        width="64"
        height="16"
        viewBox="0 0 64 16"
        style={{
          position: "absolute",
          top: "50%",
          left: "50%",
          transform: "translate(-50%, -50%)",
          filter: "drop-shadow(0 0 3px rgba(74,222,128,0.8))",
        }}
      >
        <path
          d="M2 8 H22 L28 14 L32 8 L36 14 L42 8 H62"
          fill="none"
          stroke={HUD_GREEN}
          strokeWidth="2"
        />
        <circle cx="32" cy="8" r="1.6" fill={HUD_GREEN} />
      </svg>

      {/* Heading box — top center */}
      <div
        ref={hdgRef}
        style={{
          ...box,
          position: "absolute",
          top: 6,
          left: "50%",
          transform: "translateX(-50%)",
          minWidth: 44,
        }}
      >
        ---°
      </div>

      {/* Speed box — left middle */}
      <div
        style={{
          position: "absolute",
          left: 6,
          top: "50%",
          transform: "translateY(-50%)",
          textAlign: "center",
        }}
      >
        <div style={{ ...mono, fontSize: 7, marginBottom: 2 }}>SPD m/s</div>
        <div ref={spdRef} style={box}>
          0.0
        </div>
      </div>

      {/* Altitude + vertical speed — right middle */}
      <div
        style={{
          position: "absolute",
          right: 6,
          top: "50%",
          transform: "translateY(-50%)",
          textAlign: "center",
        }}
      >
        <div style={{ ...mono, fontSize: 7, marginBottom: 2 }}>ALT m</div>
        <div ref={altRef} style={box}>
          0.0
        </div>
        <div ref={vsRef} style={{ ...mono, fontSize: 8, marginTop: 3 }}>
          — 0.0
        </div>
      </div>

      {/* Status row — bottom center: the Stabilize-screen aircraft state */}
      <div
        style={{
          position: "absolute",
          bottom: 5,
          left: "50%",
          transform: "translateX(-50%)",
          display: "flex",
          gap: 6,
          background: "rgba(0,0,0,0.45)",
          border: "1px solid rgba(74,222,128,0.5)",
          borderRadius: 2,
          padding: "2px 6px",
          whiteSpace: "nowrap",
        }}
      >
        <span ref={batRef} style={{ ...mono, fontSize: 8 }} />
        <span ref={gpsRef} style={{ ...mono, fontSize: 8 }} />
        <span ref={modeRef} style={{ ...mono, fontSize: 8 }} />
        <span ref={sigRef} style={{ ...mono, fontSize: 8 }} />
      </div>
    </div>
  );
}
