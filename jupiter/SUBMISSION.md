# Jupiter AMM integration: form answers (draft, not submitted)

Plain text for Jupiter's AMM integrator request (https://support.jup.ag/requests/new/amm-integrators).
Contact fields, the GitHub account that hosts the SDK and the decision to submit are the owner's, so
they are left out of this file. Nothing here has been sent to Jupiter.

## Basics

| Field | Answer |
|---|---|
| Project name | calm |
| Integration type | AMM (constant product, dynamic fee) |
| Program ID | `CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw` (immutable: upgrade authority removed 2026-12-20) |
| Pool | `Hos8GnjfJXuNnGP7Kxo4yj3XHxjEyWtVWJBijzpUx1hM` (calm/SOL) |
| Mint A | `5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump` ($calm, Token-2022 with metadata extensions only, 6 decimals) |
| Mint B | `So11111111111111111111111111111111111111112` (wSOL, SPL Token, 9 decimals) |
| Interface version | `jupiter-amm-interface` 0.7.0, GitHub `jup-ag/jupiter-amm-interface` main, rev `70f56e0` (the version `jupiter-amm-test-kit` targets) |
| Swap modes | ExactIn only |
| Accounts per swap | 7, plus the Token-2022 program when either mint uses it (8 for this pool) |
| Swap variant | `Swap::Placeholder { data: Some([dir]) }` until Jupiter assigns one; instruction data `[1, amount_in u64, min_out u64, dir u8]` |
| SDK | Private repo, shared with Jupiter with fork access |
| Website | https://www.calmpool.fun |
| Audit | None |
| Team | Anonymous |

## Description (paste)

```
calm is a constant-product (x*y=k) AMM on Solana mainnet. Only the fee differs from SPL Token Swap: the pool's fee comes from an 80-byte on-chain fee rule that reads a decaying volatility and drift signal kept in the pool account. A new rule goes live only through an on-chain proposal, a timelock and a separate activate instruction; a pending rule never prices a swap.

The Amm impl quotes with calm_core::swap, the same function the program compiles, at the slot from Jupiter's ClockRef. No network calls. update() reads the pool account and both mints (for their token programs). The pool's reserves and fee signal live in the pool account, so the vaults are not needed to quote.

The program is immutable: its upgrade authority was removed on 2026-12-20.

Jupiter's own test kit (assert_pool_parity) passes on a mainnet snapshot: six swaps in both directions, $calm being Token-2022, each executed with the deployed program binary in LiteSVM; the user's output equals the quote exactly every time.
```

## Test results

Run 2026-12-20, offline from the committed fixtures (`cargo test --release`).

| Suite | What it checks | Result |
|---|---|---|
| `tests/parity.rs` | Jupiter's `assert_pool_parity` on the mainnet snapshot: quote, then the program's real swap in LiteSVM; user output must equal the quote | 6 of 6 exact |
| `tests/deltas.rs` | Same snapshot and swaps, sent with the quote as minimum out: exact deltas on the user's source and destination, both vaults, and the pool's reserves and fee signal; a minimum one unit above the quote fails; the rule is untouched | 6 of 6 exact |
| `tests/mainnet.rs` | The pool's whole on-chain history replayed from `init`: both real swaps quote exactly what the program logged (0.1 SOL → 1,168,382.180931 calm at fee 0.1100%; 0.5 SOL → 3,778,198.832167 calm at fee 0.0904%), and the replayed state equals the live pool account | exact |
| `tests/mainnet.rs` | Difftest against `calm_core::swap`: 200,000 random pool states, slots, amounts and directions, including corrupted rules | 154,871 quotes and 42,708 rejections equal; 2,421 undecodable rules refused |
| `tests/vectors.rs` | 624 cases against the site's independent JavaScript pool math and instruction builder | every quote, rejection, account list and instruction byte matches |

Snapshot: slot 483997253 (2026-12-20): the pool, both vaults, both mints, the clock and two other
sysvars (`node jupiter/snapshot.mjs`), and the deployed program binary, whose executable hash is
`eff64d2773c579a4b59d214d3af513c83555ca9da267b079e5efdf279dc8391f`.

## Security notes (paste)

```
Audit: none.

Program: immutable since 2026-12-20 (upgrade authority set to none).

Fee rule authority Duk2fqhNw963YeixCqP8bk7EYD4vNVuLbxhcZF9j9hM can propose a rule, activate it after the 2,250-slot timelock, or cancel it. It cannot move pool funds, skip the timelock, or set a fee outside the proven bounds (0.01% to 10%). No instruction lets any authority transfer from the vaults.

Formal verification: the pool rules are modelled in Lean 4 and kernel-checked (fee bounds, rounding in the pool's favour, x*y never decreasing, deposit and withdrawal limits, timelocked rule changes). Each live rule carries its own certificate, whose hash is stored on chain with the proposal.

Differential testing: the Rust the program compiles is checked against the Lean model (4,281,500 cases, 0 mismatches).

Token-2022: the program admits a Token-2022 mint only when its extensions are informational (metadata and group pointers), so transfers carry no fee or hook. The adapter checks the same rule on update.
```

## Notes for the owner

- Jupiter's listed criteria are code health, a security audit, traction, and team and backers. A
  market is routed only if a $500 round trip loses under 30%, or, failing that, the price impact
  of a $1,000 buy is within 20% of a $500 buy's. Liquidity is re-checked every 30 minutes. There's no audit,
  and the team is anonymous.
- The program's Rust source is not published (web/data/program.json). Jupiter asks to fork the
  SDK, which holds calm-core (the pool math the program runs) but not the program itself.
- Before submitting, refresh the snapshot (`node jupiter/snapshot.mjs`) and rerun the tests, then
  build the standalone SDK folder with `node jupiter/package.mjs`.
