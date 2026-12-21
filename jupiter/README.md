# calm Jupiter adapter (private)

Implements `jupiter_amm_interface::Amm` for the calm pool (`Hos8GnjfJXuNnGP7Kxo4yj3XHxjEyWtVWJBijzpUx1hM`,
program `CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw`), at interface **0.7.0 from Jupiter's GitHub
`main`** (rev `70f56e0`), the version their `jupiter-amm-test-kit` targets. (crates.io's latest is
`1.0.0-beta.1`, a different trait shape the kit does not use.) It is not submitted anywhere, and
nothing deploys this folder: the site serves only `web/`. Publishing it, and any listing, is the
owner's call.

- **Quote:** runs `calm_core::swap`, the function the program itself runs, on the pool account at
  Jupiter's clock slot: the active rule, its signal decayed to that slot, the fee rounded up in the
  pool's favour. Exact-in only. A pending rule never prices a swap: it takes effect only through the
  program's separate `activate` instruction, after which the pool account carries it.
- **Accounts:** `[pool, mint A, mint B]` are refreshed. Reserves and the fee signal are in the pool
  account, so the vaults are not read. The mints are read for their token program (Token-2022 adds an
  eighth swap account) and checked against the program's own mint rule: a Token-2022 mint with any
  extension beyond metadata and group pointers is refused, so a transfer always delivers the amount
  sent.
- **Swap variant:** `Swap::Placeholder { data: Some([dir]) }` (1 = A to B), as the kit asks of
  an AMM Jupiter has not integrated yet. `encode_swap()` turns it into the program's data,
  `swap_data()`: `[1, amount_in, min_out, dir]`.

## Test

```
node jupiter/snapshot.mjs         # re-snapshot the mainnet fixtures (one getMultipleAccounts, one slot)
node jupiter/vectors.mjs          # writes tests/vectors.json (gitignored; deterministic, offline)
npm test -- --rust                # includes "Jupiter adapter" (on Windows it builds in the eidos WSL distro)
```

All offline from the committed fixtures. Result, 2026-12-20: every suite passes.

- `tests/parity.rs`: Jupiter's own harness (`assert_pool_parity`): build the adapter from the
  mainnet snapshot, quote, run the program's real swap instruction in LiteSVM, assert the user's
  output equals the quote exactly. 0.001 / 0.01 / 0.1 SOL in and 1,000 / 18,000 / 250,000 calm in;
  calm is the Token-2022 side, so every swap runs through both token programs. 6 of 6 exact.
- `tests/deltas.rs`: the same swaps sent with the quote as minimum out (one unit more must fail),
  then exact deltas on the user's source and destination, both vaults, and the pool account's
  reserves and fee signal against `calm_core::swap`. 6 of 6 exact.
- `tests/mainnet.rs`:
  - replays the pool's whole history from `init` (12 transactions): both real swaps quote exactly
    what the program logged. 4A4yUHGJ: 0.1 SOL in, 1,168,382.180931 out, fee_ppm 1100. 5cqFG75N:
    0.5 SOL in, 3,778,198.832167 out, fee_ppm 904. The replayed state equals the snapshot's pool.
  - checks the two rules against `proofs/Certs/Mainnet/Gen000{0,1}.lean`.
  - difftest: 200,000 random pool states, slots, amounts and directions, some with corrupted rules,
    through the adapter's account parsing against `calm_core::swap`: 154,871 quotes and 42,708
    rejections equal, 2,421 undecodable rules refused.
- `tests/vectors.rs`: 624 cases against `client/math.mjs` and `client/eidos.mjs` (the site's code,
  written apart from this crate), 3 rules; every quote, rejection and account list matches.
- Fixtures (`tests/fixtures/`): the pool, both vaults, both mints, the clock and two other sysvars,
  read at slot 483997253 (2026-12-20) by `snapshot.mjs`. The kit's own `REFRESH=1` needs DNS, which
  the WSL distro lacks, so the snapshot is taken from Windows in the kit's file format. `calm.so` is
  the deployed program (byte-identical to `launch/calm_program.so`, executable hash `eff64d27…`).
- `Cargo.lock` starts from the kit's own lockfile: LiteSVM 0.14 needs `solana-clock` and the
  sysvar crates below 3.2 (the kit's README says the same).

### Standalone SDK and form answers

- `node jupiter/package.mjs` writes `dist/calm-jupiter-sdk/` (gitignored): calm-core unchanged,
  the adapter, its tests and fixtures, a README, no LICENSE (the owner's choice). It refuses to
  finish if anything looks like a secret or matches `keys/private-denylist.txt`. Ready to `git init`
  and push to a private repo; nothing is pushed.
- `SUBMISSION.md`: the form answers, test results and security notes for the mainnet pool, without
  contact details.

## Eidos-era notes (the old pool; kept for reference)

The sections below describe the Eidos pool and program before the calm relaunch. Their addresses,
names and figures are not calm's.

## What each listing needs (researched 2026-12-18; nothing submitted)

| | Needs | Public / identity | Cost |
|---|---|---|---|
| Jupiter routing | Amm impl, parity tests, form (support.jup.ag AMM integrators), **security audit required**, traction, "team and backers" | SDK repo Jupiter can fork (public or shared); anonymous teams are judged as weaker | none stated |
| GeckoTerminal | Host adapter API endpoints to their spec, then the "Non-EVM Dex Addition" form | No repo or audit named | free (5 days to 3 months); Express from $10k |
| DEX Screener | Request on Discord; "significant" liquidity and volume | **Open-source and audited contracts** | none stated |
| DEX Screener Enhanced Token Info | Token profile only; does not add DEX support | — | $299 |
| Birdeye | Adds supported programs itself; no public request process found | — | — |

Once routed, Jupiter keeps a market only if a $500 round trip loses under 30%. At 0.19 SOL of depth
the pool fails that today.

## GeckoTerminal: what to paste (not submitted)

The adapter API is live and read-only: `site-src/gt.mjs`, built to `site/api/gt/`, tested by
`tests/gt-adapter.mjs` (`--live` replays mainnet). It follows GeckoTerminal's "Integration API
Standards" v0.1, which is also DEX Screener's adapter shape.

Form: https://about.geckoterminal.com/dex-chain-listing, option **Non-EVM Network / Dex Addition**.
Their guide lists no other fields, so these are the answers likely to be asked:

| Field | Answer |
|---|---|
| Network | Solana |
| DEX name | Eidos |
| Website | <CALM_SITE_ORIGIN> |
| Adapter API base URL | <CALM_SITE_ORIGIN>/api/gt |
| Endpoints | `/latest-block`, `/asset?id=`, `/pair?id=`, `/events?fromBlock=&toBlock=` (blocks = finalized Solana slots, both ends inclusive) |
| Program ID | Eidos5mwBX8xoyTt6swyHkVfzrrSKh73yCvWTeJ8j2ip |
| Pool (pair id) | Cz7wNViUrkj4oFfSGuRm9mEvgMRrQZ13vFRgVjgBHpTV |
| Assets | 4SEbZXjtYpsxCeMPnoswTH3iGezRjsNs4UHLh5Depump (EIDOS, asset0), So11111111111111111111111111111111111111112 (SOL, asset1) |
| Pool created | slot 483180352, tx dTGhYbNWs7wyeJ4yA1zcQu75QSSmbqpnYKDSRvoTBq7V45HpUqa5vGJvW68cTMpjnEEyK6dWUGjB1SeT8xfWscE |
| Fee | Dynamic, from the pool's on-chain genome; 0.30% at generation 0; changes only after a public 21,600-slot timelock |
| Rate limit | 240 requests per minute per IP; ask if their indexer needs more |
| Logo | brand/ (the owner picks) |
| Contact email / X | the owner's call: an anonymous address is fine; nothing here names a person |

Notes:
- `/events` serves finalized slots only and refuses a `toBlock` past `/latest-block`.
- Answers for past ranges are cached for an hour at the edge.
- The upstream is the public Solana RPC (publicnode). If it rate-limits the indexer, set
  `EIDOS_INDEX_RPC_URL` in Vercel (production) to another endpoint. The paid key is not used here.
- Express listing ($10k) is not needed. The free queue takes 5 working days to 3 months.

## GeckoTerminal: submitted 2026-12-18 18:25 PST

Owner-approved. DEX Addition, Non-EVM, Not a Fork, adapter base <CALM_SITE_ORIGIN>/api/gt, DEX key `eidos`, Express listing: No. Contact on the form: the owner's email and Telegram. Logo: /assets/img/eidos-logo-512.png (must stay live) and /assets/img/logo-512.webp. We said yes to a do-follow linkback to GeckoTerminal and followed @GeckoTerminal from @eidospf. Keep the GeckoTerminal response time off public channels (owner).
