// Build calm's Vercel functions into web/api/ (the page build calls this; it also runs alone):
//   web/api/config.js   runtime settings from env: CALM_DEMO, CALM_CLUSTER, CALM_SITE_ORIGIN, CALM_X_URL
//   web/api/rpc.js      the RPC relay (CALM_RPC_URL; public fallback for the cluster)
//   web/api/rpc-mainnet.js  pre-launch mainnet read: the calm program and slot timing only (CALM_MAINNET_RPC_URL)
//   web/api/faucet.js   devnet only: test coins for the devnet test wallet (FAUCET_KEY)
//   web/api/stake/summary.js  calm-stake's numbers and a wallet's positions (web-src/stake-api.mjs)
//   web/api/stake/faucet.js   devnet only: test calm and devnet SOL for the staking preview (STAKE_FAUCET_KEY)
//   web/api/rpc-devnet.js     the staking preview's relay: rpc.mjs forced to devnet (CALM_DEVNET_RPC_URL)
//   web/api/gt/replay.js  the fee replay's tape for any pump.fun coin (web-src/coin-tape.mjs; CALM_REPLAY_RPC_URL and CALM_REPLAY_HOURLY, optional)
//   web/api/gt/replay-card.js, replay-page.js  a shared replay's, sandwich check's or bag check's picture and its page (web-src/replay-card.mjs, replay-page.mjs); CALM_CARD_KEY, optional: card-key.mjs
//   web/api/gt/*.js     the market API (web-src/gt-api.mjs): chart, trades, stats, SOL/USD, holders, GeckoTerminal adapter
// Deployment records: web/data/deployment.json (devnet, from loop/setup-calm.mjs) and, after the owner's
// launch, web/data/deployment.mainnet.json. CALM_CLUSTER picks one at run time.
//   node tools/calm-api-build.mjs
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(ROOT, 'web');
// what the browser may see: public addresses, numbers, flags and the launch's posted facts only
//   pump           { curve, curveAtas, coinSide }: the coin's pump.fun curve and its token accounts
//   holderRewards  true when the coin launched with pump.fun's holder rewards on (calm-record --holder-rewards)
//   graduated      true once the pump.fun curve has completed (calm-record reads it from chain)
//   launch         { date, upgrade, lp, links: { upgrade, lp } }: the owner's RUNBOOK 5b choices, as the
//                  site states them (calm-record --date --upgrade --upgrade-tx --lp --lp-tx); null until set
export const PUBLIC_KEYS = ['cluster', 'programId', 'pool', 'mintA', 'mintB', 'symbolA', 'symbolB', 'decimalsA', 'decimalsB', 'tokenProgramA', 'tokenProgramB', 'vaultA', 'vaultB', 'lpMint', 'authority', 'supplyA', 'timelockSlots', 'pump', 'holderRewards', 'graduated', 'launch', 'teamWallet', 'createdAt'];
export const publicRecord = (d) => Object.fromEntries(PUBLIC_KEYS.filter((k) => d[k] != null).map((k) => [k, k === 'pump' ? { curve: d.pump.curve, curveAtas: d.pump.curveAtas, coinSide: d.pump.coinSide } : d[k]]));

export function deployments() {
  const out = {};
  for (const [cluster, file] of [['devnet', 'deployment.json'], ['mainnet', 'deployment.mainnet.json']]) {
    const p = join(WEB, 'data', file);
    if (!existsSync(p)) continue;
    const d = JSON.parse(readFileSync(p, 'utf8'));
    if (d.cluster !== cluster) throw new Error(`web/data/${file} says cluster ${d.cluster}, expected ${cluster}`);
    out[cluster] = d;
  }
  if (!out.devnet && !out.mainnet) throw new Error('no deployment record in web/data');
  return out;
}

/** The cluster a build without CALM_CLUSTER uses: mainnet once its record exists, else devnet. */
export const defaultCluster = (deps = deployments()) => (process.env.CALM_CLUSTER === 'mainnet' || process.env.CALM_CLUSTER === 'devnet' ? process.env.CALM_CLUSTER : deps.mainnet ? 'mainnet' : 'devnet');

export async function buildApi() {
  const deps = deployments();
  const DEF = defaultCluster(deps);
  const pub = Object.fromEntries(Object.entries(deps).map(([c, d]) => [c, publicRecord(d)]));
  mkdirSync(join(WEB, 'api'), { recursive: true });
  // web3.js pulls CommonJS modules that require() node built-ins: give the ESM bundle a require
  const node = { bundle: true, format: 'esm', platform: 'node', target: ['node20'], minify: true, legalComments: 'none', logLevel: 'warning', banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } };
  const cl = JSON.stringify(DEF);
  await build({ ...node, entryPoints: [join(ROOT, 'web-src', 'config.mjs')], outfile: join(WEB, 'api', 'config.js'), define: { __CALM_DEPLOYMENTS__: JSON.stringify(pub), __CALM_DEFAULT_CLUSTER__: cl } });
  await build({ ...node, entryPoints: [join(ROOT, 'web-src', 'rpc.mjs')], outfile: join(WEB, 'api', 'rpc.js'), define: { __CALM_DEFAULT_CLUSTER__: cl, __CALM_FORCE_CLUSTER__: 'null' } });
  // the staking preview's relay: always devnet (genesis-checked), whatever CALM_CLUSTER says
  await build({ ...node, entryPoints: [join(ROOT, 'web-src', 'rpc.mjs')], outfile: join(WEB, 'api', 'rpc-devnet.js'), define: { __CALM_DEFAULT_CLUSTER__: '"devnet"', __CALM_FORCE_CLUSTER__: '"devnet"' } });
  await build({ ...node, entryPoints: [join(ROOT, 'web-src', 'rpc-mainnet.mjs')], outfile: join(WEB, 'api', 'rpc-mainnet.js') });
  // one function per route, all from the same module (it reads its route from the path)
  const routes = ['latest-block', 'asset', 'pair', 'events', 'chart', 'price', 'holders', 'pool', 'pump']; // = ROUTES in web-src/gt-api.mjs
  rmSync(join(WEB, 'api', 'gt'), { recursive: true, force: true });
  mkdirSync(join(WEB, 'api', 'gt'), { recursive: true });
  const gtPub = Object.fromEntries(Object.entries(deps).map(([c, d]) => [c, { ...pub[c], ...(d.initTx ? { initTx: d.initTx } : {}), ...(d.pump ? { pump: d.pump } : {}) }]));
  // the pump.fun curve's history once it has graduated (tools/calm-pump-history.mjs): only the pump route carries it
  const curveFile = join(WEB, 'data', 'pump-curve.mainnet.json');
  const curveHist = existsSync(curveFile) ? JSON.parse(readFileSync(curveFile, 'utf8')) : null;
  for (const r of routes) await build({ ...node, entryPoints: [join(ROOT, 'web-src', 'gt-api.mjs')], outfile: join(WEB, 'api', 'gt', `${r}.js`), define: { __CALM_DEPLOYMENTS__: JSON.stringify(gtPub), __CALM_DEFAULT_CLUSTER__: cl, __CALM_PUMP_CURVE__: JSON.stringify(r === 'pump' ? curveHist : null) } });
  // the family tree (web-src/tree-api.mjs): its own bundle, so only it carries the Blob client
  const builtinFetch = { name: 'undici-to-global-fetch', setup: (b) => b.onResolve({ filter: /^undici$/ }, () => ({ path: join(ROOT, 'web-src', 'undici-shim.mjs') })) };
  // the proof trail needs the pool, its program, its init tx and its PQ account (a PDA, derived here)
  const { PublicKey } = await import('@solana/web3.js');
  const treeDeps = Object.fromEntries(Object.entries(deps).map(([c, d]) => [c, {
    pool: d.pool, programId: d.programId, initTx: d.initTx ?? null,
    pq: PublicKey.findProgramAddressSync([Buffer.from('pq'), new PublicKey(d.pool).toBuffer()], new PublicKey(d.programId))[0].toBase58(),
  }]));
  await build({ ...node, entryPoints: [join(ROOT, 'web-src', 'tree-api.mjs')], outfile: join(WEB, 'api', 'gt', 'tree.js'), define: { __CALM_DEFAULT_CLUSTER__: cl, __CALM_TREE_DEPLOYMENTS__: JSON.stringify(treeDeps) }, plugins: [builtinFetch] });
  // the fee replay (web-src/coin-tape.mjs): any coin's PumpSwap trades, in a function of its own, so a rush of lookups stays out of the others
  await build({ ...node, entryPoints: [join(ROOT, 'web-src', 'coin-tape.mjs')], outfile: join(WEB, 'api', 'gt', 'replay.js'), define: { __CALM_REPLAY__: JSON.stringify({ pool: deps.mainnet?.pool ?? null, mint: deps.mainnet?.mintA ?? null }), __CALM_DEFAULT_CLUSTER__: cl } });
  // a shared link: /replay/<coin> is web/replay.html as it is now, /sandwich/<coin> web/sandwich.html, /bag/<coin> web/bag.html, with that coin's preview, and its picture
  await build({ ...node, entryPoints: [join(ROOT, 'web-src', 'replay-page.mjs')], outfile: join(WEB, 'api', 'gt', 'replay-page.js'), define: { __CALM_REPLAY_HTML__: JSON.stringify(readFileSync(join(WEB, 'replay.html'), 'utf8')), __CALM_SANDWICH_HTML__: JSON.stringify(readFileSync(join(WEB, 'sandwich.html'), 'utf8')), __CALM_BAG_HTML__: JSON.stringify(readFileSync(join(WEB, 'bag.html'), 'utf8')) } });
  await build({ ...node, entryPoints: [join(ROOT, 'web-src', 'replay-card.mjs')], outfile: join(WEB, 'api', 'gt', 'replay-card.js'), define: { __CALM_REPLAY__: JSON.stringify({ mint: deps.mainnet?.mintA ?? null }) } });
  // "beat the AI" (web-src/challenge-api.mjs): the Blob client and calm-sim in WebAssembly, in a bundle of its own
  await build({ ...node, entryPoints: [join(ROOT, 'web-src', 'challenge-api.mjs')], outfile: join(WEB, 'api', 'gt', 'challenge.js'), loader: { '.wasm': 'binary' }, plugins: [builtinFetch] });
  // calm-stake (web-src/stake-api.mjs): GET /api/stake/summary, from web/data/stake.json's deployments
  const stakeFile = join(WEB, 'data', 'stake.json');
  const stakeRec = existsSync(stakeFile) ? JSON.parse(readFileSync(stakeFile, 'utf8')) : {};
  rmSync(join(WEB, 'api', 'stake'), { recursive: true, force: true });
  mkdirSync(join(WEB, 'api', 'stake'), { recursive: true });
  await build({ ...node, entryPoints: [join(ROOT, 'web-src', 'stake-api.mjs')], outfile: join(WEB, 'api', 'stake', 'summary.js'), define: { __CALM_STAKE__: JSON.stringify(stakeRec) } });
  // the staking preview's devnet faucet (test calm and a little devnet SOL; STAKE_FAUCET_KEY)
  if (stakeRec.devnet?.faucet) await build({ ...node, entryPoints: [join(ROOT, 'web-src', 'stake-faucet.mjs')], outfile: join(WEB, 'api', 'stake', 'faucet.js'), define: { __CALM_STAKE__: JSON.stringify(stakeRec) } });
  if (deps.devnet?.faucet) {
    await build({ ...node, entryPoints: [join(ROOT, 'web-src', 'faucet.mjs')], outfile: join(WEB, 'api', 'faucet.js'), define: { __CALM_DEPLOYMENT__: JSON.stringify({ ...pub.devnet, faucet: deps.devnet.faucet }), __CALM_FAUCET_RPC__: JSON.stringify('https://api.devnet.solana.com') } });
  } else rmSync(join(WEB, 'api', 'faucet.js'), { force: true });
  writeFileSync(join(WEB, 'api', 'package.json'), '{ "type": "module" }\n');
  return { clusters: Object.keys(deps), defaultCluster: DEF };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const r = await buildApi();
  console.log(`calm functions built: config, rpc, rpc-mainnet, gt/*${r.clusters.includes('devnet') ? ', faucet' : ''}; records ${r.clusters.join(', ')}; default cluster ${r.defaultCluster}`);
}
