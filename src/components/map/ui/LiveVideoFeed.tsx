"use client";
import { useEffect, useRef, useState } from "react";
import type { DroneVideoStream, VideoStreamType } from "@/context/mediaStore";

interface LiveVideoFeedProps {
  stream: DroneVideoStream;
  /** Receives the underlying media element so the parent can snapshot it. */
  onMediaElement?: (el: HTMLVideoElement | HTMLImageElement | null) => void;
  /** Called when the feed errors out, so the caller can fall back to the map. */
  onError?: (message: string) => void;
  className?: string;
  style?: React.CSSProperties;
}

/** Infer the concrete transport when the stream type is "auto". */
function resolveType(stream: DroneVideoStream): VideoStreamType {
  if (stream.type !== "auto") return stream.type;
  const u = stream.url.toLowerCase();
  if (u.startsWith("ws://") || u.startsWith("wss://")) return "ws-mp4";
  if (u.endsWith(".m3u8")) return "hls";
  if (u.endsWith(".webm")) return "webm";
  if (u.includes("mjpeg") || u.includes("mjpg")) return "mjpeg";
  return "mp4";
}

/** Build an `avc1.PPCCLL` codecs string from the avcC box in an fMP4 init
 *  segment, so the SourceBuffer is created with the stream's exact profile. */
function avcCodecFromInit(buf: Uint8Array): string | null {
  for (let i = 0; i + 8 < buf.length; i++) {
    if (
      buf[i] === 0x61 && // 'a'
      buf[i + 1] === 0x76 && // 'v'
      buf[i + 2] === 0x63 && // 'c'
      buf[i + 3] === 0x43 // 'C'
    ) {
      const profile = buf[i + 5];
      const compat = buf[i + 6];
      const level = buf[i + 7];
      const hex = (n: number) => n.toString(16).padStart(2, "0").toUpperCase();
      return `avc1.${hex(profile)}${hex(compat)}${hex(level)}`;
    }
  }
  return null;
}

const CODEC_FALLBACKS = ["avc1.640029", "avc1.4D401F", "avc1.42E01E"];

/**
 * Plays a live drone camera feed. The primary transport is fragmented MP4 over
 * WebSocket (the bridge's `/video` path) consumed via MediaSource Extensions;
 * progressive/HLS URLs use a plain <video src>, and MJPEG uses an <img>.
 */
export function LiveVideoFeed({
  stream,
  onMediaElement,
  onError,
  className,
  style,
}: LiveVideoFeedProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const type = resolveType(stream);
  const [failed, setFailed] = useState(false);

  // Keep the latest onError without retriggering the WS effect.
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onMediaElementRef = useRef(onMediaElement);
  onMediaElementRef.current = onMediaElement;

  const fail = (msg: string) => {
    setFailed(true);
    onErrorRef.current?.(msg);
  };

  // ── MediaSource path: fragmented MP4 over WebSocket ──
  useEffect(() => {
    if (type !== "ws-mp4") return;
    const video = videoRef.current;
    if (!video) return;
    if (typeof MediaSource === "undefined") {
      fail("MediaSource not supported in this browser");
      return;
    }

    let disposed = false;
    let ws: WebSocket | null = null;
    const mediaSource = new MediaSource();
    let sourceBuffer: SourceBuffer | null = null;
    const queue: ArrayBuffer[] = [];
    let gotInit = false;

    const objectUrl = URL.createObjectURL(mediaSource);
    video.src = objectUrl;

    const pump = () => {
      if (
        !sourceBuffer ||
        sourceBuffer.updating ||
        queue.length === 0 ||
        disposed
      ) {
        return;
      }
      const chunk = queue.shift()!;
      try {
        sourceBuffer.appendBuffer(chunk);
      } catch (err) {
        if (err instanceof DOMException && err.name === "QuotaExceededError") {
          // Evict everything before the playhead, then retry next tick.
          try {
            const end = Math.max(0, video.currentTime - 1);
            if (end > 0) sourceBuffer.remove(0, end);
          } catch {
            /* ignore */
          }
          queue.unshift(chunk);
        } else {
          fail("Video decode error");
        }
      }
    };

    const initSourceBuffer = (initSeg: ArrayBuffer) => {
      const bytes = new Uint8Array(initSeg);
      const parsed = avcCodecFromInit(bytes);
      const candidates = parsed
        ? [parsed, ...CODEC_FALLBACKS]
        : CODEC_FALLBACKS;
      const mime = candidates
        .map((c) => `video/mp4; codecs="${c}"`)
        .find((m) => MediaSource.isTypeSupported(m));
      if (!mime) {
        fail("No supported H.264 decoder for this stream");
        return;
      }
      try {
        sourceBuffer = mediaSource.addSourceBuffer(mime);
      } catch {
        fail("Could not initialize video buffer");
        return;
      }
      sourceBuffer.mode = "sequence";
      sourceBuffer.addEventListener("updateend", pump);
      queue.push(initSeg);
      pump();
    };

    const onSourceOpen = () => {
      // Drain anything that arrived before sourceopen.
      // (handled by gotInit logic in onmessage)
    };
    mediaSource.addEventListener("sourceopen", onSourceOpen);

    const openWs = () => {
      ws = new WebSocket(stream.url);
      ws.binaryType = "arraybuffer";
      ws.onmessage = (ev) => {
        if (disposed || !(ev.data instanceof ArrayBuffer)) return;
        if (!gotInit) {
          gotInit = true;
          if (mediaSource.readyState === "open") {
            initSourceBuffer(ev.data);
          } else {
            mediaSource.addEventListener(
              "sourceopen",
              () => initSourceBuffer(ev.data),
              { once: true },
            );
          }
          return;
        }
        queue.push(ev.data);
        pump();
      };
      ws.onerror = () => fail("Video connection error");
      ws.onclose = () => {
        if (!disposed && !gotInit) fail("Video stream unavailable");
      };
    };
    openWs();

    onMediaElementRef.current?.(video);
    video.play().catch(() => {
      /* autoplay may require muted — we set muted on the element */
    });

    return () => {
      disposed = true;
      onMediaElementRef.current?.(null);
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
      try {
        if (sourceBuffer) sourceBuffer.removeEventListener("updateend", pump);
        if (mediaSource.readyState === "open") mediaSource.endOfStream();
      } catch {
        /* ignore */
      }
      URL.revokeObjectURL(objectUrl);
      video.removeAttribute("src");
      video.load();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, stream.url]);

  // ── Native <video src> path (mp4 / webm / HLS-in-Safari) ──
  useEffect(() => {
    if (type === "ws-mp4" || type === "mjpeg") return;
    const video = videoRef.current;
    if (!video) return;
    video.src = stream.url;
    onMediaElementRef.current?.(video);
    video.play().catch(() => {});
    return () => {
      onMediaElementRef.current?.(null);
      video.removeAttribute("src");
      video.load();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, stream.url]);

  // ── MJPEG <img> path ──
  useEffect(() => {
    if (type !== "mjpeg") return;
    onMediaElementRef.current?.(imgRef.current);
    return () => onMediaElementRef.current?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, stream.url]);

  // No-frames watchdog: if the feed connects but never decodes a frame within
  // the grace window (e.g. drone linked but camera not streaming), fall back to
  // the map instead of showing a black panel.
  useEffect(() => {
    if (type === "mjpeg") return;
    const video = videoRef.current;
    if (!video) return;
    let settled = false;
    const ok = () => {
      settled = true;
      clearTimeout(timer);
    };
    // Generous window: the bridge's ffmpeg must wait for the source's first
    // keyframe (the DJI Mini 2 emits an IDR only ~every 10s) before it can emit
    // the init segment, so a 12s grace was too tight and fell back prematurely.
    const timer = setTimeout(() => {
      if (!settled && video.readyState < 2) fail("No video frames received");
    }, 30000);
    video.addEventListener("loadeddata", ok);
    video.addEventListener("playing", ok);
    return () => {
      clearTimeout(timer);
      video.removeEventListener("loadeddata", ok);
      video.removeEventListener("playing", ok);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, stream.url]);

  // Reset the failed flag when the stream changes.
  useEffect(() => setFailed(false), [stream.url, type]);

  if (failed) {
    return (
      <div
        className={className}
        style={{
          ...style,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#000",
          color: "rgba(255,255,255,0.6)",
          fontSize: 11,
          fontFamily: "monospace",
          textAlign: "center",
          padding: 8,
        }}
      >
        Live video unavailable
      </div>
    );
  }

  if (type === "mjpeg") {
    return (
      <img
        ref={imgRef}
        src={stream.url}
        alt="Live drone feed"
        crossOrigin="anonymous"
        onError={() => fail("MJPEG stream error")}
        className={className}
        style={{
          objectFit: "cover",
          background: "#000",
          width: "100%",
          height: "100%",
          ...style,
        }}
      />
    );
  }

  return (
    <video
      ref={videoRef}
      muted
      autoPlay
      playsInline
      crossOrigin="anonymous"
      onError={() => fail("Video playback error")}
      className={className}
      style={{
        objectFit: "cover",
        background: "#000",
        width: "100%",
        height: "100%",
        ...style,
      }}
    />
  );
}
