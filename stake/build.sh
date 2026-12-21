#!/bin/bash
# calm-stake build (inside WSL, with the Solana CLI's cargo-build-sbf): bash stake/build.sh [test]
#   build   the program to $HOME/calm-stake-deploy/calm_stake.so, prints its size and executable hash
#   test    the program's tests (LiteSVM, loading that .so)
# CALM_STAKE_OUT=<dir> builds and tests in another folder: deploy-devnet.sh ships $HOME/calm-stake-deploy,
# so use it for a build that is not meant to be deployed.
set -uo pipefail
export PATH=$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH
cd "$(dirname "$0")"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$HOME/calm-stake-target}"
out="${CALM_STAKE_OUT:-$HOME/calm-stake-deploy}"
if [ "${1:-build}" = test ]; then
  args=(--test-threads=1)
  if [[ -n "${CALM_STAKE_V1_SO:-}" ]]; then args+=(--include-ignored); fi
  CALM_STAKE_SO=$out/calm_stake.so cargo test --features no-log-ix-name --manifest-path programs/calm-stake/Cargo.toml --release --locked -- "${args[@]}" 2>&1 | grep -vE '^\s+(Compiling|Downloaded|Downloading)' | tail -60
  exit ${PIPESTATUS[0]}
fi
# Retain Anchor errors and events, omit the redundant per-instruction name log.
cargo-build-sbf --features no-log-ix-name --manifest-path programs/calm-stake/Cargo.toml --sbf-out-dir "$out" > /tmp/calm-stake-build.log 2>&1
rc=$?
grep -E '^(error|warning)' -A6 /tmp/calm-stake-build.log | head -80
[ $rc -ne 0 ] && { tail -20 /tmp/calm-stake-build.log; exit $rc; }
so=$out/calm_stake.so
echo "program: $so ($(stat -c %s "$so") bytes)"
echo "program file SHA-256: $(sha256sum "$so" | cut -d' ' -f1)"
