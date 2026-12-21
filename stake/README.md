# stake

calm-stake: lock $calm for 7, 30 or 90 days and share SOL rewards. It is a separate Anchor 1.2.2 workspace, unrelated to the AMM program.

**Devnet preview only. Not audited. It has [known issues](../docs/STAKING.md#known-issues).** The program on devnet has been upgraded
since this source was published, so the two do not match.

| Path | What it is |
|---|---|
| `programs/calm-stake/src/lib.rs` | The program |
| `programs/calm-stake/tests/stake.rs` | 5 LiteSVM tests |
| `build.sh` | Builds the program and prints its hash; `build.sh test` runs the tests |
| `deploy-devnet.sh` | Maintainer's devnet deploy script. It uses local paths and keys that are not in this repository |

## Build and test

On Linux or WSL with the Solana CLI, from the repository root:

```sh
bash stake/build.sh
bash stake/build.sh test
```

JavaScript side: `node tests/stake.mjs`, `node tests/stake-web.mjs`, `node tests/lock-preview.mjs`.

Design, math and the mainnet checklist: [docs/STAKING.md](../docs/STAKING.md).
