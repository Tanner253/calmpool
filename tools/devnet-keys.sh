#!/bin/bash
# Create the throwaway devnet keypairs (never printed) and fund the authority from the devnet faucet.
set -e
cd keys
for k in authority mirror faucet; do
  [ -f "$k.json" ] || solana-keygen new --no-bip39-passphrase -s -o "$k.json" >/dev/null 2>&1
  echo "$k $(solana-keygen pubkey "$k.json")"
done
echo "program $(solana-keygen pubkey program.json)"
solana config set -u devnet -k "$PWD/authority.json" >/dev/null
