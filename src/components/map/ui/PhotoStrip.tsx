"use client";
import { useMediaStore } from "@/context/mediaStore";

interface PhotoStripProps {
  droneId: string;
  /** Thumbnail edge length in px. */
  size?: number;
}

/**
 * Horizontal strip of captured-photo thumbnails for one drone, overlaid at the
 * bottom of the FPV / CCTV camera view. Click a thumbnail to open it in the
 * shared <PhotoLightbox>. Renders nothing when the drone has no photos.
 */
export function PhotoStrip({ droneId, size = 38 }: PhotoStripProps) {
  const photos = useMediaStore((s) => s.photos[droneId]);
  const openLightbox = useMediaStore((s) => s.openLightbox);

  if (!photos || photos.length === 0) return null;

  // Newest first, capped so the strip never overflows the panel.
  const shown = [...photos].reverse().slice(0, 12);

  return (
    <div
      style={{
        position: "absolute",
        bottom: 28,
        left: 6,
        right: 6,
        zIndex: 4,
        display: "flex",
        gap: 4,
        overflowX: "auto",
        padding: "2px 0",
        scrollbarWidth: "thin",
      }}
      // Allow horizontal scroll without panning the underlying map.
      onWheel={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {shown.map((p) => (
        <button
          key={p.id}
          onClick={(e) => {
            e.stopPropagation();
            openLightbox(p.id);
          }}
          title={new Date(p.timestamp).toLocaleTimeString()}
          style={{
            flex: "0 0 auto",
            width: size,
            height: size,
            borderRadius: 4,
            overflow: "hidden",
            border: "1px solid rgba(34,197,94,0.6)",
            boxShadow: "0 0 6px rgba(0,0,0,0.6)",
            padding: 0,
            cursor: "pointer",
            background: "#000",
          }}
        >
          <img
            src={p.thumbnailUrl ?? p.url}
            alt="capture"
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        </button>
      ))}
      {photos.length > shown.length && (
        <div
          style={{
            flex: "0 0 auto",
            display: "flex",
            alignItems: "center",
            color: "rgba(255,255,255,0.7)",
            fontSize: 9,
            fontFamily: "monospace",
            paddingLeft: 2,
          }}
        >
          +{photos.length - shown.length}
        </div>
      )}
    </div>
  );
}
