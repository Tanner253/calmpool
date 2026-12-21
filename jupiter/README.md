# calm Jupiter adapter

Implements `jupiter_amm_interface::Amm` for the calm pool (`Hos8GnjfJXuNnGP7Kxo4yj3XHxjEyWtVWJBijzpUx1hM`,
program `CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw`), at interface **0.7.0 from Jupiter's GitHub
`main`** (rev `70f56e0`), the version their `jupiter-amm-test-kit` targets. (crates.io's latest is
`1.0.0-beta.1`, a different trait shape the kit does not use.) **It has not been submitted to Jupiter**, and
the site does not use this folder. It has not been audited.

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

The Rust tests run offline from the committed fixtures. Recorded result, 2026-12-20: every suite passed. They were not rerun for the
public release. `npm test` itself does not fully pass in a public clone; to run only these, use
`node jupiter/vectors.mjs`, then `cargo test --release` in `jupiter/` on Linux or WSL.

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
  the deployed program (executable hash `eff64d27…`).
- `Cargo.lock` starts from the kit's own lockfile: LiteSVM 0.14 needs `solana-clock` and the
  sysvar crates below 3.2 (the kit's README says the same).

## Related files

- `package.mjs` writes a standalone copy of the adapter to `dist/calm-jupiter-sdk/`, which is git-ignored, and scans
  it for anything that looks like a secret.
- `SUBMISSION.md` is a draft of the answers for Jupiter's integration form. It has not been sent.
