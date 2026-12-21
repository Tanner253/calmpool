# client

JavaScript used by the website, the loop and the tests. It builds instructions, decodes accounts and quotes trades. It holds no keys.

| File | What it does |
|---|---|
| `eidos.mjs` | Instruction builders and addresses for the AMM program. The name is from the earlier project |
| `math.mjs` | Fee rule decoding, fees and swap quotes, matching `core/` |
| `state.mjs` | Decodes the pool account. No dependencies |
| `stake.mjs` | Addresses, decoding, math and instructions for calm-stake |
| `v1.mjs` | The first fee rule of each network |
| `pumpcurve.mjs`, `pumpmath.mjs` | pump.fun bonding curve, for routing |
| `pumpswap.mjs`, `pumpswapmath.mjs` | PumpSwap, for routing |

## Test

```sh
node tests/stake.mjs
node tests/pumpswap.mjs
mkdir -p site/data && node loop/jscheck.mjs 20000   # math.mjs against Lean; build proofs/ first
```
