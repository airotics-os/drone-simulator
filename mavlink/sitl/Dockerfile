# ── ArduPilot SITL Dockerfile ──────────────────────────────────
# Builds ArduPilot from source and runs the SITL (Software-In-The-Loop)
# simulator for ArduCopter. This gives you a virtual drone that
# speaks real MAVLink — no hardware needed.
#
# Based on Ubuntu 22.04 with all ArduPilot build dependencies.

FROM ubuntu:22.04

ENV DEBIAN_FRONTEND=noninteractive

# Install build dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    python3 \
    python3-pip \
    python3-dev \
    python3-setuptools \
    python3-wheel \
    python3-numpy \
    python3-matplotlib \
    python3-lxml \
    python3-yaml \
    gcc \
    g++ \
    make \
    cmake \
    ccache \
    wget \
    && rm -rf /var/lib/apt/lists/*

# Clone ArduPilot (stable release)
WORKDIR /ardupilot
RUN git clone --depth 1 --branch Copter-4.5 \
    https://github.com/ArduPilot/ardupilot.git . \
    && git submodule update --init --recursive --depth 1

# Install ArduPilot Python dependencies
RUN pip3 install --no-cache-dir -r Tools/environment_install/install-prereqs-ubuntu.sh.common.txt 2>/dev/null || true
RUN pip3 install --no-cache-dir future pymavlink MAVProxy empy==3.3.4 pexpect dronecan

# Build ArduCopter SITL
RUN ./waf configure --board sitl \
    && ./waf copter

# Install screen (needed by sim_vehicle.py's run_in_terminal_window.sh)
RUN apt-get update && apt-get install -y --no-install-recommends screen procps \
    && rm -rf /var/lib/apt/lists/*

# Copy the entrypoint script
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 5760/tcp
EXPOSE 14550/udp

ENTRYPOINT ["/entrypoint.sh"]
