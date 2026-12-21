# Contributing

Bug reports, reproduced builds and small, focused pull requests are welcome.

**Security problems:** follow [SECURITY.md](SECURITY.md#report-a-vulnerability) instead of opening a detailed public issue.

## Set up

```sh
git clone -c core.autocrlf=false https://github.com/Tanner253/calmpool.git
cd calmpool
npm ci --ignore-scripts
```

You need Node 22 or later. Rust, Lean (through elan) and the Solana CLI are needed only for the parts that use them.

## Before a pull request

Run the checks for what you changed.

| You changed | Run |
|---|---|
| `core/` | `cargo test --release -p calm-core`, then the differential test in [docs/PROOFS.md](docs/PROOFS.md#how-the-code-is-tied-to-the-model) |
| `proofs/` | `cd proofs && lake build && lake env lean Calm/Axioms.lean` |
| `client/math.mjs` | `node loop/jscheck.mjs 20000` |
| Wallet code | `node tests/wallet-allowlist.mjs` |
| `stake/` | `bash stake/build.sh`, `bash stake/build.sh test`, `node tests/stake.mjs`, `node tests/stake-web.mjs` |
| Anything else in JavaScript | The matching file in `tests/` |

`npm test` does not fully pass in a public clone; see [tests/README.md](tests/README.md). Say in the pull request which checks you ran.

## Rules

- **The mainnet AMM program is immutable.** A change to `core/` or `program/` cannot reach it, and will make this source stop matching
  the chain. Raise it in an issue first.
- **Keep the three versions of the math in step:** `proofs/Calm/`, `core/src/` and `client/math.mjs`.
- **Never edit a published certificate** in `proofs/Certs/`. Its hash is on chain, so even a changed line ending breaks it.
- **Never commit a secret:** no keys, seeds, `.env` files or RPC addresses that contain a key.
- **Do not add `sorry` or new axioms** to the proofs.
- **Update the documentation** when behaviour changes. Keep claims checkable, and say when something is untested.

By contributing you agree that your work is released under the repository's [license](LICENSE).
