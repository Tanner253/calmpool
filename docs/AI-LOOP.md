# The AI loop

The loop looks for a fee rule that would have served liquidity providers better than the live one. When it finds one that
passes every gate, it proposes it on chain. Most of the work is in `generation()` in `loop/run.mjs`.

"AI" here means a genetic search over fee rules. A Claude model can also suggest candidates. Candidates from either source go
through the same gates.

## One run

### 1. Observe

`observe` in `engine/fetch.mjs` reads public data for the three pools in `engine/pools.json`:

- one-minute candles and recent trades from GeckoTerminal;
- pool fees from Meteora's API, and SOL/USD from Coinbase.

The working window is 72 hours. `archiveTraining` in `engine/archive.mjs` can extend the training part up to 28 days back,
always ending where the held-out part begins. The loop also measures mainnet's real slot rate (`slotClock` in
`loop/lib/net.mjs`), because the fee signals decay per slot.

If a fetch fails, the loop uses cached data.

### 2. Split

`build_windows` in `engine/sim/src/lib.rs` cuts the data into 6-hour windows. The most recent quarter is **held out**: about
the last 18 hours of a 72-hour file. The search trains on the rest.

### 3. Search

`evolve` in `engine/evolve.mjs` runs 20 rounds with a population of 96 and keeps an elite of 10. Candidates come from:

- mutation, crossover and random rules (`engine/genome.mjs`);
- the live rule, up to 6 earlier rules, and flat fees;
- Claude, if credentials are configured (`askClaude`);
- eligible arena rules (`communitySeeds` in `loop/lib/community.mjs`).

Selection uses the training score by default.

### 4. Score

`calm-sim` (`engine/sim/`) replays the market through a pool that uses the candidate rule, with the same `core/` code as the
program. It models arbitrage plus an assumed flow of ordinary trades.

The score is in **bps per day**: what the LP position is worth minus simply holding the tokens, as a share of the deposit.
Calm and volatile windows count equally.

## The gates, in order

| # | Gate | Threshold | Code | Enforced |
|---|---|---|---|---|
| 1 | Held-out score | At least the live rule's **+1 bps/day** (`CALM_GATE_MARGIN`) | `generation()` in `loop/run.mjs` | Off chain |
| 2 | Fresh data | At least **120 minutes** of data newer than the data the live rule was chosen on (`CALM_MIN_NEW_DATA_MIN`) | `generation()` | Off chain |
| 3 | Lean certificate | `lake build` accepts it | `buildCert` in `loop/lib/cert.mjs` | Off chain; its hash is stored on chain |
| 4 | Differential test sample | 0 mismatches between Rust and Lean, about 86,000 cases | `loop/lib/difftest.mjs` | Off chain |
| 5 | One-time WOTS+ signature | Valid for exactly this proposal | `propose` in `loop/lib/wots-chain.mjs`; ProposeGenome in `program/src/lib.rs` | **On chain** |
| 6 | Timelock | **2,250 slots** on the mainnet pool | `may_activate` in `core/src/gov.rs` | **On chain** |

At the proposal the program also refuses any rule outside the fixed limits.

If an off-chain gate fails, nothing is proposed and the live rule stays.

The timelock is about 8 minutes at the 276 slots per minute the loop measured on 2026-12-21. A script can check a certificate
in that time. A person who is not already watching probably cannot.

### Record signatures are not a gate

Before proposing, the loop also signs a record of the proposal with ML-DSA-65 and SLH-DSA (`pqSign`). If the key is missing or
signing fails, it logs that and carries on. See [POST-QUANTUM.md](POST-QUANTUM.md#signatures-on-the-loops-records).

## Activation and recovery

After the timelock the loop sends ActivateGenome, reads the pool again and compares it with what it proposed (`finish`).

The loop saves the proposal to a state file before sending it. After a crash it reads the chain first, then resumes.
`tests/crash-recovery.mjs` kills it at each step on a local validator.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `EIDOS_CLUSTER` | devnet | Network |
| `CALM_INTERVAL_MIN` | 120 on mainnet, 30 on devnet | Minutes between runs |
| `CALM_GATE_MARGIN` | 1 | Gate 1, bps/day |
| `CALM_MIN_NEW_DATA_MIN` | 120 | Gate 2, minutes |
| `CALM_CLAUDE_CALLS` | 2 | Claude calls per run, 0 to 2 |
| `CALM_MODEL`, `CALM_EFFORT` | see `engine/evolve.mjs` | Model and effort for those calls |
| `CALM_COMMUNITY` | on, mainnet only | `0` leaves arena rules out |

`tools/loop-service.ps1` holds the values the operator's service uses.

## The arena and the bounty

At `/arena` a visitor draws a four-point fee curve. `/api/gt/challenge` (`web-src/challenge-api.mjs`) scores it with the same
simulator, on the data of the loop's last published round. Anyone can score a rule, up to 6 times a minute.

A rule joins the loop's search if all of these hold:

- the wallet signed the score message;
- the wallet holds at least 100,000 $calm;
- the rule beats the live rule by 1 bps/day on held-out data.

It enters as one seed among the others, with at most 32 per run. **It gets no shortcut:** it ships only if the search picks it
and it passes every gate above. Arena entrants see held-out scores, so for their rules the held-out data is not fully unseen.

The bounty is paid by hand and recorded with `tools/calm-bounty.mjs`. On 2026-12-21 `/api/gt/bounty` reported no bounty wallet, so
there is nothing to pay from yet. No contract guarantees a payment.

## What the chain enforces

The program enforces the fee limits, the authority's signature, the WOTS+ signature and the timelock.

It does **not** enforce the held-out gate, the fresh-data gate, the Lean check or the differential test. An operator holding both
the authority key and the WOTS+ secret could propose any rule inside the limits. Anyone can detect a missing or wrong certificate
by following [VERIFY.md](VERIFY.md#4-check-a-certificate).

## Limits of the method

- **The score is a simulation.** It depends on assumed trade flow and on three replay pools that are not the calm pool. It is
  not a forecast of returns.
- **The held-out data is short**, about 18 hours, and it overlaps between runs. Gate 2 reduces repeated tries on the same data
  but does not remove them.
- **Runner-up path:** if the winner is byte-for-byte the live rule, the code takes the runner-up, which has no held-out check of
  its own. Gate 1 stops this at any margin above zero, because identical rules score the same.
- **A certificate says nothing about profit.** It covers safety properties only.

## Checking past runs

`https://www.calmpool.fun/api/gt/tree` publishes each run with its outcome and, for a rejection, the reason. That is the
operator's own record. The loop's raw records are not in this repository.
