// One command for the checks.
//   npm test                 fast: wallet allowlist, loader encodings, swap math, the calm site (builds it first)
//   npm test -- --rust       + core crate tests and a differential-test sample (Rust core vs Lean, ~50k cases)
//   npm test -- --full       + the full 4.3M-case differential run and the JS interpreter check
//   npm test -- --serial     one step at a time with live output (the independent checks run side by side by default)
//   npm test -- --validator  + adversarial, crash-recovery, SOL and Token-2022 tests on a running local validator
//                              (tools/local-validator.sh, then EIDOS_CLUSTER=local node loop/setup.mjs)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SEEDS } from '../client/v1.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const has = (f) => process.argv.includes(f);
const lean = join(ROOT, 'proofs', '.lake', 'build', 'bin', process.platform === 'win32' ? 'calmref.exe' : 'calmref');
const steps = [
  ['wallet allowlist', 'node', ['tests/wallet-allowlist.mjs']],
  ['launch-console loader', 'node', ['tests/console-loader.mjs']],
  ['launch commitment', 'node', ['tests/commitment.mjs']],
  ['mainnet RPC relay', 'node', ['tests/rpc-relay.mjs']],
  ['APIs under load: shared reads, edge cache, stale answers on 429', 'node', ['tests/api-load.mjs']],
  ['live page data: cached pool read, relay fallback, stale marking', 'node', ['tests/live-health.mjs']],
  ['pre-launch mainnet read', 'node', ['tests/rpc-mainnet.mjs']],
  ['mainnet strip (before launch)', 'node', ['tests/calm-mainnet-strip.mjs']],
  ['publishing across a site switch', 'node', ['tests/publish-switch.mjs']],
  ['market API stats: pool age, 7-day sums, shares', 'node', ['tests/gt-stats.mjs']],
  ['market API pump.fun price series (real mainnet trades)', 'node', ['tests/gt-pump.mjs']],
  ['best fill and price gap: exact PumpSwap quotes (real mainnet trades), sizes', 'node', ['tests/best-fill.mjs']],
  ['swap card: the order it hands over, the comparison beside it, the price gap fill-in', 'node', ['tests/swap-card.mjs']],
  ['shadow fee: calm\'s rule over real PumpSwap trades', 'node', ['tests/shadow.mjs']],
  ['fee replay: which trades count (brute force, real coins), gaps, warm-up', 'node', ['tests/coin-replay.mjs']],
  ['fee replay API: every refusal, budgets, caches, hostile input', 'node', ['tests/coin-tape.mjs']],
  ['fee replay page: what a paste is, the words, the card, the markup', 'node', ['tests/coin-page.mjs']],
  ['sandwich check: PumpSwap trade by trade, the best attack by brute force, the scan, the words, the page', 'node', ['tests/sandwich.mjs']],
  ['bag check: every real sell to the lamport, sums that add up, bags of every size, the words, the page', 'node', ['tests/bag.mjs']],
  ['the server\'s canvas: shapes, letters against Chrome\'s, the png it writes', 'node', ['tests/raster.mjs']],
  ['fee replay previews: a coin\'s card, its page, where they read', 'node', ['tests/replay-card.mjs']],
  ['tree API proof trail per shipped version (real mainnet history)', 'node', ['tests/proof-trail.mjs']],
  ['tree API gate record per cycle (the mainnet tree store)', 'node', ['tests/tree-gates.mjs']],
  ['beat the AI: challenge API (loop parity, hostile input, board)', 'node', ['tests/challenge.mjs']],
  ['calm-stake: client layouts and /api/stake/summary', 'node', ['tests/stake.mjs']],
  ['calm-stake: checked wallet transactions', 'node', ['tests/stake-web.mjs']],
  ['calm-stake: exact amounts and network state', 'node', ['tests/stake-values.mjs']],
  ['calm-stake: rehearsal and lock generations', 'node', ['tests/stake-run-terms.mjs']],
  ['calm-stake: launch readiness evidence', 'node', ['tests/stake-readiness.mjs']],
  ['holder desk: balances, arena minimum and simulated splits', 'node', ['tests/holders.mjs']],
  ['unlock tracker: network clock and wallet lookups', 'node', ['tests/unlocks-core.mjs']],
  ['unlock tracker: private calendar export', 'node', ['tests/unlock-calendar.mjs']],
  ['amounts as typed: decimal commas, thousands, what is refused', 'node', ['tests/amount.mjs']],
  ['quantum check: size model, pasted input and lookups', 'node', ['tests/quantum.mjs']],
  ['beat the AI: local history and claim recovery', 'node', ['tests/arena-records.mjs']],
  ['beat the AI: remix links and editor undo', 'node', ['tests/arena-remix.mjs']],
  ['beat the AI: dated rounds, plain results and wallet links', 'node', ['tests/arena-words.mjs']],
  ['live data light: age, feeds and its words', 'node', ['tests/health.mjs']],
  ['fee formatter: the shipped versions', 'node', ['tests/fee-format.mjs']],
  ['versions chart: each search against the live rule', 'node', ['tests/score-pairs.mjs']],
  ['panels: failed checks, focus and lost graphics', 'node', ['tests/panels.mjs']],
  ['staking preview: lock weights and reward rounding', 'node', ['tests/lock-preview.mjs']],
  ['loop generation 0 seed rule from the chain', 'node', ['tests/genesis.mjs']],
  ['certificate commits verified on chain', 'node', ['tests/cert-commit.mjs']],
  ['demo replay: real trades through the launch rule', 'node', ['tests/replay.mjs']],
  ['GeckoTerminal adapter API', 'node', ['tests/gt-adapter.mjs']],
  ['family tree (store and API)', 'node', ['tests/tree.mjs']],
  ['public trade API router', 'node', ['tests/trade-api.mjs']],
  ['post-quantum signatures', 'node', ['tests/pq.mjs']],
  ['selection: inner validation slice', 'node', ['tests/select.mjs']],
  ['market archive', 'node', ['tests/archive.mjs']],
  ['your position: fees and price effect', 'node', ['tests/position.mjs']],
  ['After graduation: PumpSwap route, math and allowlist', 'node', ['tests/pumpswap.mjs']],
  ['calm site: build', 'node', ['tools/calm-web-build.mjs']],
  ['calm site: checks', 'node', ['tests/calm-web.mjs']],
  ['check any coin: three cards that say what the tools say, the split of the fee, nothing loaded before it is used', 'node', ['tests/checkup.mjs']],
  ['calm site: navigation, menu and first screen', 'node', ['tests/nav.mjs']],
];
if (has('--rust') || has('--full')) {
  steps.push(['core tests', 'node', ['tools/cargo-host.mjs', 'test', '--release', '-p', 'calm-core', '-q']]);
  steps.push(['difftest', 'node', ['tools/cargo-host.mjs', 'run', '--release', '-q', '-p', 'calm-difftest', '--', '--scale', has('--full') ? '1' : '0.012', '--lean', lean,
    ...Object.values(SEEDS).flatMap((x) => ['--genome', x.hex])]]); // the launch rules, by name
  // the Jupiter adapter (its own workspace): its Solana dependencies have build scripts, which need a
  // host linker, so on Windows it builds in the project's WSL distro
  const jup = 'cd jupiter && CARGO_TARGET_DIR=$HOME/calm-jupiter-target cargo test --release -q';
  if (existsSync(join(ROOT, 'jupiter', 'Cargo.toml'))) steps.push(['Jupiter adapter vectors', 'node', ['jupiter/vectors.mjs']]);
  if (existsSync(join(ROOT, 'jupiter', 'Cargo.toml'))) steps.push(['Jupiter adapter', ...(process.platform === 'win32' ? ['wsl', ['-d', 'eidos', '-u', 'root', '--', 'bash', 'tools/wsl-env.sh', 'bash', '-c', jup]] : ['bash', ['-c', jup]])]);
}
if (has('--full')) steps.push(['JS interpreter check', 'node', ['loop/jscheck.mjs']]);
if (has('--validator')) {
  const env = { EIDOS_CLUSTER: 'local' };
  steps.push(['program adversarial', 'node', ['tests/program-adversarial.mjs'], env]);
  steps.push(['crash recovery', 'node', ['tests/crash-recovery.mjs'], env]);
  steps.push(['coin/SOL pools (SPL Token and Token-2022), mainnet site build', 'node', ['tests/token2022-local.mjs'], env]);
}
const failed = [];
// Everything before the site build only reads the repo and works in its own temp folder and port, so
// it runs side by side. The build and what follows it share web/, so they stay in order.
const firstShared = steps.findIndex(([, , args]) => args[0] === 'tools/calm-web-build.mjs');
const together = has('--serial') || firstShared < 0 ? [] : steps.splice(0, firstShared);
const JOBS = Math.max(1, Math.min(6, Math.floor(availableParallelism() / 3)));
const runQuiet = ([name, cmd, args, env]) => new Promise((done) => {
  const t = Date.now();
  const out = [];
  const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env } });
  p.stdout.on('data', (b) => out.push(b));
  p.stderr.on('data', (b) => out.push(b));
  const end = (code) => {
    process.stdout.write(`\n== ${name}\n${Buffer.concat(out)}== ${name}: ${code === 0 ? 'ok' : 'FAILED'} (${((Date.now() - t) / 1000).toFixed(1)} s)\n`);
    if (code !== 0) failed.push(name);
    done();
  };
  let ended = false;
  p.on('error', (e) => { if (!ended) { ended = true; out.push(Buffer.from(`${e.message}\n`)); end(1); } });
  p.on('close', (code) => { if (!ended) { ended = true; end(code); } });
});
await Promise.all(Array.from({ length: JOBS }, async () => { while (together.length) await runQuiet(together.shift()); }));
for (const [name, cmd, args, env] of steps) {
  if (name === 'difftest' && !existsSync(lean)) { console.log(`\n== ${name}: skipped (build the Lean reference first: cd proofs && lake build calmref)`); continue; }
  console.log(`\n== ${name}`);
  const t = Date.now();
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } });
  console.log(`== ${name}: ${r.status === 0 ? 'ok' : 'FAILED'} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  if (r.status !== 0) failed.push(name);
}
console.log(failed.length ? `\nfailed: ${failed.join(', ')}` : '\nall passed');
process.exit(failed.length ? 1 : 0);
