"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";

interface Point {
  x: number;
  y: number;
  baseX: number;
  baseY: number;
  offset: number;
}

interface DroneRoute {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  progress: number;
  speed: number;
  color: string;
}

interface Hub {
  x: number;
  y: number;
  pulseOffset: number;
  size: number;
}

export default function AnimatedMapBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const mouseRef = useRef({ x: -1000, y: -1000 });
  const mouseGlowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    const mouseGlow = mouseGlowRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = (canvas.width = container.clientWidth);
    let height = (canvas.height = container.clientHeight);
    let animationId: number;
    let time = 0;

    // Configuration
    const gridSize = 60;
    const mouseRadius = 150;
    const points: Point[] = [];
    const droneRoutes: DroneRoute[] = [];
    const hubs: Hub[] = [];

    // Initialize
    const initialize = () => {
      points.length = 0;
      hubs.length = 0;
      droneRoutes.length = 0;

      // Create grid points
      for (let x = 0; x < width + gridSize; x += gridSize) {
        for (let y = 0; y < height + gridSize; y += gridSize) {
          points.push({
            x: x,
            y: y,
            baseX: x,
            baseY: y,
            offset: Math.random() * Math.PI * 2
          });
        }
      }

      // Create hub points - many hubs spread across entire screen
      const numHubs = 16;
      for (let i = 0; i < numHubs; i++) {
        hubs.push({
          x: Math.random() * width * 0.92 + width * 0.04,
          y: Math.random() * height * 0.92 + height * 0.04,
          pulseOffset: Math.random() * Math.PI * 2,
          size: 18 + Math.random() * 14
        });
      }

      // Add corner hubs for edge routes
      const corners = [
        { x: width * 0.08, y: height * 0.08 },
        { x: width * 0.92, y: height * 0.08 },
        { x: width * 0.08, y: height * 0.92 },
        { x: width * 0.92, y: height * 0.92 },
      ];
      corners.forEach((corner) => {
        hubs.push({
          x: corner.x,
          y: corner.y,
          pulseOffset: Math.random() * Math.PI * 2,
          size: 15 + Math.random() * 10
        });
      });

      // Create drone routes between hubs - dense network
      for (let i = 0; i < hubs.length; i++) {
        // Connect to next hub
        const j = (i + 1) % hubs.length;
        droneRoutes.push({
          startX: hubs[i].x,
          startY: hubs[i].y,
          endX: hubs[j].x,
          endY: hubs[j].y,
          progress: Math.random(),
          speed: 0.002 + Math.random() * 0.002,
          color: i % 2 === 0 ? "#06b6d4" : "#8b5cf6"
        });

        // Connect to hub after next
        if (hubs[i + 2]) {
          droneRoutes.push({
            startX: hubs[i].x,
            startY: hubs[i].y,
            endX: hubs[i + 2].x,
            endY: hubs[i + 2].y,
            progress: Math.random(),
            speed: 0.0015 + Math.random() * 0.002,
            color: "#8b5cf6"
          });
        }

        // Connect to hub 3 positions away
        if (hubs[i + 3]) {
          droneRoutes.push({
            startX: hubs[i].x,
            startY: hubs[i].y,
            endX: hubs[i + 3].x,
            endY: hubs[i + 3].y,
            progress: Math.random(),
            speed: 0.001 + Math.random() * 0.002,
            color: "#22c55e"
          });
        }

        // Multiple random cross routes per hub
        for (let r = 0; r < 3; r++) {
          const randomHub = Math.floor(Math.random() * hubs.length);
          if (randomHub !== i) {
            droneRoutes.push({
              startX: hubs[i].x,
              startY: hubs[i].y,
              endX: hubs[randomHub].x,
              endY: hubs[randomHub].y,
              progress: Math.random(),
              speed: 0.001 + Math.random() * 0.003,
              color: ["#06b6d4", "#8b5cf6", "#22c55e", "#f59e0b"][Math.floor(Math.random() * 4)]
            });
          }
        }
      }

      // Add many free-roaming drones across entire screen
      for (let i = 0; i < 20; i++) {
        droneRoutes.push({
          startX: Math.random() * width,
          startY: Math.random() * height,
          endX: Math.random() * width,
          endY: Math.random() * height,
          progress: Math.random(),
          speed: 0.0008 + Math.random() * 0.002,
          color: ["#06b6d4", "#8b5cf6", "#22c55e", "#f59e0b"][Math.floor(Math.random() * 4)]
        });
      }

      // Add edge-to-edge routes (horizontal)
      for (let i = 0; i < 6; i++) {
        const y = (height / 7) * (i + 1);
        droneRoutes.push({
          startX: 0,
          startY: y + Math.random() * 50 - 25,
          endX: width,
          endY: y + Math.random() * 50 - 25,
          progress: Math.random(),
          speed: 0.0006 + Math.random() * 0.001,
          color: i % 2 === 0 ? "#06b6d4" : "#8b5cf6"
        });
      }

      // Add edge-to-edge routes (vertical)
      for (let i = 0; i < 5; i++) {
        const x = (width / 6) * (i + 1);
        droneRoutes.push({
          startX: x + Math.random() * 50 - 25,
          startY: 0,
          endX: x + Math.random() * 50 - 25,
          endY: height,
          progress: Math.random(),
          speed: 0.0006 + Math.random() * 0.001,
          color: i % 2 === 0 ? "#22c55e" : "#f59e0b"
        });
      }

      // Add diagonal routes
      for (let i = 0; i < 4; i++) {
        droneRoutes.push({
          startX: Math.random() * width * 0.3,
          startY: Math.random() * height * 0.3,
          endX: width - Math.random() * width * 0.3,
          endY: height - Math.random() * height * 0.3,
          progress: Math.random(),
          speed: 0.0008 + Math.random() * 0.001,
          color: "#8b5cf6"
        });
        droneRoutes.push({
          startX: width - Math.random() * width * 0.3,
          startY: Math.random() * height * 0.3,
          endX: Math.random() * width * 0.3,
          endY: height - Math.random() * height * 0.3,
          progress: Math.random(),
          speed: 0.0008 + Math.random() * 0.001,
          color: "#06b6d4"
        });
      }

      // Animate hubs entrance with GSAP
      hubs.forEach((hub, i) => {
        const originalSize = hub.size;
        hub.size = 0;
        gsap.to(hub, {
          size: originalSize,
          duration: 0.8,
          delay: 0.1 * i,
          ease: "elastic.out(1, 0.5)"
        });
      });
    };

    initialize();

    // Mouse move handler
    const handleMouseMove = (e: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      mouseRef.current.x = e.clientX - rect.left;
      mouseRef.current.y = e.clientY - rect.top;

      // Animate mouse glow
      if (mouseGlow) {
        gsap.to(mouseGlow, {
          left: mouseRef.current.x,
          top: mouseRef.current.y,
          duration: 0.3,
          ease: "power2.out"
        });
      }
    };

    const handleMouseLeave = () => {
      mouseRef.current.x = -1000;
      mouseRef.current.y = -1000;
      if (mouseGlow) {
        gsap.to(mouseGlow, {
          opacity: 0,
          duration: 0.3
        });
      }
    };

    const handleMouseEnter = () => {
      if (mouseGlow) {
        gsap.to(mouseGlow, {
          opacity: 1,
          duration: 0.3
        });
      }
    };

    // Draw function
    const draw = () => {
      time += 0.016;
      ctx.clearRect(0, 0, width, height);

      const mouse = mouseRef.current;
      const cols = Math.ceil(width / gridSize) + 1;

      // Update point positions
      points.forEach((point) => {
        point.x = point.baseX + Math.sin(time * 0.5 + point.offset) * 6;
        point.y = point.baseY + Math.cos(time * 0.4 + point.offset) * 6;
      });

      // Draw grid connections with mouse interaction
      points.forEach((point, i) => {
        const dx = point.x - mouse.x;
        const dy = point.y - mouse.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const isNearMouse = dist < mouseRadius;

        // Base opacity increases near mouse - more visible overall
        const baseOpacity = isNearMouse ? 0.2 + (1 - dist / mouseRadius) * 0.3 : 0.1;
        ctx.strokeStyle = `rgba(6, 182, 212, ${baseOpacity})`;
        ctx.lineWidth = isNearMouse ? 2 : 1;

        // Connect to right neighbor
        if ((i + 1) % cols !== 0 && points[i + 1]) {
          ctx.beginPath();
          ctx.moveTo(point.x, point.y);
          ctx.lineTo(points[i + 1].x, points[i + 1].y);
          ctx.stroke();
        }
        // Connect to bottom neighbor
        if (points[i + cols]) {
          ctx.beginPath();
          ctx.moveTo(point.x, point.y);
          ctx.lineTo(points[i + cols].x, points[i + cols].y);
          ctx.stroke();
        }
      });

      // Draw grid points with mouse highlight
      points.forEach((point) => {
        const dx = point.x - mouse.x;
        const dy = point.y - mouse.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const isNearMouse = dist < mouseRadius;

        if (isNearMouse) {
          // Highlighted point near mouse
          const intensity = 1 - dist / mouseRadius;
          const size = 2 + intensity * 4;

          // Glow effect
          ctx.beginPath();
          const gradient = ctx.createRadialGradient(point.x, point.y, 0, point.x, point.y, size * 3);
          gradient.addColorStop(0, `rgba(6, 182, 212, ${0.5 * intensity})`);
          gradient.addColorStop(1, "rgba(6, 182, 212, 0)");
          ctx.fillStyle = gradient;
          ctx.arc(point.x, point.y, size * 3, 0, Math.PI * 2);
          ctx.fill();

          // Point
          ctx.beginPath();
          ctx.fillStyle = `rgba(6, 182, 212, ${0.4 + intensity * 0.6})`;
          ctx.arc(point.x, point.y, size, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Normal point - more visible
          ctx.beginPath();
          ctx.fillStyle = "rgba(6, 182, 212, 0.25)";
          ctx.arc(point.x, point.y, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      });

      // Draw drone routes
      droneRoutes.forEach((route) => {
        // Dashed route line
        ctx.beginPath();
        const routeGradient = ctx.createLinearGradient(
          route.startX, route.startY,
          route.endX, route.endY
        );
        routeGradient.addColorStop(0, "rgba(6, 182, 212, 0.2)");
        routeGradient.addColorStop(0.5, "rgba(139, 92, 246, 0.3)");
        routeGradient.addColorStop(1, "rgba(6, 182, 212, 0.2)");
        ctx.strokeStyle = routeGradient;
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 10]);
        ctx.moveTo(route.startX, route.startY);
        ctx.lineTo(route.endX, route.endY);
        ctx.stroke();
        ctx.setLineDash([]);

        // Update drone position
        route.progress += route.speed;
        if (route.progress > 1) route.progress = 0;

        const droneX = route.startX + (route.endX - route.startX) * route.progress;
        const droneY = route.startY + (route.endY - route.startY) * route.progress;

        // Calculate drone rotation based on direction
        const angle = Math.atan2(route.endY - route.startY, route.endX - route.startX);

        // Drone glow
        const glowGradient = ctx.createRadialGradient(droneX, droneY, 0, droneX, droneY, 30);
        glowGradient.addColorStop(0, `${route.color}66`);
        glowGradient.addColorStop(1, `${route.color}00`);
        ctx.fillStyle = glowGradient;
        ctx.beginPath();
        ctx.arc(droneX, droneY, 30, 0, Math.PI * 2);
        ctx.fill();

        // Drone trail
        for (let t = 1; t <= 8; t++) {
          const trailProgress = route.progress - t * 0.012;
          if (trailProgress > 0) {
            const tx = route.startX + (route.endX - route.startX) * trailProgress;
            const ty = route.startY + (route.endY - route.startY) * trailProgress;
            ctx.beginPath();
            ctx.fillStyle = `rgba(6, 182, 212, ${0.35 - t * 0.04})`;
            ctx.arc(tx, ty, 3 - t * 0.3, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Draw drone shape
        ctx.save();
        ctx.translate(droneX, droneY);
        ctx.rotate(angle);

        const droneSize = 16;

        // Drone arms (X shape)
        ctx.strokeStyle = route.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-droneSize, -droneSize);
        ctx.lineTo(droneSize, droneSize);
        ctx.moveTo(droneSize, -droneSize);
        ctx.lineTo(-droneSize, droneSize);
        ctx.stroke();

        // Propellers (spinning effect with time)
        const propellerAngle = time * 25;
        const propPositions = [
          { x: -droneSize, y: -droneSize },
          { x: droneSize, y: -droneSize },
          { x: -droneSize, y: droneSize },
          { x: droneSize, y: droneSize }
        ];

        propPositions.forEach((pos, idx) => {
          ctx.save();
          ctx.translate(pos.x, pos.y);
          ctx.rotate(propellerAngle + idx * Math.PI / 2);

          // Propeller blur circle (glow)
          ctx.beginPath();
          ctx.fillStyle = `rgba(6, 182, 212, 0.4)`;
          ctx.arc(0, 0, 8, 0, Math.PI * 2);
          ctx.fill();

          // Propeller blades
          ctx.fillStyle = `rgba(6, 182, 212, 0.8)`;
          ctx.beginPath();
          ctx.ellipse(0, 0, 10, 3, 0, 0, Math.PI * 2);
          ctx.fill();

          ctx.restore();
        });

        // Drone body
        ctx.beginPath();
        ctx.fillStyle = route.color;
        ctx.arc(0, 0, 6, 0, Math.PI * 2);
        ctx.fill();

        // Center light
        ctx.beginPath();
        ctx.fillStyle = "#ffffff";
        ctx.arc(0, 0, 3, 0, Math.PI * 2);
        ctx.fill();

        // Front indicator (green light)
        ctx.beginPath();
        ctx.fillStyle = "#22c55e";
        ctx.arc(8, 0, 2.5, 0, Math.PI * 2);
        ctx.fill();

        // Rear indicator (red light)
        ctx.beginPath();
        ctx.fillStyle = "#ef4444";
        ctx.arc(-8, 0, 2, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
      });

      // Draw hubs
      hubs.forEach((hub) => {
        // Skip if hub size is too small (during entrance animation)
        if (hub.size < 5) return;

        const dx = hub.x - mouse.x;
        const dy = hub.y - mouse.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const isNearMouse = dist < mouseRadius * 1.5;
        const intensity = isNearMouse ? 1 - dist / (mouseRadius * 1.5) : 0;

        // Outer glow (enhanced when near mouse)
        const glowSize = Math.max(10, hub.size * 2 + (isNearMouse ? intensity * 30 : 0));
        const glowGradient = ctx.createRadialGradient(hub.x, hub.y, 0, hub.x, hub.y, glowSize);
        glowGradient.addColorStop(0, `rgba(6, 182, 212, ${0.35 + intensity * 0.3})`);
        glowGradient.addColorStop(0.5, `rgba(139, 92, 246, ${0.15 + intensity * 0.2})`);
        glowGradient.addColorStop(1, "rgba(6, 182, 212, 0)");
        ctx.fillStyle = glowGradient;
        ctx.beginPath();
        ctx.arc(hub.x, hub.y, glowSize, 0, Math.PI * 2);
        ctx.fill();

        // Pulsing ring
        const pulseRadius = Math.max(5, hub.size * 0.7 + Math.sin(time * 2.5 + hub.pulseOffset) * 5);
        ctx.beginPath();
        ctx.strokeStyle = `rgba(6, 182, 212, ${0.5 + intensity * 0.3})`;
        ctx.lineWidth = 2;
        ctx.arc(hub.x, hub.y, pulseRadius, 0, Math.PI * 2);
        ctx.stroke();

        // Second pulsing ring
        const pulse2Radius = Math.max(3, hub.size * 0.5 + Math.sin(time * 3 + hub.pulseOffset + 1) * 3);
        ctx.beginPath();
        ctx.strokeStyle = `rgba(139, 92, 246, ${0.3 + intensity * 0.2})`;
        ctx.lineWidth = 1;
        ctx.arc(hub.x, hub.y, pulse2Radius, 0, Math.PI * 2);
        ctx.stroke();

        // Hexagon shape
        ctx.beginPath();
        ctx.strokeStyle = `rgba(6, 182, 212, ${0.4 + intensity * 0.4})`;
        ctx.lineWidth = 1.5;
        for (let j = 0; j < 6; j++) {
          const angle = (Math.PI / 3) * j - Math.PI / 6 + time * 0.2;
          const hx = hub.x + Math.cos(angle) * hub.size;
          const hy = hub.y + Math.sin(angle) * hub.size;
          if (j === 0) ctx.moveTo(hx, hy);
          else ctx.lineTo(hx, hy);
        }
        ctx.closePath();
        ctx.stroke();

        // Inner circle
        ctx.beginPath();
        ctx.fillStyle = "#06b6d4";
        ctx.arc(hub.x, hub.y, 6 + intensity * 2, 0, Math.PI * 2);
        ctx.fill();

        // Center dot
        ctx.beginPath();
        ctx.fillStyle = "#ffffff";
        ctx.arc(hub.x, hub.y, 3, 0, Math.PI * 2);
        ctx.fill();
      });

      // Scanning effect - more prominent
      const scanY = (time * 50) % (height + 150) - 75;
      const scanGradient = ctx.createLinearGradient(0, scanY - 80, 0, scanY + 80);
      scanGradient.addColorStop(0, "rgba(6, 182, 212, 0)");
      scanGradient.addColorStop(0.5, "rgba(6, 182, 212, 0.12)");
      scanGradient.addColorStop(1, "rgba(6, 182, 212, 0)");
      ctx.fillStyle = scanGradient;
      ctx.fillRect(0, scanY - 80, width, 160);

      // Second scan line (purple, opposite direction)
      const scanY2 = height - ((time * 35) % (height + 150) - 75);
      const scanGradient2 = ctx.createLinearGradient(0, scanY2 - 60, 0, scanY2 + 60);
      scanGradient2.addColorStop(0, "rgba(139, 92, 246, 0)");
      scanGradient2.addColorStop(0.5, "rgba(139, 92, 246, 0.08)");
      scanGradient2.addColorStop(1, "rgba(139, 92, 246, 0)");
      ctx.fillStyle = scanGradient2;
      ctx.fillRect(0, scanY2 - 60, width, 120);

      animationId = requestAnimationFrame(draw);
    };

    // Handle resize
    const handleResize = () => {
      width = canvas.width = container.clientWidth;
      height = canvas.height = container.clientHeight;
      initialize();
    };

    container.addEventListener("mousemove", handleMouseMove);
    container.addEventListener("mouseleave", handleMouseLeave);
    container.addEventListener("mouseenter", handleMouseEnter);
    window.addEventListener("resize", handleResize);

    draw();

    return () => {
      cancelAnimationFrame(animationId);
      container.removeEventListener("mousemove", handleMouseMove);
      container.removeEventListener("mouseleave", handleMouseLeave);
      container.removeEventListener("mouseenter", handleMouseEnter);
      window.removeEventListener("resize", handleResize);
    };
  }, []);

  return (
    <div ref={containerRef} className="fixed inset-0 overflow-hidden z-0">
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />

      {/* Mouse glow follower - larger and more visible */}
      <div
        ref={mouseGlowRef}
        className="absolute w-[400px] h-[400px] pointer-events-none opacity-0"
        style={{
          background: "radial-gradient(circle, rgba(6,182,212,0.2) 0%, rgba(139,92,246,0.12) 40%, transparent 70%)",
          transform: "translate(-50%, -50%)",
          filter: "blur(30px)"
        }}
      />

      {/* Very subtle vignette only - let animation show fully */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_0%,rgba(3,7,18,0.3)_100%)] pointer-events-none" />
    </div>
  );
}
