# Architecture

This describes the AMM program, the state it keeps, and how a fee rule gets from market data to the chain.

## Components

| Component | Where | Runs |
|---|---|---|
| Pool arithmetic | `core/src/` | Inside the program, the simulator and the tests |
| AMM program | `program/src/lib.rs`, `program/src/state.rs` | Solana mainnet |
| Lean model and certificates | `proofs/` | Off chain, checkable by anyone |
| Simulator and search | `engine/` | Operator's machine |
| Loop | `loop/run.mjs` | Operator's machine |
| Client library | `client/` | Browser and Node |
| Website and API | `web-src/`, built to `web/` | Static host and serverless functions |
| Staking program | `stake/` | Devnet only; see [STAKING.md](STAKING.md) |

The program is native Rust (`solana-program`), without Anchor. It handles accounts and token transfers, and calls
`core/` for the arithmetic. The simulator uses the same `core/` crate.

## From market data to a rule change

```mermaid
sequenceDiagram
  participant D as Market APIs
  participant L as loop/run.mjs
  participant E as engine/
  participant K as Lean kernel
  participant P as AMM program
  D->>L: candles, trades, fees
  L->>E: search on training windows
  E->>L: best rule, scored on held-out windows
  L->>L: held-out and fresh-data gates
  L->>K: build the certificate
  K->>L: accepted
  L->>L: Rust vs Lean sample
  L->>P: PqWrite (WOTS+ signature)
  L->>P: ProposeGenome (rule, certificate hash, next key)
  Note over P: timelock, 2,250 slots
  L->>P: ActivateGenome
```

[AI-LOOP.md](AI-LOOP.md) covers each step.

## The fee rule ("genome")

A fee rule is 80 bytes. `decode` and `valid` in `core/src/genome.rs` accept it or refuse it. Integers are little-endian.

| Offset | Field | Type | Allowed |
|---|---|---|---|
| 0 | magic `EG` | 2 bytes | `0x45 0x47` |
| 2 | version | u8 | 1 |
| 3 | rebate, percent | u8 | 0 to 100 |
| 4 | minimum fee, ppm | u32 | at least 100 |
| 8 | maximum fee, ppm | u32 | at most 100,000, and not below the minimum |
| 12 | signal half-life, slots | u32 | 10 to 216,000 |
| 16 | volatility curve | 4 points of (x bps, y ppm), u32 each | x strictly increasing and at most 1,000,000; y at most 100,000 |
| 48 | drift curve | 4 points of (x bps, y ppm), u32 each | same |

1 ppm is 0.0001%, so every accepted rule keeps the fee between **0.01% and 10%**.

## The fee formula

The pool keeps two signals, both in basis points. Both halve once per elapsed half-life (`decay` in `core/src/pool.rs`).

- **vol**: how much recent swaps moved the pool, in either direction.
- **drift**: the same moves with a sign, so a one-way run adds up and a round trip cancels.

From `fee_raw` and `fee_of` in `core/src/fee.rs`:

```
V = volatility curve at vol
D = drift curve at |drift|

drift is zero               raw = V
trade goes with the drift   raw = V + D
trade goes against it       raw = max(0, V - D * rebate / 100)

fee = raw, clamped to [minimum fee, maximum fee]
```

Curves are linear between points and flat outside them (`interp`). The code fixes the integer rounding, and the Lean model
mirrors it.

### Version 4, live as of 2026-12-21

| Market, with no drift | Fee |
|---|---|
| Calm (vol 0) | 0.0653% |
| vol 200 bps | 0.9769% |
| vol 1,000 bps | 4.7075% |
| vol 5,000 bps | 10% |

The rule's range is 0.0568% to 10%, its rebate is 8% and its half-life is 127 slots. Its certificate is
`proofs/Certs/Mainnet/Gen0003.lean`.

## Swap arithmetic

`swap` in `core/src/pool.rs`, for input `in`, input reserve `x` and output reserve `y`:

1. Decay the signals to the current slot, and work out `fee_ppm` from them.
2. `fee = ceil(in * fee_ppm / 1,000,000)`
3. `e = in - fee`
4. `out = floor(e * y / (x + e))`
5. The reserves become `x + in` and `y - out`. The whole fee stays in the pool.
6. Add the swap's impact, `min(in * 20,000 / x, 20,000)` bps, to vol, and with its sign to drift.

A swap pays the fee for the signals as they stood **before** it. Its own impact affects later swaps. Rounding favours the pool.

Liquidity (`add_liquidity`, `remove_liquidity`):

- **First deposit:** shares are `sqrt(a * b)`, and 1,000 of them are locked for good (`MIN_LIQ`).
- **Later deposits:** proportional, with the tokens taken rounded up.
- **Withdrawals:** proportional, rounded down.

## Instructions

The first byte selects the instruction. The builders are in `client/eidos.mjs`.

| Byte | Instruction | Data | Who may call it |
|---|---|---|---|
| 0 | InitPool | timelock u64, rule (80), certificate hash (32) | The program's upgrade authority |
| 1 | Swap | amount in u64, minimum out u64, direction u8 (1 = A to B) | Anyone |
| 2 | AddLiquidity | max A u64, max B u64, minimum shares u64 | Anyone |
| 3 | RemoveLiquidity | shares u64, minimum A u64, minimum B u64 | A share holder |
| 4 | ProposeGenome | rule (80), certificate hash (32), next key hash (32) | Fee-rule authority, with a WOTS+ signature |
| 5 | ActivateGenome | none | Fee-rule authority, after the timelock |
| 6 | CancelGenome | none | Fee-rule authority |
| 7 | PqInit | first key hash (32) | Fee-rule authority, once |
| 8 | PqWrite | offset u16, bytes | Fee-rule authority |

The mainnet program has no upgrade authority, so **InitPool can never succeed there again**. No new pool can be opened.

### Accounts, in order

| Instruction | Accounts |
|---|---|
| InitPool | creator, fee-rule authority, pool, mint A, mint B, vault A, vault B, LP mint, token program, system program, program data, [Token-2022] |
| Swap | user, pool, vault A, vault B, user source, user destination, token program, [Token-2022] |
| AddLiquidity, RemoveLiquidity | user, pool, vault A, vault B, LP mint, user A, user B, user LP, token program, [Token-2022] |
| ProposeGenome, PqWrite | authority, pool, one-time key account |
| ActivateGenome, CancelGenome | authority, pool |
| PqInit | authority, pool, one-time key account, system program |

Token-2022 is passed last when a side of the pool uses it, as $calm does.

### Behaviour worth knowing

- The timelock is set per pool at InitPool. It must be above zero, and no instruction changes it.
- No instruction changes the fee-rule authority.
- A new proposal replaces a pending one and restarts the timelock.
- Activate and Cancel need only the authority's Ed25519 signature, not a WOTS+ one.
- The program stores the certificate hash. **It does not check the Lean proof.**
- `mint_allowed` accepts a Token-2022 mint only if its extensions are informational (metadata and group pointers and
  data). It refuses transfer fees, hooks, permanent delegates and the rest.

### Errors

| Code | Name | Code | Name |
|---|---|---|---|
| 6000 | BadInstruction | 6006 | AddRejected |
| 6001 | BadGenome | 6007 | RemoveRejected |
| 6002 | Unauthorized | 6008 | WrongAccount |
| 6003 | Timelocked | 6009 | BadTimelock |
| 6004 | NothingPending | 6010 | PqSignature |
| 6005 | SwapRejected | 6011 | PqNotReady |

## Program addresses

| Account | Seeds |
|---|---|
| Pool | `"pool"`, mint A, mint B |
| Vault | `"vault"`, pool, mint |
| LP mint | `"lp"`, pool |
| One-time key account | `"pq"`, pool |

## Pool account

1,360 bytes, defined in `program/src/state.rs` and decoded by `decodePool` in `client/state.mjs`.

| Offset | Field | Type |
|---|---|---|
| 0 | tag `CALMPL01` | 8 bytes |
| 8 | PDA bumps | 4 bytes |
| 12 | generation | u32 |
| 16 | fee-rule authority | pubkey |
| 48, 80 | mint A, mint B | pubkey |
| 112, 144 | vault A, vault B | pubkey |
| 176 | LP mint | pubkey |
| 208 | timelock, slots | u64 |
| 216, 224 | reserve A, reserve B | u64 |
| 232 | LP supply | u64 |
| 240 | vol | u32 |
| 244 | drift | i32 |
| 248 | signal anchor slot | u64 |
| 256 | active rule | 80 bytes |
| 336 | active certificate hash | 32 bytes |
| 368 | active since, slot | u64 |
| 376 | pending flag | |
| 384 | pending rule | 80 bytes |
| 464 | pending certificate hash | 32 bytes |
| 496 | pending: earliest activation slot | u64 |
| 504 | pending: proposed slot | u64 |
| 512 | swap count | u64 |
| 520, 536 | total volume A, B | u128 |
| 552, 568 | total fees A, B | u128 |
| 584 | history length | |
| 592 | up to 16 history entries: generation, slot, certificate hash | 16 x 48 bytes |

Generations count from 0 on chain. The site and these documents count versions from 1, so **version N is generation N - 1**.

## One-time key account

2,232 bytes.

| Offset | Field | Type |
|---|---|---|
| 0 | tag `CALMPQ01` | 8 bytes |
| 8 | PDA bump | |
| 12 | keys used so far | u32 |
| 16 | current key hash | 32 bytes |
| 56 | staging buffer for a signature | 2,176 bytes |

See [POST-QUANTUM.md](POST-QUANTUM.md).
