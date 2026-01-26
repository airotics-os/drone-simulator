"use client";

import { useEffect, useRef } from "react";

export default function WireframeGlobe() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = canvas.width = canvas.parentElement?.clientWidth || 300;
    let height = canvas.height = canvas.parentElement?.clientHeight || 300;
    
    let angle = 0;
    const radius = Math.min(width, height) * 0.35;

    const drawGlobe = () => {
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = "rgba(6, 182, 212, 0.3)";
      ctx.lineWidth = 1;

      const cx = width / 2;
      const cy = height / 2;

      // Draw Latitudes
      for (let lat = -90; lat <= 90; lat += 15) {
        ctx.beginPath();
        const r = Math.cos((lat * Math.PI) / 180) * radius;
        const y = Math.sin((lat * Math.PI) / 180) * radius;
        
        // Ellipse perspective
        ctx.ellipse(cx, cy + y, r, r * 0.3, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Draw Longitudes (rotating)
      for (let lon = 0; lon < 360; lon += 15) {
        ctx.beginPath();
        const rotLon = (lon + angle) % 360;
        const rad = (rotLon * Math.PI) / 180;
        
        // Simple longitude simulation via bezier
        // This is a stylistic approximation of a globe wireframe
        ctx.ellipse(cx, cy, radius * Math.sin(rad), radius, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Scanning Line
      ctx.beginPath();
      ctx.strokeStyle = "rgba(99, 102, 241, 0.8)";
      ctx.lineWidth = 2;
      ctx.moveTo(cx, cy - radius - 20);
      ctx.lineTo(cx, cy + radius + 20);
      ctx.stroke();
      
      // Scanning Glow
      ctx.shadowBlur = 15;
      ctx.shadowColor = "rgba(99, 102, 241, 0.8)";
      ctx.stroke();
      ctx.shadowBlur = 0;

      angle += 0.2;
      requestAnimationFrame(drawGlobe);
    };

    const anim = requestAnimationFrame(drawGlobe);

    const handleResize = () => {
       width = canvas.width = canvas.parentElement?.clientWidth || 300;
       height = canvas.height = canvas.parentElement?.clientHeight || 300;
    };
    window.addEventListener('resize', handleResize);

    return () => {
        cancelAnimationFrame(anim);
        window.removeEventListener('resize', handleResize);
    };
  }, []);

  return <canvas ref={canvasRef} className="w-full h-full opacity-60" />;
}
