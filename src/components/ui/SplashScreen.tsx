"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";
import { MotionPathPlugin } from "gsap/MotionPathPlugin";

// Register the plugin
if (typeof window !== "undefined") {
  gsap.registerPlugin(MotionPathPlugin);
}

interface SplashScreenProps {
  onComplete: () => void;
}

export default function SplashScreen({ onComplete }: SplashScreenProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const svg = svgRef.current;
    const container = containerRef.current;

    if (!svg || !container) {
      setTimeout(onComplete, 100);
      return;
    }

    const ctx = gsap.context(() => {
      // Get all letter paths and the drone icon paths
      const letterPaths = svg.querySelectorAll('.letter-path');
      const dronePaths = svg.querySelectorAll('.drone-path');
      const particles = svg.querySelectorAll('.motion-particle');
      const allPaths = [...dronePaths, ...letterPaths];

      // Set initial states for all paths
      allPaths.forEach((path) => {
        const pathEl = path as SVGPathElement;
        const length = pathEl.getTotalLength?.() || 500;
        gsap.set(pathEl, {
          strokeDasharray: length,
          strokeDashoffset: length,
          opacity: 1
        });
      });

      gsap.set(particles, { opacity: 0, scale: 0 });

      // Main timeline
      const tl = gsap.timeline({
        onComplete: () => {
          // Fade out
          gsap.to(container, {
            opacity: 0,
            duration: 0.6,
            ease: "power2.inOut",
            onComplete: onComplete
          });
        }
      });

      // Draw drone icon first with color animation (slower)
      dronePaths.forEach((path, index) => {
        const pathEl = path as SVGPathElement;

        // Draw stroke - slower
        tl.to(pathEl, {
          strokeDashoffset: 0,
          duration: 2,
          ease: "power2.inOut"
        }, 0.2 + index * 0.08);

        // Animate color with glow: cyan -> purple -> cyan
        tl.fromTo(pathEl, {
          stroke: "#06b6d4",
          filter: "drop-shadow(0 0 4px rgba(6,182,212,0.5))"
        }, {
          stroke: "#8b5cf6",
          filter: "drop-shadow(0 0 20px rgba(139,92,246,1)) drop-shadow(0 0 40px rgba(139,92,246,0.6))",
          duration: 1,
          ease: "power1.in"
        }, 0.2 + index * 0.08);

        tl.to(pathEl, {
          stroke: "#06b6d4",
          filter: "drop-shadow(0 0 10px rgba(6,182,212,0.8))",
          duration: 1,
          ease: "power1.out"
        }, 1.2 + index * 0.08);
      });

      // Draw each letter with motion particle, animated color and glow (slower)
      letterPaths.forEach((path, index) => {
        const pathEl = path as SVGPathElement;
        const particle = particles[index] as SVGElement;
        const delay = 2.2 + index * 0.35; // Slower stagger
        const isDrone = index < 5;

        // Color animation keyframes
        const startColor = "#06b6d4"; // cyan
        const midColor = isDrone ? "#8b5cf6" : "#22c55e"; // purple for DRONE, green for CHAIN
        const endColor = isDrone ? "#f8fafc" : "#06b6d4"; // white for DRONE, cyan for CHAIN
        const midGlow = isDrone
          ? "drop-shadow(0 0 25px rgba(139,92,246,1)) drop-shadow(0 0 50px rgba(139,92,246,0.7))"
          : "drop-shadow(0 0 25px rgba(34,197,94,1)) drop-shadow(0 0 50px rgba(34,197,94,0.7))";
        const endGlow = isDrone
          ? "drop-shadow(0 0 15px rgba(248,250,252,0.8)) drop-shadow(0 0 30px rgba(248,250,252,0.4))"
          : "drop-shadow(0 0 15px rgba(6,182,212,0.8)) drop-shadow(0 0 30px rgba(6,182,212,0.5))";

        // Show particle with glow
        tl.to(particle, {
          opacity: 1,
          scale: 1.2,
          duration: 0.15
        }, delay);

        // Animate particle along path - slower
        tl.to(particle, {
          motionPath: {
            path: pathEl,
            align: pathEl,
            alignOrigin: [0.5, 0.5],
            autoRotate: false
          },
          duration: 1.2,
          ease: "power1.inOut"
        }, delay);

        // Draw the stroke - slower
        tl.to(pathEl, {
          strokeDashoffset: 0,
          duration: 1.2,
          ease: "power1.inOut"
        }, delay);

        // Animate stroke color and glow as it draws
        tl.fromTo(pathEl, {
          stroke: startColor,
          filter: "drop-shadow(0 0 5px rgba(6,182,212,0.5))"
        }, {
          stroke: midColor,
          filter: midGlow,
          duration: 0.6,
          ease: "power1.in"
        }, delay);

        tl.to(pathEl, {
          stroke: endColor,
          filter: endGlow,
          duration: 0.6,
          ease: "power1.out"
        }, delay + 0.6);

        // Fade particle with glow burst
        tl.to(particle, {
          opacity: 0,
          scale: 3,
          duration: 0.3,
          ease: "power2.out"
        }, delay + 1.0);
      });

      // Final color wave through all paths (adjusted timing)
      const finalWaveStart = 2.2 + 10 * 0.35 + 1.5; // After all letters drawn

      allPaths.forEach((path, index) => {
        const pathEl = path as SVGPathElement;

        // Flash bright with intense glow
        tl.to(pathEl, {
          stroke: "#ffffff",
          filter: "drop-shadow(0 0 20px rgba(255,255,255,1)) drop-shadow(0 0 40px rgba(6,182,212,1)) drop-shadow(0 0 60px rgba(139,92,246,0.8))",
          duration: 0.2
        }, finalWaveStart + index * 0.04);

        // Settle to final color with soft glow
        tl.to(pathEl, {
          stroke: index < 9 ? "#06b6d4" : (index < 14 ? "#f8fafc" : "#06b6d4"),
          filter: "drop-shadow(0 0 8px rgba(6,182,212,0.7))",
          duration: 0.4
        }, finalWaveStart + 0.2 + index * 0.04);
      });

      // WHOLE LOGO GLOW EFFECT AT THE END
      const wholeGlowStart = finalWaveStart + 1.2;

      // First pulse - all letters glow together
      tl.to(letterPaths, {
        filter: "drop-shadow(0 0 30px rgba(6,182,212,1)) drop-shadow(0 0 60px rgba(6,182,212,0.8)) drop-shadow(0 0 90px rgba(139,92,246,0.6))",
        duration: 0.4,
        ease: "power2.in"
      }, wholeGlowStart);

      // Drone icon glows with letters
      tl.to(dronePaths, {
        filter: "drop-shadow(0 0 25px rgba(6,182,212,1)) drop-shadow(0 0 50px rgba(6,182,212,0.8))",
        duration: 0.4,
        ease: "power2.in"
      }, wholeGlowStart);

      // Peak brightness - intense glow
      tl.to(letterPaths, {
        stroke: "#ffffff",
        filter: "drop-shadow(0 0 40px rgba(255,255,255,1)) drop-shadow(0 0 80px rgba(6,182,212,1)) drop-shadow(0 0 120px rgba(139,92,246,0.8))",
        duration: 0.3,
        ease: "power2.out"
      }, wholeGlowStart + 0.4);

      tl.to(dronePaths, {
        stroke: "#ffffff",
        filter: "drop-shadow(0 0 35px rgba(255,255,255,1)) drop-shadow(0 0 70px rgba(6,182,212,1))",
        duration: 0.3,
        ease: "power2.out"
      }, wholeGlowStart + 0.4);

      // Second pulse
      tl.to(letterPaths, {
        filter: "drop-shadow(0 0 20px rgba(6,182,212,0.9)) drop-shadow(0 0 40px rgba(6,182,212,0.6))",
        duration: 0.3,
        ease: "power2.inOut"
      }, wholeGlowStart + 0.7);

      tl.to(dronePaths, {
        stroke: "#06b6d4",
        filter: "drop-shadow(0 0 15px rgba(6,182,212,0.8))",
        duration: 0.3,
        ease: "power2.inOut"
      }, wholeGlowStart + 0.7);

      // Third pulse - brighten again
      tl.to(letterPaths, {
        stroke: "#ffffff",
        filter: "drop-shadow(0 0 35px rgba(255,255,255,0.9)) drop-shadow(0 0 70px rgba(6,182,212,1)) drop-shadow(0 0 100px rgba(6,182,212,0.7))",
        duration: 0.35,
        ease: "power2.out"
      }, wholeGlowStart + 1.0);

      tl.to(dronePaths, {
        stroke: "#06b6d4",
        filter: "drop-shadow(0 0 30px rgba(6,182,212,1)) drop-shadow(0 0 60px rgba(6,182,212,0.8))",
        duration: 0.35,
        ease: "power2.out"
      }, wholeGlowStart + 1.0);

      // Settle to final state with soft glow
      tl.to(letterPaths, {
        filter: "drop-shadow(0 0 12px rgba(6,182,212,0.8)) drop-shadow(0 0 25px rgba(6,182,212,0.5))",
        duration: 0.5,
        ease: "power2.inOut"
      }, wholeGlowStart + 1.35);

      // Restore DRONE letters to white, CHAIN to cyan
      letterPaths.forEach((path, index) => {
        const pathEl = path as SVGPathElement;
        const isDrone = index < 5;
        tl.to(pathEl, {
          stroke: isDrone ? "#f8fafc" : "#06b6d4",
          duration: 0.4
        }, wholeGlowStart + 1.35);
      });

      tl.to(dronePaths, {
        filter: "drop-shadow(0 0 10px rgba(6,182,212,0.7))",
        duration: 0.5,
        ease: "power2.inOut"
      }, wholeGlowStart + 1.35);

      // Hold with gentle breathing glow
      tl.to({}, { duration: 0.8 });

    }, containerRef);

    return () => ctx.revert();
  }, [onComplete]);

  // SVG letter paths for DRONECHAIN
  const letterData = [
    { letter: 'D', path: "M 5 5 L 5 55 L 28 55 C 45 55 50 40 50 30 C 50 20 45 5 28 5 L 5 5 Z", width: 55 },
    { letter: 'R', path: "M 5 55 L 5 5 L 35 5 C 48 5 50 15 50 20 C 50 28 45 32 35 32 L 5 32 M 28 32 L 50 55", width: 55 },
    { letter: 'O', path: "M 27 5 C 8 5 5 20 5 30 C 5 40 8 55 27 55 C 46 55 50 40 50 30 C 50 20 46 5 27 5 Z", width: 55 },
    { letter: 'N', path: "M 5 55 L 5 5 L 10 5 L 45 48 L 45 5 L 50 5 L 50 55 L 45 55 L 10 12 L 10 55 L 5 55", width: 55 },
    { letter: 'E', path: "M 45 5 L 5 5 L 5 55 L 45 55 M 5 30 L 38 30", width: 50 },
    { letter: 'C', path: "M 45 12 C 35 5 20 5 12 12 C 5 20 5 40 12 48 C 20 55 35 55 45 48", width: 50 },
    { letter: 'H', path: "M 5 5 L 5 55 M 5 30 L 45 30 M 45 5 L 45 55", width: 50 },
    { letter: 'A', path: "M 5 55 L 25 5 L 45 55 M 12 40 L 38 40", width: 50 },
    { letter: 'I', path: "M 5 5 L 35 5 M 20 5 L 20 55 M 5 55 L 35 55", width: 40 },
    { letter: 'N2', path: "M 5 55 L 5 5 L 10 5 L 45 48 L 45 5 L 50 5 L 50 55 L 45 55 L 10 12 L 10 55 L 5 55", width: 55 }
  ];

  // Calculate positions
  const spacing = 10;
  let positions: number[] = [];
  let currentX = 0;
  letterData.forEach((data) => {
    positions.push(currentX);
    currentX += data.width + spacing;
  });
  const totalWidth = currentX - spacing;

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-[9999] flex items-center justify-center overflow-hidden"
      style={{ backgroundColor: '#030712' }}
    >
      {/* Minimal grid overlay */}
      <div
        className="absolute inset-0 opacity-[0.03]"
        style={{
          backgroundImage: 'linear-gradient(rgba(6,182,212,1) 1px, transparent 1px), linear-gradient(90deg, rgba(6,182,212,1) 1px, transparent 1px)',
          backgroundSize: '60px 60px'
        }}
      />

      {/* Main SVG */}
      <svg
        ref={svgRef}
        viewBox={`-80 -90 ${totalWidth + 160} 180`}
        className="w-[90vw] max-w-[900px] h-auto"
        style={{ overflow: 'visible' }}
      >
        <defs>
          {/* Gradient for stroke */}
          <linearGradient id="strokeGradient" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#f8fafc" />
            <stop offset="45%" stopColor="#f8fafc" />
            <stop offset="50%" stopColor="#06b6d4" />
            <stop offset="100%" stopColor="#06b6d4" />
          </linearGradient>

          {/* Particle glow - animated gradient */}
          <radialGradient id="particleGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="1">
              <animate attributeName="stop-color" values="#ffffff;#06b6d4;#8b5cf6;#22c55e;#ffffff" dur="0.8s" repeatCount="indefinite"/>
            </stop>
            <stop offset="40%" stopColor="#06b6d4" stopOpacity="0.9">
              <animate attributeName="stop-color" values="#06b6d4;#8b5cf6;#22c55e;#06b6d4;#06b6d4" dur="0.8s" repeatCount="indefinite"/>
            </stop>
            <stop offset="100%" stopColor="#06b6d4" stopOpacity="0"/>
          </radialGradient>

          {/* Glow filter - enhanced */}
          <filter id="glow" x="-100%" y="-100%" width="300%" height="300%">
            <feGaussianBlur stdDeviation="3" result="blur"/>
            <feComposite in="blur" in2="SourceGraphic" operator="over"/>
            <feMerge>
              <feMergeNode in="blur"/>
              <feMergeNode in="blur"/>
              <feMergeNode in="SourceGraphic"/>
            </feMerge>
          </filter>
        </defs>

        {/* Drone Icon - Centered above text */}
        <g transform={`translate(${totalWidth / 2 - 35}, -75)`}>
          {/* Hexagon outer */}
          <path
            className="drone-path"
            d="M 35 0 L 65 17 L 65 52 L 35 70 L 5 52 L 5 17 Z"
            fill="none"
            stroke="#06b6d4"
            strokeWidth="2"
            filter="url(#glow)"
          />
          {/* Hexagon inner */}
          <path
            className="drone-path"
            d="M 35 10 L 55 22 L 55 48 L 35 60 L 15 48 L 15 22 Z"
            fill="none"
            stroke="#06b6d4"
            strokeWidth="1.5"
            opacity="0.7"
          />
          {/* Drone arms */}
          <path
            className="drone-path"
            d="M 35 35 L 35 18 M 35 35 L 35 52 M 35 35 L 18 35 M 35 35 L 52 35"
            fill="none"
            stroke="#06b6d4"
            strokeWidth="2"
            strokeLinecap="round"
          />
          {/* Drone body */}
          <ellipse
            className="drone-path"
            cx="35" cy="35" rx="8" ry="5"
            fill="none"
            stroke="#06b6d4"
            strokeWidth="2"
          />
          {/* Propeller circles */}
          <circle className="drone-path" cx="35" cy="15" r="6" fill="none" stroke="#06b6d4" strokeWidth="1.5" opacity="0.6"/>
          <circle className="drone-path" cx="35" cy="55" r="6" fill="none" stroke="#06b6d4" strokeWidth="1.5" opacity="0.6"/>
          <circle className="drone-path" cx="15" cy="35" r="6" fill="none" stroke="#06b6d4" strokeWidth="1.5" opacity="0.6"/>
          <circle className="drone-path" cx="55" cy="35" r="6" fill="none" stroke="#06b6d4" strokeWidth="1.5" opacity="0.6"/>
        </g>

        {/* Letters */}
        {letterData.map((data, i) => {
          const x = positions[i];
          const isDrone = i < 5;
          const strokeColor = isDrone ? "#f8fafc" : "#06b6d4";

          return (
            <g key={i} transform={`translate(${x}, 0)`}>
              {/* Letter stroke */}
              <path
                className="letter-path"
                d={data.path}
                fill="none"
                stroke={strokeColor}
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                filter="url(#glow)"
              />
              {/* Motion particle with enhanced glow */}
              <circle
                className="motion-particle"
                r="7"
                fill="url(#particleGlow)"
                style={{
                  filter: 'drop-shadow(0 0 10px rgba(255,255,255,1)) drop-shadow(0 0 20px rgba(6,182,212,1)) drop-shadow(0 0 35px rgba(6,182,212,0.8))'
                }}
              />
            </g>
          );
        })}

        {/* Tagline - drawn after logo */}
        <text
          x={totalWidth / 2}
          y="78"
          textAnchor="middle"
          fill="#06b6d4"
          fontSize="8"
          fontFamily="monospace"
          letterSpacing="0.3em"
          opacity="0.6"
        >
          DRONE DELIVERY SYSTEM
        </text>
      </svg>
    </div>
  );
}
