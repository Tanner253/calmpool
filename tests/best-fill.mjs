// Best fill and the price gap (web-src/best-fill.mjs, web-src/gap.mjs), offline: PumpSwap's pool as
// /api/gt/pump gives it, checked against real mainnet trades of $calm (tests/fixtures/calm-amm.json): the
// pool one trade left predicts what the next one received, to the lamport. Then the fee tier, the
// comparison, the sizes, the change over 24 hours, the gap's history and its best side.
import { build } from 'esbuild';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import { ammTick, ammLeg } from '../site-src/venue-legs.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'calm-amm.json'), 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}`); if (c) pass++; else fail++; };
const out = join(ROOT, 'data', 'cache', `best-fill-${process.pid}.mjs`);
mkdirSync(dirname(out), { recursive: true });
await build({ stdin: { contents: "export * from './best-fill.mjs'; export { gapSeries, sides } from './gap.mjs';", resolveDir: join(ROOT, 'web-src') }, outfile: out, bundle: true, format: 'esm', platform: 'neutral', logLevel: 'warning' });
const B = await import(pathToFileURL(out).href);
rmSync(out, { force: true });
const poolOf = (k) => ({ base: String(k.base), quote: String(k.quote), virtualQuote: String(k.virtualQuote), supply: String(k.supply), fees: k.fees });

// the reserves: the last trade's event against the accounts read from chain after it
const ticks = FIX.txs.map((t) => ammTick(t, FIX.pool)), last = ticks.at(-1);
ok(last.base === BigInt(FIX.read.base) && last.quote + last.virtualQuote === BigInt(FIX.read.quoteVault) + BigInt(FIX.read.virtualQuote) && String(last.supply) === FIX.read.supply, 'reserves and supply: the trade\'s event gives what the accounts read right after it hold');
ok(last.virtualQuote === 17582155222n && Math.abs(last.price / 1.4153661708924907e-7 - 1) < 1e-12, 'price: the virtual quote reserve is in it (17.58 SOL beside a 32.46 SOL vault; without it the price reads 35% low)');

// exact quotes: the pool a trade left, sold into by the next real trade
let exact = 0;
for (let i = 1; i < FIX.txs.length; i++) {
  const amm = B.ammOf(poolOf(ticks[i - 1]));
  const ev = FIX.txs[i], user = (() => { for (const g of ev.meta.innerInstructions) for (const ix of g.instructions) return userOf(ix.data); })();
  const leg = ammLeg(ev, user, FIX.pool);
  const got = B.ammOut(amm, leg.buy ? 'b2a' : 'a2b', leg.buy ? leg.sol : leg.tok);
  if (got === (leg.buy ? leg.tok : leg.sol)) exact++; else console.log('     ', i, String(got), String(leg.sol));
}
function userOf(data) { // the event's user field, base58
  const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let n = 0n; for (const c of data) n = n * 58n + BigInt(A.indexOf(c));
  const h = n.toString(16), b = Uint8Array.from((h.length % 2 ? `0${h}` : h).match(/../g), (x) => parseInt(x, 16)).subarray(16 + 144, 16 + 176);
  let m = 0n; for (const x of b) m = m * 256n + BigInt(x);
  let s = ''; while (m > 0n) { s = A[Number(m % 58n)] + s; m /= 58n; } for (const x of b) { if (x) break; s = `1${s}`; } return s;
}
ok(exact === FIX.txs.length - 1, `quotes: ${exact} of ${FIX.txs.length - 1} real trades predicted to the lamport from the pool before them`);

// the fee tier by market cap
const amm = B.ammOf(poolOf(last));
ok(B.ammBps(amm) === 125, 'fee tier: under 420 SOL of market cap pays 1.25%, as the last trade did');
ok(B.ammBps(B.ammOf({ ...poolOf(last), quote: '400000000000' })) === 120, 'fee tier: past 420 SOL it is 1.20%, worked out from PumpSwap\'s own market cap');
ok(B.ammBps(B.ammOf({ ...poolOf(last), fees: { lp: 3, protocol: 90, creator: 60 } })) === 153, 'fee tier: a fee on no known tier means the schedule moved: the fee last charged is used');
ok(B.ammOf(null) === null && B.ammOf({}) === null && B.ammOf({ ...poolOf(last), base: '0' }) === null && B.ammOf({ ...poolOf(last), virtualQuote: 'x' }) === null, 'a pool that does not read is no pool: nothing is guessed');

// the comparison
const pool = { ra: 25849473521367n, rb: 5237530000n };
const calm = (dir, x) => { const [i, o] = dir === 'b2a' ? [pool.rb, pool.ra] : [pool.ra, pool.rb], e = x - (x * 700n) / 1000000n; return { out: (o * e) / (i + e), fee: 700 }; };
const buyIn = 54000000n, buy = B.compareFill({ dir: 'b2a', amount: buyIn, calmOut: calm('b2a', buyIn).out, amm });
ok(buy.better === 'pumpswap' && Math.abs(buy.pct - (Number(buy.ps) / Number(buy.calm) - 1)) < 1e-12 && buy.pct > 0.4 && buy.pct < 0.46, `buying: pumpswap gives ${(buy.pct * 100).toFixed(1)}% more`);
const sellIn = 260000000000n, sell = B.compareFill({ dir: 'a2b', amount: sellIn, calmOut: calm('a2b', sellIn).out, amm });
ok(sell.better === 'calm' && sell.pct > 0.4, `selling: calm gives ${(sell.pct * 100).toFixed(1)}% more`);
ok(B.compareFill({ dir: 'b2a', amount: buyIn, calmOut: buy.ps, amm }).better === 'same', 'equal fills: neither is better');
ok(B.compareFill({ dir: 'b2a', amount: buyIn, calmOut: 1n, amm: null }) === null && B.compareFill({ dir: 'b2a', amount: 1n, calmOut: 1n, amm }) === null, 'no pumpswap pool, or a size it cannot fill: no comparison');
// a lower fee is not a better fill: calm charges 0.07% against 1.25% here and still gives less
ok(700 / 100 < B.ammBps(amm) && buy.better === 'pumpswap', 'the lower fee does not decide it');

// sizes
for (const side of ['buy', 'sell']) for (const imp of [0.005, 0.01, 0.02, 0.05]) {
  const v = B.sizeFor(pool, side, imp, 700), dir = side === 'buy' ? 'b2a' : 'a2b', raw = BigInt(Math.round(Number(v) * (side === 'buy' ? 1e9 : 1e6)));
  const got = B.impactOf(pool, dir, raw, calm(dir, raw));
  ok(got <= imp && got > imp * 0.85, `${side} ${v}: ${(got * 100).toFixed(2)}% impact for the ${imp * 100}% size`);
}
ok(B.niceAmount(0.0529, 9) === '0.052' && B.niceAmount(129247.4, 6) === '120000' && B.niceAmount(0.1, 9) === '0.1' && B.niceAmount(1000000, 6) === '1000000' && B.niceAmount(5.25, 9) === '5.2' && B.niceAmount(1e-12, 9) === null && B.niceAmount(0, 9) === null && !/e/.test(B.niceAmount(3e-8, 9)), 'amounts: two figures, rounded down, plain decimals');

// the change shown
const now = 1_800_000_000, minutes = (n, from, px) => Array.from({ length: n }, (_, i) => [from + i * 60, px]);
ok(B.changeOf([[now - 90_000, 1], ...minutes(20, now - 3000, 3)], 2, now).pct === 100 && B.changeOf([[now - 90_000, 1], ...minutes(20, now - 3000, 3)], 2, now).label === '24h change', 'change: against the price 24 hours ago');
ok(B.changeOf(minutes(3, now - 3000, 1), 2, now) === null, 'change: three trades give no percentage');
ok(B.changeOf(minutes(20, now - 7200, 1), 2, now).label === 'since launch, 2h' && B.changeOf(minutes(20, now - 7200, 1), 2, now, { complete: false }).label === 'last 2h', 'change: a younger series says what it covers');

{ // a hole across the 24 hour mark (the candles could not be read): the price from before it is not "24 hours ago"
  const holed = [...minutes(30, now - 320_000, 9), ...minutes(180, now - 10_800, 1)];
  ok(B.changeOf(holed, 2, now, { complete: false }).label === 'last 3h' && B.changeOf(holed, 2, now, { complete: false }).pct === 100, 'change: over a hole in the series it is measured, and labelled, from after the hole');
  ok(B.changeOf(holed, 2, now).label === '24h change', 'change: in a whole series the last price before the mark still stands');
  ok(B.changeOf([[now - 87_000, 1], ...minutes(20, now - 3000, 3)], 2, now, { complete: false }).label === '24h change', 'change: a point just before the mark is near enough');
}

// the gap's history
const s = B.gapSeries([[1000, 1], [2000, 2]], [[600, 9], [960, 1], [1500, 1], [2040, 1], [2100, 4], [2160, 0]]);
ok(JSON.stringify(s) === JSON.stringify([[960, 0], [1500, 0], [2040, 1], [2100, -0.5]]), 'history: calm\'s price holds between trades; nothing from before its pool opened; no zero prices');
const long = B.gapSeries([[0, 1]], minutes(1000, 60, 1), { max: 240 });
ok(long.length <= 240 && long.at(-1)[0] === 60 + 999 * 60 && long.every((p, i) => !i || p[0] > long[i - 1][0]), 'history: thinned to 240, the newest kept');

// the side that does better here
const S = (o = {}) => B.sides({ pool, fees: { buy: 700, sell: 700 }, quote: calm, amm, ...o });
ok(S().pick.side === 'sell' && S().buy.signed < 0 && S().pick.amount === '260000', `calm above pumpswap: selling does better here, filled in at ${S().pick.amount}`);
ok(S({ held: 1000.5 }).pick.amount === '1000.5', 'a sell is never more than the wallet holds');
const cheapHere = B.ammOf({ ...poolOf(last), quote: '90000000000' });
ok(S({ amm: cheapHere }).pick.side === 'buy', 'calm below pumpswap: buying does better here');
// prices level: pumpswap's fee is the only edge, calm's fee set to the same: neither side
{ const at = B.ammOf({ ...poolOf(last), quote: String(BigInt(Math.round(Number(pool.rb) / Number(pool.ra) * Number(last.base))) - last.virtualQuote) });
  const dear = (dir, x) => { const [i, o] = dir === 'b2a' ? [pool.rb, pool.ra] : [pool.ra, pool.rb], e = x - (x * 12500n) / 1000000n; return { out: (o * e) / (i + e), fee: 12500 }; };
  ok(B.sides({ pool, fees: { buy: 12500, sell: 12500 }, quote: dear, amm: at }).pick === null, 'level prices and fees: no side to fill in'); }

console.log(`best-fill: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
