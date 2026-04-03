"""
MAVLink SITL Test Flight
========================
Arms the drone, takes off to 20m, flies a small square, then lands.
Watch your browser — the MAVLink Drone should move in real time!

Usage:  python mavlink/test_flight.py
Stop:   Ctrl+C (drone will auto-land via RTL)
"""

from pymavlink import mavutil
import time
import sys

# ── Connect ─────────────────────────────────────────────────────
print("[1/6] Connecting to SITL on udp:localhost:14551 ...")
conn = mavutil.mavlink_connection("udpin:localhost:14551")
conn.wait_heartbeat()
print(f"  Connected! System {conn.target_system}, Component {conn.target_component}")


def set_mode(mode_name):
    """Set flight mode by name."""
    mode_id = conn.mode_mapping().get(mode_name)
    if mode_id is None:
        print(f"  Unknown mode: {mode_name}")
        return False
    conn.set_mode(mode_id)
    # Wait for mode change confirmation
    for _ in range(30):
        msg = conn.recv_match(type="HEARTBEAT", blocking=True, timeout=2)
        if msg and msg.custom_mode == mode_id:
            return True
        time.sleep(0.1)
    return False


def wait_altitude(target_alt, tolerance=2, timeout=30):
    """Wait until drone reaches target altitude (AGL)."""
    start = time.time()
    while time.time() - start < timeout:
        msg = conn.recv_match(type="GLOBAL_POSITION_INT", blocking=True, timeout=2)
        if msg:
            alt = msg.relative_alt / 1000.0
            sys.stdout.write(f"\r  Altitude: {alt:.1f}m / {target_alt}m  ")
            sys.stdout.flush()
            if abs(alt - target_alt) < tolerance:
                print(" ✓")
                return True
        time.sleep(0.2)
    print(" (timeout)")
    return False


def goto(lat, lon, alt):
    """Fly to a GPS coordinate in GUIDED mode."""
    conn.mav.set_position_target_global_int_send(
        0,  # time_boot_ms
        conn.target_system,
        conn.target_component,
        mavutil.mavlink.MAV_FRAME_GLOBAL_RELATIVE_ALT_INT,
        0b0000111111111000,  # position only
        int(lat * 1e7),
        int(lon * 1e7),
        alt,
        0, 0, 0,  # velocity
        0, 0, 0,  # acceleration
        0, 0,     # yaw, yaw_rate
    )


def get_position():
    """Get current lat, lon, alt."""
    msg = conn.recv_match(type="GLOBAL_POSITION_INT", blocking=True, timeout=5)
    if msg:
        return msg.lat / 1e7, msg.lon / 1e7, msg.relative_alt / 1000.0
    return None, None, None


def wait_reach(target_lat, target_lon, tolerance=3, timeout=60):
    """Wait until drone is within tolerance meters of target."""
    start = time.time()
    while time.time() - start < timeout:
        lat, lon, alt = get_position()
        if lat:
            from math import radians, sin, cos, sqrt, atan2
            R = 6371000
            dlat = radians(target_lat - lat)
            dlon = radians(target_lon - lon)
            a = sin(dlat/2)**2 + cos(radians(lat)) * cos(radians(target_lat)) * sin(dlon/2)**2
            dist = R * 2 * atan2(sqrt(a), sqrt(1-a))
            sys.stdout.write(f"\r  Distance to target: {dist:.0f}m, Alt: {alt:.1f}m  ")
            sys.stdout.flush()
            if dist < tolerance:
                print(" ✓")
                return True
        time.sleep(0.5)
    print(" (timeout)")
    return False


try:
    # ── Set GUIDED mode ─────────────────────────────────────────
    print("[2/6] Setting GUIDED mode ...")
    if set_mode("GUIDED"):
        print("  GUIDED mode set ✓")
    else:
        print("  WARNING: Could not confirm GUIDED mode")

    # ── Arm ─────────────────────────────────────────────────────
    print("[3/6] Arming motors ...")
    conn.arducopter_arm()
    conn.motors_armed_wait()
    print("  Armed ✓")

    # ── Takeoff ─────────────────────────────────────────────────
    TAKEOFF_ALT = 20  # meters
    print(f"[4/6] Taking off to {TAKEOFF_ALT}m ...")
    conn.mav.command_long_send(
        conn.target_system,
        conn.target_component,
        mavutil.mavlink.MAV_CMD_NAV_TAKEOFF,
        0,
        0, 0, 0, 0, 0, 0,
        TAKEOFF_ALT,
    )
    wait_altitude(TAKEOFF_ALT)

    # ── Fly a small square ──────────────────────────────────────
    home_lat, home_lon, _ = get_position()
    if home_lat:
        # ~50m square around home position
        offset = 0.00045  # ~50m in degrees at this latitude
        waypoints = [
            (home_lat + offset, home_lon, TAKEOFF_ALT),           # North
            (home_lat + offset, home_lon + offset, TAKEOFF_ALT),  # North-East
            (home_lat, home_lon + offset, TAKEOFF_ALT),           # East
            (home_lat, home_lon, TAKEOFF_ALT),                    # Back home
        ]

        print(f"[5/6] Flying a square pattern ({len(waypoints)} waypoints) ...")
        for i, (lat, lon, alt) in enumerate(waypoints):
            print(f"  → Waypoint {i+1}/{len(waypoints)}: ({lat:.6f}, {lon:.6f})")
            goto(lat, lon, alt)
            wait_reach(lat, lon)

    # ── Land ────────────────────────────────────────────────────
    print("[6/6] Landing (RTL) ...")
    set_mode("RTL")
    wait_altitude(1, tolerance=2, timeout=60)
    print("\n  Flight test complete! ✓")

except KeyboardInterrupt:
    print("\n\nInterrupted! Setting RTL mode for safe landing ...")
    set_mode("RTL")
    print("RTL mode set — drone will return and land automatically.")

finally:
    conn.close()
