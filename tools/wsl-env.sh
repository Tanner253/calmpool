#!/bin/bash
# Run a command inside the 'eidos' WSL distro with the Solana toolchain on PATH, from the repo root.
# Usage, from the repo root on Windows:  wsl -d eidos -u root -- bash tools/wsl-env.sh <cmd> [args]
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$HOME/calm-target}"
cd "$(dirname "$0")/.."
exec "$@"
