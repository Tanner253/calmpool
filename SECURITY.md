# Security

**No external audit has been done.** The checks described here are the project's own. On-chain facts were read on 2026-12-21.

## Report a vulnerability

Open a GitHub issue marked **security**, or contact [@CalmPool](https://x.com/CalmPool) on X.

Issues are public. If your finding puts funds at risk, contact @CalmPool first and leave the details out of the issue. Never include
a private key or seed phrase. No paid bug bounty is offered. The site's "beat the ai" bounty is for fee rules, not for security
reports.

The mainnet AMM program is immutable, so **a flaw in it cannot be patched**. The response would be to warn people and to help them
withdraw.

## Scope

| Part | Where | Network | State |
|---|---|---|---|
| AMM program | `program/`, `core/` | mainnet | Immutable, holds real funds |
| Loop and its keys | `loop/`, `engine/` | operator's machine | Can change the fee rule, within limits |
| Website and wallet code | `web-src/`, `site-src/`, `client/`, `web/` | public site | Can be changed by the operator at any time |
| calm-stake | `stake/` | devnet only | Upgradeable preview, [known issues](#known-issues) |
| Edgenet, Jupiter adapter | `edgenet/`, `jupiter/` | test only | Not in production use |

## Trust model

### What you do not have to trust anyone for

The immutable program enforces these. [docs/VERIFY.md](docs/VERIFY.md) shows how to check it.

- No instruction lets the operator take tokens from the vaults.
- The fee stays between 0.01% and 10%.
- A new fee rule waits 2,250 slots after its proposal, about 8 minutes.
- A swap pays at least the user's minimum, or fails.
- Nobody can pause the pool or block withdrawals. The program has no such instruction.

### What you do have to trust

- **The operator, for the quality of fee rules.** The held-out test, the fresh-data rule, the Lean check and the differential test run
  off chain. The chain does not know whether they ran.
- **The website**, if you use it. It builds the transactions you sign. Read what your wallet shows you.
- **The correctness of the Rust**, beyond what the proofs and tests cover. See [docs/PROOFS.md](docs/PROOFS.md#what-is-not-proven).
- **Solana, the token programs and the compiler.**

### Liquidity can leave

The team's pool shares are **not burned or locked**. The site's deployment record says the team holds its seed shares, so the team can
withdraw that liquidity at any time, like any other provider. If it does, the pool gets thinner and trades move the price more. It
cannot withdraw anyone else's share.

## Keys

| Key | Can | Cannot |
|---|---|---|
| Upgrade authority, mainnet AMM | Nothing. It was removed on 2026-12-20 | |
| Fee-rule authority (Ed25519, used by the loop) | Cancel a pending rule; activate one after its timelock; propose one **with** a WOTS+ signature | Move pool funds, skip the timelock, pass the fee limits, propose alone |
| WOTS+ master secret | Sign proposals, together with the authority | Do anything alone |
| ML-DSA and SLH-DSA seeds | Sign the loop's published records | Affect the chain |
| calm-stake upgrade authority (devnet) | Replace the staking program | |
| calm-stake admin (devnet) | Change tiers for new stakes, hand over the role | Move stakes or rewards |

Nobody can replace the fee-rule authority or change the timelock. If either loop key is lost, no new rule can be made live, and the
pool keeps trading under the current one.

Secrets are kept in `~/.calm-cold/` or in the git-ignored `keys/` and `.env`. None is in this repository. The authority key and the
WOTS+ secret are both readable on the machine that runs the loop, so **that machine is a single point of compromise** for the fee
rule. See [docs/POST-QUANTUM.md](docs/POST-QUANTUM.md#key-locations).

## Threats

| Threat | What limits it | What remains |
|---|---|---|
| The operator, or a thief with both loop keys, sets a bad rule | Fee limits, timelock, public proposal | The fee could go as high as 10% after about 8 minutes, or so low that providers lose to arbitrage |
| A thief with only the authority key | WOTS+ blocks proposals | They could cancel every new rule |
| Sandwich or front-running of a swap | The user's minimum output | Loss up to the slippage the user allows |
| Draining the pool through arithmetic | Lean proofs, `overflow-checks`, differential tests | A mismatch between Rust and model that testing missed |
| Fake or swapped accounts | Every account is checked in `program/src/lib.rs` | Outside the proofs; covered by review and tests |
| A hostile token | Only plain or metadata-only mints are accepted (`mint_allowed`) | $calm has no mint or freeze authority. Wrapped SOL is trusted |
| A compromised website | Strict content policy, transaction allowlist | Whoever controls the site controls the allowlist too |
| Overfitted fee rules | Held-out and fresh-data gates | The simulation may not match the real market |

## How the AMM program checks accounts

In `program/src/lib.rs`:

- **Token programs** are compared with fixed addresses. The program used for each side is the one that owns that side's vault.
- **The pool** must belong to the program, be writable, and decode.
- **Vaults and the LP mint** must equal the addresses stored in the pool.
- **InitPool** requires the program's upgrade authority, so on mainnet it can no longer run.
- **User transfers and burns** carry the user's signature, which the token program enforces.
- **Rule changes** require the authority stored in the pool to sign. A proposal also needs the one-time signature.

The program calls only the System program and the two token programs. It never calls a program the caller chooses. A failed transfer
undoes the whole transaction.

`tests/program-adversarial.mjs` and `tests/token2022-local.mjs` attack these checks on a local validator.

## What the site asks your wallet to sign

| Page | Request | When |
|---|---|---|
| Any | Connect or disconnect | Only when you click |
| Trade, liquidity | `signTransaction`, one at a time, on mainnet | After you confirm a preview |
| `/arena` | `signMessage`, plain text | Only if you claim a score for the bounty |
| `/stake` | `signTransaction`, one at a time, **on devnet** | After you confirm a preview |

The site never asks for a seed phrase or private key.

### Trades and liquidity

`checkEidosTx` in `site-src/allowlist.mjs` checks each transaction before the wallet sees it, and again on what the wallet returns.
It allows only:

- compute-budget settings, with caps: 200,000 units, or 320,000 for a routed trade, and a priority fee of at most 1,000,000
  micro-lamports per unit;
- creating **your own** token accounts for the two coins and the pool share;
- one calm swap, deposit or withdrawal, with the exact pool and your own accounts;
- wrapping and unwrapping **your own** SOL, for exactly the amount needed;
- at most one pump.fun or PumpSwap trade of $calm in the same direction, when the site routes through them. This can stand alone or
  sit beside a calm swap.

You must be the fee payer. Address lookup tables and all other programs and instructions are refused.

**One exception applies to what the wallet returns.** Some wallets add Lighthouse guard instructions, which can only make a transaction
fail. Up to 16 are accepted, and the wallet may raise the compute limit to 600,000 units.

Routed trades depend on pump.fun's programs, which are not ours and are out of scope here.

`node tests/wallet-allowlist.mjs` runs these checks, 103 in all.

### The arena message

The message is readable text and moves nothing:

```
calm: beat the ai bounty
round: <round>
rule: <rule hash>
wallet: <your wallet>
at: <time>
```

Signing links your wallet address to your rule in the site's store. The public board shows a shortened address. If your rule ships, the
full address is published as its author.

### Staking

`web-src/stake-tx.mjs` allows a compute limit and one stake, claim or unstake, plus creating your own token account for an unstake. See
the [known issue](docs/STAKING.md#1-the-web-page-rejects-a-valid-unstake) with unstaking.

### Devnet test wallet

A devnet build of the site can create a test key in the browser's local storage. Never send real funds to it. The mainnet build has no
such key.

## The site

- **Content policy** (`web/vercel.json`): scripts and connections only from the site itself. No framing, plugins or form posts.
- **RPC relay** (`web-src/rpc.mjs`): only listed methods and the site's own origins, with size and rate limits. It checks that its
  upstream is the right network. It sees the addresses you query.
- **Devnet faucet** (`web-src/stake-faucet.mjs`): 10,000 test calm and 0.01 devnet SOL, once per wallet per day, with a cap of 30 a day.

## Dependencies

`package-lock.json` pins versions. On 2026-12-21 `npm audit` reported 9 advisories (3 high, 6 moderate), which trace to three
transitive packages:

| Package | Severity | Comes from |
|---|---|---|
| `bigint-buffer` | high | `@solana/spl-token`, used by Node scripts |
| `uuid` before 11.1.1 | moderate | `jayson`, through `@solana/web3.js` |
| `stream-json` up to 3.5.0 | moderate | `jayson`'s Node build |

They remain open, because fixing them needs breaking upgrades of the Solana packages.

## Known issues

| Issue | Affects | Status |
|---|---|---|
| The page rejects a valid unstake after signing | `/stake` page, devnet | Fix in progress, will be redeployed to devnet before any mainnet review |
| Reward rounding can leave the last unstake a few lamports short | calm-stake, devnet | Fix in progress, will be redeployed to devnet before any mainnet review |
| A very large reward accumulator can block a position | calm-stake, devnet | Open in this snapshot |
| `initialize` can be front-run | calm-stake | Open in this snapshot; matters at a mainnet deployment |
| Off-chain gates are not enforced by the chain | AMM fee rules | By design; the program cannot change |
| The timelock is short, about 8 minutes | AMM fee rules | Fixed for good in the mainnet pool |

Details of the staking issues: [docs/STAKING.md](docs/STAKING.md#known-issues).

## Not verified

- No external audit or outside code review.
- No independent rebuild of the program is known.
- The website's built files have not been reproduced from source by anyone outside the project.
- The local-validator tests were not rerun for this document.
- The differential tests sample inputs. They do not prove the Rust equals the Lean model.
