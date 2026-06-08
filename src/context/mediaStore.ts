"use client";

import { create } from "zustand";

/**
 * Live-video + captured-image state for drones.
 *
 * Two things live here:
 *   • streams — a per-drone live camera feed URL + transport type, consumed by
 *     <LiveVideoFeed> in the FPV minimap and CCTV tiles.
 *   • photos  — snapshots captured from the feed (or pushed by the bridge),
 *     shown as a thumbnail strip in the FPV/CCTV HUD and as clickable pins on
 *     the main map at their geo-location.
 *
 * A single "lightbox" slice lets any surface (strip or map pin) open a photo
 * full-screen via one shared <PhotoLightbox>.
 */

export type VideoStreamType =
  | "auto" // infer from the URL extension
  | "ws-mp4" // fragmented MP4 over WebSocket (the RosettaDrone bridge /video path)
  | "webrtc" // WebRTC via WHEP (mediamtx) — lowest latency, H.264 stream-copy
  | "hls" // .m3u8 (native in Safari; elsewhere needs hls.js — not bundled)
  | "mp4" // progressive / native-playable file or endpoint
  | "webm"
  | "mjpeg"; // multipart MJPEG served as an <img> src

export interface DroneVideoStream {
  url: string;
  type: VideoStreamType;
  /** Short human label shown in the HUD (e.g. "LIVE", "RTSP"). */
  label?: string;
}

export interface DronePhoto {
  id: string;
  droneId: string;
  /** Object URL or remote URL of the full image. */
  url: string;
  /** Optional smaller preview; falls back to `url`. */
  thumbnailUrl?: string;
  latitude: number;
  longitude: number;
  altitude?: number;
  heading?: number;
  /** Epoch ms when the photo was taken. */
  timestamp: number;
  caption?: string;
  /** True for client-side snapshots (object URLs we must revoke on removal). */
  isLocalBlob?: boolean;
}

interface MediaStore {
  streams: Record<string, DroneVideoStream>;
  photos: Record<string, DronePhoto[]>;
  /** Photo id currently open in the full-screen lightbox, or null. */
  lightboxPhotoId: string | null;

  setStream: (droneId: string, stream: DroneVideoStream) => void;
  removeStream: (droneId: string) => void;

  addPhoto: (photo: DronePhoto) => void;
  removePhoto: (droneId: string, photoId: string) => void;
  clearPhotos: (droneId: string) => void;

  openLightbox: (photoId: string) => void;
  closeLightbox: () => void;
}

const MAX_PHOTOS_PER_DRONE = 60;

function revoke(url: string | undefined) {
  if (!url) return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    /* not an object URL — ignore */
  }
}

export const useMediaStore = create<MediaStore>((set, get) => ({
  streams: {},
  photos: {},
  lightboxPhotoId: null,

  setStream: (droneId, stream) =>
    set((s) => {
      const prev = s.streams[droneId];
      if (prev && prev.url === stream.url && prev.type === stream.type) {
        return s; // no-op: avoid tearing down a live player on identical config
      }
      return { streams: { ...s.streams, [droneId]: stream } };
    }),

  removeStream: (droneId) =>
    set((s) => {
      if (!(droneId in s.streams)) return s;
      const { [droneId]: _removed, ...rest } = s.streams;
      return { streams: rest };
    }),

  addPhoto: (photo) =>
    set((s) => {
      const list = s.photos[photo.droneId] ?? [];
      const next = [...list, photo];
      // Cap memory: drop oldest, revoking any local blob URLs.
      while (next.length > MAX_PHOTOS_PER_DRONE) {
        const dropped = next.shift();
        if (dropped?.isLocalBlob) {
          revoke(dropped.url);
          if (dropped.thumbnailUrl !== dropped.url)
            revoke(dropped.thumbnailUrl);
        }
      }
      return { photos: { ...s.photos, [photo.droneId]: next } };
    }),

  removePhoto: (droneId, photoId) =>
    set((s) => {
      const list = s.photos[droneId];
      if (!list) return s;
      const target = list.find((p) => p.id === photoId);
      if (target?.isLocalBlob) {
        revoke(target.url);
        if (target.thumbnailUrl !== target.url) revoke(target.thumbnailUrl);
      }
      return {
        photos: {
          ...s.photos,
          [droneId]: list.filter((p) => p.id !== photoId),
        },
        lightboxPhotoId:
          s.lightboxPhotoId === photoId ? null : s.lightboxPhotoId,
      };
    }),

  clearPhotos: (droneId) =>
    set((s) => {
      const list = s.photos[droneId];
      if (!list) return s;
      list.forEach((p) => {
        if (p.isLocalBlob) {
          revoke(p.url);
          if (p.thumbnailUrl !== p.url) revoke(p.thumbnailUrl);
        }
      });
      const { [droneId]: _removed, ...rest } = s.photos;
      return { photos: rest };
    }),

  openLightbox: (photoId) => set({ lightboxPhotoId: photoId }),
  closeLightbox: () => set({ lightboxPhotoId: null }),
}));

/** Flat list of every photo across all drones (for map markers). */
export function getAllPhotos(): DronePhoto[] {
  const { photos } = useMediaStore.getState();
  return Object.values(photos).flat();
}

/** Look up a photo by id across all drones. */
export function findPhoto(photoId: string | null): DronePhoto | null {
  if (!photoId) return null;
  for (const list of Object.values(useMediaStore.getState().photos)) {
    const found = list.find((p) => p.id === photoId);
    if (found) return found;
  }
  return null;
}
