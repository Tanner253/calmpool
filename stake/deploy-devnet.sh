#!/bin/bash
# Deploy calm-stake to devnet (devnet only; the mainnet deploy is the owner's): bash stake/deploy-devnet.sh
set -uo pipefail
export PATH=$HOME/.local/share/solana/install/active_release/bin:$PATH
K="${CALM_KEYS:-$(cd "$(dirname "$0")/.." && pwd)/keys}"
RPC=$(cat $K/rpc.devnet.txt | tr -d '\r\n')
G=$(solana genesis-hash -u "$RPC" 2>/dev/null)
[ "$G" = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" ] || { echo "not devnet ($G): stopping"; exit 1; }
echo "cluster: devnet"
solana program deploy -u "$RPC" --keypair $K/stake-deployer.devnet.json --upgrade-authority $K/stake-deployer.devnet.json \
  --program-id $K/stake-program.devnet.json $HOME/calm-stake-deploy/calm_stake.so --with-compute-unit-price 1000 2>&1 | sed -E 's#https?://[^ "]*#<url>#g'
solana program show -u "$RPC" stSvVGfcvSqhoxUdYeo9qKSuodaCiGSebH19BsKcQHr 2>&1 | sed -E 's#https?://[^ "]*#<url>#g'
solana balance -u "$RPC" $K/stake-deployer.devnet.json 2>&1 | sed -E 's#https?://[^ "]*#<url>#g'
