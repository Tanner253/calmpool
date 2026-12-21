// No-send check of the site's own transaction builders against the real pool: buy, sell and add, built by
// site-src/wallet.mjs's prepareAction exactly as the page builds them (the record's token programs, the
// Token-2022 program as the last account when a side uses it, the allowlist check) and simulated with
// sigVerify off. Nothing is signed or sent. Remove needs pool shares; it is simulated only when some
// wallet holds them (a burned seed leaves none), else covered by tests/token2022-local.mjs.
//   node tools/launch-sim.mjs <mainnet|devnet> [--from data/deployment.<net>.json] [--site https://www.calmpool.fun]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const ROOT = join(import.meta.dirname, '..');
const net = process.argv[2];
if (net !== 'mainnet' && net !== 'devnet') throw new Error('usage: node tools/launch-sim.mjs <mainnet|devnet>');
const fromArg = process.argv.indexOf('--from');
const rec = JSON.parse(readFileSync(fromArg > 0 ? process.argv[fromArg + 1] : join(ROOT, 'data', `deployment.${net}.json`), 'utf8'));
// --site <origin>: go through that site's own RPC relay (<origin>/api/rpc), the path a browser on the
// site takes, sending the site's Origin header as its pages do; else the private RPC in keys/ (never printed)
const siteArg = process.argv.indexOf('--site');
const SITE = siteArg > 0 ? new URL(process.argv[siteArg + 1]).origin : null;
const RPC = SITE ? `${SITE}/api/rpc` : readFileSync(join(ROOT, 'keys', `rpc.${net}.txt`), 'utf8').split(/\r?\n/)[0].trim();
if (SITE) {
  const plain = globalThis.fetch;
  globalThis.fetch = (u, o = {}) => (String(u?.url ?? u).startsWith(RPC) ? plain(u, { ...o, headers: { ...(o.headers || {}), origin: SITE } }) : plain(u, o));
  console.log(`through ${SITE}/api/rpc`);
}
const hide = (s) => String(s).replace(/https?:\/\/\S+/g, '<url>');

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const dir = mkdtempSync(join(tmpdir(), 'calm-sim-'));
const out = join(dir, 'wallet.mjs');
await build({ entryPoints: [join(ROOT, 'site-src', 'wallet.mjs')], outfile: out, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent',
  banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(${JSON.stringify(pathToFileURL(join(ROOT, 'package.json')).href)});` },
  define: { __EIDOS_DEPLOYMENT__: JSON.stringify(rec), __EIDOS_PUMP__: 'null', __EIDOS_POOLS__: '[]', __CALM_POOLS__: '[]' } });
const W = await import(pathToFileURL(out).href);

const call = async (method, params) => {
  for (let i = 0; ; i++) { // a 429 waits and tries again (1 s, 2 s, 4 s …), up to 6 times
    const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    if ((r.status === 429 || r.status >= 500) && i < 6) { await new Promise((ok) => setTimeout(ok, 1000 * 2 ** i)); continue; }
    const j = await r.json();
    if (j.error) throw new Error(`${method}: ${j.error.message}`);
    return j.result;
  }
};
const T22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
console.log(`${net}: pool ${rec.pool}, coin ${rec.mintA} on ${rec.tokenProgramA === T22 ? 'Token-2022' : 'SPL Token'}, other side ${rec.mintB}`);

// wallets to build for: one with SOL (the team's), and coin holders found on chain (not the pool's vaults)
const skip = new Set([rec.vaultA, rec.vaultB]);
const largest = (await call('getTokenLargestAccounts', [rec.mintA, { commitment: 'confirmed' }])).value.filter((x) => !skip.has(x.address) && Number(x.amount) > 0);
const holders = [];
for (const x of largest.slice(0, 12)) {
  const a = await call('getAccountInfo', [x.address, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
  const owner = a?.value?.data?.parsed?.info?.owner;
  if (!owner) continue;
  const o = await call('getAccountInfo', [owner, { encoding: 'base64', commitment: 'confirmed', dataSlice: { offset: 0, length: 0 } }]);
  if (o?.value?.owner === '11111111111111111111111111111111' && o.value.lamports > 20_000_000) holders.push({ owner, amount: BigInt(x.amount) });
}
const team = rec.teamWallet || holders[0]?.owner;
let pass = 0, fail = 0;
async function sim(what, user, action) {
  try {
    const p = await W.prepareAction({ rpc: RPC, wallet: { publicKey: user }, action });
    const keys = p.tx.instructions.map((ix) => ix.programId.toBase58());
    const t22 = p.tx.instructions.some((ix) => ix.programId.toBase58() === rec.programId && ix.keys.at(-1).pubkey.toBase58() === T22);
    console.log(`  ok   ${what} (${user.slice(0, 4)}…): simulated clean; ${p.tx.instructions.length} instructions; Token-2022 last in the calm instruction: ${t22}${p.opens.length ? `; opens ${p.opens.join(', ')}` : ''}`);
    pass++;
  } catch (e) {
    console.log(`  FAIL ${what} (${user.slice(0, 4)}…): ${hide(e.message).split('\n').slice(0, 12).join('\n       ')}`);
    fail++;
  }
}
const solSide = rec.mintA === 'So11111111111111111111111111111111111111112' ? 'a' : 'b';
const coinToSol = solSide === 'b' ? 'a2b' : 'b2a', solToCoin = solSide === 'b' ? 'b2a' : 'a2b';
if (team) await sim('buy 0.001 SOL', team, { kind: 'swap', dir: solToCoin, amountIn: 1_000_000n, minOut: 1n });
const h = holders[0];
if (h) {
  await sim('sell 0.1% of a holder\'s coins', h.owner, { kind: 'swap', dir: coinToSol, amountIn: h.amount / 1000n || 1n, minOut: 1n });
  // add: a small amount at about the pool's ratio (maxA, maxB caps; the program takes what keeps the ratio)
  const pool = await call('getMultipleAccounts', [[rec.vaultA, rec.vaultB], { encoding: 'jsonParsed', commitment: 'confirmed' }]);
  const [ra, rb] = pool.value.map((v) => BigInt(v.data.parsed.info.tokenAmount.amount));
  const maxA = h.amount / 1000n || 1n, maxB = (maxA * rb) / ra + 1000n;
  await sim('add a little liquidity', h.owner, { kind: 'add', maxA, maxB, minShares: 0n });
} else console.log('  --   no coin holder with SOL found: sell and add not simulated');
let lpHolders = [];
for (let i = 0; i < 4 && !lpHolders.length; i++) {
  lpHolders = (await call('getTokenLargestAccounts', [rec.lpMint, { commitment: 'confirmed' }]).catch(() => null))?.value?.filter((x) => Number(x.amount) > 0) ?? [];
  if (!lpHolders.length) await new Promise((r) => setTimeout(r, 2000 * (i + 1))); // a 429 is not "nobody holds shares"
}
if (lpHolders.length) {
  const a = await call('getAccountInfo', [lpHolders[0].address, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
  await sim('remove a little liquidity', a.value.data.parsed.info.owner, { kind: 'remove', shares: BigInt(lpHolders[0].amount) / 100n || 1n, minA: 0n, minB: 0n });
} else console.log('  --   no wallet holds pool shares (a burned seed leaves none): remove covered by tests/token2022-local.mjs');
rmSync(dir, { recursive: true, force: true });
console.log(`${pass} simulated clean, ${fail} failed; nothing was sent`);
process.exit(fail ? 1 : 0);
