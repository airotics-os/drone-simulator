"use client";

import { useState, useEffect, useRef } from "react";
import { useUser } from "@/context/UserContext";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Cpu,
  Terminal
} from "lucide-react";
import gsap from "gsap";
import AnimatedMapBackground from "./AnimatedMapBackground";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const { login } = useUser();
  const router = useRouter();

  // Refs for GSAP animations
  const containerRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const iconRef = useRef<HTMLDivElement>(null);

  // GSAP entrance animations - Drone delivery
  useEffect(() => {
    const ctx = gsap.context(() => {
      const cardWrapper = document.querySelector('.card-wrapper');
      const leftDrone = document.querySelector('.drone-left');
      const rightDrone = document.querySelector('.drone-right');
      const leftCable = document.querySelector('.cable-left');
      const rightCable = document.querySelector('.cable-right');

      // Initial states - start from top
      gsap.set(cardWrapper, {
        y: -500,
        opacity: 1
      });
      gsap.set([leftDrone, rightDrone], {
        opacity: 1
      });
      gsap.set(iconRef.current, {
        scale: 0,
        rotation: -180
      });
      gsap.set(headerRef.current?.children || [], {
        opacity: 0,
        y: 20
      });
      gsap.set(formRef.current?.children || [], {
        opacity: 0,
        x: -30
      });

      // Animation timeline
      const tl = gsap.timeline({ delay: 0.3 });

      // Card and drones descend together
      tl.to(cardWrapper, {
        y: 0,
        duration: 2,
        ease: "power2.out"
      }, 0);

      // Slight bounce on landing
      tl.to(cardWrapper, {
        y: -15,
        duration: 0.2,
        ease: "power2.out"
      }, 2);
      tl.to(cardWrapper, {
        y: 0,
        duration: 0.3,
        ease: "bounce.out"
      }, 2.2);

      // Cables retract
      tl.to([leftCable, rightCable], {
        scaleY: 0,
        transformOrigin: "top",
        duration: 0.3,
        ease: "power2.in"
      }, 2.5);

      // Drones fly away
      tl.to(leftDrone, {
        x: -200,
        y: -150,
        rotation: -20,
        opacity: 0,
        duration: 0.8,
        ease: "power2.in"
      }, 2.6);
      tl.to(rightDrone, {
        x: 200,
        y: -150,
        rotation: 20,
        opacity: 0,
        duration: 0.8,
        ease: "power2.in"
      }, 2.6);

      // Icon spin in
      tl.to(iconRef.current, {
        scale: 1,
        rotation: 0,
        duration: 0.6,
        ease: "back.out(2)"
      }, 2.8);

      // Header elements
      tl.to(headerRef.current?.children || [], {
        opacity: 1,
        y: 0,
        duration: 0.4,
        stagger: 0.1,
        ease: "power2.out"
      }, 3);

      // Form elements
      tl.to(formRef.current?.children || [], {
        opacity: 1,
        x: 0,
        duration: 0.4,
        stagger: 0.08,
        ease: "power2.out"
      }, 3.1);

      // Continuous glow pulse on icon
      const glowElement = iconRef.current?.querySelector('.glow-effect');
      if (glowElement) {
        gsap.to(glowElement, {
          opacity: 0.8,
          scale: 1.2,
          duration: 1.5,
          repeat: -1,
          yoyo: true,
          ease: "sine.inOut",
          delay: 3.5
        });
      }

    }, containerRef);

    return () => ctx.revert();
  }, []);

  // Error shake animation
  useEffect(() => {
    if (error) {
      gsap.fromTo(cardRef.current,
        { x: -10 },
        {
          x: 0,
          duration: 0.5,
          ease: "elastic.out(1, 0.3)"
        }
      );
    }
  }, [error]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");

    // Animate button press
    gsap.to(e.currentTarget.querySelector('button[type="submit"]'), {
      scale: 0.98,
      duration: 0.1,
      yoyo: true,
      repeat: 1
    });

    // Simulate network delay for "Authentication"
    await new Promise((resolve) => setTimeout(resolve, 1500));

    // Simple mock validation
    if (email === "demo@drone.com" && password === "demo123") {
      // Success animation
      gsap.to(cardRef.current, {
        scale: 1.02,
        boxShadow: "0 0 60px rgba(6, 182, 212, 0.4)",
        duration: 0.3,
        onComplete: () => {
          login(email, password).then(() => {
            router.push("/dashboard");
          });
        }
      });
    } else {
      setError("ACCESS DENIED: Invalid Credentials");
      setLoading(false);
    }
  };

  return (
    <div
      ref={containerRef}
      className="min-h-screen flex items-center justify-center p-4 relative overflow-hidden bg-background"
    >
      {/* Animated Map Background */}
      <AnimatedMapBackground />

      <div className="max-w-sm w-full relative z-10 card-wrapper">
        {/* Left Drone with Cable */}
        <div className="drone-left absolute -top-20 -left-6 z-30 opacity-0">
          <svg className="w-16 h-16" viewBox="0 0 100 100" fill="none">
            {/* Drone arms */}
            <line x1="50" y1="50" x2="20" y2="20" stroke="#06b6d4" strokeWidth="3" />
            <line x1="50" y1="50" x2="80" y2="20" stroke="#06b6d4" strokeWidth="3" />
            <line x1="50" y1="50" x2="20" y2="80" stroke="#06b6d4" strokeWidth="3" />
            <line x1="50" y1="50" x2="80" y2="80" stroke="#06b6d4" strokeWidth="3" />
            {/* Spinning propellers */}
            <ellipse cx="20" cy="20" rx="14" ry="4" fill="rgba(6,182,212,0.7)" className="animate-spin" style={{ transformOrigin: '20px 20px', animationDuration: '0.08s' }} />
            <ellipse cx="80" cy="20" rx="14" ry="4" fill="rgba(6,182,212,0.7)" className="animate-spin" style={{ transformOrigin: '80px 20px', animationDuration: '0.08s' }} />
            <ellipse cx="20" cy="80" rx="14" ry="4" fill="rgba(6,182,212,0.7)" className="animate-spin" style={{ transformOrigin: '20px 80px', animationDuration: '0.08s' }} />
            <ellipse cx="80" cy="80" rx="14" ry="4" fill="rgba(6,182,212,0.7)" className="animate-spin" style={{ transformOrigin: '80px 80px', animationDuration: '0.08s' }} />
            {/* Motors */}
            <circle cx="20" cy="20" r="5" fill="#0e7490" />
            <circle cx="80" cy="20" r="5" fill="#0e7490" />
            <circle cx="20" cy="80" r="5" fill="#0e7490" />
            <circle cx="80" cy="80" r="5" fill="#0e7490" />
            {/* Body */}
            <circle cx="50" cy="50" r="12" fill="#06b6d4" />
            <circle cx="50" cy="50" r="5" fill="#fff" />
            {/* Light */}
            <circle cx="50" cy="38" r="3" fill="#22c55e" className="animate-pulse" />
          </svg>
          {/* Cable */}
          <div className="cable-left absolute top-14 left-1/2 w-0.5 h-8 bg-gradient-to-b from-primary to-primary/50 -translate-x-1/2" />
        </div>

        {/* Right Drone with Cable */}
        <div className="drone-right absolute -top-20 -right-6 z-30 opacity-0">
          <svg className="w-16 h-16" viewBox="0 0 100 100" fill="none">
            {/* Drone arms */}
            <line x1="50" y1="50" x2="20" y2="20" stroke="#8b5cf6" strokeWidth="3" />
            <line x1="50" y1="50" x2="80" y2="20" stroke="#8b5cf6" strokeWidth="3" />
            <line x1="50" y1="50" x2="20" y2="80" stroke="#8b5cf6" strokeWidth="3" />
            <line x1="50" y1="50" x2="80" y2="80" stroke="#8b5cf6" strokeWidth="3" />
            {/* Spinning propellers */}
            <ellipse cx="20" cy="20" rx="14" ry="4" fill="rgba(139,92,246,0.7)" className="animate-spin" style={{ transformOrigin: '20px 20px', animationDuration: '0.08s' }} />
            <ellipse cx="80" cy="20" rx="14" ry="4" fill="rgba(139,92,246,0.7)" className="animate-spin" style={{ transformOrigin: '80px 20px', animationDuration: '0.08s' }} />
            <ellipse cx="20" cy="80" rx="14" ry="4" fill="rgba(139,92,246,0.7)" className="animate-spin" style={{ transformOrigin: '20px 80px', animationDuration: '0.08s' }} />
            <ellipse cx="80" cy="80" rx="14" ry="4" fill="rgba(139,92,246,0.7)" className="animate-spin" style={{ transformOrigin: '80px 80px', animationDuration: '0.08s' }} />
            {/* Motors */}
            <circle cx="20" cy="20" r="5" fill="#6d28d9" />
            <circle cx="80" cy="20" r="5" fill="#6d28d9" />
            <circle cx="20" cy="80" r="5" fill="#6d28d9" />
            <circle cx="80" cy="80" r="5" fill="#6d28d9" />
            {/* Body */}
            <circle cx="50" cy="50" r="12" fill="#8b5cf6" />
            <circle cx="50" cy="50" r="5" fill="#fff" />
            {/* Light */}
            <circle cx="50" cy="38" r="3" fill="#22c55e" className="animate-pulse" />
          </svg>
          {/* Cable */}
          <div className="cable-right absolute top-14 left-1/2 w-0.5 h-8 bg-gradient-to-b from-accent to-accent/50 -translate-x-1/2" />
        </div>

        <Card
          ref={cardRef}
          className="border-primary/30 shadow-[0_0_60px_-12px_rgba(6,182,212,0.3)] relative overflow-hidden backdrop-blur-md bg-background/40"
        >
          {/* Scanning Bar Animation */}
          {loading && (
             <div className="absolute top-0 left-0 w-full h-1 bg-primary animate-pulse z-20 shadow-[0_0_10px_#06b6d4]" />
          )}

          <CardHeader
            ref={headerRef}
            className="pb-3 pt-4 border-b border-primary/20 bg-black/20"
          >
            {/* Compact Logo Row */}
            <div ref={iconRef} className="flex items-center justify-center gap-3">
              <div className="relative" style={{ animation: 'float 2s ease-in-out infinite' }}>
                <div className="glow-effect absolute inset-0 bg-primary/40 blur-xl rounded-full opacity-60" />
                <svg className="w-12 h-12 relative z-10" viewBox="0 0 100 100" fill="none">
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
                  {/* Animated propellers */}
                  <ellipse cx="50" cy="24" rx="10" ry="3" fill="rgba(6,182,212,0.6)" className="animate-spin" style={{ transformOrigin: '50px 24px', animationDuration: '0.1s' }} />
                  <ellipse cx="50" cy="76" rx="10" ry="3" fill="rgba(6,182,212,0.6)" className="animate-spin" style={{ transformOrigin: '50px 76px', animationDuration: '0.1s' }} />
                  <ellipse cx="24" cy="50" rx="3" ry="10" fill="rgba(6,182,212,0.6)" className="animate-spin" style={{ transformOrigin: '24px 50px', animationDuration: '0.1s' }} />
                  <ellipse cx="76" cy="50" rx="3" ry="10" fill="rgba(6,182,212,0.6)" className="animate-spin" style={{ transformOrigin: '76px 50px', animationDuration: '0.1s' }} />
                  {/* Motor circles */}
                  <circle cx="50" cy="24" r="4" fill="#0e7490" stroke="#06b6d4" strokeWidth="1" />
                  <circle cx="50" cy="76" r="4" fill="#0e7490" stroke="#06b6d4" strokeWidth="1" />
                  <circle cx="24" cy="50" r="4" fill="#0e7490" stroke="#06b6d4" strokeWidth="1" />
                  <circle cx="76" cy="50" r="4" fill="#0e7490" stroke="#06b6d4" strokeWidth="1" />
                </svg>
              </div>
              <div className="text-left">
                <CardTitle className="text-lg font-bold font-mono tracking-wider leading-none flex">
                  <span className="text-foreground relative overflow-hidden">
                    DRONE
                    <span
                      className="absolute inset-0 bg-gradient-to-r from-transparent via-white/30 to-transparent"
                      style={{
                        backgroundSize: '200% 100%',
                        animation: 'shimmer 2.5s infinite linear'
                      }}
                    />
                  </span>
                  <span className="text-primary relative overflow-hidden">
                    CHAIN
                    <span
                      className="absolute inset-0 bg-gradient-to-r from-transparent via-cyan-300/40 to-transparent"
                      style={{
                        backgroundSize: '200% 100%',
                        animation: 'shimmer 2.5s infinite linear',
                        animationDelay: '0.4s'
                      }}
                    />
                  </span>
                </CardTitle>
                <CardDescription className="text-muted-foreground font-mono text-[9px] tracking-[0.15em] uppercase mt-0.5">
                  Secure Access
                </CardDescription>
              </div>
            </div>
          </CardHeader>

          <CardContent className="pt-5 pb-5 px-6 bg-black/10">
            <form ref={formRef} onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email" className="text-xs font-mono uppercase text-muted-foreground flex items-center gap-2">
                   <Terminal className="w-3 h-3" /> Identity
                </Label>
                <div className="relative group">
                  <Input
                    id="email"
                    type="email"
                    placeholder="ENTER ID..."
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    className="font-mono bg-black/20 border-white/10 focus:border-primary/50 focus:ring-primary/20 h-10 transition-all pl-10 tracking-wider text-sm placeholder:text-muted-foreground/30"
                  />
                  <div className="absolute left-3 top-1/2 -translate-y-1/2 w-1 h-3 bg-primary/50 group-focus-within:bg-primary transition-colors" />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="password" className="text-xs font-mono uppercase text-muted-foreground flex items-center gap-2">
                     <Lock className="w-3 h-3" /> Passcode
                  </Label>
                </div>
                <div className="relative group">
                  <Input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className="font-mono bg-black/20 border-white/10 focus:border-primary/50 focus:ring-primary/20 h-10 pl-10 tracking-widest text-sm placeholder:text-muted-foreground/30"
                  />
                  <div className="absolute left-3 top-1/2 -translate-y-1/2 w-1 h-3 bg-primary/50 group-focus-within:bg-primary transition-colors" />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-primary transition-colors"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              {error && (
                <div className="p-3 bg-destructive/10 border border-destructive/20 rounded-sm flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
                  <p className="text-xs font-mono text-destructive">{error}</p>
                </div>
              )}

              <Button
                type="submit"
                className="w-full bg-primary/90 hover:bg-primary text-primary-foreground font-mono uppercase tracking-widest h-10 text-sm relative overflow-hidden group tech-border"
                disabled={loading}
              >
                {loading ? (
                  <div className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Authenticating...
                  </div>
                ) : (
                  <span className="relative z-10 flex items-center justify-center gap-2">
                    Initiate Session <Cpu className="w-4 h-4" />
                  </span>
                )}
                {/* Button Hover Scan Effect */}
                <div className="absolute inset-0 bg-white/10 translate-y-full group-hover:translate-y-0 transition-transform duration-300" />
              </Button>
            </form>

            {/* Demo Credentials */}
            <div className="mt-4 pt-4 border-t border-white/5 text-center">
                <p className="text-[10px] text-muted-foreground/50 font-mono">
                   Demo: <button onClick={() => { setEmail('demo@drone.com'); setPassword('demo123') }} className="text-primary/60 hover:text-primary underline">Auto-fill credentials</button>
                </p>
            </div>
          </CardContent>
        </Card>
      </div>

    </div>
  );
}

function AlertTriangle({ className }: { className: string }) {
   return (
      <svg className={className} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
         <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"></path>
         <path d="M12 9v4"></path>
         <path d="M12 17h.01"></path>
      </svg>
   )
}
