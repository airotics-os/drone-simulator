"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";

interface SplashScreenProps {
  onComplete: () => void;
}

// Letter boundary positions as percentages of logo width
const letterStops = [
  { pct: 0, label: "start" },
  { pct: 18, label: "icon" },
  { pct: 27, label: "D" },
  { pct: 35, label: "R" },
  { pct: 43, label: "O" },
  { pct: 51, label: "N" },
  { pct: 57, label: "E" },
  { pct: 64, label: "C" },
  { pct: 71, label: "H" },
  { pct: 79, label: "A" },
  { pct: 86, label: "I" },
  { pct: 95, label: "N2" },
  { pct: 100, label: "end" },
];

// Build wavy polygon clip-path with flowing right edge
function buildWavyClip(revealPct: number, phase: number, done: boolean): string {
  if (done) return "polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)";
  if (revealPct <= 0) return "polygon(0% 0%, 0% 0%, 0% 100%, 0% 100%)";

  const segments = 24;
  const amp = 1.8;
  const freq = 5;

  const rightEdge: string[] = [];
  for (let i = 0; i <= segments; i++) {
    const yPct = (i / segments) * 100;
    const wave = Math.sin((yPct / 100) * Math.PI * freq + phase) * amp;
    const xPct = Math.min(100, Math.max(0, revealPct + wave));
    rightEdge.push(`${xPct.toFixed(2)}% ${yPct.toFixed(1)}%`);
  }

  return `polygon(0% 0%, ${rightEdge.join(", ")}, 0% 100%)`;
}

// Number of floating particles
const PARTICLE_COUNT = 28;
// Number of sparkles at the reveal edge
const SPARKLE_COUNT = 12;

// Drone propeller positions (relative to logo wrapper)
// Each drone flies in from off-screen, hovers during reveal, then flies away
const droneProps = [
  { id: 0, startX: -200, startY: -140, hoverX: -160, hoverY: -65, exitX: -280, exitY: -200, color: "#06b6d4", size: 44, delay: 0.1 },
  { id: 1, startX: 200,  startY: -150, hoverX: 180,  hoverY: -60, exitX: 320,  exitY: -220, color: "#8b5cf6", size: 38, delay: 0.3 },
  { id: 2, startX: -180, startY: 160,  hoverX: -150, hoverY: 80,  exitX: -300, exitY: 240,  color: "#06b6d4", size: 36, delay: 0.5 },
  { id: 3, startX: 220,  startY: 140,  hoverX: 185,  hoverY: 75,  exitX: 340,  exitY: 230,  color: "#8b5cf6", size: 40, delay: 0.2 },
  { id: 4, startX: 0,    startY: -180, hoverX: 10,   hoverY: -70, exitX: 0,    exitY: -260, color: "#22c55e", size: 32, delay: 0.6 },
  { id: 5, startX: 40,   startY: 180,  hoverX: 20,   hoverY: 85,  exitX: 60,   exitY: 280,  color: "#22c55e", size: 34, delay: 0.4 },
];

export default function SplashScreen({ onComplete }: SplashScreenProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const logoRef = useRef<HTMLDivElement>(null);
  const waterRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLDivElement>(null);
  const taglineRef = useRef<HTMLParagraphElement>(null);
  const particlesRef = useRef<HTMLDivElement>(null);
  const sparklesRef = useRef<HTMLDivElement>(null);
  const raysRef = useRef<HTMLDivElement>(null);
  const dronesRef = useRef<HTMLDivElement>(null);
  const penRef = useRef<HTMLDivElement>(null);
  const trailRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    const logo = logoRef.current;
    const water = waterRef.current;
    const glow = glowRef.current;
    const tagline = taglineRef.current;
    const particlesEl = particlesRef.current;
    const sparklesEl = sparklesRef.current;
    const raysEl = raysRef.current;
    const dronesEl = dronesRef.current;
    const penEl = penRef.current;
    const trailEl = trailRef.current;

    if (!container || !logo || !water || !glow || !tagline || !particlesEl || !sparklesEl || !raysEl || !dronesEl || !penEl || !trailEl) {
      setTimeout(onComplete, 100);
      return;
    }

    const state = { revealPct: 0, phase: 0, done: false };

    const updateClip = () => {
      state.phase += 0.1;
      const clip = buildWavyClip(state.revealPct, state.phase, state.done);
      logo.style.clipPath = clip;
      water.style.clipPath = clip;

      // Move pen cursor & grow trail with reveal
      if (!state.done && state.revealPct > 0) {
        penEl.style.left = `${state.revealPct}%`;
        trailEl.style.width = `${state.revealPct}%`;
      }
    };

    gsap.ticker.add(updateClip);

    // Get particle & sparkle elements
    const particles = particlesEl.querySelectorAll(".particle");
    const sparkles = sparklesEl.querySelectorAll(".sparkle");

    const ctx = gsap.context(() => {
      gsap.set(logo, { clipPath: "polygon(0% 0%, 0% 0%, 0% 100%, 0% 100%)" });
      gsap.set(water, { clipPath: "polygon(0% 0%, 0% 0%, 0% 100%, 0% 100%)", opacity: 0 });
      gsap.set(glow, { opacity: 0 });
      gsap.set(tagline, { opacity: 0, y: 15 });
      gsap.set(particles, { opacity: 0, y: 0, scale: 0 });
      gsap.set(sparkles, { opacity: 0, scale: 0 });
      gsap.set(raysEl, { opacity: 0, scale: 0.6, rotation: 0 });
      gsap.set(penEl, { opacity: 0, left: "0%", scale: 0.5 });
      gsap.set(trailEl, { opacity: 0, width: "0%" });

      // Init drones at start positions
      const droneEls = dronesEl.querySelectorAll<HTMLElement>(".mini-drone");
      droneEls.forEach((el, i) => {
        const d = droneProps[i];
        if (d) gsap.set(el, { x: d.startX, y: d.startY, opacity: 0, scale: 0.5 });
      });

      const tl = gsap.timeline({
        onComplete: () => {
          gsap.ticker.remove(updateClip);
          gsap.to(container, {
            opacity: 0,
            duration: 0.4,
            ease: "power2.inOut",
            onComplete: onComplete,
          });
        },
      });

      // Background glow starts
      tl.to(glow, { opacity: 0.2, duration: 0.4 }, 0);
      tl.to(water, { opacity: 1, duration: 0.3 }, 0.1);

      // --- Drones fly in ---
      droneEls.forEach((el, i) => {
        const d = droneProps[i];
        if (!d) return;
        // Fly in
        tl.to(el, {
          x: d.hoverX,
          y: d.hoverY,
          opacity: 1,
          scale: 1,
          duration: 0.8,
          ease: "power2.out",
        }, 0.1 + d.delay);

        // Hover bobbing (repeating)
        gsap.to(el, {
          y: d.hoverY - 6,
          duration: 0.8 + i * 0.15,
          ease: "sine.inOut",
          yoyo: true,
          repeat: -1,
          delay: 0.9 + d.delay,
        });
      });

      // --- Pen cursor & trail appear ---
      tl.to(penEl, { opacity: 1, scale: 1, duration: 0.3, ease: "power2.out" }, 0.2);
      tl.to(trailEl, { opacity: 1, duration: 0.3, ease: "power2.out" }, 0.2);

      // --- Flow letter by letter ---
      let time = 0.3;

      for (let i = 1; i < letterStops.length; i++) {
        const stop = letterStops[i];
        const isIcon = i === 1;

        const dur = isIcon ? 0.8 : 0.3;
        const pause = isIcon ? 0.12 : 0.05;

        tl.to(state, {
          revealPct: stop.pct,
          duration: dur,
          ease: "power2.out",
        }, time);

        tl.to(glow, {
          opacity: 0.15 + (stop.pct / 100) * 0.4,
          duration: dur,
          ease: "none",
        }, time);

        // --- Sparkles burst at the reveal edge for each letter ---
        if (i > 1) {
          const sparkleSubset = Array.from(sparkles).slice(
            ((i - 2) % SPARKLE_COUNT),
            ((i - 2) % SPARKLE_COUNT) + 3
          );
          sparkleSubset.forEach((sp, si) => {
            const xPos = stop.pct;
            const yPos = 20 + Math.random() * 60;
            gsap.set(sp, { left: `${xPos}%`, top: `${yPos}%` });

            tl.to(sp, {
              opacity: 1,
              scale: 1 + Math.random() * 0.5,
              duration: 0.15,
              ease: "power2.out",
            }, time + si * 0.04);

            tl.to(sp, {
              opacity: 0,
              scale: 0,
              y: -(10 + Math.random() * 20),
              x: (Math.random() - 0.5) * 30,
              duration: 0.4,
              ease: "power2.in",
            }, time + 0.15 + si * 0.04);
          });
        }

        time += dur + pause;
      }

      // --- Floating particles during the reveal ---
      particles.forEach((p, i) => {
        const startTime = 0.5 + (i / PARTICLE_COUNT) * 3.5;
        const xPos = 5 + Math.random() * 90;
        const dur = 1.5 + Math.random() * 1.5;
        const size = 0.5 + Math.random() * 1;

        gsap.set(p, {
          left: `${xPos}%`,
          bottom: "-5%",
          scale: size,
        });

        tl.to(p, {
          opacity: 0.4 + Math.random() * 0.4,
          scale: size,
          duration: 0.2,
        }, startTime);

        tl.to(p, {
          y: -(80 + Math.random() * 100),
          x: (Math.random() - 0.5) * 40,
          duration: dur,
          ease: "power1.out",
        }, startTime);

        tl.to(p, {
          opacity: 0,
          scale: 0,
          duration: 0.4,
          ease: "power2.in",
        }, startTime + dur - 0.4);
      });

      // --- All letters revealed ---
      const endTime = time;

      tl.call(() => { state.done = true; }, [], endTime);

      // --- Pen cursor fades out, trail glows then fades ---
      tl.to(penEl, { opacity: 0, scale: 1.5, duration: 0.3, ease: "power2.in" }, endTime);
      tl.to(trailEl, {
        opacity: 0,
        duration: 0.5,
        ease: "power2.inOut",
      }, endTime + 0.2);

      // --- Drones fly away ---
      droneEls.forEach((el, i) => {
        const d = droneProps[i];
        if (!d) return;
        tl.to(el, {
          x: d.exitX,
          y: d.exitY,
          opacity: 0,
          scale: 0.3,
          duration: 0.7,
          ease: "power2.in",
        }, endTime + 0.1 + (i * 0.08));
      });

      // Water overlay fades
      tl.to(water, {
        opacity: 0,
        duration: 0.6,
        ease: "power2.inOut",
      }, endTime);

      // --- Light rays burst in behind logo ---
      tl.to(raysEl, {
        opacity: 0.5,
        scale: 1,
        duration: 0.4,
        ease: "power2.out",
      }, endTime);

      // Rays rotate slowly
      tl.to(raysEl, {
        rotation: 60,
        duration: 2,
        ease: "none",
      }, endTime);

      // Glow pulse
      tl.to(glow, {
        opacity: 0.9,
        scale: 1.15,
        duration: 0.3,
        ease: "power2.out",
      }, endTime);

      tl.to(logo, {
        filter: "brightness(1.4) drop-shadow(0 0 30px rgba(6,182,212,1)) drop-shadow(0 0 60px rgba(139,92,246,0.5))",
        duration: 0.3,
        ease: "power2.out",
      }, endTime);

      // Settle
      tl.to(glow, {
        opacity: 0.35,
        scale: 1.0,
        duration: 0.4,
        ease: "power2.inOut",
      }, endTime + 0.35);

      tl.to(logo, {
        filter: "brightness(1) drop-shadow(0 0 10px rgba(6,182,212,0.6)) drop-shadow(0 0 20px rgba(6,182,212,0.3))",
        duration: 0.4,
        ease: "power2.inOut",
      }, endTime + 0.35);

      // Rays fade out
      tl.to(raysEl, {
        opacity: 0,
        duration: 0.6,
        ease: "sine.inOut",
      }, endTime + 0.6);

      // Tagline
      tl.to(tagline, {
        opacity: 0.6,
        y: 0,
        duration: 0.4,
        ease: "power2.out",
      }, endTime + 0.3);

      // Brief breathing hold then done
      tl.to(glow, {
        opacity: 0.25,
        duration: 0.5,
        ease: "sine.inOut",
      }, endTime + 0.8);
    }, containerRef);

    return () => {
      gsap.ticker.remove(updateClip);
      ctx.revert();
    };
  }, [onComplete]);

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-[9999] flex items-center justify-center overflow-hidden"
      style={{ backgroundColor: "#030712" }}
    >
      {/* Grid background */}
      <div
        className="absolute inset-0 opacity-[0.03]"
        style={{
          backgroundImage:
            "linear-gradient(rgba(6,182,212,1) 1px, transparent 1px), linear-gradient(90deg, rgba(6,182,212,1) 1px, transparent 1px)",
          backgroundSize: "60px 60px",
        }}
      />

      {/* Background ambient glow */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden">
        {/* Full-screen dark vignette */}
        <div
          className="absolute inset-0"
          style={{
            background: "radial-gradient(ellipse at 50% 50%, transparent 20%, rgba(0,0,0,0.4) 100%)",
          }}
        />
        {/* Top-left cyan */}
        <div
          className="absolute"
          style={{
            width: "50vw",
            height: "50vw",
            maxWidth: 550,
            maxHeight: 550,
            left: "-12%",
            top: "-18%",
            borderRadius: "50%",
            background: "radial-gradient(circle, rgba(6,182,212,0.09) 0%, rgba(6,182,212,0.03) 45%, transparent 70%)",
            filter: "blur(50px)",
            animation: "orbFloat1 6s ease-in-out infinite alternate",
          }}
        />
        {/* Bottom-right purple */}
        <div
          className="absolute"
          style={{
            width: "48vw",
            height: "48vw",
            maxWidth: 520,
            maxHeight: 520,
            right: "-10%",
            bottom: "-15%",
            borderRadius: "50%",
            background: "radial-gradient(circle, rgba(139,92,246,0.08) 0%, rgba(139,92,246,0.025) 45%, transparent 70%)",
            filter: "blur(50px)",
            animation: "orbFloat2 7s ease-in-out infinite alternate",
          }}
        />
        {/* Center ambient wash */}
        <div
          className="absolute"
          style={{
            width: "70vw",
            height: "40vh",
            maxWidth: 800,
            left: "50%",
            top: "50%",
            transform: "translate(-50%, -50%)",
            borderRadius: "50%",
            background: "radial-gradient(ellipse, rgba(6,182,212,0.05) 0%, rgba(139,92,246,0.03) 40%, transparent 70%)",
            filter: "blur(60px)",
            animation: "orbFloat3 8s ease-in-out infinite alternate",
          }}
        />
        {/* Bottom-left teal */}
        <div
          className="absolute"
          style={{
            width: "38vw",
            height: "38vw",
            maxWidth: 420,
            maxHeight: 420,
            left: "3%",
            bottom: "2%",
            borderRadius: "50%",
            background: "radial-gradient(circle, rgba(6,182,212,0.06) 0%, rgba(139,92,246,0.03) 50%, transparent 70%)",
            filter: "blur(50px)",
            animation: "orbFloat4 9s ease-in-out infinite alternate",
          }}
        />
        {/* Top-right teal-green */}
        <div
          className="absolute"
          style={{
            width: "30vw",
            height: "30vw",
            maxWidth: 340,
            maxHeight: 340,
            right: "8%",
            top: "5%",
            borderRadius: "50%",
            background: "radial-gradient(circle, rgba(6,182,212,0.07) 0%, rgba(34,197,94,0.03) 50%, transparent 70%)",
            filter: "blur(45px)",
            animation: "orbFloat5 5.5s ease-in-out infinite alternate",
          }}
        />
      </div>

      {/* Center content */}
      <div className="relative flex flex-col items-center w-[85vw] max-w-[750px]">
        {/* Glow backdrop */}
        <div
          ref={glowRef}
          className="absolute -inset-x-32 -inset-y-16"
          style={{
            background:
              "radial-gradient(ellipse at center, rgba(6,182,212,0.3) 0%, rgba(139,92,246,0.15) 40%, transparent 70%)",
            filter: "blur(40px)",
          }}
        />

        {/* Light rays - behind logo */}
        <div
          ref={raysRef}
          className="absolute inset-0 pointer-events-none"
          style={{
            opacity: 0,
            background:
              "conic-gradient(from 0deg, transparent 0deg, rgba(6,182,212,0.12) 10deg, transparent 20deg, transparent 30deg, rgba(139,92,246,0.08) 40deg, transparent 50deg, transparent 60deg, rgba(6,182,212,0.1) 70deg, transparent 80deg, transparent 90deg, rgba(6,182,212,0.12) 100deg, transparent 110deg, transparent 120deg, rgba(139,92,246,0.08) 130deg, transparent 140deg, transparent 150deg, rgba(6,182,212,0.1) 160deg, transparent 170deg, transparent 180deg, rgba(6,182,212,0.12) 190deg, transparent 200deg, transparent 210deg, rgba(139,92,246,0.08) 220deg, transparent 230deg, transparent 240deg, rgba(6,182,212,0.1) 250deg, transparent 260deg, transparent 270deg, rgba(6,182,212,0.12) 280deg, transparent 290deg, transparent 300deg, rgba(139,92,246,0.08) 310deg, transparent 320deg, transparent 330deg, rgba(6,182,212,0.1) 340deg, transparent 350deg, transparent 360deg)",
            filter: "blur(8px)",
            width: "160%",
            height: "300%",
            left: "-30%",
            top: "-100%",
          }}
        />

        {/* Logo + water + sparkles wrapper */}
        <div className="relative">
          {/* Logo */}
          <div
            ref={logoRef}
            style={{
              clipPath: "polygon(0% 0%, 0% 0%, 0% 100%, 0% 100%)",
              filter: "drop-shadow(0 0 8px rgba(6,182,212,0.5))",
            }}
          >
            <img
              src="/dronechain-logo.svg"
              alt="DroneChain"
              className="w-full h-auto"
              draggable={false}
            />
          </div>

          {/* Water flow overlay */}
          <div
            ref={waterRef}
            className="absolute inset-0 pointer-events-none"
            style={{
              clipPath: "polygon(0% 0%, 0% 0%, 0% 100%, 0% 100%)",
              opacity: 0,
              mixBlendMode: "overlay",
              background: `
                linear-gradient(
                  90deg,
                  transparent 0%,
                  rgba(6,182,212,0.08) 20%,
                  rgba(255,255,255,0.12) 40%,
                  rgba(6,182,212,0.06) 60%,
                  rgba(255,255,255,0.1) 80%,
                  transparent 100%
                )
              `,
              backgroundSize: "200% 100%",
              animation: "waterShimmer 1.5s linear infinite",
            }}
          />

          {/* Write-on pen cursor */}
          <div
            ref={penRef}
            className="absolute z-30 pointer-events-none"
            style={{
              top: "50%",
              left: "0%",
              transform: "translate(-50%, -50%)",
              opacity: 0,
            }}
          >
            {/* Outer glow */}
            <div
              style={{
                width: 28,
                height: 28,
                borderRadius: "50%",
                background: "radial-gradient(circle, rgba(6,182,212,0.5) 0%, transparent 70%)",
                position: "absolute",
                top: -14,
                left: -14,
                animation: "penPulse 0.6s ease-in-out infinite alternate",
              }}
            />
            {/* Core dot */}
            <div
              style={{
                width: 8,
                height: 8,
                borderRadius: "50%",
                background: "#ffffff",
                boxShadow: "0 0 8px 3px rgba(6,182,212,0.9), 0 0 16px 6px rgba(6,182,212,0.4)",
                position: "absolute",
                top: -4,
                left: -4,
              }}
            />
            {/* Ink drip trail (small fading dots behind) */}
            <div
              style={{
                width: 5,
                height: 5,
                borderRadius: "50%",
                background: "rgba(6,182,212,0.6)",
                position: "absolute",
                top: -2.5,
                left: -12,
                filter: "blur(1px)",
              }}
            />
            <div
              style={{
                width: 3,
                height: 3,
                borderRadius: "50%",
                background: "rgba(6,182,212,0.3)",
                position: "absolute",
                top: -1.5,
                left: -20,
                filter: "blur(1.5px)",
              }}
            />
          </div>

          {/* Write-on underline trail */}
          <div
            ref={trailRef}
            className="absolute pointer-events-none z-25"
            style={{
              bottom: "8%",
              left: 0,
              height: 2,
              width: "0%",
              opacity: 0,
              background: "linear-gradient(90deg, rgba(6,182,212,0.1) 0%, rgba(6,182,212,0.6) 70%, rgba(255,255,255,0.9) 100%)",
              borderRadius: 1,
              boxShadow: "0 0 6px rgba(6,182,212,0.5), 0 1px 3px rgba(6,182,212,0.3)",
            }}
          />

          {/* Sparkles at reveal edge */}
          <div
            ref={sparklesRef}
            className="absolute inset-0 pointer-events-none z-20"
          >
            {Array.from({ length: SPARKLE_COUNT }).map((_, i) => (
              <div
                key={`sp-${i}`}
                className="sparkle absolute"
                style={{
                  width: "4px",
                  height: "4px",
                  borderRadius: "50%",
                  background: i % 3 === 0 ? "#ffffff" : i % 3 === 1 ? "#06b6d4" : "#8b5cf6",
                  boxShadow: `0 0 6px 2px ${i % 3 === 0 ? "rgba(255,255,255,0.8)" : i % 3 === 1 ? "rgba(6,182,212,0.8)" : "rgba(139,92,246,0.8)"}`,
                  opacity: 0,
                }}
              />
            ))}
          </div>

          {/* Floating particles */}
          <div
            ref={particlesRef}
            className="absolute inset-0 pointer-events-none z-10"
            style={{ overflow: "visible" }}
          >
            {Array.from({ length: PARTICLE_COUNT }).map((_, i) => (
              <div
                key={`p-${i}`}
                className="particle absolute"
                style={{
                  width: `${3 + (i % 4)}px`,
                  height: `${3 + (i % 4)}px`,
                  borderRadius: "50%",
                  background: i % 2 === 0
                    ? "radial-gradient(circle, rgba(6,182,212,0.9), rgba(6,182,212,0))"
                    : "radial-gradient(circle, rgba(139,92,246,0.8), rgba(139,92,246,0))",
                  boxShadow: i % 2 === 0
                    ? "0 0 4px rgba(6,182,212,0.6)"
                    : "0 0 4px rgba(139,92,246,0.5)",
                  opacity: 0,
                }}
              />
            ))}
          </div>
        </div>

        {/* Mini drones with spinning propellers */}
        <div
          ref={dronesRef}
          className="absolute inset-0 pointer-events-none z-30"
          style={{ overflow: "visible" }}
        >
          {droneProps.map((d) => (
            <div
              key={`drone-${d.id}`}
              className="mini-drone absolute"
              style={{
                left: "50%",
                top: "50%",
                width: d.size,
                height: d.size,
                marginLeft: -d.size / 2,
                marginTop: -d.size / 2,
                opacity: 0,
              }}
            >
              <svg
                viewBox="0 0 60 60"
                width={d.size}
                height={d.size}
                fill="none"
              >
                {/* Body */}
                <rect
                  x="23"
                  y="23"
                  width="14"
                  height="14"
                  rx="3"
                  fill={d.color}
                  opacity="0.9"
                />
                {/* Arms */}
                <line x1="30" y1="23" x2="14" y2="10" stroke={d.color} strokeWidth="1.5" opacity="0.6" />
                <line x1="30" y1="23" x2="46" y2="10" stroke={d.color} strokeWidth="1.5" opacity="0.6" />
                <line x1="30" y1="37" x2="14" y2="50" stroke={d.color} strokeWidth="1.5" opacity="0.6" />
                <line x1="30" y1="37" x2="46" y2="50" stroke={d.color} strokeWidth="1.5" opacity="0.6" />
                {/* Propellers - spinning */}
                <ellipse cx="14" cy="10" rx="8" ry="2.5" fill={d.color} opacity="0.5" className="propeller" />
                <ellipse cx="46" cy="10" rx="8" ry="2.5" fill={d.color} opacity="0.5" className="propeller" />
                <ellipse cx="14" cy="50" rx="8" ry="2.5" fill={d.color} opacity="0.5" className="propeller" />
                <ellipse cx="46" cy="50" rx="8" ry="2.5" fill={d.color} opacity="0.5" className="propeller" />
                {/* Motor hubs */}
                <circle cx="14" cy="10" r="2" fill={d.color} opacity="0.8" />
                <circle cx="46" cy="10" r="2" fill={d.color} opacity="0.8" />
                <circle cx="14" cy="50" r="2" fill={d.color} opacity="0.8" />
                <circle cx="46" cy="50" r="2" fill={d.color} opacity="0.8" />
                {/* Center light */}
                <circle cx="30" cy="30" r="2" fill="white" opacity="0.9">
                  <animate attributeName="opacity" values="0.9;0.3;0.9" dur="0.8s" repeatCount="indefinite" />
                </circle>
                {/* Glow */}
                <circle cx="30" cy="30" r="6" fill={d.color} opacity="0.15" />
              </svg>
            </div>
          ))}
        </div>

        {/* Tagline */}
        <p
          ref={taglineRef}
          className="mt-6 text-cyan-500 font-mono text-xs tracking-[0.3em] uppercase"
          style={{ opacity: 0 }}
        >
          DRONE DELIVERY SYSTEM
        </p>
      </div>

      <style jsx>{`
        @keyframes waterShimmer {
          0% { background-position: 200% 0; }
          100% { background-position: -200% 0; }
        }
        @keyframes orbFloat1 {
          0% { transform: translate(0, 0) scale(1); opacity: 0.45; }
          100% { transform: translate(6vw, 4vw) scale(1.12); opacity: 0.75; }
        }
        @keyframes orbFloat2 {
          0% { transform: translate(0, 0) scale(1); opacity: 0.4; }
          100% { transform: translate(-5vw, -3vw) scale(1.15); opacity: 0.7; }
        }
        @keyframes orbFloat3 {
          0% { transform: translate(-50%, 0) scale(1); opacity: 0.35; }
          100% { transform: translate(-50%, 3vw) scale(1.08); opacity: 0.65; }
        }
        @keyframes orbFloat4 {
          0% { transform: translate(0, 0) scale(1); opacity: 0.4; }
          100% { transform: translate(4vw, -5vw) scale(1.12); opacity: 0.7; }
        }
        @keyframes orbFloat5 {
          0% { transform: translate(0, 0) scale(1); opacity: 0.35; }
          100% { transform: translate(-3vw, 2vw) scale(1.1); opacity: 0.7; }
        }
        @keyframes penPulse {
          0% { transform: scale(1); opacity: 0.7; }
          100% { transform: scale(1.4); opacity: 1; }
        }
        .propeller {
          transform-box: fill-box;
          transform-origin: center;
          animation: propSpin 0.15s linear infinite;
        }
        @keyframes propSpin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}
