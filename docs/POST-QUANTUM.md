# Post-quantum signatures

A large enough quantum computer could forge the Ed25519 signatures Solana uses today. calm adds hash-based and lattice-based
signatures in a few places. **This does not make wallets, swaps or the whole system quantum-safe.**

## What each scheme signs

| Scheme | Signs | Checked by | Where |
|---|---|---|---|
| WOTS+ (hash-based, one-time) | Every fee-rule proposal | The AMM program, on chain | `core/src/wots.rs`, `loop/lib/wots.mjs` |
| ML-DSA-65 (FIPS 204) and SLH-DSA-SHA2-128s (FIPS 205) | The loop's records: proposals, live rules, rejections | Anyone holding a record, off chain | `site-src/pq.mjs`, `loop/lib/pq-sign.mjs` |
| ML-DSA-44 (FIPS 204) | Whole transactions, in one test | The Edgenet test cluster | `edgenet/` |
| Ed25519 | All mainnet transactions, from users and from the loop | Solana mainnet | |

## WOTS+ on proposals

ProposeGenome succeeds only with two things: the authority's normal Ed25519 signature, and a valid WOTS+ signature from the
pool's current one-time key.

**Parameters** (`core/src/wots.rs`): SHA-256, 32-byte hashes, `w = 16`, 67 chains, 2,176-byte signature. This is calm's own
construction in the WOTS+ style, with the domain tags `CALM-WOTS-F`, `CALM-WOTS-PK` and `CALM-WOTS-MSG`. It is not an
implementation of a published standard, and it has not been externally reviewed.

**Signed message** (`proposal_message`):

| Part | Bytes |
|---|---|
| `calm-pq-gov-v01` | 15 |
| Program ID | 32 |
| Pool address | 32 |
| Generation number | 4 |
| Fee rule | 80 |
| Certificate hash | 32 |
| Hash of the next one-time key | 32 |

So a signature is good for one rule, on one pool, at one generation. It also commits the next key.

**On chain:**

1. PqInit stores the first key's hash. It can run once per pool.
2. PqWrite stages the signature, in parts if needed.
3. ProposeGenome checks the signature against the stored key hash, stores the next key's hash and adds one to the count of used
   keys.

A wrong or reused signature fails with error 6010. On 2026-12-21 the mainnet pool had used 3 keys, matching its three rule
changes (versions 2, 3 and 4).

### What it protects against, and what it does not

| Attacker has | Effect on the fee rule |
|---|---|
| Only the Ed25519 authority key | Cannot propose. **Can** cancel a pending rule, or activate it once its timelock is over |
| Only the WOTS+ secret | None. The authority must also sign |
| Both | Can change it, within the fee limits and after the timelock |

Someone able to forge Ed25519 could also take tokens straight from ordinary wallets, including those holding pool shares. WOTS+
protects the proposal path and nothing else.

## Preventing one-time key reuse

Signing two different messages with one WOTS+ key can let someone forge a third. `loop/lib/wots-chain.mjs` guards against that:

- Every key is derived from one master secret and a counter, and the counter is read from the chain.
- Each message is written to a local "used" file **before** it is signed.
- A retry signs the same message again. A different message for a used key is refused.
- If a key signed a proposal that never landed, the loop lands that exact proposal and cancels it. That spends the key.
- If that is no longer possible, the loop stops so a person can decide.

This depends on the local file. **Moving the master secret to another machine without its "used" file loses the protection for a
key that has signed but not landed.**

On chain, a key cannot be used twice, because the program has already moved to the next one.

## Signatures on the loop's records

`signStatement` in `site-src/pq.mjs` signs a short JSON statement that names the cluster, program, pool, generation, rule and, where
there is one, the certificate hash. It signs with both ML-DSA-65 and SLH-DSA, under the context string `eidos-pq-v1`, a name kept
from the earlier project.

- They are **not** checked on chain and **not** a gate. If signing fails, the loop goes on.
- The public keys are in `pq/keys.mainnet.json`.
- The signed records are not in this repository, and no public address for them is documented. For now an outside reader can check
  the code and the keys, but not the records.

`node tests/pq.mjs` checks that valid signatures pass, and that a changed statement, context or key fails.

## Key locations

Paths only. None of these files is in the repository.

| File | Default location | Override |
|---|---|---|
| WOTS+ master secret | `~/.calm-cold/wots.<cluster>.json` | `CALM_WOTS_KEY` |
| WOTS+ used messages (not secret, but needed for safety) | `~/.calm-cold/wots.<cluster>.used.json` | follows the master |
| ML-DSA and SLH-DSA seeds | `~/.calm-cold/pq.<cluster>.json` | `CALM_PQ_KEY` |
| Ed25519 authority key | `keys/authority.mainnet.json`, git-ignored | none |

The loop needs the authority key and the WOTS+ master together, so both are readable on the machine that runs it. **Someone who
controls that machine has both.**

If the WOTS+ master is lost, the pool keeps trading under its current rule and no new rule can ever be proposed. There is no
recovery instruction.

## Tools and tests

| Command | What it does |
|---|---|
| `node tools/wots-difftest.mjs 40 --lean proofs/.lake/build/bin/calmref` | JavaScript signer against the Lean checker |
| `node tests/pq.mjs` | Record signatures, offline |
| `node tests/program-pq.mjs` | On-chain checks, on a local validator with `EIDOS_CLUSTER=local` |
| `node tools/wots-key.mjs --status` | Operator: compares the local key chain with the pool |

## The Edgenet run

Edgenet is a Solana Foundation test cluster that accepts ML-DSA-44 transaction signatures. The same program binary ran there with
transactions signed only by ML-DSA-44: swaps, a deposit, a WOTS+ proposal and its activation.

It shows the program working with post-quantum transaction signatures **on a test cluster**. Mainnet transactions still use
Ed25519. See [edgenet/README.md](../edgenet/README.md).
