"use client";
import { useEffect } from "react";
import { X, ChevronLeft, ChevronRight, MapPin, Clock } from "lucide-react";
import { useMediaStore, type DronePhoto } from "@/context/mediaStore";

/** Find the open photo and its sibling list (same drone) for prev/next nav. */
function locate(
  photosByDrone: Record<string, DronePhoto[]>,
  id: string | null,
): { photo: DronePhoto | null; siblings: DronePhoto[]; index: number } {
  if (id) {
    for (const list of Object.values(photosByDrone)) {
      const i = list.findIndex((p) => p.id === id);
      if (i >= 0) return { photo: list[i], siblings: list, index: i };
    }
  }
  return { photo: null, siblings: [], index: -1 };
}

/**
 * Full-screen viewer for a captured photo. Mounted once per page; driven by the
 * shared `lightboxPhotoId` in the media store, so both the FPV/CCTV thumbnail
 * strip and the map photo-pins open into the same overlay. Supports ←/→ to step
 * through the same drone's photos and Esc to close.
 */
export function PhotoLightbox() {
  const lightboxPhotoId = useMediaStore((s) => s.lightboxPhotoId);
  const photosByDrone = useMediaStore((s) => s.photos);
  const openLightbox = useMediaStore((s) => s.openLightbox);
  const closeLightbox = useMediaStore((s) => s.closeLightbox);

  // Locate the open photo and its sibling list (same drone), for prev/next.
  const { photo, siblings, index } = locate(photosByDrone, lightboxPhotoId);

  const step = (delta: number) => {
    if (index < 0) return;
    const next = siblings[index + delta];
    if (next) openLightbox(next.id);
  };

  const open = !!photo;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeLightbox();
      else if (e.key === "ArrowLeft") {
        if (index > 0) openLightbox(siblings[index - 1].id);
      } else if (e.key === "ArrowRight") {
        if (index >= 0 && index < siblings.length - 1)
          openLightbox(siblings[index + 1].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, index, siblings, openLightbox, closeLightbox]);

  if (!photo) return null;

  return (
    <div
      onClick={closeLightbox}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: "rgba(0,0,0,0.85)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
      }}
    >
      {/* Close */}
      <button
        onClick={(e) => {
          e.stopPropagation();
          closeLightbox();
        }}
        style={iconBtn("top-right")}
        title="Close"
      >
        <X className="w-5 h-5" />
      </button>

      {/* Prev / Next */}
      {index > 0 && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            step(-1);
          }}
          style={iconBtn("left")}
          title="Previous"
        >
          <ChevronLeft className="w-6 h-6" />
        </button>
      )}
      {index >= 0 && index < siblings.length - 1 && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            step(1);
          }}
          style={iconBtn("right")}
          title="Next"
        >
          <ChevronRight className="w-6 h-6" />
        </button>
      )}

      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: "90vw",
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <img
          src={photo.url}
          alt={photo.caption ?? "Drone capture"}
          style={{
            maxWidth: "90vw",
            maxHeight: "78vh",
            objectFit: "contain",
            borderRadius: 8,
            boxShadow: "0 8px 40px rgba(0,0,0,0.6)",
          }}
        />
        {/* Metadata bar */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 16,
            color: "rgba(255,255,255,0.85)",
            fontSize: 12,
            fontFamily: "monospace",
            background: "rgba(0,0,0,0.5)",
            borderRadius: 6,
            padding: "6px 12px",
            flexWrap: "wrap",
          }}
        >
          {photo.caption && (
            <span style={{ fontWeight: 700 }}>{photo.caption}</span>
          )}
          <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <Clock className="w-3.5 h-3.5" />
            {new Date(photo.timestamp).toLocaleString()}
          </span>
          <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <MapPin className="w-3.5 h-3.5" />
            {photo.latitude.toFixed(6)}, {photo.longitude.toFixed(6)}
          </span>
          {photo.altitude !== undefined && (
            <span>ALT {photo.altitude.toFixed(1)}m</span>
          )}
          {photo.heading !== undefined && (
            <span>HDG {Math.round(photo.heading)}°</span>
          )}
          {index >= 0 && (
            <span style={{ marginLeft: "auto", opacity: 0.6 }}>
              {index + 1}/{siblings.length}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function iconBtn(pos: "top-right" | "left" | "right"): React.CSSProperties {
  const base: React.CSSProperties = {
    position: "absolute",
    zIndex: 1001,
    background: "rgba(0,0,0,0.5)",
    border: "1px solid rgba(255,255,255,0.2)",
    borderRadius: "50%",
    color: "#fff",
    width: 40,
    height: 40,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
  };
  if (pos === "top-right") return { ...base, top: 16, right: 16 };
  if (pos === "left")
    return { ...base, left: 16, top: "50%", transform: "translateY(-50%)" };
  return { ...base, right: 16, top: "50%", transform: "translateY(-50%)" };
}
