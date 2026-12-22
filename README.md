# calm

calm is an automated market maker (AMM) on Solana whose swap fee moves with the market: low when the price is quiet, higher when it is volatile.
Every swap fee stays in the pool, so all of it goes to liquidity providers; the program has no protocol or admin fee.
An off-chain AI loop searches for better fee rules, and a new rule goes live only through an on-chain proposal, a one-time hash-based signature and a public timelock.

The AMM program is on mainnet and immutable. **No external audit has been done on any part of this repository.**

Website: https://www.calmpool.fun

## Key addresses

| What | Address | Network |
|---|---|---|
| AMM program | `CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw` | mainnet, upgrade authority none |
| calm/SOL pool | `Hos8GnjfJXuNnGP7Kxo4yj3XHxjEyWtVWJBijzpUx1hM` | mainnet |
| $calm mint (Token-2022, 6 decimals) | `5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump` | mainnet |
| Pool share (LP) mint | `FTBcDcWaFK8c2obPAFA5jhjFZXxN5S1ZGoV9HH5DFbC7` | mainnet |
| Fee-rule authority | `Duk2fqhNw963YeixCqP8bk7EYD4vNVuLbxhcZF9j9hM` | mainnet |
| One-time key account | `CusYEwW31fMaiQW7fGnxDmz81bAe3CfL7p6ptGUkkvhh` | mainnet |
| calm-stake program | `stSvVGfcvSqhoxUdYeo9qKSuodaCiGSebH19BsKcQHr` | **devnet only** |

Mainnet program executable hash: `eff64d2773c579a4b59d214d3af513c83555ca9da267b079e5efdf279dc8391f`.
[docs/VERIFY.md](docs/VERIFY.md) shows how to check it.

## Status

As read on 2026-12-21.

| Part | Status |
|---|---|
| AMM program and pool | Live on mainnet, immutable, not externally audited |
| Fee rule | Version 4 is live. Versions 1 to 4 each have a Lean certificate whose hash is on chain |
| AI loop | Runs on the operator's machine. The chain enforces the signatures, the fee limits and the timelock; the other gates are off chain |
| Arena ("beat the ai") | Live scoring on the site. The bounty wallet is not set up or funded yet |
| calm-stake | Devnet preview, upgradeable, not audited, [known issues](docs/STAKING.md#known-issues) |
| Edgenet run | A finished test on Solana's post-quantum test cluster, not mainnet |
| Jupiter adapter | Written and tested locally, not submitted |

## Tools on the site

All of them are read only and need no wallet. Each one works on any pump.fun coin that trades on PumpSwap.

| Tool | What it answers | Source |
| --- | --- | --- |
| [Coin check](https://www.calmpool.fun/#check) | Three quick answers about one coin, side by side | [`checkup.mjs`](web-src/checkup.mjs) |
| [Fee replay](https://www.calmpool.fun/replay) | What the coin's latest trades would have paid under calm's fee rule | [`coin-replay.mjs`](web-src/coin-replay.mjs) |
| [Sandwich check](https://www.calmpool.fun/sandwich) | The most a sandwich bot could take from a buy, and the slippage limit that leaves it almost nothing | [`sandwich.mjs`](web-src/sandwich.mjs) |
| [Bag check](https://www.calmpool.fun/bag) | What the pool would really pay for a whole bag, next to what the screen says | [`bag.mjs`](web-src/bag.mjs) |

The formulas are tested against real sells and buys, to the lamport: see [`tests/bag.mjs`](tests/bag.mjs) and [`tests/sandwich.mjs`](tests/sandwich.mjs).

## How the pieces fit

```mermaid
flowchart LR
  M[Public market data] --> S[Search and replay<br/>engine/]
  A[Arena rules<br/>web-src/] -. seeds .-> S
  S --> H{Held-out gate<br/>+1 bps/day}
  H --> F{Fresh-data gate<br/>120 min}
  F --> L{Lean certificate<br/>proofs/}
  L --> D{Rust vs Lean sample<br/>difftest/}
  D --> W[WOTS+ signed proposal<br/>loop/lib/]
  W --> P[AMM program<br/>program/ + core/]
  P --> T{Timelock<br/>2,250 slots}
  T --> R[New fee rule active]
```

Everything left of the AMM program runs off chain. [docs/AI-LOOP.md](docs/AI-LOOP.md) covers each gate, and
[SECURITY.md](SECURITY.md) covers what you have to trust.

## Documentation

| Document | Read it for |
|---|---|
| [docs/VERIFY.md](docs/VERIFY.md) | Step-by-step checks. **Auditors: start here** |
| [SECURITY.md](SECURITY.md) | Scope, trust model, keys, wallet requests, known issues, reporting |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Program instructions, accounts, fee formula, data flow |
| [docs/AI-LOOP.md](docs/AI-LOOP.md) | The search and every gate, with thresholds |
| [docs/PROOFS.md](docs/PROOFS.md) | What the Lean proofs cover and what they do not |
| [docs/POST-QUANTUM.md](docs/POST-QUANTUM.md) | WOTS+, ML-DSA and SLH-DSA: what each one signs |
| [docs/STAKING.md](docs/STAKING.md) | calm-stake design, math, tests, known issues |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to propose a change |

## Repository map

| Folder | What it holds |
|---|---|
| [`core/`](core/README.md) | Fee, swap, liquidity, governance and WOTS+ arithmetic in `no_std` Rust, with no dependencies |
| [`program/`](program/README.md) | The native Solana AMM program: account checks and token transfers around `core/` |
| [`proofs/`](proofs/README.md) | Lean 4 model, theorems, and one certificate per fee rule |
| `difftest/` | Differential tester: runs the same random inputs through `core/` and the Lean reference |
| [`engine/`](engine/README.md) | Market data, the replay simulator and the search |
| [`loop/`](loop/README.md) | The loop that runs the search, applies the gates and sends proposals |
| [`pq/`](pq/README.md) | Public keys for the loop's post-quantum record signatures |
| [`stake/`](stake/README.md) | calm-stake, the separate staking program (Anchor, devnet only) |
| [`client/`](client/README.md) | JavaScript instruction builders, account decoders and quote math |
| [`web-src/`](web-src/README.md) | Source of the website and its API functions |
| `site-src/` | Older site modules the current site still imports, such as the wallet allowlist |
| `web/` | The built website as served, including `web/api/` and a copy of the Lean source |
| `site/` | Output folder of the earlier site. Nothing to review |
| [`tests/`](tests/README.md) | JavaScript tests, offline and local-validator |
| [`tools/`](tools/README.md) | Build, verification, launch and operator scripts |
| [`edgenet/`](edgenet/README.md) | Scripts and recorded results of the Edgenet run |
| [`jupiter/`](jupiter/README.md) | Jupiter routing adapter and its tests |
| `docs/` | The documents listed above |
| `.github/` | CI workflow |

## Quick start

You need Node 22 or later, Rust, and [elan](https://github.com/leanprover/elan) for Lean.
The program build also needs the Solana CLI, on Linux or WSL.

```sh
# Keep LF line endings: certificate hashes are over the exact file bytes
git clone -c core.autocrlf=false https://github.com/Tanner253/calmpool.git
cd calmpool
npm ci --ignore-scripts
```

**Verify the proofs**

```sh
cd proofs
lake build                          # proofs, certificates and the reference executable
lake env lean Calm/Axioms.lean      # the axioms behind the main theorems
cd ..
```

**Test the Rust core against the proofs**

```sh
cargo test --release -p calm-core
cargo run --release -q -p calm-difftest -- --scale 0.02 --lean proofs/.lake/build/bin/calmref
```

On Windows the reference is `calmref.exe`. Without the MSVC linker, see [tools/README.md](tools/README.md#rust-on-windows).

**Build the AMM program** (Linux or WSL, solana-cli 4.4.2)

```sh
bash tools/build-program.sh         # prints the size and the executable hash
```

**Run JavaScript tests**

```sh
node tests/wallet-allowlist.mjs
node tests/pq.mjs
node tests/stake.mjs
```

`npm test` runs the whole fast suite, but **it does not pass in a fresh public clone**: some steps need data files
that are left out on purpose. [tests/README.md](tests/README.md) lists them.

**Run the site locally**

```sh
node tools/calm-serve.mjs 4173      # serves the committed build in web/
```

## What is not in this repository

These are left out on purpose: `keys/`, `data/` (the loop's records), `brand/`, `launch/` and private notes.
Secrets are never committed. Some code comments and scripts still refer to those folders.

calm grew out of an earlier project called Eidos. Some identifiers keep that name, for example `EIDOS_CLUSTER`,
`EidosError`, `client/eidos.mjs` and the signature context `eidos-pq-v1`. They all belong to calm's code.

## License

MIT, as declared in the Cargo manifests and in [LICENSE](LICENSE).
