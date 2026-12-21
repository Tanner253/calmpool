#!/bin/bash
# Build the program and deploy (or upgrade) it on devnet. Devnet only. From the repo root on Windows:
#   wsl -d eidos -u root -- bash tools/wsl-env.sh bash tools/devnet-deploy.sh
# Keys: keys/program.json (the vanity program address), and the upgrade authority from
# CALM_UPGRADE_KEY (a key kept outside the repo, never the loop's genome-authority key).
# The fee payer is the upgrade key too, so the loop key never holds upgrade power.
set -euo pipefail
cd "$(dirname "$0")/.."
# devnet RPC: keys/rpc.devnet.txt (a keyed endpoint, never echoed) or the public one
url="devnet"; [ -f keys/rpc.devnet.txt ] && url="$(tr -d '[:space:]' < keys/rpc.devnet.txt)"
up="${CALM_UPGRADE_KEY:?set CALM_UPGRADE_KEY to the upgrade-authority keypair path}"
bash tools/build-program.sh "$HOME/calm-deploy"
so="$HOME/calm-deploy/calm_program.so"
pid=$(solana-keygen pubkey keys/program.json)
echo "upgrade authority $(solana-keygen pubkey "$up") balance: $(solana balance "$(solana-keygen pubkey "$up")" -u "$url")"
# Grow the program account first if the new build is larger than the space it was deployed with.
if solana program show "$pid" -u "$url" >/dev/null 2>&1; then
  have=$(solana program show "$pid" -u "$url" | awk '/Data Length/ {print $3}')
  need=$(stat -c %s "$so")
  # The runtime extends by at least 10,240 bytes at a time.
  if [ "$need" -gt "$have" ]; then add=$((need - have)); [ "$add" -lt 10240 ] && add=10240; solana program extend "$pid" "$add" -u "$url" --keypair "$up"; fi
fi
solana program deploy "$so" \
  --url "$url" \
  --keypair "$up" \
  --program-id keys/program.json \
  --upgrade-authority "$up" \
  --with-compute-unit-price 10000 \
  --max-sign-attempts 50 \
  --use-rpc 2>&1 | grep -v -E "^[a-z]+( [a-z]+){11}$"  # never echo the buffer's recovery phrase
solana program show "$pid" -u "$url"
