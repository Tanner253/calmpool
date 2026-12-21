#!/bin/bash
# calm-stake build (inside WSL, with the Solana CLI's cargo-build-sbf): bash stake/build.sh [test]
#   build   the program to $HOME/calm-stake-deploy/calm_stake.so, prints its size and executable hash
#   test    the program's tests (LiteSVM, loading that .so)
set -uo pipefail
export PATH=$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH
cd "$(dirname "$0")"
export CARGO_TARGET_DIR=$HOME/calm-stake-target
out=$HOME/calm-stake-deploy
if [ "${1:-build}" = test ]; then
  CALM_STAKE_SO=$out/calm_stake.so cargo test --manifest-path programs/calm-stake/Cargo.toml --release -- --test-threads=1 2>&1 | grep -vE '^\s+(Compiling|Downloaded|Downloading)' | tail -60
  exit ${PIPESTATUS[0]}
fi
cargo-build-sbf --manifest-path programs/calm-stake/Cargo.toml --sbf-out-dir "$out" > /tmp/calm-stake-build.log 2>&1
rc=$?
grep -E '^(error|warning)' -A6 /tmp/calm-stake-build.log | head -80
[ $rc -ne 0 ] && { tail -20 /tmp/calm-stake-build.log; exit $rc; }
so=$out/calm_stake.so
echo "program: $so ($(stat -c %s "$so") bytes)"
python3 -c "import hashlib,sys; print('executable hash:', hashlib.sha256(open(sys.argv[1],'rb').read().rstrip(b'\0')).hexdigest())" "$so"
