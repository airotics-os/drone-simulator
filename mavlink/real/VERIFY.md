# Verifying the MAVLink hardware bridge

Once the backend is running (standard stack **or** `docker-compose.hardware.yml`),
use one of the following to prove UDP/14550 is receiving MAVLink frames and
the backend has parsed them.

## 1. Trigger a connect from the UI

Open the app → **Connection** page → pick Serial + your port + baud → **Connect**.

A successful response looks like:

```json
{
  "ok": true,
  "pid": 4231,
  "master": "COM4,115200",
  "out": "udp:127.0.0.1:14550"
}
```

## 2. Quick-check with curl (no UI)

Ask the backend directly. This launches mavproxy inside the backend:

```bash
curl -X POST http://localhost:3002/connect \
     -H 'Content-Type: application/json' \
     -d '{"mode":"serial","port":"/dev/ttyACM0","baud":115200,"udpPort":14550}'

curl http://localhost:3002/connection
# → {"connected": true, "pid": 4231, "config": {...}}
```

Stop the bridge:

```bash
curl -X POST http://localhost:3002/disconnect
```

## 3. Sniff UDP/14550 yourself

If mavproxy is running on the **host** (not inside the container), verify the
datagrams before involving the backend:

```bash
# python one-liner — dumps incoming UDP payload sizes
python - <<'PY'
import socket
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
s.bind(("0.0.0.0", 14550))
print("listening on :14550")
for _ in range(20):
    data, addr = s.recvfrom(2048)
    print(f"from {addr} — {len(data)} bytes; first={data[0]:#x}")
PY
```

Byte `0xFD` = MAVLink v2, `0xFE` = v1. Anything else means the port is busy
or mavproxy is forwarding to a different address.

## 4. Confirm the backend parsed it

The backend logs every new system it sees:

```
[mavlink.main] INFO New drone detected: system ID 1
```

And the WebSocket `/` stream on `:3001` will start emitting `telemetry`
payloads as soon as a GPS fix + heartbeat pair arrive.

## 5. Manual mavproxy (external bridge)

If you prefer to run mavproxy yourself (useful when the serial device is on
the host and the backend is in Docker):

```bash
mavproxy.py \
    --master=/dev/ttyACM0,115200 \
    --out=udp:127.0.0.1:14550 \
    --daemon --non-interactive
```

Point the `--out` host at `127.0.0.1` for a local backend, or
`host.docker.internal` when the backend runs inside the hardware compose.
