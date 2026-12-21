#!/bin/bash
# Local test validator with the Eidos program preloaded as an upgradeable program, the upgrade
# authority being keys/upgrade-local.json (as on devnet, where the upgrade key is kept apart).
set -euo pipefail
cd "$(dirname "$0")/.."
bash tools/build-program.sh "$HOME/eidos-deploy" >/dev/null
[ -f keys/upgrade-local.json ] || solana-keygen new --no-bip39-passphrase -s -o keys/upgrade-local.json >/dev/null 2>&1
up=$(solana-keygen pubkey keys/upgrade-local.json)
cd "$HOME"
exec solana-test-validator --reset --quiet --ledger "$HOME/eidos-ledger" \
  --upgradeable-program CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw "$HOME/eidos-deploy/calm_program.so" "$up"
