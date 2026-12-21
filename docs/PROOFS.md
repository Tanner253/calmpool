# The proofs

`proofs/` holds a Lean 4 model of the pool, theorems about it, and one small certificate file per fee rule. It uses Lean 4.37.1
(`proofs/lean-toolchain`) and no other packages, not even Mathlib.

## What is proven

These are statements about the **Lean model**.

| Topic | File | Main theorems | In plain words |
|---|---|---|---|
| Decoding | `Calm/Basic.lean` | `decode_valid`, `valid_bounds`, `valid_curves` | Any rule that decodes is inside the fixed limits |
| Fee range | `Calm/Fee.lean` | `fee_bounds`, `fee_lt_den` | The fee is always inside the rule's range, which is itself inside 0.01% to 10% |
| Fee shape | `Calm/Fee.lean` | `fee_mono_vol`, `with_move_pays_more` | If the volatility curve never falls, more volatility never lowers the fee. Trading with the move never costs less than trading against it |
| 64-bit fees | `Calm/FeeU64.lean` | `feeOfU64_eq`, `acceptU64_eq` | A 64-bit version of the fee code gives the same results |
| Swaps | `Calm/Pool.lean` | `swap_safe` | The product of the reserves never falls, no shares are minted, and tokens are conserved exactly |
| Deposits | `Calm/Pool.lean` | `add_safe` | A later deposit stays within the caller's caps and never dilutes others |
| Withdrawals | `Calm/Pool.lean` | `remove_safe` | Withdrawals are proportional, reserves stay positive, and the locked shares stay |
| Governance | `Calm/Gov.lean` | `genome_change_authorized`, `propose_eta`, `authority_timelock_fixed`, `reachable_inv` | A rule changes only through an authorized proposal, after its timelock. The authority and timelock never change |
| One-time keys | `Calm/Gov.lean` | `genome_change_pq`, `no_key_no_proposal`, `pqInit_once`, `pqKey_change`, `pqUses_mono` | A rule change needs a valid one-time signature, setup happens once, and the count of used keys never falls |
| Many pools | `Calm/Pools.lean` | `pools_isolated`, `open_isolated`, `pools_inv`, `pools_genome_change` | An action on one pool does not change another |
| Certificates | `Calm/Cert.lean` | `genomeSafe_of_decode`, `volMonotone_of_check` | Turns "these bytes decode" into the full safety statement |

`Calm/Sha256.lean` and `Calm/Wots.lean` define the hash and the signature check. `Main.lean` builds `calmref`, the reference
executable that the differential tests use.

## Axioms

`Calm/Axioms.lean` prints the axioms behind the main theorems. On 2026-12-21 all 24 it lists used nothing beyond Lean's three
standard axioms: `propext`, `Classical.choice` and `Quot.sound`. None used `sorryAx`, which would mark an unfinished proof, or
`Lean.ofReduceBool`, which would trust compiled code instead of the kernel.

```sh
cd proofs
lake env lean Calm/Axioms.lean
```

## What is not proven

- **That the Rust equals the Lean.** This is tested, not proven; see the next section.
- **Account handling.** Account checks, token transfers, byte layouts and PqWrite staging in `program/src/lib.rs` are outside
  the model.
- **Cryptography.** Nothing proves SHA-256 or WOTS+ hard to break.
- **Profit.** Nothing here says a fee rule makes money, or that the simulator is realistic.
- **calm-stake.** It has no Lean model.
- **The toolchain.** The Rust compiler, Solana's runtime and the token programs are trusted.

One modelling difference: the model's starting state already includes the first deposit, while the program's InitPool opens an
empty pool.

## How the code is tied to the model

| Comparison | Command, from the repository root | Result on 2026-12-21 |
|---|---|---|
| `core/` against Lean | `cargo run --release -q -p calm-difftest -- --scale 0.02 --seed 4 --lean proofs/.lake/build/bin/calmref` | 85,630 cases, 0 mismatches |
| JavaScript math against Lean | `mkdir -p site/data && node loop/jscheck.mjs 20000` | 0 mismatches |
| JavaScript WOTS+ against Lean | `node tools/wots-difftest.mjs 40 --lean proofs/.lake/build/bin/calmref` | passed |

On Windows add `.exe` to `calmref`. Use `--scale 1` for the full run of about 4.3 million cases; it was not repeated for this
document. Always pass `--lean` to `wots-difftest.mjs`, because its default is an old file name.

## Certificates

A certificate is a Lean file for one exact 80-byte rule. `certText` in `loop/lib/cert.mjs` writes it, and for a given network the
text depends only on the generation number and the bytes. It contains:

- `rule`: the 80 bytes;
- `decodes`: the bytes decode, so the rule is inside the limits;
- `safe`: every swap under this rule has the safety properties above;
- `monotone`: more volatility never lowers the fee (left out if the curve can fall);
- six sample fees, evaluated by the kernel;
- `#print axioms` lines.

### Mainnet certificates

| Version | File in `proofs/Certs/Mainnet/` | Calm fee | Activated at slot | SHA-256 |
|---|---|---|---|---|
| 1 | `Gen0000.lean` | 0.1100% | 483984718 | `7f63ea2b51ef5b7e818555d8d5bfa447f3ee95f8356a8884ac71165011f9a980` |
| 2 | `Gen0001.lean` | 0.0904% | 483990815 | `f13324993fef8aeaacf1a18fe8b217ead9f0172ed801333a27fe091782e26c86` |
| 3 | `Gen0002.lean` | 0.1196% | 484148868 | `95840f221dc1001ce5465129ace35d8973cbb65d2f0957d27f3e3e34249e0631` |
| 4 (live) | `Gen0003.lean` | 0.0653% | 484190451 | `2b14117055371dcbdc915e087f9d3f2f215d688e2ad7d6f848696e5bebee23a5` |

All four hashes matched the pool's on-chain history on 2026-12-21. `Certs/Gen0000.lean` and `Certs/Gen0001.lean`, outside
`Mainnet/`, are from devnet.

### The link to the chain

1. The loop writes the file and builds it. If Lean refuses it, nothing is proposed.
2. The SHA-256 of the file's bytes goes into ProposeGenome beside the 80-byte rule.
3. The WOTS+ signature covers both.
4. On activation the pool stores the rule and the hash, and adds the hash to its history.

The chain stores the hash without checking the proof. To trust a rule, check **three** things: the file hashes to the on-chain
value, Lean accepts the file, and the bytes in the file are the pool's active rule.
[VERIFY.md](VERIFY.md#4-check-a-certificate) has the commands.

### Rebuild one certificate

```sh
cd proofs
lake build Certs.Mainnet.Gen0003
```

**Line endings matter.** The hashes are over files with LF endings. If Git converts them to CRLF, as it can on Windows, the
hashes will not match. Clone with `-c core.autocrlf=false`.
