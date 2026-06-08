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
  // A WHEP endpoint (mediamtx WebRTC) — an http(s) URL ending in /whep.
  if (u.includes("/whep")) return "webrtc";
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

  // ── Resilience: reconnect instead of giving up on a transient glitch ──
  // A real DJI downlink is lossy: keyframes arrive ~every 10s and RTP packets
  // drop, so the browser's MediaSource hits the occasional fatal decode error
  // (VideoToolbox -12909). Tearing the panel down to the simulated satellite map
  // on the FIRST such error is what made live video "flick then disappear". So
  // a transient failure now re-opens the socket + MediaSource and resyncs at the
  // next keyframe, keeping the live panel up. We only hand control back to the
  // caller (→ map) if the feed NEVER produced a single frame after several cold
  // attempts (genuinely no camera) — a feed that has ever played keeps retrying.
  const MAX_COLD_RETRIES = 6;
  const RETRY_BACKOFF_MS = 1200;
  const [reconnectTick, setReconnectTick] = useState(0);
  const attemptsRef = useRef(0);
  const everPlayedRef = useRef(false);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    };
  }, []);

  // Permanent failure: surface to the caller, which falls back to the map.
  const giveUp = (msg: string) => {
    setFailed(true);
    onErrorRef.current?.(msg);
  };

  // Transient failure: schedule a reconnect (re-runs the transport effect),
  // unless we've never decoded a frame and have run out of cold attempts.
  const retry = (reason: string) => {
    if (!mountedRef.current) return;
    attemptsRef.current += 1;
    if (!everPlayedRef.current && attemptsRef.current > MAX_COLD_RETRIES) {
      giveUp(reason);
      return;
    }
    if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setReconnectTick((t) => t + 1);
    }, RETRY_BACKOFF_MS);
  };

  // Mark a healthy feed: stop counting cold attempts so a once-working stream
  // keeps reconnecting forever rather than ever falling back to the map.
  const markPlaying = () => {
    everPlayedRef.current = true;
    attemptsRef.current = 0;
  };

  // ── MediaSource path: fragmented MP4 over WebSocket ──
  useEffect(() => {
    if (type !== "ws-mp4") return;
    const video = videoRef.current;
    if (!video) return;
    if (typeof MediaSource === "undefined") {
      giveUp("MediaSource not supported in this browser");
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
          // Fatal MSE decode error (corrupt frame from a lossy link). Halt this
          // instance and reconnect to resync at the next keyframe.
          disposed = true;
          retry("Video decode error");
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
        giveUp("No supported H.264 decoder for this stream");
        return;
      }
      try {
        sourceBuffer = mediaSource.addSourceBuffer(mime);
      } catch {
        // A malformed init segment (e.g. truncated by loss) can fail here;
        // reconnect for a fresh one rather than dropping to the map.
        disposed = true;
        retry("Could not initialize video buffer");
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
      ws.onerror = () => {
        if (!disposed) retry("Video connection error");
      };
      ws.onclose = () => {
        // Reconnect on an unexpected close (bridge relay restarted, tunnel
        // hiccup, etc.) whether or not we'd received the init segment yet.
        if (!disposed) retry("Video stream closed");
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
    // reconnectTick re-runs this effect to rebuild the WS + MediaSource.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, stream.url, reconnectTick]);

  // ── WebRTC (WHEP) path: lowest-latency, H.264 stream-copy via mediamtx ──
  // The browser receives the drone's H.264 directly over WebRTC (no fMP4
  // re-mux, no MediaSource buffering), so glass-to-glass latency drops from the
  // MSE path's ~2-3s to a few hundred ms. mediamtx advertises host ICE
  // candidates, so on localhost/LAN no STUN/TURN is needed.
  useEffect(() => {
    if (type !== "webrtc") return;
    const video = videoRef.current;
    if (!video) return;
    if (typeof RTCPeerConnection === "undefined") {
      giveUp("WebRTC not supported in this browser");
      return;
    }

    let disposed = false;
    // WHEP session resource URL (from the POST's Location header) — DELETEd on
    // teardown so mediamtx releases the session.
    let resourceUrl: string | null = null;
    const pc = new RTCPeerConnection({
      // Local/LAN only — no STUN/TURN. Remote access over the Cloudflare tunnel
      // would need a TURN server (WebRTC media is UDP and can't ride the HTTP
      // tunnel); see mavlink/webrtc/mediamtx-drone.yml.
      iceServers: [],
      bundlePolicy: "max-bundle",
    });
    pc.addTransceiver("video", { direction: "recvonly" });

    pc.ontrack = (ev) => {
      if (disposed) return;
      video.srcObject = ev.streams[0] ?? new MediaStream([ev.track]);
      onMediaElementRef.current?.(video);
      video.play().catch(() => {});
    };

    pc.onconnectionstatechange = () => {
      if (disposed) return;
      // Only "failed" is terminal. "disconnected" is transient — ICE recovers
      // it on its own, and on a lossy Wi-Fi link it flaps; tearing the
      // PeerConnection down on it would cause a reconnect storm (the exact
      // thing this component's resilience notes warn against). If ICE can't
      // recover it escalates to "failed", and we reconnect then.
      if (pc.connectionState === "failed") {
        disposed = true;
        retry("WebRTC failed");
      }
    };

    // Non-trickle: gather ICE fully (or time out) before POSTing the offer, so a
    // single WHEP request carries every candidate. Simpler than trickle/PATCH
    // and fine for the host-candidate-only LAN case.
    const waitForIce = () =>
      new Promise<void>((resolve) => {
        if (pc.iceGatheringState === "complete") return resolve();
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          pc.removeEventListener("icegatheringstatechange", check);
          resolve();
        };
        const check = () => {
          if (pc.iceGatheringState === "complete") finish();
        };
        pc.addEventListener("icegatheringstatechange", check);
        // Don't block forever on a stalled candidate.
        const timer = setTimeout(finish, 1500);
      });

    const negotiate = async () => {
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await waitForIce();
        if (disposed) return;
        // WHEP: POST the SDP offer, get the SDP answer back as the body.
        const res = await fetch(stream.url, {
          method: "POST",
          headers: { "Content-Type": "application/sdp" },
          body: pc.localDescription?.sdp ?? offer.sdp ?? "",
        });
        if (!res.ok) throw new Error(`WHEP ${res.status}`);
        // WHEP returns the session resource URL in Location (may be relative);
        // we DELETE it on teardown so mediamtx frees the session.
        const loc = res.headers.get("Location");
        if (loc) {
          try {
            resourceUrl = new URL(loc, stream.url).toString();
          } catch {
            resourceUrl = null;
          }
        }
        const answer = await res.text();
        if (disposed) return;
        await pc.setRemoteDescription({ type: "answer", sdp: answer });
      } catch (err) {
        if (!disposed) {
          disposed = true;
          retry(
            err instanceof Error ? err.message : "WebRTC negotiation failed",
          );
        }
      }
    };
    negotiate();

    return () => {
      disposed = true;
      onMediaElementRef.current?.(null);
      // Release the WHEP session server-side (fire-and-forget; keepalive lets
      // it survive a page unload). Without this, the retry loop leaks one
      // mediamtx session per reconnect.
      if (resourceUrl) {
        try {
          void fetch(resourceUrl, { method: "DELETE", keepalive: true }).catch(
            () => {},
          );
        } catch {
          /* ignore */
        }
      }
      try {
        pc.getReceivers().forEach((r) => r.track?.stop());
        pc.close();
      } catch {
        /* ignore */
      }
      video.srcObject = null;
    };
    // reconnectTick re-runs this effect to rebuild the peer connection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, stream.url, reconnectTick]);

  // ── Native <video src> path (mp4 / webm / HLS-in-Safari) ──
  useEffect(() => {
    if (type === "ws-mp4" || type === "mjpeg" || type === "webrtc") return;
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
      markPlaying();
    };
    // Generous window: the bridge's ffmpeg must wait for the source's first
    // keyframe (the DJI Mini 2 emits an IDR only ~every 10s) before it can emit
    // the init segment, so a 12s grace was too tight and fell back prematurely.
    // On timeout we reconnect (retry) rather than fall back outright — retry()
    // only surfaces to the caller (→ map) once we've exhausted cold attempts
    // without ever decoding a frame.
    const timer = setTimeout(() => {
      if (!settled && video.readyState < 2) retry("No video frames received");
    }, 30000);
    video.addEventListener("loadeddata", ok);
    video.addEventListener("playing", ok);
    return () => {
      clearTimeout(timer);
      video.removeEventListener("loadeddata", ok);
      video.removeEventListener("playing", ok);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, stream.url, reconnectTick]);

  // Reset all transient state when the stream itself changes.
  useEffect(() => {
    setFailed(false);
    attemptsRef.current = 0;
    everPlayedRef.current = false;
    if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
  }, [stream.url, type]);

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
        onError={() => giveUp("MJPEG stream error")}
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
      onError={() => {
        // The async MSE decode failure (VideoToolbox -12909) surfaces HERE as a
        // MEDIA_ERR_DECODE, not as an appendBuffer throw — reconnect on it. Ignore
        // MEDIA_ERR_ABORTED / SRC_NOT_SUPPORTED, which our own teardown emits when
        // it clears the src, so we don't spin in a reconnect loop.
        const code = videoRef.current?.error?.code;
        if (
          code === MediaError.MEDIA_ERR_DECODE ||
          code === MediaError.MEDIA_ERR_NETWORK
        ) {
          retry("Video playback error");
        }
      }}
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
