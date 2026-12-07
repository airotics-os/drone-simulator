"""Live video relay: RosettaDrone H.264/RTP (UDP:5600) → fragmented MP4 over WebSocket.

The phone (RosettaDrone) streams H.264 over RTP to UDP port 5600 on this
machine. A raw RTP/H.264 stream is NOT playable in a browser, so we run a
small ffmpeg subprocess that **re-muxes** (no transcode by default) the stream
into a *fragmented* MP4 and writes it to stdout. We parse that byte stream into
top-level MP4 boxes and fan them out as binary WebSocket frames to subscribers
on the ``/video`` path of the existing server — so live video rides the SAME
Cloudflare tunnel as telemetry, with no second public endpoint.

The browser consumes the frames via MediaSource Extensions (see
``web/src/components/map/ui/LiveVideoFeed.tsx``).

Fragmented-MP4 layout produced by ffmpeg here::

    [ftyp][moov]   ← "init segment" (codec config) — sent once per client
    [moof][mdat]   ← fragment 1 (starts on a keyframe)
    [moof][mdat]   ← fragment 2
    ...

A late-joining client must receive the init segment first, then start at a
``moof`` (fragment boundary, which is a keyframe because of ``+frag_keyframe``).
We cache the init segment and gate new clients until the next ``moof``.

Everything is lazy: ffmpeg only runs while at least one client is watching, and
stops (after a short linger) when the last one leaves.
"""

from __future__ import annotations

import asyncio
import logging
import os
from pathlib import Path
from typing import Optional

log = logging.getLogger("mavlink.video")

# UDP port the phone sends RTP/H.264 to (RosettaDrone "Video port").
VIDEO_PORT = int(os.environ.get("VIDEO_PORT", "5600"))
# Master on/off. Default on; set VIDEO_ENABLED=0 to disable the /video path.
VIDEO_ENABLED = os.environ.get("VIDEO_ENABLED", "1") not in ("0", "false", "False")
# Path to the SDP describing the RTP stream (sits next to this file).
VIDEO_SDP = os.environ.get("VIDEO_SDP") or str(Path(__file__).with_name("stream.sdp"))
# ffmpeg binary (override if not on PATH).
FFMPEG_BIN = os.environ.get("FFMPEG_BIN", "ffmpeg")
# Override the ffmpeg INPUT args (space-split) for non-RTP setups, e.g.
#   VIDEO_INPUT="-fflags nobuffer -i udp://@0.0.0.0:5600"   (raw MPEG-TS)
VIDEO_INPUT = os.environ.get("VIDEO_INPUT", "").strip()
# Output codec args. Default: TRANSCODE.
#
# Stream-copy of the Mini 2's RTP is fundamentally broken for smooth playback:
# its frames carry no usable per-sample durations, so the fragmented-MP4 the
# relay muxes has ~zero-duration samples. The browser's MediaSource then collapses
# a whole ~10s GOP into ~0.02s of timeline and only ever shows ONE frame per GOP —
# i.e. the picture changes once every ~10s (the keyframe cadence). Confirmed in
# the browser: a 6.5 MB GOP arrived but `video.buffered` only grew 0.02s.
#
# Transcoding re-encodes with libx264, which writes correct frame durations AND a
# 1s GOP (-g 30): MediaSource then gets real ~30fps timing and smooth playback,
# plus small fragments and fast recovery. It needs a reasonably clean link to
# decode (use the hotspot fix from ROSETTADRONE_BRIDGE.md); on a very lossy link
# it can starve, so set VIDEO_TRANSCODE=0 to fall back to copy (you'll get the
# 1-frame-per-GOP behaviour, but at least something) for a known-clean test feed.
_TRANSCODE = os.environ.get("VIDEO_TRANSCODE", "1") not in ("0", "false", "False")
# Seconds to keep ffmpeg alive after the last client disconnects.
LINGER_S = float(os.environ.get("VIDEO_LINGER_S", "8"))


def _build_ffmpeg_cmd() -> list[str]:
    """Assemble the ffmpeg argv. Input defaults to the RTP SDP; output is
    fragmented MP4 on stdout (stream-copy unless VIDEO_TRANSCODE=1)."""
    cmd = [FFMPEG_BIN, "-hide_banner", "-loglevel", "warning"]

    if VIDEO_INPUT:
        cmd += VIDEO_INPUT.split()
    else:
        # RTP H.264 carries SPS/PPS in-band, emitted only at keyframes (the
        # Mini 2's IDR interval can be a few seconds). ffmpeg must be allowed a
        # real analyze window to catch them, or it bails with "Could not find
        # codec parameters ... unspecified size". Hence generous
        # analyzeduration/probesize instead of the nobuffer/low_delay flags that
        # starve detection. Steady-state latency is governed by the keyframe
        # cadence, not these startup limits.
        cmd += [
            "-protocol_whitelist", "file,udp,rtp",
            # Tolerate a lossy / bursty RTP link — both a real RF downlink (the
            # Mini 2 drops packets over WiFi/OcuSync) and a localhost test feed
            # that briefly outruns realtime. Without this, ffmpeg's tiny default
            # RTP reorder window discards packets as "received too late", the
            # muxed H.264 loses reference frames, and the browser hits a FATAL
            # MSE decode error (VideoToolbox -12909) that bounces the FPV panel
            # back to the simulated map.
            #   • discardcorrupt — drop frames with missing NALs at the SOURCE so
            #     the browser decoder never sees broken P-frames (a brief freeze
            #     instead of a fatal error + fallback).
            #   • bigger UDP socket buffer + RTP reorder queue + max_delay absorb
            #     jitter/bursts instead of dropping.
            # Loss handling. Default is LOOSE: pass through whatever arrives so a
            # lossy/reordered Wi-Fi link still yields (glitchy) frames instead of
            # none — the browser's decoder tolerates the damage and LiveVideoFeed
            # reconnects on the rare fatal error. Set VIDEO_DISCARD_CORRUPT=1 to
            # instead drop frames with missing NALs at the source: cleaner picture
            # but on a bad link it can drop whole keyframes (the Mini 2 sends an
            # IDR only ~every 10s), leaving long black gaps.
            *(
                ["-fflags", "+genpts+discardcorrupt"]
                if os.environ.get("VIDEO_DISCARD_CORRUPT", "0")
                not in ("0", "false", "False")
                else ["-fflags", "+genpts"]
            ),
            # buffer_size is the UDP socket receive buffer. THE critical knob:
            # the Mini 2 sends each ~10s keyframe as a multi-MB burst, and the
            # macOS default recv buffer (~768 KB) overflows mid-keyframe, dropping
            # the very packets that carry the SPS/PPS — without which the decoder
            # can't start ("non-existing SPS referenced"). 8 MB == kern.ipc.maxsockbuf
            # (raise that sysctl to go higher) lets a whole keyframe burst land.
            "-buffer_size", os.environ.get("VIDEO_UDP_BUFFER", "8388608"),
            "-max_delay", os.environ.get("VIDEO_MAX_DELAY_US", "700000"),
            "-reorder_queue_size", os.environ.get("VIDEO_REORDER_QUEUE", "4096"),
            "-analyzeduration", os.environ.get("VIDEO_ANALYZE_US", "10000000"),
            "-probesize", os.environ.get("VIDEO_PROBESIZE", "10000000"),
            # THE timing fix. The Mini 2's RTP timestamps are broken (non-monotonic
            # / duplicate), which makes ffmpeg either write ~zero-duration samples
            # (copy → MediaSource shows 1 frame per ~10s GOP) or drop ~all frames
            # in frame-rate sync (transcode → frame=3, drop=662). Restamping every
            # packet with its wall-clock ARRIVAL time gives clean monotonic PTS;
            # paired with the output's CFR 30fps below it yields smooth playback.
            "-use_wallclock_as_timestamps", "1",
            # NOTE: do NOT add "-flags low_delay" here. On the Mini 2's High-profile
            # stream it makes libavcodec fail to decode ("non-existing PPS/SPS
            # referenced", 444 decode errors in testing) so a transcode produces
            # zero output.
            "-i", VIDEO_SDP,
        ]

    cmd += ["-an"]  # video only
    if _TRANSCODE:
        cmd += [
            "-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency",
            "-pix_fmt", "yuv420p", "-g", "30",
            # Constant 30fps output. With the wall-clock input timestamps above,
            # this gives MediaSource correct frame timing → smooth playback (vs.
            # the input's broken timestamps, which dropped ~all frames). 600
            # frames / 21s measured, vs 3 frames without it.
            "-fps_mode", "cfr", "-r", "30",
        ]
    else:
        cmd += ["-c:v", "copy"]

    # Fragmented MP4 suitable for MediaSource: empty_moov emits a moov with no
    # samples up front (the init segment), frag_keyframe starts each fragment on
    # a keyframe so late joiners can decode immediately.
    cmd += [
        "-f", "mp4",
        "-movflags",
        "+frag_keyframe+empty_moov+default_base_moof",
        "pipe:1",
    ]
    return cmd


async def _read_box(reader: asyncio.StreamReader) -> Optional[tuple[bytes, bytes]]:
    """Read one top-level MP4 box. Returns (type, raw_bytes) or None at EOF."""
    try:
        header = await reader.readexactly(8)
    except asyncio.IncompleteReadError:
        return None
    size = int.from_bytes(header[:4], "big")
    btype = header[4:8]

    if size == 1:  # 64-bit largesize follows the type
        ext = await reader.readexactly(8)
        size = int.from_bytes(ext, "big")
        body = await reader.readexactly(max(0, size - 16))
        return btype, header + ext + body
    if size == 0:  # extends to EOF — not expected in fragmented output
        body = await reader.read()
        return btype, header + body
    body = await reader.readexactly(size - 8)
    return btype, header + body


class VideoRelay:
    """Owns the ffmpeg subprocess and the set of /video subscribers."""

    # Per-client phase: 0 = awaiting init segment, 1 = init sent / awaiting the
    # next moof (keyframe boundary), 2 = streaming fragments.
    _AWAIT_INIT = 0
    _AWAIT_KEYFRAME = 1
    _STREAMING = 2

    def __init__(self) -> None:
        self._clients: dict[object, int] = {}
        self._proc: Optional[asyncio.subprocess.Process] = None
        self._pump_task: Optional[asyncio.Task] = None
        self._stderr_task: Optional[asyncio.Task] = None
        self._stop_timer: Optional[asyncio.TimerHandle] = None
        self._init_segment: bytearray = bytearray()
        self._init_done = False
        self._lock = asyncio.Lock()

    @property
    def enabled(self) -> bool:
        return VIDEO_ENABLED

    @property
    def viewer_count(self) -> int:
        return len(self._clients)

    # ── Subscription lifecycle ───────────────────────────────────────

    async def add_client(self, ws) -> None:
        """Register a /video subscriber and ensure ffmpeg is running. Sends the
        cached init segment immediately if we already have one."""
        async with self._lock:
            if self._stop_timer is not None:
                self._stop_timer.cancel()
                self._stop_timer = None
            self._clients[ws] = self._AWAIT_INIT
            log.info("Video client connected (%d total)", len(self._clients))
            await self._ensure_ffmpeg()
            # If we already have the init segment, deliver it now; the client
            # then joins at the next fragment boundary (moof / keyframe).
            if self._init_done and self._init_segment:
                try:
                    await ws.send(bytes(self._init_segment))
                    self._clients[ws] = self._AWAIT_KEYFRAME
                except Exception:
                    self._clients.pop(ws, None)

    async def remove_client(self, ws) -> None:
        async with self._lock:
            if self._clients.pop(ws, None) is None:
                return
            log.info("Video client disconnected (%d total)", len(self._clients))
            if not self._clients:
                self._schedule_stop()

    # ── ffmpeg process management ────────────────────────────────────

    async def _ensure_ffmpeg(self) -> None:
        if self._proc is not None and self._proc.returncode is None:
            return
        cmd = _build_ffmpeg_cmd()
        log.info("Starting ffmpeg video relay: %s", " ".join(cmd))
        try:
            self._proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
        except FileNotFoundError:
            log.error(
                "ffmpeg not found (looked for %r). Install it (macOS: "
                "`brew install ffmpeg`) or set FFMPEG_BIN. Video relay disabled.",
                FFMPEG_BIN,
            )
            self._proc = None
            return

        self._init_segment = bytearray()
        self._init_done = False
        self._pump_task = asyncio.create_task(self._pump_stdout())
        self._stderr_task = asyncio.create_task(self._drain_stderr())

    def _schedule_stop(self) -> None:
        if self._stop_timer is not None:
            self._stop_timer.cancel()
        loop = asyncio.get_event_loop()
        self._stop_timer = loop.call_later(
            LINGER_S, lambda: asyncio.create_task(self._stop_ffmpeg())
        )

    async def _stop_ffmpeg(self) -> None:
        async with self._lock:
            self._stop_timer = None
            if self._clients:  # someone reconnected during the linger window
                return
            proc, self._proc = self._proc, None
        if self._pump_task:
            self._pump_task.cancel()
            self._pump_task = None
        if self._stderr_task:
            self._stderr_task.cancel()
            self._stderr_task = None
        if proc and proc.returncode is None:
            log.info("Stopping ffmpeg video relay (no viewers)")
            try:
                proc.terminate()
                await asyncio.wait_for(proc.wait(), timeout=3)
            except (ProcessLookupError, asyncio.TimeoutError):
                try:
                    proc.kill()
                except ProcessLookupError:
                    pass

    # ── stdout pump: parse boxes, fan out to clients ─────────────────

    async def _pump_stdout(self) -> None:
        proc = self._proc
        if proc is None or proc.stdout is None:
            return
        try:
            while True:
                box = await _read_box(proc.stdout)
                if box is None:
                    break
                btype, raw = box
                if not self._init_done:
                    if btype == b"moof":
                        # First fragment — init segment is everything before it.
                        self._init_done = True
                        await self._broadcast_box(btype, raw)
                    else:
                        self._init_segment += raw
                else:
                    await self._broadcast_box(btype, raw)
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("Video stdout pump failed")
        finally:
            log.info("ffmpeg stdout closed")

    async def _broadcast_box(self, btype: bytes, raw: bytes) -> None:
        if not self._clients:
            return
        dead: list[object] = []

        # A 'moof' starts a fresh fragment on a keyframe — the only safe entry
        # point for a new viewer. Flush the init segment to any client that
        # connected before it existed, then promote keyframe-waiters to
        # streaming so they begin at exactly this fragment.
        if btype == b"moof":
            for ws, phase in list(self._clients.items()):
                if phase == self._AWAIT_INIT and self._init_segment:
                    try:
                        await ws.send(bytes(self._init_segment))
                        self._clients[ws] = self._AWAIT_KEYFRAME
                    except Exception:
                        dead.append(ws)
            for ws in self._clients:
                if self._clients[ws] == self._AWAIT_KEYFRAME:
                    self._clients[ws] = self._STREAMING

        for ws, phase in list(self._clients.items()):
            if ws in dead or phase != self._STREAMING:
                continue
            try:
                await ws.send(raw)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self._clients.pop(ws, None)
        if not self._clients:
            self._schedule_stop()

    async def _drain_stderr(self) -> None:
        proc = self._proc
        if proc is None or proc.stderr is None:
            return
        try:
            async for line in proc.stderr:
                msg = line.decode(errors="replace").rstrip()
                if msg:
                    log.warning("ffmpeg: %s", msg)
        except asyncio.CancelledError:
            raise
        except Exception:
            pass
