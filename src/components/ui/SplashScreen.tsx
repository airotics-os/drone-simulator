"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";
import { useTranslation } from "@/context/LocaleContext";

interface SplashScreenProps {
  onComplete: () => void;
}

export default function SplashScreen({ onComplete }: SplashScreenProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const logoRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLDivElement>(null);
  const taglineRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    const logo = logoRef.current;
    const glow = glowRef.current;
    const tagline = taglineRef.current;
    if (!container || !logo || !glow || !tagline) {
      setTimeout(onComplete, 100);
      return;
    }

    const ctx = gsap.context(() => {
      gsap.set(logo, { opacity: 0, scale: 0.92 });
      gsap.set(glow, { opacity: 0, scale: 0.8 });
      gsap.set(tagline, { opacity: 0, y: 10 });

      const tl = gsap.timeline({
        onComplete: () => {
          gsap.to(container, {
            opacity: 0,
            duration: 0.4,
            ease: "power2.inOut",
            onComplete,
          });
        },
      });

      // Glow fades in
      tl.to(
        glow,
        { opacity: 0.5, scale: 1, duration: 0.6, ease: "power2.out" },
        0,
      );

      // Logo fades in
      tl.to(
        logo,
        { opacity: 1, scale: 1, duration: 0.5, ease: "power2.out" },
        0.1,
      );

      // Glow pulse out
      tl.to(
        glow,
        { opacity: 1, scale: 1.15, duration: 0.4, ease: "power2.out" },
        0.5,
      );
      tl.to(
        logo,
        {
          filter:
            "drop-shadow(0 0 24px rgba(6,182,212,0.9)) drop-shadow(0 0 48px rgba(139,92,246,0.4))",
          duration: 0.4,
          ease: "power2.out",
        },
        0.5,
      );

      // Settle back
      tl.to(
        glow,
        { opacity: 0.4, scale: 1, duration: 0.5, ease: "power2.inOut" },
        0.95,
      );
      tl.to(
        logo,
        {
          filter:
            "drop-shadow(0 0 10px rgba(6,182,212,0.6)) drop-shadow(0 0 20px rgba(6,182,212,0.2))",
          duration: 0.5,
          ease: "power2.inOut",
        },
        0.95,
      );

      // Tagline
      tl.to(
        tagline,
        { opacity: 0.6, y: 0, duration: 0.4, ease: "power2.out" },
        1.0,
      );

      // Hold
      tl.to(glow, { opacity: 0.3, duration: 0.6, ease: "sine.inOut" }, 1.5);
    }, containerRef);

    return () => ctx.revert();
  }, [onComplete]);

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-[9999] flex items-center justify-center overflow-hidden"
      style={{ backgroundColor: "#030712" }}
    >
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse at 50% 50%, transparent 20%, rgba(0,0,0,0.5) 100%)",
        }}
      />

      <div className="relative flex flex-col items-center w-[85vw] max-w-[750px]">
        {/* Glow backdrop */}
        <div
          ref={glowRef}
          className="absolute -inset-x-32 -inset-y-16"
          style={{
            background:
              "radial-gradient(ellipse at center, rgba(6,182,212,0.25) 0%, rgba(139,92,246,0.1) 40%, transparent 70%)",
            filter: "blur(40px)",
          }}
        />

        {/* Logo */}
        <div ref={logoRef} style={{ opacity: 0 }}>
          <img
            src="/dronechain-logo.svg"
            alt="DroneChain"
            className="w-full h-auto"
            draggable={false}
          />
        </div>

        {/* Tagline */}
        <p
          ref={taglineRef}
          className="mt-6 text-cyan-500 font-mono text-xs tracking-[0.3em] uppercase"
          style={{ opacity: 0 }}
        >
          {t("splash.title")}
        </p>
      </div>
    </div>
  );
}
