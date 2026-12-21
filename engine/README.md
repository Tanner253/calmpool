# engine

Market data, a replay simulator and the search for better fee rules. Nothing here signs or sends a transaction.

| Path | What it does |
|---|---|
| `fetch.mjs` | Downloads candles, trades and pool fees from public APIs |
| `archive.mjs` | Keeps past market data for longer training |
| `market.mjs` | Turns that data into the simulator's input |
| `pools.json` | The three replay pools |
| `genome.mjs` | Random rules, mutation, crossover and repair |
| `evolve.mjs` | The search, and the optional Claude proposer |
| `select.mjs` | Optional selection on an inner validation slice |
| `sim/` | `calm-sim`, the simulator, in Rust on top of `core/` |
| `sim-wasm/` | The same simulator for the browser and the arena API |

A score is **bps per day**: the LP position against simply holding, as a share of the deposit. It comes from a simulation with assumed
trade flow. It is not a forecast.

The Claude proposer is used only if credentials are set. Without them the search runs on mutation and crossover alone.

## Test

```sh
node tests/select.mjs
node tests/archive.mjs
```

How the search feeds the gates: [docs/AI-LOOP.md](../docs/AI-LOOP.md).
