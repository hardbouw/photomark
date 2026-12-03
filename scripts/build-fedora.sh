#!/bin/sh
# Builds the Fedora x86_64 package (.rpm) inside a Fedora container, so it works from macOS.
#   npm run build:fedora
# Needs Docker. On Apple silicon the x86_64 container runs under emulation, so the first build is slow.
# - The system packages live in a builder image (photomark-fedora-builder), made once.
# - The Rust toolchain, crates, npm cache and build output live in the "photomark-fedora-cache" volume.
# The .rpm goes to releases/fedora/ and is committed with the code (see CLAUDE.md).
# Built on Fedora 43 so the package also installs on newer releases (glibc is forward compatible).
# Docker's default memory (~4 GB) can't hold parallel rustc jobs plus full LTO, so this build
# uses 2 jobs and skips LTO (the macOS build keeps the full release profile).
set -e
cd "$(dirname "$0")/.."
FEDORA=${FEDORA:-43}
IMAGE="photomark-fedora-builder:$FEDORA"
OUT="$PWD/releases/fedora"
mkdir -p "$OUT"

if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  echo "Making the builder image (once)…"
  docker build --platform linux/amd64 -t "$IMAGE" - <<EOF
FROM fedora:$FEDORA
RUN dnf -y install webkit2gtk4.1-devel openssl-devel libappindicator-gtk3-devel librsvg2-devel libxdo-devel \
      gcc gcc-c++ make perl curl file nodejs npm rsync && dnf clean all
EOF
fi

docker run --rm --platform linux/amd64 \
  -v "$PWD":/src:ro \
  -v photomark-fedora-cache:/cache \
  -v "$OUT":/out \
  -e CARGO_HOME=/cache/cargo -e RUSTUP_HOME=/cache/rustup -e CARGO_TARGET_DIR=/cache/target \
  -e npm_config_cache=/cache/npm \
  -e CARGO_BUILD_JOBS="${JOBS:-2}" -e CARGO_PROFILE_RELEASE_LTO=false -e CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 \
  "$IMAGE" bash -euo pipefail -c '
    if [ ! -x /cache/cargo/bin/cargo ]; then
      curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable >/dev/null
    fi
    export PATH=/cache/cargo/bin:$PATH
    rsync -a --delete --exclude node_modules --exclude dist --exclude src-tauri/target --exclude .git /src/ /build/
    cd /build
    npm ci --no-audit --no-fund --loglevel=error
    npx tauri build --bundles rpm
    rm -f /out/*.rpm
    cp /cache/target/release/bundle/rpm/*.rpm /out/
    ls -l /out/*.rpm
  '
