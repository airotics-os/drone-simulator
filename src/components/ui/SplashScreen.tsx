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

export default function SplashScreen({ onComplete }: SplashScreenProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const logoRef = useRef<HTMLDivElement>(null);
  const waterRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLDivElement>(null);
  const taglineRef = useRef<HTMLParagraphElement>(null);
  const particlesRef = useRef<HTMLDivElement>(null);
  const sparklesRef = useRef<HTMLDivElement>(null);
  const raysRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    const logo = logoRef.current;
    const water = waterRef.current;
    const glow = glowRef.current;
    const tagline = taglineRef.current;
    const particlesEl = particlesRef.current;
    const sparklesEl = sparklesRef.current;
    const raysEl = raysRef.current;

    if (!container || !logo || !water || !glow || !tagline || !particlesEl || !sparklesEl || !raysEl) {
      setTimeout(onComplete, 100);
      return;
    }

    const state = { revealPct: 0, phase: 0, done: false };

    const updateClip = () => {
      state.phase += 0.1;
      const clip = buildWavyClip(state.revealPct, state.phase, state.done);
      logo.style.clipPath = clip;
      water.style.clipPath = clip;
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

      const tl = gsap.timeline({
        onComplete: () => {
          gsap.ticker.remove(updateClip);
          gsap.to(container, {
            opacity: 0,
            duration: 0.6,
            ease: "power2.inOut",
            onComplete: onComplete,
          });
        },
      });

      // Background glow starts
      tl.to(glow, { opacity: 0.2, duration: 0.4 }, 0);
      tl.to(water, { opacity: 1, duration: 0.3 }, 0.1);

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
        duration: 0.6,
        ease: "power2.out",
      }, endTime);

      // Rays rotate slowly
      tl.to(raysEl, {
        rotation: 90,
        duration: 4,
        ease: "none",
      }, endTime);

      // Glow pulse 1
      tl.to(glow, {
        opacity: 0.9,
        scale: 1.15,
        duration: 0.4,
        ease: "power2.out",
      }, endTime);

      tl.to(logo, {
        filter: "brightness(1.4) drop-shadow(0 0 30px rgba(6,182,212,1)) drop-shadow(0 0 60px rgba(139,92,246,0.5))",
        duration: 0.4,
        ease: "power2.out",
      }, endTime);

      // Settle
      tl.to(glow, {
        opacity: 0.4,
        scale: 1.0,
        duration: 0.5,
        ease: "power2.inOut",
      }, endTime + 0.5);

      tl.to(logo, {
        filter: "brightness(1) drop-shadow(0 0 12px rgba(6,182,212,0.7)) drop-shadow(0 0 25px rgba(6,182,212,0.4))",
        duration: 0.5,
        ease: "power2.inOut",
      }, endTime + 0.5);

      // Pulse 2
      tl.to(glow, {
        opacity: 0.8,
        scale: 1.1,
        duration: 0.35,
        ease: "power2.out",
      }, endTime + 1.1);

      tl.to(logo, {
        filter: "brightness(1.3) drop-shadow(0 0 25px rgba(255,255,255,0.8)) drop-shadow(0 0 50px rgba(6,182,212,1))",
        duration: 0.35,
        ease: "power2.out",
      }, endTime + 1.1);

      // Final settle
      tl.to(glow, {
        opacity: 0.35,
        scale: 1.0,
        duration: 0.5,
        ease: "power2.inOut",
      }, endTime + 1.45);

      tl.to(logo, {
        filter: "brightness(1) drop-shadow(0 0 10px rgba(6,182,212,0.6)) drop-shadow(0 0 20px rgba(6,182,212,0.3))",
        duration: 0.5,
        ease: "power2.inOut",
      }, endTime + 1.45);

      // Rays fade out gently
      tl.to(raysEl, {
        opacity: 0,
        duration: 1.0,
        ease: "sine.inOut",
      }, endTime + 1.5);

      // Tagline
      tl.to(tagline, {
        opacity: 0.6,
        y: 0,
        duration: 0.6,
        ease: "power2.out",
      }, endTime + 1.0);

      // Breathing hold
      tl.to(glow, {
        opacity: 0.5,
        duration: 0.8,
        ease: "sine.inOut",
      }, endTime + 2.0);

      tl.to(glow, {
        opacity: 0.25,
        duration: 0.8,
        ease: "sine.inOut",
      }, endTime + 2.8);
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
      `}</style>
    </div>
  );
}
