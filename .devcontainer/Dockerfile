FROM mcr.microsoft.com/devcontainers/typescript-node:24-bookworm

# VEX publishes only an x64 Linux toolchain. On arm64 hosts it runs through the
# Docker VM's x64 emulation and needs the matching shared libraries.
RUN if [ "$(dpkg --print-architecture)" != amd64 ]; then dpkg --add-architecture amd64; fi \
  && apt-get update \
  && apt-get install -y --no-install-recommends \
    build-essential cmake gdb unzip \
    libc6:amd64 libstdc++6:amd64 libtinfo5:amd64 zlib1g:amd64 \
  && rm -rf /var/lib/apt/lists/*

# npm 12 blocks dependency install scripts unless the project allows them.
RUN npm install -g npm@12.2.3

# New named volumes copy ownership from these directories.
RUN install -d -o node -g node /opt/vex /home/node/.cache /home/node/.cache/ms-playwright /home/node/.config \
  && install -d -o node -g node -m 700 /home/node/.claude /home/node/.codex /home/node/.config/gh
