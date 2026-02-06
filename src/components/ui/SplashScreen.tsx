"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";

interface SplashScreenProps {
  onComplete: () => void;
}

export default function SplashScreen({ onComplete }: SplashScreenProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const logoContainerRef = useRef<HTMLDivElement>(null);
  const hexagonRef = useRef<SVGSVGElement>(null);
  const droneTextRef = useRef<HTMLSpanElement>(null);
  const chainTextRef = useRef<HTMLSpanElement>(null);
  const taglineRef = useRef<HTMLParagraphElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLDivElement>(null);
  const scanLineRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ctx = gsap.context(() => {
      // Get elements
      const hexagon = hexagonRef.current;
      const droneText = droneTextRef.current;
      const chainText = chainTextRef.current;
      const tagline = taglineRef.current;
      const progressBar = progressBarRef.current;
      const glow = glowRef.current;
      const scanLine = scanLineRef.current;
      const container = containerRef.current;
      const logoContainer = logoContainerRef.current;

      if (!hexagon || !droneText || !chainText || !tagline || !progressBar || !glow || !scanLine || !container || !logoContainer) {
        setTimeout(onComplete, 100);
        return;
      }

      // Set initial states
      gsap.set(hexagon, { scale: 0, rotation: -180, opacity: 0 });
      gsap.set(droneText, { x: -50, opacity: 0 });
      gsap.set(chainText, { x: 50, opacity: 0 });
      gsap.set(tagline, { y: 20, opacity: 0 });
      gsap.set(progressBar, { scaleX: 0, transformOrigin: "left center" });
      gsap.set(glow, { scale: 0.3, opacity: 0 });
      gsap.set(scanLine, { top: 0 });
      gsap.set(logoContainer, { y: 20 });

      // Main timeline
      const tl = gsap.timeline({
        onComplete: () => {
          gsap.to(container, {
            opacity: 0,
            duration: 0.4,
            ease: "power2.inOut",
            onComplete: onComplete
          });
        }
      });

      // Scan line sweep
      tl.to(scanLine, {
        top: "100%",
        duration: 1.5,
        ease: "none"
      }, 0);

      // Glow appears
      tl.to(glow, {
        scale: 1.5,
        opacity: 0.7,
        duration: 0.8,
        ease: "power2.out"
      }, 0.2);

      // Hexagon spins in with bounce
      tl.to(hexagon, {
        scale: 1,
        rotation: 0,
        opacity: 1,
        duration: 1,
        ease: "elastic.out(1, 0.5)"
      }, 0.3);

      // Logo container slides up
      tl.to(logoContainer, {
        y: 0,
        duration: 0.6,
        ease: "power3.out"
      }, 0.5);

      // "DRONE" slides in from left
      tl.to(droneText, {
        x: 0,
        opacity: 1,
        duration: 0.6,
        ease: "power3.out"
      }, 0.6);

      // "CHAIN" slides in from right
      tl.to(chainText, {
        x: 0,
        opacity: 1,
        duration: 0.6,
        ease: "power3.out"
      }, 0.7);

      // Hexagon pulse effect
      tl.to(hexagon, {
        scale: 1.1,
        duration: 0.3,
        ease: "power2.out",
        yoyo: true,
        repeat: 1
      }, 1.2);

      // Glow pulse
      tl.to(glow, {
        scale: 1.8,
        opacity: 0.5,
        duration: 0.4,
        ease: "power2.out"
      }, 1.2);

      tl.to(glow, {
        scale: 1,
        opacity: 0.3,
        duration: 0.3,
        ease: "power2.inOut"
      }, 1.6);

      // Tagline fades in
      tl.to(tagline, {
        y: 0,
        opacity: 1,
        duration: 0.5,
        ease: "power2.out"
      }, 1.3);

      // Progress bar fills
      tl.to(progressBar, {
        scaleX: 1,
        duration: 2,
        ease: "power1.inOut"
      }, 1.4);

      // Hold for a moment
      tl.to({}, { duration: 1 }, 3.4);

      // Final glow pulse before exit
      tl.to(glow, {
        scale: 2,
        opacity: 0.8,
        duration: 0.4,
        ease: "power2.out"
      }, 4.4);

    }, containerRef);

    return () => ctx.revert();
  }, [onComplete]);

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-[9999] bg-background flex items-center justify-center overflow-hidden"
    >
      {/* Cyber grid background */}
      <div className="absolute inset-0 bg-[linear-gradient(rgba(6,182,212,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(6,182,212,0.05)_1px,transparent_1px)] bg-[size:50px_50px]" />

      {/* Scanning line */}
      <div
        ref={scanLineRef}
        className="absolute left-0 right-0 h-1 bg-gradient-to-r from-transparent via-primary to-transparent shadow-[0_0_30px_10px_rgba(6,182,212,0.6)]"
        style={{ top: 0 }}
      />

      {/* Main content */}
      <div ref={logoContainerRef} className="relative flex flex-col items-center">
        {/* Glow effect behind logo */}
        <div
          ref={glowRef}
          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[400px] h-[400px] bg-primary/40 blur-[100px] rounded-full pointer-events-none"
        />

        {/* Hexagon Icon with Animated Drone */}
        <svg
          ref={hexagonRef}
          className="w-28 h-28 mb-6 relative z-10"
          viewBox="0 0 100 100"
          fill="none"
        >
          {/* Outer hexagon */}
          <polygon
            points="50,2 95,26 95,74 50,98 5,74 5,26"
            fill="rgba(6, 182, 212, 0.1)"
            stroke="#06b6d4"
            strokeWidth="2"
          />
          {/* Inner hexagon */}
          <polygon
            points="50,15 80,32 80,68 50,85 20,68 20,32"
            fill="rgba(6, 182, 212, 0.15)"
            stroke="#06b6d4"
            strokeWidth="1"
          />

          {/* Drone body */}
          <ellipse cx="50" cy="50" rx="8" ry="5" fill="#06b6d4" />
          <circle cx="50" cy="50" r="3" fill="#ffffff" />

          {/* Propeller arms */}
          <line x1="50" y1="50" x2="50" y2="28" stroke="#06b6d4" strokeWidth="2" />
          <line x1="50" y1="50" x2="50" y2="72" stroke="#06b6d4" strokeWidth="2" />
          <line x1="50" y1="50" x2="28" y2="50" stroke="#06b6d4" strokeWidth="2" />
          <line x1="50" y1="50" x2="72" y2="50" stroke="#06b6d4" strokeWidth="2" />

          {/* Animated propellers - top */}
          <g className="origin-center" style={{ transformOrigin: '50px 24px' }}>
            <ellipse cx="50" cy="24" rx="10" ry="3" fill="rgba(6, 182, 212, 0.6)" className="animate-spin" style={{ animationDuration: '0.15s' }} />
          </g>

          {/* Animated propellers - bottom */}
          <g style={{ transformOrigin: '50px 76px' }}>
            <ellipse cx="50" cy="76" rx="10" ry="3" fill="rgba(6, 182, 212, 0.6)" className="animate-spin" style={{ animationDuration: '0.15s' }} />
          </g>

          {/* Animated propellers - left */}
          <g style={{ transformOrigin: '24px 50px' }}>
            <ellipse cx="24" cy="50" rx="3" ry="10" fill="rgba(6, 182, 212, 0.6)" className="animate-spin" style={{ animationDuration: '0.15s' }} />
          </g>

          {/* Animated propellers - right */}
          <g style={{ transformOrigin: '76px 50px' }}>
            <ellipse cx="76" cy="50" rx="3" ry="10" fill="rgba(6, 182, 212, 0.6)" className="animate-spin" style={{ animationDuration: '0.15s' }} />
          </g>

          {/* Motor circles */}
          <circle cx="50" cy="24" r="4" fill="#0e7490" stroke="#06b6d4" strokeWidth="1" />
          <circle cx="50" cy="76" r="4" fill="#0e7490" stroke="#06b6d4" strokeWidth="1" />
          <circle cx="24" cy="50" r="4" fill="#0e7490" stroke="#06b6d4" strokeWidth="1" />
          <circle cx="76" cy="50" r="4" fill="#0e7490" stroke="#06b6d4" strokeWidth="1" />
        </svg>

        {/* Logo Text with Shimmer Effect */}
        <div className="relative z-10 text-center flex items-center gap-0">
          <span
            ref={droneTextRef}
            className="text-5xl md:text-6xl font-bold font-mono tracking-wider text-foreground relative overflow-hidden"
          >
            DRONE
            <span
              className="absolute inset-0 bg-gradient-to-r from-transparent via-white/30 to-transparent animate-shimmer"
              style={{
                backgroundSize: '200% 100%',
                animation: 'shimmer 2s infinite linear'
              }}
            />
          </span>
          <span
            ref={chainTextRef}
            className="text-5xl md:text-6xl font-bold font-mono tracking-wider text-primary relative overflow-hidden"
          >
            CHAIN
            <span
              className="absolute inset-0 bg-gradient-to-r from-transparent via-cyan-300/40 to-transparent"
              style={{
                backgroundSize: '200% 100%',
                animation: 'shimmer 2s infinite linear',
                animationDelay: '0.3s'
              }}
            />
          </span>
        </div>

        {/* Tagline */}
        <p
          ref={taglineRef}
          className="mt-4 text-primary/70 font-mono text-sm tracking-[0.3em] uppercase"
        >
          Drone Delivery Management System
        </p>

        {/* Progress bar */}
        <div className="mt-8 w-64 h-1 bg-white/10 rounded-full overflow-hidden">
          <div
            ref={progressBarRef}
            className="h-full bg-gradient-to-r from-primary via-accent to-primary rounded-full"
          />
        </div>

        {/* Loading text */}
        <p className="mt-4 text-muted-foreground font-mono text-xs tracking-wider animate-pulse">
          INITIALIZING SYSTEM...
        </p>
      </div>

    </div>
  );
}
