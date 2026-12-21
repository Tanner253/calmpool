# tests

JavaScript tests. Each file runs on its own with `node tests/<name>.mjs` from the repository root, after `npm ci --ignore-scripts`. The
Rust tests are in `core/`, `stake/` and `jupiter/`.

## Work in a public clone

Each of these passed on its own in a fresh clone on 2026-12-21:

`api-load`, `archive`, `arena-records`, `arena-remix`, `calm-mainnet-strip`, `cert-commit`, `console-loader`, `gt-adapter`, `gt-pump`, `gt-stats`, `holders`, `unlock-calendar`, `unlocks-core`, `stake-readiness`, `stake-run-terms`,
`lock-preview`, `position`, `pq`, `proof-trail`, `publish-switch`, `pumpswap`, `rpc-mainnet`, `rpc-relay`, `select`, `stake`,
`stake-web`, `trade-api`, `tree`, `tree-gates`, `wallet-allowlist`.

## Fail in a public clone

These need files that are left out of the repository (`web/data/`, `site/data/` or `launch/commitment.json`):

`calm-web`, `challenge`, `commitment`, `fee-lab`, `genesis`, `live-health`, `replay`.

All but `fee-lab` are part of `npm test`, as is a site build that fails for the same reason. **So `npm test` reports failures in a public
clone.** The CI workflow also expects a private repository secret.

## Need a local validator

Start `tools/local-validator.sh`, run `EIDOS_CLUSTER=local node loop/setup.mjs`, and set `EIDOS_CLUSTER=local` for the test. Each file's
header says what else it needs. These were not rerun for this document.

| Test | Covers |
|---|---|
| `program-adversarial` | Attacks on the AMM program's account checks |
| `program-pq`, `wots-chain-local` | One-time signatures on proposals |
| `token2022-local`, `wsol-local` | Token-2022 and SOL pools, and the site's wallet code |
| `crash-recovery` | The loop, killed and restarted at each step |
| `multipool-local`, `multipool-api-local` | More than one pool |
| `launch-local`, `loader-upgrade-local` | Launch and upgrade steps |

## Others

- `lp-devnet` uses devnet.
- `calm-overflow` needs Chrome. It timed out in our check, so it has no result.
- `bred`, `lab-board` and `proof-strip` cover features of the earlier Eidos site. They were not run for this document.
- `fixtures/` holds recorded public data.

`npm test -- --rust` adds the Rust and differential tests, and `npm test -- --validator` adds three of the local-validator tests.
