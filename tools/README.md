# tools

Build, verification and operator scripts. Read a script's header before running it.

## For anyone

These send nothing.

| Script | What it does |
|---|---|
| `build-program.sh` | Builds the AMM program and prints its hash. Linux or WSL |
| `program-hash.mjs <program> <rpc>` | Reads a program's hash and upgrade authority from chain. **Pass the RPC address**, or it may read devnet |
| `wots-difftest.mjs <n> --lean <calmref>` | JavaScript one-time signatures against Lean. **Pass `--lean`**, as the default file name is out of date |
| `calm-serve.mjs <port>` | Serves the committed site from `web/` |
| `test.mjs` | Runs the test suite (`npm test`). See [tests/README.md](../tests/README.md) |
| `cargo-host.mjs` | Runs cargo for this computer, with the Windows linker setup |
| `sim-wasm.mjs` | Builds the simulator for the browser |
| `verify-certs.mjs` | Checks certificates against a site and the chain. Does not work with the live site today; use [docs/VERIFY.md](../docs/VERIFY.md#4-check-a-certificate) |

## For the operator

These need private keys or data that are not in this repository. **Some send transactions.**

| Script | What it does |
|---|---|
| `loop-service.ps1`, `schedule.ps1` | Keep the loop running on Windows |
| `wots-key.mjs`, `pq-sign.mjs` | One-time key chain and record signing keys |
| `cert-commit.mjs`, `calm-record.mjs`, `site-switch.mjs` | Publish certificates and deployment records |
| `calm-bounty.mjs`, `challenge-data.mjs` | Arena rounds, and recording bounty payments |
| `calm-web-build.mjs`, `calm-api-build.mjs` | Build the site |
| `console/` | The launch page, served on this computer only |
| `calm-stake-devnet.mjs`, `devnet-*`, `airdrop.sh`, `local-validator.sh` | Devnet and local setup |
| `preflight.mjs`, `commitment.mjs`, `launch-sim.mjs`, `route-sim.mjs`, `pump*-sim.mjs` | Checks and simulations around the launch |
| `rule-search/`, `replay/` | How the first fee rule and the demo market were made |

## Rust on Windows

Without the MSVC linker, install Lean first, run `bash tools/winlink/setup.sh` once in Git Bash, then use `cargo-host.mjs` in place of
`cargo`:

```sh
node tools/cargo-host.mjs test --release -p calm-core
```
