# DJI Mini 2 → MAVLink Live Bridge (RosettaDrone)

This guide gets your DJI Mini 2 flying _from the simulator_ via the
`rosettadrone_mini2` Android app. End-to-end:

```
DJI Mini 2 ──OcuSync──> DJI RC-N1 ──USB──> Android phone
                                              │
                                       RosettaDrone (mini2 fork)
                                              │
                                       MAVLink UDP :14550 + H.264 video UDP :5600
                                              │
                                       mavlink/backend/main.py
                                              │
                                       WebSocket → simulator frontend
```

The backend already speaks MAVLink/UDP on port 14550 — that's why the wire-up
is mostly configuration, not code.

---

## Prerequisites

- **DJI Mini 2** with current firmware (DJI Fly should activate it once
  before this — region-locks and account binds happen there).
- **DJI RC-N1 controller** (the one that ships with the Mini 2; needs USB-OTG
  to the phone).
- **Android phone**, Android 5.1 or newer. **Do not use iOS** — RosettaDrone
  is Android-only (DJI Mobile SDK v4 is Android-first).
- **DJI Developer account** (free) — https://developer.dji.com/mobile-sdk/
- **Android Studio 3.6+** to build the APK (one-time).
- All devices on the **same Wi-Fi LAN** — the phone needs to reach the
  machine running `mavlink/backend`.

---

## Step 1 — Get a DJI app key

The app uses DJI's Mobile SDK and won't initialise without a key bound to
its package name.

1. Sign in at https://developer.dji.com/mobile-sdk/.
2. **Create App** → choose **Android**.
3. Set **Package Name** to exactly:

   ```
   sq.rogue.rosettadrone
   ```

4. Save. DJI gives you a **key** string. Keep this tab open.

---

## Step 2 — Build the APK

```bash
git clone -b develop https://github.com/m4xw/rosettadrone_mini2.git
cd rosettadrone_mini2
```

Open the folder in **Android Studio**. It will prompt to install the Android
SDK / NDK if missing — accept.

Create the keys file:

```bash
# In the project root:
cat > app/src/main/res/values/keys.xml <<'EOF'
<?xml version="1.0" encoding="utf-8"?>
<resources>
  <string name="dji_app_key">PASTE_YOUR_DJI_APP_KEY_HERE</string>
</resources>
EOF
```

In Android Studio: **Build → Make Project** (Cmd+F9). Once green:
**Build → Build Bundle(s) / APK(s) → Build APK(s)**.

The APK lands in `app/build/outputs/apk/debug/app-debug.apk`.

Install onto the phone (USB debugging on, then):

```bash
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

> If you don't want to build, several forks publish prebuilt APKs in their
> Releases tab. Verify the fork is the mini2-supporting variant before
> sideloading — the original `RosettaDrone/rosettadrone` does **not** support
> the Mini 2.

---

## Step 3 — Connect the hardware

1. Power on the **DJI RC-N1**.
2. USB-OTG cable from the RC-N1 to the **phone**. The RC-N1 will offer
   power and data — **deny** any DJI Fly prompt, you want RosettaDrone to
   claim the USB instead.
3. Power on the **Mini 2**. Wait for the RC-N1 to show a connected link.
4. Open **RosettaDrone**. First launch: it will ask USB permission for the
   DJI accessory — allow, and check "use by default for this device".

---

## Step 4 — Point RosettaDrone at the backend

Find the LAN IP of the machine running the backend:

```bash
# macOS / Linux
ipconfig getifaddr en0      # or: ip route get 1.1.1.1 | awk '{print $7; exit}'
```

In RosettaDrone → **Settings**:

| Field                   | Set to                                       |
| ----------------------- | -------------------------------------------- |
| **GCS IP address**      | (the LAN IP from above, e.g. `192.168.1.42`) |
| **Telemetry port**      | `14550` (default)                            |
| **Video IP address**    | same LAN IP                                  |
| **Video port**          | `5600` (default)                             |
| Enable telemetry output | ✔                                            |
| Enable video output     | ✔ (skip if you only want telemetry first)    |

Back out of Settings — RosettaDrone should now stream MAVLink to your backend.

---

## Step 5 — Run the backend in RosettaDrone mode

The backend currently defaults to SITL — set these env vars to make commands
route to the phone instead of the SITL container:

```bash
cd mavlink/backend

# Phone's LAN IP — find it in RosettaDrone's Settings → "Local IP" or via
# the phone's Wi-Fi info screen.
export SITL_CMD_HOST=192.168.1.78      # ← phone's IP
export SITL_CMD_PORT=14550             # RosettaDrone listens on same port

python main.py
```

You should see:

```
Listening for MAVLink on UDP 14550
New drone detected: system ID 1
```

If those don't appear within ~10 seconds of opening RosettaDrone, see
**Troubleshooting** below.

---

## Step 6 — Fly from the simulator

1. Start the frontend (from repo root):

   ```bash
   NEXT_PUBLIC_TELEMETRY_SOURCE=mavlink pnpm dev
   ```

2. Open http://localhost:3000/main.
3. With the Mini 2 outdoors and GPS fixed, the marker should appear at
   your real location. Nudge the RC sticks — the marker moves.

> **Arming / takeoff from software** for the Mini 2 is _virtual-stick_ —
> not a real ArduPilot ARM. The existing `ARM_AND_START` flow in
> `mavlink/backend/commands.py` is built for ArduCopter (GUIDED → arm →
> AUTO). For RosettaDrone, that needs adapting — see **Code changes
> required for full control** below. **Telemetry-only works today with the
> guide above.**

---

## Cloud frontend (Railway) + local telemetry relay

The simulator is deployed on Railway:

| Service               | URL                                             | Role                        |
| --------------------- | ----------------------------------------------- | --------------------------- |
| `frontend`            | `frontend-production-4734.up.railway.app`       | the simulator UI            |
| `drone-route-backend` | `drone-route-backend-production.up.railway.app` | DSM terrain routing (A*/D*) |
| `backend`             | `backend-production-4b7e.up.railway.app`        | MAVLink→WebSocket bridge    |

The frontend already points at these (`NEXT_PUBLIC_DRONE_ROUTE_URL`,
`NEXT_PUBLIC_MAVLINK_WS_URL`). The default routing region is **Chichawatni
Tehsil** (Pakistan); South Korea is still selectable in the region picker.

**Why the phone can't talk to Railway directly:** RosettaDrone emits MAVLink
over **UDP** (and video over UDP/RTP) to a GCS IP. Railway's public networking
is HTTPS/TCP only — it does **not** accept inbound UDP. So the phone cannot send
telemetry straight to a `…up.railway.app` address.

**The relay:** run the bridge **locally** (same Wi-Fi as the phone, so it _can_
receive the UDP) and expose only its WebSocket publicly through a tunnel; the
Railway frontend consumes that tunnel URL.

```
phone (RosettaDrone) --UDP :14550--> local mavlink/backend --WS :3001-->
   cloudflared --wss://--> Railway frontend (NEXT_PUBLIC_MAVLINK_WS_URL)
```

### Runtime relay — no rebuild, no fixed domain

The quick-tunnel hostname changes every run, so instead of baking it into the
frontend at build time we **publish it at runtime**: the bridge POSTs its
current `wss://` URL to the frontend's `/api/relay` endpoint on a 30 s
heartbeat, and the telemetry client resolves it there at connect time (falling
back to `NEXT_PUBLIC_MAVLINK_WS_URL`). So the tunnel can change freely with no
rebuild and no owned domain.

One-time setup — set a shared token on the frontend (any random string):

```bash
railway variables --service frontend --set "RELAY_TOKEN=<random>"
railway up --service frontend --ci          # deploy once
```

Run the bridge (from `mavlink/`, `brew install cloudflared` first):

```bash
RELAY_TOKEN=<same> ./run-railway-bridge.sh
```

The phone's command address is **auto-learned** from its telemetry, so no phone
IP is needed. DSM routing (incl. Chichawatni) needs none of this — it already
runs entirely on Railway.

### Always-on (launchd)

To keep the bridge running and auto-restart it (starts at login):

```bash
RELAY_TOKEN=<same> ./install-bridge-service.sh     # ./install-bridge-service.sh uninstall to remove
```

It creates the backend venv, installs a `launchd` agent (`RunAtLoad` +
`KeepAlive`), and logs to `/tmp/rd-bridge.{out,err}.log`. It's "up" while the
Mac is awake — `caffeinate` or a non-sleeping always-on host gives true 24/7.

---

## Flight control — implemented (`MAVLINK_TARGET=rosettadrone`)

The command path is now adapted for RosettaDrone, gated behind the
`MAVLINK_TARGET` env var (default `sitl`, so existing SITL behaviour is
unchanged). `run-railway-bridge.sh` sets `MAVLINK_TARGET=rosettadrone`
automatically.

- **`server.py`** — `ARM_AND_START` branches by target. RosettaDrone flow is
  `mission upload → wait GPS → arm (takeoff) → MISSION_START`, with **no**
  `SET_MODE GUIDED/AUTO` (the Mini 2 has neither) and **no** SITL coordinate
  translation (it flies your real designed coordinates). `PAUSE/RESUME/RTL/LAND`
  use `COMMAND_LONG` (`DO_PAUSE_CONTINUE` / `RETURN_TO_LAUNCH` / `NAV_LAND`)
  instead of `SET_MODE`.
- **`commands.py`** — added `send_takeoff / send_rtl / send_land / send_pause`
  (COMMAND_LONG builders; verified to emit the correct MAV_CMD ids).
- **`telemetry.py`** — in RosettaDrone mode, `HEARTBEAT.custom_mode` is labelled
  `DJI_<n>` (DJI mode ids differ from ArduCopter; we don't mislabel them).

**Status:** unit-verified (packet builders + module wiring) and SITL-safe by
default. **Not yet flight-tested** — autonomous waypoint flight on the Mini 2
depends on RosettaDrone's mission support, DJI firmware, and geofencing, which
only surface in a real outdoor test. First flights: keep the RC in hand, start
with a short 2–3 waypoint route, and be ready to take manual control.

---

## Video into the FPV panel ✅ implemented

The phone sends H.264 over UDP/RTP on port 5600. A raw RTP stream isn't
browser-playable, so the backend now re-muxes it (option 1 below):

- **`backend/video.py`** (`VideoRelay`) lazily starts an `ffmpeg` subprocess
  that reads RTP/H.264 from UDP:5600 (described by `backend/stream.sdp`) and
  re-muxes — **stream-copy, no transcode** — to _fragmented MP4_ on stdout. It
  caches the init segment (`ftyp`+`moov`) and fans each fragment out as binary
  WebSocket frames.
- **`backend/server.py`** routes the **`/video`** WS path to the relay; the
  normal `/` path still carries telemetry + commands. So **live video rides the
  same port (3001) and the same Cloudflare tunnel** as telemetry — no second
  public endpoint, no WebRTC/ICE (which the quick tunnel can't carry).
- The browser consumes it via MediaSource Extensions in
  `src/components/map/ui/LiveVideoFeed.tsx`. The frontend
  (`src/hooks/useDroneMedia.ts`) auto-derives the feed URL by swapping the relay
  URL's path to `/video`; override with `NEXT_PUBLIC_DRONE_VIDEO_URL`.

ffmpeg must be installed on the bridge machine (`brew install ffmpeg`). The
relay is on by default; `VIDEO_ENABLED=0` disables it. For a non-RTP source
(e.g. raw MPEG-TS) set `VIDEO_INPUT="-fflags nobuffer -i udp://@0.0.0.0:5600"`.
If stream-copy fails to mux (rare NAL ordering), set `VIDEO_TRANSCODE=1`.

#### Smooth playback on a lossy link — "video flicks then goes black/map"

The Mini 2 sends an IDR keyframe only ~every 10s, so each H.264 GOP fragment is
several MB and a SINGLE lost RTP packet corrupts everything until the next
keyframe — you see a few seconds of video, then black until ~10s later. The
relay + `LiveVideoFeed.tsx` already harden against this (a fatal browser decode
error now reconnects and resyncs instead of dropping to the simulated map; an
8 MB UDP receive buffer stops the keyframe burst from overflowing the socket and
shredding the SPS). Two more knobs that materially help, in priority order:

1. **Lower the drone's keyframe interval (and bitrate).** This is the biggest
   win — in RosettaDrone's video settings drop the I-frame interval (e.g. 1–2s)
   and, if the link is weak, the video bitrate. Smaller fragments + fewer bytes
   to lose + fast loss recovery = far fewer/shorter black gaps and less flicker.
2. **Raise the macOS socket-buffer ceiling** so the relay can use a bigger UDP
   buffer than the 8 MB default cap (needs sudo; not persistent across reboot):

   ```bash
   sudo sysctl -w kern.ipc.maxsockbuf=33554432          # 32 MB
   VIDEO_UDP_BUFFER=33554432 ... python main.py          # relay then requests it
   ```

3. **Improve the Wi-Fi link** (phone↔bridge) — distance/interference/congestion
   are the ultimate source of the RTP loss the above only mitigates. Measured on
   a flaky link the raw RTP from the phone arrives **reordered and gappy** (e.g.
   seq …49360, 49362, 49363, 49361…), which corrupts the big keyframes so the
   browser can only show an intermittent still — the phone's own screen is fine
   because it decodes the camera directly and never re-sends over Wi-Fi.

Loss-handling toggle: the relay is **loose by default** — it passes corrupt
frames through so a lossy link still yields (glitchy) frames; the browser
decoder + `LiveVideoFeed` reconnect absorb the damage. Set
`VIDEO_DISCARD_CORRUPT=1` to instead drop frames with missing NALs at the source
— a cleaner picture on a decent link, but on a bad one it can drop whole
keyframes (sparser/blacker). Prefer fixing the link over either mode.

`VIDEO_TRANSCODE=1` re-GOPs to a 1s keyframe interval (shorter black gaps) but
makes ffmpeg DECODE the stream — under heavy loss its decoder starves and emits
nothing, where stream-copy (default) still lets the browser show what it can. So
prefer fixing the source keyframe interval over forcing a transcode.

### Test the video path WITHOUT the drone

Pipe an ffmpeg test pattern to UDP:5600, then open the FPV view. The helper
`backend/scripts/fpv-test-feed.sh` does the ffmpeg part (test pattern matched to
`stream.sdp` — payload type 96, H264 — with sensible defaults and a `testsrc`
fallback):

```bash
# Terminal A — fake a RosettaDrone H.264/RTP stream on :5600
./backend/scripts/fpv-test-feed.sh
#   overrides: HOST=192.168.1.50 SIZE=1920x1080 RATE=25 PORT=5600 ./backend/scripts/fpv-test-feed.sh
#   stop:      Ctrl-C  (or  pkill -f 'rtp://.*:5600')

# Terminal B — backend (serves /video on :3001)
cd backend && VIDEO_ENABLED=1 python main.py
```

A test pattern should appear in the FPV minimap / CCTV tile once the frontend
connects (relay published, or `NEXT_PUBLIC_DRONE_VIDEO_URL=ws://localhost:3001/video`).

### Captured images (photos)

The frontend shows captured photos as a thumbnail strip in the FPV/CCTV view
and as clickable pins on the map. Two ways to populate them:

1. **In-app snapshot** — the camera button on the FPV/CCTV header grabs the
   current frame (live video or simulated map) and pins it at the drone's
   position. Works today, no backend changes.
2. **Pushed by the bridge** — broadcast a JSON message on the telemetry WS and
   the frontend ingests it (see `useMavLinkTelemetry.ts`):

   ```jsonc
   {
     "type": "photo",
     "url": "https://…/img.jpg", // or "dataUrl": "data:image/jpeg;base64,…"
     "latitude": 30.53,
     "longitude": 72.7,
     "heading": 90,
     "altitude": 40,
     "timestamp": 1733500000000,
     "caption": "WP3",
   }
   ```

   Coords/heading/altitude fall back to the drone's live telemetry if omitted.
   You can also advertise the feed explicitly with
   `{ "type": "video_stream", "url": "wss://…/video", "format": "ws-mp4" }`.

   A natural source here is the phone itself over **adb (wireless debugging)**:
   a small watcher can `adb pull` newly-captured JPEGs and POST them as `photo`
   events. (Confirm where RosettaDrone writes captures before wiring this.)

### Alternative not taken

**WebRTC gateway** — `mediamtx` accepts RTP and republishes as WebRTC/HLS. Lower
latency, but needs its own public endpoint (UDP/ICE for WebRTC, or a second
tunneled HTTP port for HLS) which the single Cloudflare quick tunnel here can't
provide. Revisit if sub-second latency becomes a hard requirement.

---

## Troubleshooting

| Symptom                                                   | Likely cause                                                                                                           |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Backend prints "Listening" but never "New drone detected" | RosettaDrone GCS IP wrong, or phone/backend not on same subnet. Ping each direction from each device.                  |
| RosettaDrone crashes on launch                            | DJI app key wrong / missing / package name mismatch. Confirm `keys.xml` content and package = `sq.rogue.rosettadrone`. |
| RC-N1 connects but Mini 2 not detected by RosettaDrone    | DJI Fly is holding the USB. Force-stop DJI Fly in Android Settings → Apps.                                             |
| Telemetry arrives but lat/lon = (0, 0)                    | Mini 2 has no GPS fix yet. Take it outdoors with sky view, wait 30–60 s.                                               |
| `MODE_8` etc. shown in UI instead of mode name            | Expected — DJI mode IDs differ from ArduCopter's. Cosmetic.                                                            |
| Phone IP keeps changing                                   | DHCP lease — assign the phone a static reservation in your router.                                                     |

---

## What this repo's existing post-flight replay still gives you

The session that built this guide also built a **post-flight replay**:
upload an AirData CSV (+ optional MP4) on the `/flight-logs` page and the
flight plays back inside the simulator. Useful when RosettaDrone is acting
up or for reviewing flights after the fact. See `src/lib/dji/airdataAdapter.ts`
and `src/components/map/ui/ReplayPlayerOverlay.tsx`.

---

## References

- Fork (recommended): https://github.com/m4xw/rosettadrone_mini2 (develop branch)
- DJI Developer portal: https://developer.dji.com/mobile-sdk/
- Original RosettaDrone (does _not_ support Mini 2): https://github.com/RosettaDrone/rosettadrone
