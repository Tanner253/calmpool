# web-src

Source of https://www.calmpool.fun and its API. It is built into `web/`. Some modules, including the wallet allowlist, are in `site-src/`.

| Area | Main files |
|---|---|
| Trading and liquidity | `trade.mjs`, `trade-page.mjs`, `wallet-entry.mjs`, `live.mjs`, `market.mjs` |
| Checks shown on `/proof` | `proof.mjs`, `proof-tiles.mjs`, `proof-trail.mjs` |
| Unlock Tracker (read-only lock countdowns and calendar export) | `unlocks.mjs`, `unlocks-core.mjs`, `unlock-calendar.mjs` |
| Holder Desk (read-only balance check and lock planner) | `holders.mjs`, `holder-core.mjs` |
| Arena and bounty | `arena.mjs`, `arena-remix.mjs`, `arena-wallet.mjs`, `challenge-core.mjs`, `challenge-api.mjs`, `bounty-core.mjs` |
| Staking preview (devnet) | `stake.mjs`, `stake-tx.mjs`, `stake-api.mjs`, `stake-faucet.mjs` |
| Fee-rule history | `versions.mjs`, `tree-api.mjs`, `tree-store.mjs` |
| Market API | `gt-api.mjs` |
| RPC relays and settings | `rpc.mjs`, `rpc-mainnet.mjs`, `config.mjs` |
| Visuals | `gl-sea.mjs`, `gl-water.mjs`, `water.mjs`, `tank.mjs` and others |

## API

| Route | Source |
|---|---|
| `/api/config` | `config.mjs` |
| `/api/rpc`, `/api/rpc-devnet` | `rpc.mjs` |
| `/api/rpc-mainnet` | `rpc-mainnet.mjs` |
| `/api/gt/challenge`, its board, and `/api/gt/bounty` | `challenge-api.mjs` |
| `/api/gt/tree` | `tree-api.mjs` |
| Other `/api/gt/*` | `gt-api.mjs` |
| `/api/stake/summary`, `/api/stake/faucet` | `stake-api.mjs`, `stake-faucet.mjs` |

## Run and test

```sh
node tools/calm-serve.mjs 4173      # serves the committed build in web/
node tests/wallet-allowlist.mjs
node tests/stake-web.mjs
node tests/rpc-relay.mjs
```

`node tools/calm-web-build.mjs` rebuilds the site, but it needs deployment data that is not in this repository.

What the site asks a wallet to sign: [SECURITY.md](../SECURITY.md#what-the-site-asks-your-wallet-to-sign).
