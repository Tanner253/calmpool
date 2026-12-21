#!/bin/bash
# The program build used for every deploy, and the recipe for reproducing the on-chain binary.
#   bash tools/build-program.sh [out-dir]        (inside WSL or Linux, with the pinned toolchain)
# Toolchain: Agave/solana-cli 4.4.2 (cargo-build-sbf, platform-tools it installs), Cargo.lock as committed.
# Size-optimized: deploy rent scales with program size. Prints the executable hash, computed the way
# `solana-verify get-executable-hash` does (SHA-256 of the .so with trailing zero bytes trimmed).
set -euo pipefail
cd "$(dirname "$0")/.."
out="${1:-$HOME/calm-deploy}"
log="$(mktemp)"
CARGO_PROFILE_RELEASE_OPT_LEVEL=z cargo-build-sbf --manifest-path program/Cargo.toml --sbf-out-dir "$out" >"$log" 2>&1 || { tail -30 "$log"; exit 1; }
so="$out/calm_program.so"
echo "program: $so ($(stat -c %s "$so") bytes)"
echo "toolchain: $(cargo-build-sbf --version | head -1)"
python3 - "$so" <<'PY'
import hashlib, sys
b = open(sys.argv[1], 'rb').read().rstrip(b'\0')
print('executable hash:', hashlib.sha256(b).hexdigest())
PY
