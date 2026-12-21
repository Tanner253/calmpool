# proofs

A Lean 4 model of the AMM, theorems about it, and a certificate for each fee rule. Lean 4.37.1, with no other packages.

| Path | What it holds |
|---|---|
| `Calm/Basic.lean`, `Calm/Fee.lean`, `Calm/Pool.lean` | Fee rules, fees, swaps and liquidity |
| `Calm/FeeU64.lean` | A 64-bit fee version, proven equal to the main one. Its comments mention a `lean-sbpf` folder that is not in this repository |
| `Calm/Gov.lean`, `Calm/Pools.lean` | Rule changes, and separation between pools |
| `Calm/Sha256.lean`, `Calm/Wots.lean` | The hash and one-time signature check |
| `Calm/Cert.lean` | What a certificate states |
| `Calm/Axioms.lean` | Prints the axioms behind the main theorems |
| `Certs/Mainnet/` | Mainnet certificates. `Gen0000` is version 1 |
| `Certs/Gen0000.lean`, `Certs/Gen0001.lean` | Devnet certificates |
| `Main.lean` | `calmref`, the reference executable for differential tests |

## Check

```sh
cd proofs
lake build
lake env lean Calm/Axioms.lean
```

**Do not change a file in `Certs/`, not even its line endings.** The SHA-256 of each one is on chain.

What the theorems cover, and what they do not: [docs/PROOFS.md](../docs/PROOFS.md).
