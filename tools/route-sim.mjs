// The site's own routed swaps (site-src/wallet.mjs prepareRoute, built as for the mainnet site),
// simulated against mainnet for a watch-only wallet: built, checked by the allowlist, simulated.
// Nothing is signed or sent; the wallet has no key.
//   node tools/route-sim.mjs <buyer address> [seller address]
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { Connection, PublicKey } from '@solana/web3.js';
import { bestSplit, curveStateOf, quoteBuy, quoteSell } from '../client/pumpmath.mjs';
import { decode, swap as quoteSwap } from '../client/math.mjs';
import { decodePool } from '../client/state.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const dep = JSON.parse(readFileSync(join(ROOT, 'site', 'data', 'deployment.json'), 'utf8'));
if (dep.cluster !== 'mainnet') throw new Error('site/data/deployment.json is not the mainnet record');
const rpc = readFileSync(join(ROOT, 'keys', 'rpc.mainnet.txt'), 'utf8').split(/\s+/).find((x) => /^https:/.test(x));
const WSOL = 'So11111111111111111111111111111111111111112';
const coin = dep.mintA === WSOL ? dep.mintB : dep.mintA;
const prog = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P'), feeProg = new PublicKey('pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ');
const pda = (seeds, p = prog) => PublicKey.findProgramAddressSync(seeds, p)[0].toBase58();
const PUMP = { coin, coinSide: coin === dep.mintA ? 'a' : 'b', curve: pda([Buffer.from('bonding-curve'), new PublicKey(coin).toBytes()]), feeConfig: pda([Buffer.from('fee_config'), prog.toBytes()], feeProg), global: pda([Buffer.from('global')]) };

const out = join(ROOT, 'data', 'cache', 'wallet-mainnet-node.mjs');
mkdirSync(dirname(out), { recursive: true });
await build({
  entryPoints: [join(ROOT, 'site-src', 'wallet.mjs')], outfile: out, bundle: true, format: 'esm', platform: 'node', target: ['node20'],
  define: { __EIDOS_DEPLOYMENT__: JSON.stringify(dep), __EIDOS_PUMP__: JSON.stringify(PUMP), __DEV__: 'false' }, logLevel: 'warning',
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
});
const W = await import(pathToFileURL(out).href + `?t=${Date.now()}`);
const conn = new Connection(rpc, 'confirmed');
const watch = (a) => ({ kind: 'watch only', burner: false, publicKey: a, async sign() { throw new Error('watch-only: no key'); } });

async function venues() {
  const [p, c, f, g] = await conn.getMultipleAccountsInfo([new PublicKey(dep.pool), new PublicKey(PUMP.curve), new PublicKey(PUMP.feeConfig), new PublicKey(PUMP.global)], 'confirmed');
  const d = decodePool(p.data), slot = BigInt(await conn.getSlot('confirmed'));
  const st = curveStateOf({ globalData: g.data, curveData: c.data, feeConfigData: f.data });
  return { pool: d.pool, slot, st, g: decode(d.genome) };
}
const coinIsA = PUMP.coinSide === 'a';
let pass = 0, fail = 0;
const check = (ok, what) => { ok ? pass++ : fail++; console.log(ok ? '  ok  ' : '  FAIL', what); };
async function trial(user, dir, amount, force) {
  const v = await venues();
  const buying = dir === (coinIsA ? 'b2a' : 'a2b');
  const qa = (x) => quoteSwap(v.g, v.pool, dir, x, 0n, v.slot)?.out ?? 0n;
  const qb = (x) => (buying ? quoteBuy(v.st, x) : quoteSell(v.st, x));
  const rt = bestSplit(amount, qa, qb);
  const legs = force === 'curve' ? { a: 0n, b: amount, outA: 0n, outB: qb(amount) } : force === 'split' ? { a: amount / 2n, b: amount - amount / 2n, outA: qa(amount / 2n), outB: qb(amount - amount / 2n) } : rt;
  const less = (x) => (x * 99n) / 100n;
  const route = { dir, pool: legs.a > 0n ? { amountIn: legs.a, minOut: less(legs.outA) } : null, curve: legs.b > 0n ? { amountIn: legs.b, minOut: less(legs.outB) } : null };
  const label = `${buying ? 'buy' : 'sell'} ${amount} (${force || 'best'}: pool ${legs.a}, curve ${legs.b}; best route out ${rt.out} vs pool alone ${rt.single.a}, curve alone ${rt.single.b})`;
  try {
    const p = await W.prepareRoute({ rpc, wallet: watch(user), route });
    check(true, `${label}: built, allowed and simulated (${p.tx.instructions.length} instructions)`);
  } catch (e) { check(false, `${label}: ${e.message.split('\n').slice(0, 6).join(' | ')}`); }
}
const buyer = process.argv[2], seller = process.argv[3];
if (!buyer) throw new Error('usage: node tools/route-sim.mjs <buyer address> [seller address]');
const solSide = coinIsA ? 'b2a' : 'a2b', coinSide = coinIsA ? 'a2b' : 'b2a';
await trial(buyer, solSide, 10_000_000n);
await trial(buyer, solSide, 50_000_000n);
await trial(buyer, solSide, 20_000_000n, 'curve');
await trial(buyer, solSide, 20_000_000n, 'split');
if (seller) {
  await trial(seller, coinSide, 50_000_000_000n);
  await trial(seller, coinSide, 30_000_000_000n, 'curve');
  await trial(seller, coinSide, 60_000_000_000n, 'split');
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
