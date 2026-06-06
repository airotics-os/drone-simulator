/**
 * Capture a still frame from a live media element (the drone camera feed or the
 * simulated FPV map canvas) into a JPEG object URL, for use as a "photo".
 *
 * Cross-origin video without CORS headers taints the canvas and makes
 * `toBlob`/`toDataURL` throw a SecurityError — we catch that and return null so
 * callers can surface a friendly message instead of crashing.
 */

export interface CapturedSnapshot {
  url: string;
  width: number;
  height: number;
}

const MAX_DIM = 1600; // cap the long edge to keep blobs reasonable

function sourceSize(
  el: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
): { w: number; h: number } {
  if (el instanceof HTMLVideoElement) {
    return { w: el.videoWidth, h: el.videoHeight };
  }
  if (el instanceof HTMLImageElement) {
    return { w: el.naturalWidth, h: el.naturalHeight };
  }
  return { w: el.width, h: el.height };
}

export async function captureSnapshot(
  el: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
): Promise<CapturedSnapshot | null> {
  const { w: srcW, h: srcH } = sourceSize(el);
  if (!srcW || !srcH) return null; // nothing rendered yet

  const scale = Math.min(1, MAX_DIM / Math.max(srcW, srcH));
  const w = Math.round(srcW * scale);
  const h = Math.round(srcH * scale);

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  try {
    ctx.drawImage(el, 0, 0, w, h);
  } catch {
    return null; // e.g. video not ready
  }

  const blob = await new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b), "image/jpeg", 0.85);
    } catch {
      resolve(null); // tainted canvas (cross-origin source)
    }
  });

  if (!blob) return null;
  return { url: URL.createObjectURL(blob), width: w, height: h };
}
