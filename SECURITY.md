# Security

Eidos runs on Solana **devnet** only. Its tokens are test tokens with no value. This file says what
your wallet is asked to sign, what each key can and cannot do, how the program checks accounts,
what the site loads, and what has and has not been verified.

## What your wallet signs

The site asks a wallet for exactly three things:

| Request | When |
|---|---|
| `standard:connect` | Only when you click that wallet's button. Never on page load, never silently. |
| `standard:disconnect` | When you click Disconnect. |
| `solana:signTransaction`, chain `solana:devnet` (on a mainnet build, `solana:mainnet`) | One swap, deposit or withdrawal at a time, after you confirm a preview on the page. |

It never asks for `signAllTransactions`, `signMessage`, `signIn` or `signAndSendTransaction`. It never
builds a transfer, an approval or delegation, an authority change or an account close.
`tests/site-bundle.mjs` fails the build if any of those names appear in the wallet code.

Before the wallet sees a swap, `site-src/allowlist.mjs` checks the transaction. It checks it again
on what the wallet returns, before anything is sent. It accepts only these instructions:

- **ComputeBudget**: a compute-unit limit (at most 200,000), a priority fee (at most 50,000
  micro-lamports per unit) and a loaded-account-data limit.
- **Associated Token Account "create idempotent"**: only for your own account of test A or test B,
  paid by you (or of the pool's share token, for a deposit).
- **Exactly one Eidos swap, deposit or withdrawal**:
  - the program `Eidos5mwBX8xoyTt6swyHkVfzrrSKh73yCvWTeJ8j2ip`;
  - the pool of the two test mints, which are baked into the bundle at build time;
  - that pool's two vaults;
  - its share mint (deposits and withdrawals only);
  - your own token accounts for the two mints and the share token;
  - the SPL Token program, and the Token-2022 program last when the deployment record (baked in at
    build time) says a side is a Token-2022 mint. Your account for that side must then be the
    Token-2022 associated account, and the loaded-data limit may go up to 4 MiB, because the
    Token-2022 program alone is 1.38 MB on mainnet.

The fee payer must be you. Anything else is refused, including address lookup tables, a second swap,
or anything that pays out to another account.

**When one side of the pool is SOL** (the mainnet pool), three more instructions are allowed. They
wrap and unwrap your own SOL inside the same transaction, and nothing else is added:

- one System transfer from you to your own wrapped-SOL account, before the Eidos instruction. Its
  amount must equal exactly the swap's input, or the deposit's SOL maximum;
- SyncNative on that account, after the transfer;
- CloseAccount of that account back to you, after the Eidos instruction.

`tests/wallet-allowlist.mjs` has 51 cases. `tests/wsol-local.mjs` runs a buy, a sell, a deposit and
a withdrawal through the mainnet build of the wallet code against a coin/SOL pool on a local
validator. After each one the wrapped-SOL account must be closed again, and SOL may move only as
quoted.

The preview reads: "Swap X test A for at least Y test B on Solana devnet. Nothing else. No SOL leaves
your wallet except the network fee." If your test-B account does not exist yet, it adds the
refundable deposit of about 0.002 SOL. The swap is simulated against devnet before the preview. We
send it ourselves through the devnet RPC, with preflight on.

**Mainnet guard, and its limit.** Every request names the chain `solana:devnet`, and the swap is
simulated on devnet before the wallet is asked. Wallet Standard gives a page no reliable way to read
which network a wallet extension is set to. So the page tells you to switch to devnet; it cannot
check.

**The devnet burner** is a key kept in this browser's localStorage. It holds nothing of value. The
same key would work on mainnet, so never send it real funds. It signs only after the same preview.
"Forget the burner" deletes it. The CSP and `frame-ancestors 'none'` stop another site from framing
the page to drive the burner.

## The program

| Who | Can | Cannot |
|---|---|---|
| Anyone | swap; add or remove liquidity with their own tokens and LP shares | touch other users' tokens, change the genome, open a pool |
| Genome authority (the loop's key) | propose a genome with a certificate hash; activate it after the timelock; cancel a pending one | move pool funds; set a fee outside the proven bounds; skip the timelock; open a pool |
| Upgrade authority (a separate key) | replace the program; open a pool | nothing is beyond it: an upgrade replaces the code the proofs are about |

**A stolen genome-authority key can only set a fee inside the proven bounds, and only after the
timelock.** The bounds are 0.01% to 10%. The program refuses any genome that fails to decode inside
that envelope (`core/src/genome.rs`; `decode_valid`, `valid_bounds` and `fee_bounds` in
`proofs/Eidos/Basic.lean` and `Fee.lean`). The pending proposal is
public for the whole timelock: 750 slots, about 5 minutes, on devnet. For any pool holding real
funds, use at least a day (216,000 slots); see `launch/MAINNET.md`. The key cannot move funds,
because no instruction lets the authority transfer from the vaults. Vault transfers happen only in a
swap, which returns tokens by the proven curve, or in remove_liquidity, which burns the caller's
shares.

**The upgrade authority is the real power.** On devnet it is a key kept outside the repo and the
loop's folders. The loop never loads it, and it is used only to deploy or upgrade the program and to
open a pool. On mainnet it should be the operator's own wallet, or nobody: `--final` makes the program
immutable. It must never be the loop's key.

**Account checks, per instruction** (`program/src/lib.rs`):

- **Every instruction**: the token program and system program must be the real ones (fixed IDs).
  A pool with a Token-2022 side also takes the Token-2022 program as its last account, again at a
  fixed ID. For each side, the program used is the owner of that side's vault. The vault's address
  is checked against the pool first, and a token account's owner never changes, so the caller
  cannot choose the program.
- **Pool**: it must be owned by the program and writable, and its data must decode.
- **Vaults and LP mint**: they must equal the addresses stored in the pool at creation. Those are
  PDAs of the pool, checked at InitPool.
- **InitPool**:
  - the creator signs, and must equal the upgrade authority recorded in the program's ProgramData
    account (address derived, and the owner must be the upgradeable loader);
  - the mints must be distinct, each either an SPL Token mint or a Token-2022 mint whose extensions
    are all informational: metadata pointer, metadata, group pointer, group, member pointer, member.
    That is what pump.fun coins carry. Every other extension is refused, because it could take or
    block the pool's tokens or change what a transfer delivers: transfer fee, transfer hook,
    permanent delegate, pausable, default frozen state, non-transferable, confidential, interest,
    scaled amounts, close authority. With none of those present, plain Transfer behaves on Token-2022
    as it does on SPL Token. The pool-share mint is always SPL Token.
  - the pool, vault and LP addresses must be the PDAs of the mints.
  - A stranger who pre-funds those addresses cannot block creation: the program tops up, allocates
    and assigns them instead.
- **Swap and liquidity**: the user's signature is enforced by the SPL Token program on every
  transfer or burn the user funds. The pool signs vault transfers with its PDA seeds.
- **Governance**: the signer must equal the authority stored in the pool (`core/src/gov.rs`;
  `genome_change_authorized` and `reachable_inv` in `proofs/Eidos/Gov.lean`).

**CPI and reentrancy.** The program calls only SPL Token or Token-2022 (initialize, transfer, mint_to, burn) and
the System program (create, transfer, allocate, assign), at fixed IDs. It never calls a program
named by the caller. Solana does not allow re-entry into a program through another program, except
direct self-recursion, which Eidos never does. So there is no callback path into a half-updated
pool. Pool state is written once, after the token transfers in the same instruction. A failed
transfer aborts the whole transaction.

**Arithmetic.** u128 intermediates, rounding toward the pool, `overflow-checks = true` in release.
The Lean proofs cover fee bounds, `k` never falling, LP value per share never falling, and the
governance rules. `difftest/` compares the Rust with the Lean on millions of inputs, and
`loop/jscheck.mjs` does the same for the browser's copy.

**Adversarial tests.** `tests/program-adversarial.mjs` has 34 cases on a local validator:
- wrong owners, wrong mints, swapped and duplicated vaults, a fake token program;
- a read-only pool;
- a missing signer, spending another user's account;
- u64::MAX amounts, short and unknown instruction data;
- re-initialisation and squatted PDAs;
- governance by strangers or by the upgrade key.

`tests/token2022-local.mjs` has 20 cases for a pump.fun-style Token-2022 coin paired with SOL:
- seven kinds of refused mint;
- the Token-2022 program account left out, or swapped for another program;
- an existing SPL Token pool, with and without the extra account;
- the site's own wallet code buying, selling, depositing and withdrawing.

`loop/smoke.mjs` has 25 end-to-end cases. Every on-chain swap must equal the model exactly.

## Keys (devnet)

| Key | Where | Holds | Used for |
|---|---|---|---|
| Program address | `keys/program.json` | nothing | the vanity program ID, at deploy only |
| Upgrade authority | outside the repo (`EIDOS_UPGRADE_KEY`) | ~0.2 devnet SOL | deploy/upgrade, open a pool |
| Genome authority | `keys/authority.json` | ~0.06 devnet SOL, fees only | propose / activate, hourly |
| Treasury | `keys/treasury.json` | the devnet SOL float | refills the authority, the faucet and the mirror |
| Faucet | `keys/faucet.json`, and `FAUCET_KEY` on the host | ~0.25 devnet SOL | mint authority of the two test tokens; the faucet function |
| Mirror | `keys/mirror.json` | test tokens, a little SOL | the price-mirror bot's trades |

`keys/` and the upgrade key's folder are readable only by the operator's own OS account. None is ever
printed, logged or committed. `.gitignore` covers them, and `tools/source-archive.mjs` refuses to
publish anything that looks like a key.

## The faucet (`site-src/faucet.mjs`)

It mints only the two test tokens, to the caller's own accounts, and drips 0.002 devnet SOL to a
wallet that has none. Its limits:
- **What it serves**: the mints and the faucet address are baked in at build time, never read from
  the request. Amounts are capped. It answers only when the RPC's genesis hash is devnet's.
- **Who can call it**: JSON-only POSTs, and the Origin must be this site, so other sites cannot make
  their visitors call it.
- **How often**:
  - a global cap of 100 faucet transactions per 24 hours, counted on chain from the faucet's own
    signatures (concurrent requests can overshoot it by a few);
  - one claim per wallet per 24 hours, also read from chain, so it holds across instances, and no
    tokens for a wallet that still holds them;
  - a best-effort limit of 3 requests per 10 minutes per IP (in memory, per instance, with stale
    entries evicted).
- **What draining it costs us**: someone with many wallets can use up the daily cap. The loop's
  refills have a hard budget of 0.15 devnet SOL a day for the faucet and 0.1 for the authority
  (`data/refills.devnet.json`), and refills pause once it is reached, so the treasury cannot be
  drained through the faucet.
- **Errors**: generic. The key is parsed in its own `try` and never logged.

## The site

- **Headers** (`site/vercel.json`):
  - `Content-Security-Policy`:
    - `default-src 'self'; script-src 'self'`, with no inline scripts and no eval;
    - `connect-src` limited to this site and the devnet RPC;
    - `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`.
  - `X-Frame-Options: DENY`, HSTS, `Referrer-Policy: no-referrer`, a restrictive
    `Permissions-Policy`.
- **No third parties.** No analytics, trackers, CDNs, remote fonts or outside scripts. Fonts are
  self-hosted. Links to Solana Explorer are plain links.
- **Production builds** contain no local addresses. The browser talks only to
  `https://api.devnet.solana.com`; `tests/site-bundle.mjs` checks this.
- **Page data** (lineage, deployment) is first-party JSON and escaped before it reaches
  `innerHTML`.

**Packages inside the browser bundles** (from esbuild's metafile; `site/data/bundle-packages.json` on
every build):

| Package | Version |
|---|---|
| @noble/curves | 1.9.7 |
| @noble/hashes | 1.8.0 |
| @solana/buffer-layout | 4.0.1 |
| @solana/codecs-core | 2.3.0 |
| @solana/codecs-numbers | 2.3.0 |
| @solana/errors | 2.3.0 |
| @solana/web3.js | 1.98.4 (later than the compromised 1.95.6 and 1.95.7) |
| base-x | 3.0.11 |
| base64-js | 1.5.1 |
| bn.js | 5.2.5 |
| borsh | 0.7.0 |
| bs58 | 4.0.1 |
| buffer | 6.0.3 |
| eventemitter3 | 5.0.4 |
| ieee754 | 1.2.1 |
| jayson | 4.3.0 |
| rpc-websockets | 9.3.9 |
| safe-buffer | 5.2.1 |
| superstruct | 2.0.2 |
| text-encoding-utf-8 | 1.0.2 |
| uuid | 8.3.2 |

The bundles contain no Anthropic SDK, no engine or loop code, and no `@solana/spl-token`.

**Supply chain.** `package.json` pins exact versions, and `package-lock.json` is committed. Build with
`npm ci`. `npm audit` (2026-12-18) reports 9 transitive advisories, none of them in Eidos code:
- **bigint-buffer 1.1.5** (high, `toBigIntLE` overflow; no fixed release): Node only, through `@solana/spl-token` in the
  loop. It is not in the browser bundles, and it parses only our own accounts.
- **uuid < 11.1.1** (moderate): the bounds check is missing only when a caller passes `buf` to
  v3/v5/v6. `jayson` uses `v4()` without it.
- **stream-json** (moderate, DoS and prototype pollution in its filters, JSONC and Assembler): the
  Node build of `jayson` depends on it. The browser bundle uses jayson's browser client, which does
  not include it.

The fixes need breaking major upgrades of `@solana/web3.js`/`spl-token`. They are deferred and
tracked here.

## Reproducibility

- **The program.** `tools/build-program.sh` is the deploy build:
  - toolchain: solana-cli 4.4.2 (Agave), cargo-build-sbf 4.5.0, platform-tools v1.57;
  - the committed `Cargo.lock`, size-optimised.
  - It prints the executable hash the way `solana-verify get-executable-hash` computes it.
  - `tools/program-hash.mjs` computes the same hash from the on-chain ProgramData, and the verify
    page computes it in your browser.
  - The build from the published source archive, in a fresh directory with a fresh target dir,
    reproduced the on-chain hash. See "Verify it yourself" for the exact numbers.
  - Not done: a container-pinned build (`solana-verify build`, which needs Docker), and a rebuild
    on a second machine.
- **The proofs**: `lake build` with the pinned `lean-toolchain` (Lean 4.37.1, no Mathlib). Every
  generation's certificate is published. `tools/verify-certs.mjs` checks each one's SHA-256 against
  the hash recorded on chain, and with `--lake` re-checks it in Lean.
- **Not reproducible-checked**: the Vercel function bundle and the site bundles. They are built by
  `tools/site-build.mjs` from the same source.

## Not verified

- **Real wallet extensions.** Phantom, Solflare and Backpack were not driven in a real browser
  profile. The Wallet Standard flow was tested with a mock wallet, both honest and one that tampers
  with the transaction.
- **Safari.** Not tested on real hardware. The build targets Safari 15 and later.
- **Lean and Rust equality.** Nothing proves the Rust equals the Lean for all inputs. The
  differential tests are strong evidence on what they sample.
