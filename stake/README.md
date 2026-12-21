# stake

calm-stake: lock $calm for 7, 14 or 30 days and share SOL rewards. It is a separate Anchor 1.2.2 workspace, unrelated to the AMM program.

**Devnet preview only. Not audited. It has [known issues](../docs/STAKING.md#known-issues).** This source is ahead
of the devnet program; [the differences and both hashes](../docs/STAKING.md) are listed.

| Path | What it is |
|---|---|
| `programs/calm-stake/src/lib.rs` | The program |
| `programs/calm-stake/tests/stake.rs` | 13 LiteSVM tests |
| `build.sh` | Builds the program and prints its hash; `build.sh test` runs the tests |
| `DEVNET.md` | The devnet upgrade and test record |
| `deploy-devnet.sh` | Maintainer's devnet deploy script. It uses local paths and keys that are not in this repository |

## Build and test

On Linux or WSL with the Solana CLI, from the repository root:

```sh
bash stake/build.sh
bash stake/build.sh test
```

JavaScript side: `node tests/stake.mjs`, `node tests/stake-web.mjs`, `node tests/lock-preview.mjs`.

Design, math and the mainnet checklist: [docs/STAKING.md](../docs/STAKING.md).
