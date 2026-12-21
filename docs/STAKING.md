# calm-stake

calm-stake lets a holder lock $calm for a fixed term and earn a share of SOL that anyone deposits as rewards. It is a separate
Anchor program and shares no code or accounts with the AMM.

> **Devnet preview only.** It is not on mainnet, it is upgradeable, it has had no external audit, and it has
> [known issues](#known-issues). The devnet token is a worthless test coin.

| | |
|---|---|
| Program | `stSvVGfcvSqhoxUdYeo9qKSuodaCiGSebH19BsKcQHr` (devnet) |
| Upgrade authority | `9XLDDHCqL9J5t54fQ5ZmfZLot2u5JzLTPVDWeGQWX1qP` (devnet) |
| Source | `stake/programs/calm-stake/src/lib.rs` |
| Client | `client/stake.mjs` |
| Page | `/stake`, from `web-src/stake.mjs` and `web-src/stake-tx.mjs` |

**This source and the devnet program differ.** Earlier on 2026-12-21, devnet ran a program with the same hash as a build of
this source (`5fd578a3f8922afb59e5532beb0485f48113d4c7428fa8cb742283079fc21701`). It was upgraded later that day, to
`5742035deffaf3b61370ed623de113f50246c46c3b6ff659beb66b35010ebd19`. This document describes the source here.

## Design

- Three lock terms: 7, 30 or 90 days, with a weight of 1x, 1.5x or 2.5x.
- A position's weight and unlock time are fixed when it is made.
- Anyone can add SOL rewards. They are split at once over all positions, by weighted stake.
- Stakers pull their SOL with a claim. Claims work during the lock.
- There is no early unstake.
- Rewards are not promised. If nobody funds the program, stakers earn nothing.

A stake made just before a funding shares in it. The lock is the cost of doing that.

A position keeps earning after its unlock time, until it is unstaked.

## Instructions

| Instruction | Who | What it does |
|---|---|---|
| `initialize()` | Any signer, once per program | Records the mint, vault and default tiers. **The signer becomes admin** |
| `stake(amount, tier, id)` | Token holder | Moves tokens to the vault and opens a position |
| `fund(lamports)` | Anyone | Adds SOL rewards. Refused when nothing is staked |
| `claim()` | Position owner | Pays the position's claimable SOL |
| `unstake()` | Position owner, after the unlock time | Returns the tokens, pays the claimable SOL, closes the position |
| `set_tiers(tiers)` | Admin | Changes the tiers for **new** stakes |
| `set_admin(admin)` | Admin | Hands over the admin role |

`set_tiers` allows terms of 1 to 3,650 days and weights of 1x to 5x.

The admin has **no** instruction that moves staked tokens or reward SOL. That holds only for the deployed code: while the program
is upgradeable, its upgrade authority could replace that code and take both.

### Errors

6000 ZeroAmount, 6001 BadTier, 6002 NothingStaked, 6003 Locked, 6004 Math, 6005 BadTokenAccount.

## Accounts

| Account | Address | Holds |
|---|---|---|
| Config, 220 bytes | PDA of `"config"` | Admin, mint, tiers, accumulator, totals, **and the reward SOL itself** |
| Vault | The config's associated token account | All staked tokens |
| Position, 116 bytes | PDA of `"position"`, owner, id (u64, little-endian) | One stake |

Each position's id is chosen by its owner, so one wallet can hold many positions.

SOL sent straight to the config account, instead of through `fund`, is not shared out. No instruction recovers it, or tokens sent
straight to the vault.

## Math

All divisions round down. `PRECISION` is 10^18.

```
stake:   weighted    = received * weight_bps / 10,000
         reward_debt = weighted * acc / PRECISION
fund:    acc        += lamports * PRECISION / total_weighted
claim:   claimable   = weighted * acc / PRECISION - reward_debt
         reward_debt = weighted * acc / PRECISION
```

`received` is measured from the vault's balance, so a mint that takes a transfer fee is credited for what arrived.

**Example.** One person locks 1,000 calm for 7 days (weight 1,000). Another locks 1,000 for 90 days (weight 2,500). Someone funds
3.5 SOL. The first can claim 1 SOL, the second 2.5 SOL.

## Intended invariants

| Invariant | Status in this source |
|---|---|
| The vault holds at least `total_staked` | Holds: only `unstake` takes tokens out, for exactly the position's amount |
| Only a position's owner can claim or unstake it, to their own accounts | Tested |
| No unstake before the unlock time | Tested, to the second |
| A tier change never alters an existing position | Tested |
| A later stake earns nothing from earlier funding | **Off by up to 1 lamport**; see issue 2 |
| Total claimable never exceeds SOL funded | **Broken by a few lamports**; see issue 2 |
| A position can always be unstaked after its term | **Not always**; see issues 2 and 3 |

## Tests

| Test | What it covers | Result on 2026-12-21 |
|---|---|---|
| `bash stake/build.sh`, then `bash stake/build.sh test` | 5 LiteSVM tests against the built program | 5 passed |
| `node tests/stake.mjs` | Client layouts, addresses and reward math | passed |
| `node tests/stake-web.mjs` | The page and its transaction checks | passed, **without catching issue 1** |
| `node tests/lock-preview.mjs` | The page's lock examples | passed |

The five program tests cover initialization, reward splitting, locking, access by strangers and admin limits. They need Linux or WSL
with the Solana CLI. The build was 166,048 bytes.

## Known issues

Issues 1 and 2 were found by our own review. Status: **fix in progress, will be redeployed to devnet before any mainnet review.**
The fixes are not in this snapshot. Issues 3 and 4 were found by reading this source while writing this document.

### 1. The web page rejects a valid unstake

The page checks a transaction before and after the wallet signs it (`check` in `web-src/stake-tx.mjs`). For an unstake,
`ataIdempotent` lists the owner twice: once as a signer and once as a non-signer. Solana merges the two, so after signing both come
back as signer. The second check then sees a difference and refuses.

- **Effect:** unstaking from the page fails with "an instruction does not match this action". Nothing is sent and no funds move.
- **Scope:** the page only. The program accepts the transaction.

### 2. Rounding can leave the reward pool a few lamports short

`reward_debt` is rounded down when a position opens. The position can then claim up to 1 lamport that belonged to earlier stakers.
Over many positions, total claimable can exceed the SOL funded by a few lamports.

- **Effect:** `pay` refuses to dip into the config account's rent, so the **last** claim or unstake can fail with `Math`. That blocks
  the staked tokens too, because `unstake` pays rewards in the same instruction.
- **Workaround:** anyone can send a few lamports to the config account, and the unstake then works.

### 3. A very large accumulator can block a position

`mul_div` multiplies `weighted * acc` in 128 bits before dividing. If `acc` gets very large, the product overflows and the
instruction fails with `Math`.

`acc` grows fastest when almost nothing is staked. For example, if one base unit is staked and 1 SOL is funded, `acc` becomes
10^27. A position with a weight above about 340,000 calm then overflows.

- **Effect:** large new stakes are refused. Worse, a position just under the limit could be pushed over it by later funding, and
  then could neither claim nor unstake.
- **Cost to an attacker:** low, as they would be the only staker and could claim the SOL back.
- **Basis:** arithmetic on the source. No test reproduces it here.

### 4. Initialize can be front-run

Any signer can call `initialize`, there is one config per program, and the caller becomes admin and picks the mint. If a mainnet
deployment were not initialized at once, someone else could do it first.

- **Effect:** a stranger would control the tiers, or bind the program to the wrong mint. The deployment would have to be redone.

## Before any mainnet deployment

None of these is done as of this snapshot:

- [ ] Fix issues 1 to 4, each with a test that fails on the old code.
- [ ] Add a test that random stakes, fundings, claims and unstakes never pay out more than was funded.
- [ ] Publish the fixed source, and check its build hash against devnet.
- [ ] Get an external review.
- [ ] Decide who holds the upgrade authority, and say so publicly. Making the program immutable is the strongest option.
- [ ] Initialize in the same transaction as, or immediately after, the final deployment step, and check the config.
- [ ] Change the page from the devnet test coin and network, and test with real wallets.
