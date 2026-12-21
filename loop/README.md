# loop

The off-chain loop. It reads the market, runs the search, applies the gates and sends rule proposals to the AMM program.
[docs/AI-LOOP.md](../docs/AI-LOOP.md) explains each gate.

| File | What it does |
|---|---|
| `run.mjs` | The loop. `generation()` is one full run |
| `lib/cert.mjs` | Writes, builds and hashes a Lean certificate |
| `lib/difftest.mjs` | The Rust against Lean sample before each proposal |
| `lib/wots.mjs`, `lib/wots-chain.mjs` | One-time signatures and protection against key reuse |
| `lib/pq-sign.mjs` | ML-DSA and SLH-DSA signatures on records |
| `lib/community.mjs`, `lib/challenge-round.mjs` | Arena rules and rounds |
| `lib/net.mjs`, `lib/chain.mjs`, `lib/keys.mjs`, `lib/paths.mjs` | Network, RPC, key loading, folders |
| `lib/tree.mjs`, `lib/publish.mjs`, `lib/progress.mjs` | Publishing results to the site |
| `jscheck.mjs` | Compares the JavaScript math with the Lean reference |
| `setup.mjs`, `setup-calm.mjs`, `smoke.mjs`, `fund.mjs`, `mirror.mjs`, `pow.mjs` | Devnet and local-validator helpers |

`lib/multipool.mjs`, `lib/pool-plan.mjs`, `lib/lab-*.mjs`, `lib/breed-queue.mjs`, `lib/pool-fees.mjs` and `lib/realized.mjs` are from
the earlier Eidos project. The mainnet program can no longer open new pools.

## Running it

`node loop/run.mjs --once` does one run on the network in `EIDOS_CLUSTER`. **It sends transactions.** It needs the operator's keys and
a deployment record in `data/`, and neither is in this repository.

## Test

| Command | Covers |
|---|---|
| `mkdir -p site/data && node loop/jscheck.mjs 20000` | JavaScript math against Lean. Build `proofs/` first |
| `node tests/pq.mjs` | Record signatures |
| `node tests/tree.mjs` | Published results |
| `node tests/crash-recovery.mjs` | Restart at each step. Needs a local validator and `EIDOS_CLUSTER=local` |
