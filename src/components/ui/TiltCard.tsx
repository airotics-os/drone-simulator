"use client";

import { useRef, useState, MouseEvent } from "react";
import { cn } from "@/lib/utils";

interface TiltCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  className?: string;
  intensity?: number;
}

export function TiltCard({
  children,
  className,
  intensity = 15,
  ...props
}: TiltCardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [rotation, setRotation] = useState({ x: 0, y: 0 });
  const [isHovered, setIsHovered] = useState(false);

  const handleMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    if (!ref.current) return;

    const rect = ref.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    // Calculate percent position (0 to 1)
    const xPct = x / rect.width;
    const yPct = y / rect.height;

    // Convert to rotation values (-intensity to +intensity)
    // Rotating around Y axis depends on X position
    // Rotating around X axis depends on Y position
    const yRotation = (xPct - 0.5) * intensity * 2;
    const xRotation = (0.5 - yPct) * intensity * 2;

    setRotation({ x: xRotation, y: yRotation });
  };

  const handleMouseEnter = () => setIsHovered(true);

  const handleMouseLeave = () => {
    setIsHovered(false);
    setRotation({ x: 0, y: 0 });
  };

  return (
    <div
      ref={ref}
      className={cn(
        "relative transition-transform duration-200 ease-out transform-gpu perspective-1000",
        className,
      )}
      onMouseMove={handleMouseMove}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      style={{
        transform: isHovered
          ? `perspective(1000px) rotateX(${rotation.x}deg) rotateY(${rotation.y}deg) scale3d(1.02, 1.02, 1.02)`
          : "perspective(1000px) rotateX(0deg) rotateY(0deg) scale3d(1, 1, 1)",
      }}
      {...props}
    >
      {children}

      {/* Dynamic Glare Effect */}
      {isHovered && (
        <div
          className="absolute inset-0 pointer-events-none rounded-[inherit] z-20"
          style={{
            background: `radial-gradient(circle at ${50 + -rotation.y * 3}% ${50 + rotation.x * 3}%, rgba(255,255,255,0.1) 0%, transparent 60%)`,
            mixBlendMode: "overlay",
          }}
        />
      )}
    </div>
  );
}
