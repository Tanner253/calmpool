# calm on Edgenet: Edgenet test cluster, not mainnet

Edgenet (https://edgenet.solana.com) is the Solana Foundation's public test cluster for post-quantum signatures:
Agave 5.0.0-alpha.2, v2 transactions, ML-DSA-44 typed signers. It was created 2026-12-17 with a 7-day TTL.
Everything here used test SOL from the faucet and fresh keys made only for this run. No mainnet key or
transaction was involved.

- `hash.mjs` reads the deployed program's ProgramData and compares it with `launch/commitment.json`.
- `run.mjs <step>` runs one step. The steps, in order: `mint pool pqinit liquidity swaps baseline propose activate negative negative-c table`.
- `lib.mjs` holds the keys (kept in `~/.calm-cold/*.edgenet.json`, never printed), the v2 send, and the measurements.

The CLI did the deploy (solana-cli 4.4.2, `--use-rpc`). It also handed the upgrade authority to the ML-DSA
address, using `--skip-new-upgrade-authority-signer-check`.

## Results (`results/`)

- `program-hash.txt`: the on-chain executable's sha256 equals the mainnet commitment's (`eff64d27…391f`).
- `table.md` / `txs.json`: per transaction, the size against the 8,192-byte cap, CU used against the limit, the fee, confirm ms and the signature schemes.
- `zero-ed25519.txt`: each swap's raw transaction from `getTransaction` has version byte 130 and one ML-DSA-44 signature of 3,734 bytes. It has no Ed25519 signature.
- `negative.txt`: the error each refused action returned.
- `NN-*.json`: the raw `getTransaction` answers (base64).

Edgenet's RPC returns empty `logMessages` for landed transactions. The `calm:` log lines (fee_ppm and so on) therefore come
from `simulateTransaction` of the same signed transaction just before it was sent. They are stored as
`logsFromSimulationBeforeSend`. The genome proposed in the WOTS+ step (fee_min 1,100 → 2,200 ppm) has no Lean
certificate: its cert hash is a labelled placeholder.

## Two signers: a sponsored swap (`duo.mjs`)

A new ML-DSA-44 key with zero SOL signs a TEST to SOL swap, and the main test key signs as fee payer. Three runs on
2026-12-22 (UTC), all confirmed: 7,983 of 8,192 bytes with two 3,734-byte signatures, 37,377 to 37,458 CU, a 10,000-lamport
fee, and 371, 350 and 355 ms to confirm. The user's wallet held 0 SOL before each swap. Rows are in `results/duo.json`.
