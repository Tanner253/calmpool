# Eidos

An AI evolves a Solana market maker's fee policy against real market flow. Lean 4 proves the
program's fee rules safe for every policy it accepts. Before the loop proposes a new policy it writes
a Lean certificate for it and checks it with the kernel; the chain records the certificate's hash,
enforces the proven fee bounds and holds every change behind a timelock. The chain does not check
the certificate itself: anyone can, with the steps under "Verify it yourself". Devnet only.

*Intelligence evolves. Mathematics governs.*

## Layout

| Folder | What |
|---|---|
| `proofs/` | Lean 4 model and proofs (`Eidos/`), per-generation certificates (`Certs/`), the reference executable `eidosref` (`Main.lean`) |
| `core/` | The `no_std` Rust arithmetic the program, simulator and tests share |
| `program/` | The native Solana program: pool, swap, liquidity, genome governance |
| `difftest/` | Differential tester: Rust `core` against the Lean executable |
| `engine/` | Market data (`fetch.mjs`), replay simulator (`sim/`), evolution (`evolve.mjs`, `genome.mjs`) |
| `loop/` | The generation loop (`run.mjs`), devnet setup, smoke tests, mirror bot, JS-vs-Lean check |
| `client/` | JS client: instructions, the pool decoder, a JS copy of the interpreter |
| `site/`, `site-src/` | The website (static, plus one Vercel function: the devnet faucet) |
| `tools/` | WSL helpers, deploy scripts, the local preview server, the scheduled task |
| `keys/` | Devnet keypairs. Git-ignored. Never commit. |

## Run

```sh
cd proofs && lake build                       # proofs and certificates
cargo run --release -p calm-difftest -- --scale 1 --lean proofs/.lake/build/bin/eidosref.exe
node loop/jscheck.mjs 1000000                 # browser math vs Lean
node tools/calm-web-build.mjs && node tools/calm-serve.mjs 4173   # preview the site on :4173
node loop/run.mjs --once                      # one generation on devnet
```

Devnet program deploy (WSL distro `eidos`):

```sh
# from the repo root; EIDOS_UPGRADE_KEY is the upgrade-authority keypair (kept outside the repo)
wsl -d eidos -u root -- env EIDOS_UPGRADE_KEY=/path/in/wsl/upgrade.json bash tools/wsl-env.sh bash tools/devnet-deploy.sh
```

## Unattended

`tools/schedule.ps1` registers the "Eidos loop" scheduled task for the current user: at logon it
starts `tools/loop-service.ps1`. Until Eidos is up on devnet, the service waits for the authority
key to hold 0.98 devnet SOL and then runs `tools/devnet-go.ps1` by itself (program deploy, pool,
faucet and mirror floats, three generations; safe to re-run). After that it keeps
`node loop/run.mjs` running (a generation every hour, the mirror bot in between) and restarts it if
it exits. Logs: `data/loop.devnet.service.log`, `data/loop.devnet.log`.

The full bring-up was rehearsed on a local validator with `tools/devnet-go.ps1 -Cluster local`.

```powershell
powershell -ExecutionPolicy Bypass -File tools/schedule.ps1           # register and start
powershell -ExecutionPolicy Bypass -File tools/schedule.ps1 -Remove   # stop and remove
```

## Owner steps

- **Claude in the loop:** put one line, `ANTHROPIC_API_KEY=<a Claude Console key>`, in `.env` at the repo root
  (gitignored, never archived or deployed), or run `ant auth login` and set `EIDOS_LLM=1` there. Without
  credentials the search runs on mutation and crossover only, and the site says so.
- **Devnet SOL:** keep about 1 devnet SOL (more for a larger faucet float) at faucet.solana.com for the authority
  `7jjP7MLZgSRvpUneNWEJN1aKv81VyRe46c3gjaWwgh61` (the RPC airdrop is closed). The scheduled task
  notices within five minutes and brings everything up.
- **Domain:** buy one and add it to the Vercel project `eidos`.
