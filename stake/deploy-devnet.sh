#!/bin/bash
# Deploy calm-stake to devnet (devnet only; the mainnet deploy is the owner's): bash stake/deploy-devnet.sh
set -euo pipefail
export PATH=$HOME/.local/share/solana/install/active_release/bin:$PATH
K="${CALM_KEYS:-$(cd "$(dirname "$0")/.." && pwd)/keys}"
RPC=$(cat $K/rpc.devnet.txt | tr -d '\r\n')
G=$(solana genesis-hash -u "$RPC" 2>/dev/null)
[ "$G" = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" ] || { echo "not devnet ($G): stopping"; exit 1; }
echo "cluster: devnet"
if [ "$(solana-keygen pubkey "$K/stake-program.devnet.json")" != stSvVGfcvSqhoxUdYeo9qKSuodaCiGSebH19BsKcQHr ]; then
  echo "wrong devnet staking program" >&2
  exit 1
fi
# v1 cannot interpret checkpoint positions. The second build lacks the term cap.
case "$(sha256sum "$HOME/calm-stake-deploy/calm_stake.so" | cut -d' ' -f1)" in
  0fd65f8261dcdb394d43a255e78b29a7a612b4f0b5d4f77f65a595b15660a9fd|06dfd72860b41f8943a2d7f1b76a34ba1400ca59222dda88446b921d95268bcb)
    echo "refusing to restore an obsolete staking binary" >&2
    exit 1 ;;
esac
solana program deploy -u "$RPC" --keypair $K/stake-deployer.devnet.json --upgrade-authority $K/stake-deployer.devnet.json \
  --program-id $K/stake-program.devnet.json $HOME/calm-stake-deploy/calm_stake.so --with-compute-unit-price 1000 2>&1 | sed -E 's#https?://[^ "]*#<url>#g'
solana program show -u "$RPC" stSvVGfcvSqhoxUdYeo9qKSuodaCiGSebH19BsKcQHr 2>&1 | sed -E 's#https?://[^ "]*#<url>#g'
solana balance -u "$RPC" $K/stake-deployer.devnet.json 2>&1 | sed -E 's#https?://[^ "]*#<url>#g'
