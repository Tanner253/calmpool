# program

The calm AMM as a native Solana program (`calm-program`, without Anchor). It checks accounts, moves tokens and calls
[`core/`](../core/README.md) for the arithmetic.

**On mainnet at `CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw`, immutable, not externally audited.** A change here cannot reach mainnet.

| File | What it holds |
|---|---|
| `src/lib.rs` | Instruction handlers, account checks, token transfers, errors |
| `src/state.rs` | The pool account layout |

The error type is named `EidosError`, after the earlier project.

## Build

On Linux or WSL, with solana-cli 4.4.2, from the repository root:

```sh
bash tools/build-program.sh
```

It prints the executable hash. For the deployed program that is
`eff64d2773c579a4b59d214d3af513c83555ca9da267b079e5efdf279dc8391f`.

## Test

These need a local validator (`tools/local-validator.sh`) and a pool on it (`EIDOS_CLUSTER=local node loop/setup.mjs`):

| Test | Covers |
|---|---|
| `tests/program-adversarial.mjs` | Wrong, swapped and missing accounts, overflow amounts, strangers |
| `tests/program-pq.mjs` | One-time key setup and signed proposals |
| `tests/token2022-local.mjs` | Token-2022 coins, including refused mints |

Set `EIDOS_CLUSTER=local` for each. The setup scripts create throwaway keys, so never point them at real ones.

Reference: [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md).
