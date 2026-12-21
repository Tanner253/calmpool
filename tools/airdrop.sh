#!/bin/bash
# Ask the public devnet faucet for SOL: tools/airdrop.sh <keyname> <sol> [tries]
cd keys
addr=$(solana-keygen pubkey "$1.json")
for i in $(seq 1 ${3:-3}); do
  solana airdrop "$2" "$addr" -u devnet 2>&1 | tail -1
  sleep 3
done
solana balance "$addr" -u devnet
