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

**This source is ahead of the program on devnet.** Neither change below has been deployed:

- Only the program's upgrade authority can call `initialize`.
- `set_tiers` refuses terms longer than 30 days. The devnet program still accepts up to 3,650 from its admin.

| | Bytes | SHA-256 of the file |
|---|---|---|
| This source | 167,624 | `5aaa55a867e9ac7e39e0e3cd6a70c363c9387b9e9215d30953a627b664c5f2a4` |
| On devnet, built from commit `dc2ee39` | 165,808 | `06dfd72860b41f8943a2d7f1b76a34ba1400ca59222dda88446b921d95268bcb` |

[stake/DEVNET.md](../stake/DEVNET.md) has the upgrade transaction and the devnet test record.

## Design

- Three lock terms: 7, 14 or 30 days, with a weight of 1x, 1.5x or 2.5x.
- A position's weight and unlock time are fixed when it is made.
- Anyone can add SOL rewards. They are split at once over all positions, by weighted stake.
- Stakers pull their SOL with a claim. Claims work during the lock.
- There is no early unstake.
- Rewards are designed to be funded by creator fees. That is not switched on, and no rate is promised. If nobody funds the program, stakers earn nothing.

A stake made just before a funding shares in it. The lock is the cost of doing that.

A position keeps earning after its unlock time, until it is unstaked.

## Instructions

| Instruction | Who | What it does |
|---|---|---|
| `initialize()` | The program's upgrade authority, once | Records the mint, vault and default tiers. The signer becomes admin. An immutable program can no longer be initialized |
| `stake(amount, tier, id)` | Token holder | Moves tokens to the vault and opens a position |
| `fund(lamports)` | Anyone | Adds SOL rewards. Refused when nothing is staked |
| `claim()` | Position owner | Pays the position's claimable SOL |
| `unstake()` | Position owner, after the unlock time | Returns the tokens, pays the claimable SOL, closes the position |
| `set_tiers(tiers)` | Admin | Changes the tiers for **new** stakes |
| `set_admin(admin)` | Admin | Hands over the admin role |

`set_tiers` allows terms of 1 to 30 days and weights of 1x to 5x.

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
stake:   weighted   = received * weight_bps / 10,000
         entry      = acc                          (stored exactly, no rounding)
fund:    acc       += lamports * PRECISION / total_weighted
claim:   earned     = weighted * (acc - entry) / PRECISION
         claimable  = earned - claimed
```

`entry` is kept in the `reward_debt` field with its top bit set (`ENTRY_TAG`). Positions made before the 2026-12-21 upgrade have the
bit clear and hold a whole-lamport debt instead; `legacy_due` still reads them. A payment is also limited to the funded balance that
remains, so an old position's rounding dust cannot block a withdrawal.

`received` is measured from the vault's balance, so a mint that takes a transfer fee is credited for what arrived.

**Example.** One person locks 1,000 calm for 7 days (weight 1,000). Another locks 1,000 for 30 days (weight 2,500). Someone funds
3.5 SOL. The first can claim 1 SOL, the second 2.5 SOL.

## Intended invariants

| Invariant | Status in this source |
|---|---|
| The vault holds at least `total_staked` | Holds: only `unstake` takes tokens out, for exactly the position's amount |
| Only a position's owner can claim or unstake it, to their own accounts | Tested |
| No unstake before the unlock time | Tested, to the second |
| A tier change never alters an existing position | Tested |
| A later stake earns nothing from earlier funding | Holds for new positions: the entry accumulator is stored exactly |
| Total paid never exceeds SOL funded | Holds: rounding is always down, and `claimable` is capped by the remaining funded balance. Random sequences are tested |
| No term is longer than 30 days | Tested in this source. Positions opened earlier keep their own terms |
| A position can always be unstaked after its term | Tested in LiteSVM with old and new positions and a very large accumulator. **No real devnet unstake has happened yet**: the first lock ends 2026-12-28 |

## Tests

| Test | What it covers | Result on 2026-12-21 |
|---|---|---|
| `bash stake/build.sh`, then `bash stake/build.sh test` | 13 LiteSVM tests against the built program | 11 passed, 2 ignored: they need the old binary (`CALM_STAKE_V1_SO`) |
| `node tests/stake.mjs` | Client layouts, addresses and reward math | passed |
| `node tests/stake-web.mjs` | The page and its transaction checks | passed |
| `node tests/stake-values.mjs` | Exact amounts and input parsing | passed |
| `node tests/lock-preview.mjs` | The page's lock examples | passed |

The program tests cover initialization, reward splitting, rounding, large accumulators, old positions, locking, access by strangers
and admin limits. They need Linux or WSL with the Solana CLI. They also run random sequences of stakes, fundings,
claims and unstakes, and check that payouts never exceed funding and that everyone can leave.

## Known issues

### Fixed on 2026-12-21

Our own review found these before any mainnet deployment. The first three fixes are on devnet. The last is in this source
only.

| Issue | Cause | Fix | Test |
|---|---|---|---|
| The page rejected a valid unstake | The owner was listed once as signer and once not. Solana merges the two, so the check after signing saw a difference | `ataIdempotent` in `web-src/stake-tx.mjs` lists the owner the way it comes back | `tests/stake-web.mjs` |
| Rewards could exceed funding by a few lamports, which could block the last unstake | The debt was rounded down when a position opened | The entry accumulator is stored exactly, and payments are capped | `changing_membership_preserves_funding_and_fractional_carry`, `legacy_rounding_dust_cannot_block_an_unstake_in_either_order` |
| A very large accumulator could block a position | `weighted * acc` could overflow 128 bits | The program multiplies by the change since entry, which always fits | `large_accumulator_is_safe_for_new_and_existing_positions` |
| Anyone could call `initialize` first and become admin | It accepted any signer | It checks the upgrade authority in the ProgramData account | `only_the_upgrade_authority_can_initialize` |

The program must never be rolled back to the original binary while newer positions are open: it cannot read them.

## Before any mainnet deployment

Unchecked items are still to do:

- [x] Fix the reward rounding, the page check and the accumulator overflow, with tests.
- [x] Restrict `initialize`, with a test that a stranger is refused.
- [ ] Complete a real devnet unstake for each lock term.
- [x] Add a test that random stakes, fundings, claims and unstakes never pay out more than was funded.
- [x] Publish the fixed source.
- [ ] Get an external review.
- [ ] Decide who holds the upgrade authority, and say so publicly. Making the program immutable is the strongest option.
- [ ] Deploy this source to devnet and repeat the checks there.
- [ ] Initialize immediately after the final deployment step, and check the config.
- [ ] Change the page from the devnet test coin and network, and test with real wallets.
