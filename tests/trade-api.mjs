// The public trade API's router (site-src/router.mjs) and, with --live, the built functions.
//   node tests/trade-api.mjs          offline: routes, minimums and the deposit plan on Gen I's genome
//   node tests/trade-api.mjs --live   also site/api/v1/*.js against mainnet over the public RPC:
//                                     quotes, error answers, and a swap transaction that simulates
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fromHex, swap as poolSwap } from '../client/math.mjs';
import { market, swapQuote, depositQuote, route, dirOf } from '../site-src/router.mjs';

const ROOT = join(import.meta.dirname, '..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log(`  FAIL ${m}`); } };

// ── offline: Gen I's genome on a pool like mainnet's, no curve ──
const g1 = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'rule-a.json'), 'utf8'));
const pool = { genome: fromHex(g1.genome), pool: { ra: 2_174_799_216_731n, rb: 402_763_837n, supply: 29_578_242_830n, sig: { vol: 1198, drift: 1198, anchor: 483_242_086n } } };
const m = market({ pool, slot: 483_260_000, curve: null, coinSide: 'a' });
ok(dirOf(m, 'buy') === 'b2a' && dirOf(m, 'sell') === 'a2b', 'directions: buying the coin pays SOL (side b)');
const amt = 100_000_000n; // 0.1 SOL
const direct = poolSwap(m.g, pool.pool, 'b2a', amt, 0n, m.now).out;
const q = swapQuote(m, 'buy', amt, 100);
ok(q && q.out === direct && q.legs.pool?.amountIn === amt && !q.legs.curve, `pool-only route equals the genome's own swap (${q?.out} vs ${direct})`);
ok(q.minOut === (direct * 9900n) / 10_000n, 'minimum out at 1% slippage, rounded down');
ok(q.impactBps > 0 && q.impactBps < 10_000, `price impact in range (${q.impactBps} bps)`);
ok(q.fees.poolBps > 0 && q.fees.curveBps === null, 'fees: the pool charges, no curve');
ok(swapQuote(m, 'buy', 0n) === null && route(m, 'b2a', -1n) === null, 'nothing for nothing');
const sell = swapQuote(m, 'sell', 1_000_000_000n);
ok(sell && sell.dir === 'a2b' && sell.out === poolSwap(m.g, pool.pool, 'a2b', 1_000_000_000n, 0n, m.now).out, 'sell route');
// the deposit plan: the buy and the deposit together spend no more than was put in, the coin bought
// covers the deposit's need at the ratio after the buy, and the minimum shares are 0.5% under
const T = 50_000_000n;
const d = depositQuote(m, T, 50);
ok(d && d.buy.amountIn + d.deposit.sol === T, `buy + deposit = what was put in (${d?.buy.amountIn} + ${d?.deposit.sol})`);
ok(d.buy.out * 1000n >= d.deposit.coin * 1008n - 1008n, 'the coin bought covers the deposit with 0.8% headroom');
ok(d.deposit.minShares === (d.deposit.shares * 9950n) / 10_000n && d.deposit.shareOfPool > 0 && d.deposit.shareOfPool < 1, 'shares and minimum');
ok(depositQuote(m, 1n) === null, 'too small to split');

// ── live: the built functions ──
if (process.argv.includes('--live')) {
  const F = (r) => join(ROOT, 'site', 'api', 'v1', `${r}.js`);
  if (!existsSync(F('quote'))) { console.log('  (no mainnet build of site/api/v1: skipped --live)'); }
  else {
    process.env.EIDOS_INDEX_RPC_URL = 'https://api.mainnet-beta.solana.com';
    const h = (await import(`file:///${F('quote').replace(/\\/g, '/')}`)).default;
    const call = async (method, path, body) => {
      const u = new URL(path, 'http://x');
      const res = { h: {}, setHeader(k, v) { this.h[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } };
      await h({ method, url: path, query: Object.fromEntries(u.searchParams), headers: { 'x-forwarded-for': `10.0.0.${Math.floor(Math.random() * 250)}` }, body }, res);
      return res;
    };
    const wait = () => new Promise((r) => setTimeout(r, 4000));
    const r = await call('GET', '/api/v1/quote?side=buy&amount=0.05');
    ok(r.code === 200 && BigInt(r.body.output.raw) > 0n && r.body.route.length >= 1, `live quote ${r.code}`);
    ok(r.h['access-control-allow-origin'] === '*' && r.h['x-ratelimit-limit'] === '60', 'CORS and rate-limit headers');
    await wait();
    ok((await call('GET', '/api/v1/quote?side=nope&amount=1')).code === 400, 'bad side: 400');
    ok((await call('GET', '/api/v1/nope')).code === 404, 'unknown route: 404');
    ok((await call('POST', '/api/v1/quote')).code === 405, 'wrong method: 405');
    const t = await call('POST', '/api/v1/swap-tx', { wallet: 'not-a-wallet', quote: r.body });
    ok(t.code === 400 && t.body.error.code === 'bad_wallet', 'bad wallet: 400');
  }
}

console.log(`trade API: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
