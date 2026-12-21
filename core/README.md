# core

The AMM's arithmetic, as a `no_std` Rust crate (`calm-core`) with no dependencies. The on-chain program, the simulator and the
differential tester all use it. It does no account handling.

| File | What it holds |
|---|---|
| `src/lib.rs` | Constants and limits |
| `src/genome.rs` | The 80-byte fee rule: decode, validate, encode |
| `src/fee.rs` | The fee formula |
| `src/pool.rs` | Signal decay, swap, add and remove liquidity |
| `src/gov.rs` | Propose, activate and cancel rules, with the timelock |
| `src/wots.rs` | One-time signature check and the signed message |
| `src/sha256.rs` | Portable SHA-256. The program uses Solana's own hash call instead |

## Test

From the repository root:

```sh
cargo test --release -p calm-core
```

To compare it with the Lean model, build `proofs/` first, then run:

```sh
cargo run --release -q -p calm-difftest -- --scale 0.02 --lean proofs/.lake/build/bin/calmref
```

The formula is explained in [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md#the-fee-formula).
