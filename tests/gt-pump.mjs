// /api/gt/pump (web-src/gt-api.mjs), offline, the RPC stubbed with real mainnet transactions
// (tests/fixtures/pump-ticks.json): the curve's TradeEvent and PumpSwap's Buy/Sell events give the price each
// trade left behind (PumpSwap's checked against the pool's own post-trade balances when the fixture was
// made), one point a minute, failed transactions skipped, only succeeded ones asked for, no per-transaction
// reads, at most 3 bulk reads, cached; graduated reads the PumpSwap pool; no curve is a 404.
import { build } from 'esbuild';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import { curveTick, ammTick } from '../site-src/venue-legs.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'pump-ticks.json'), 'utf8'));
const P = 'CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw', CURVE = '3S1jbAQkzXVxbhfprQiLYvontsPLBaRXLtz3qUoMPZ9Q';
let pass = 0, fail = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}`); if (c) pass++; else fail++; };
const built = [];

// the decoders on their own
for (const c of FIX.curve) { const k = curveTick(c.tx, FIX.coin); ok(k && k.price === c.expect.price && k.t === c.tx.blockTime, `curve tick ${c.tx.transaction.signatures[0].slice(0, 8)}: ${k?.price.toExponential(4)} SOL a coin, at the block's time`); }
ok(curveTick(FIX.curve[0].tx, 'So11111111111111111111111111111111111111112') === null, 'a curve trade of another coin gives no tick');
for (const a of FIX.amm) { const k = ammTick(a.tx, a.pool); ok(k && Math.abs(k.price / a.balancesPrice - 1) < 1e-3, `PumpSwap ${a.side} ${a.tx.transaction.signatures[0].slice(0, 8)}: matches the pool's post-trade balances (${((k.price / a.balancesPrice - 1) * 100).toFixed(4)}%)`); }
ok(ammTick(FIX.amm[0].tx, CURVE) === null, 'a PumpSwap trade on another pool gives no tick');

async function load({ graduated = false, pump = true, txs, bulk = true, curveHist = null, gt = null }) {
  const amm = FIX.amm[0];
  const dep = { cluster: 'mainnet', programId: P, pool: 'POOL', mintA: FIX.coin, mintB: 'So11111111111111111111111111111111111111112', decimalsA: 6, decimalsB: 9, graduated,
    ...(pump ? { pump: { curve: CURVE, curveAtas: [], coinSide: 'A', ammPool: amm.pool } } : {}) };
  const out = join(ROOT, 'data', 'cache', `gt-pump-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
  mkdirSync(dirname(out), { recursive: true });
  built.push(out);
  await build({ entryPoints: [join(ROOT, 'web-src', 'gt-api.mjs')], outfile: out, bundle: true, format: 'esm', platform: 'node', target: ['node20'], logLevel: 'warning', define: { __CALM_DEPLOYMENTS__: JSON.stringify({ mainnet: dep }), __CALM_DEFAULT_CLUSTER__: '"mainnet"', __CALM_PUMP_CURVE__: JSON.stringify(curveHist) } });
  const calls = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://api.geckoterminal.com/')) { calls.push({ method: 'gt', url: String(url) }); return gt ? { ok: true, status: 200, json: async () => gt(String(url)) } : { ok: false, status: 429, json: async () => ({}) }; }
    const { method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    const r = (result) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) });
    if (method === 'getGenesisHash') return r('5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d');
    if (method === 'getTransactionsForAddress') {
      if (!bulk) return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found' } }) };
      return r({ data: txs(params[0]), paginationToken: null });
    }
    throw new Error(`unexpected ${method}`);
  };
  const { default: h } = await import(pathToFileURL(out).href);
  const get = async () => { const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.c = c; return this; }, json(b) { this.b = b; return this; } }; await h({ method: 'GET', url: '/api/gt/pump', headers: { 'x-forwarded-for': `8.8.8.${Math.floor(Math.random() * 200)}` }, query: {} }, res); return res; };
  return { get, calls };
}

const failed = (t) => ({ ...t, meta: { ...t.meta, err: { InstructionError: [0, { Custom: 1 }] } } });
// the curve: three real trades, newest first as the upstream gives them, plus a failed copy of the newest
{
  const real = [...FIX.curve].map((c) => c.tx).sort((a, b) => b.blockTime - a.blockTime);
  const { get, calls } = await load({ txs: () => [failed(real[0]), ...real] });
  const res = await get();
  const b = res.b;
  ok(res.c === 200 && b.source === 'curve' && b.cluster === 'mainnet', 'curve: 200, source curve');
  const want = new Map();
  for (const t of [...real].reverse()) want.set(Math.floor(t.blockTime / 60) * 60, curveTick(t, FIX.coin).price);
  ok(JSON.stringify(b.points) === JSON.stringify([...want].sort((x, y) => x[0] - y[0])), `curve: one point a minute, the minute's last trade (${b.points.length} points from ${b.trades} trades)`);
  ok(b.trades === real.length, 'curve: the failed transaction is skipped');
  ok(b.points.every(([t], i, a) => i === 0 || t > a[i - 1][0]), 'curve: points oldest first');
  ok(b.complete === true && b.from === b.points[0][0], 'curve: fewer than 300 transactions, so the whole history (complete)');
  const bulk = calls.filter((c) => c.method === 'getTransactionsForAddress');
  ok(bulk.length === 1 && bulk[0].params[0] === CURVE && bulk[0].params[1].filters?.status === 'succeeded', 'curve: one bulk read of the curve, succeeded only');
  ok(!calls.some((c) => c.method === 'getTransaction' || c.method === 'getSignaturesForAddress'), 'curve: no per-transaction reads');
  ok(/s-maxage=15/.test(res.headers['cache-control']) && /stale-while-revalidate=300/.test(res.headers['cache-control']), 'curve: cached at the edge like the chart (15 s, swr 300)');
  const n = calls.length;
  await get();
  ok(calls.length === n, 'curve: a second request within 30 s is served from memory');
}
// graduated: the canonical PumpSwap pool
{
  const a = FIX.amm[0];
  const { get, calls } = await load({ graduated: true, txs: () => [a.tx] });
  const res = await get();
  ok(res.c === 200 && res.b.source === 'pumpswap' && res.b.points.length === 1 && Math.abs(res.b.points[0][1] / a.balancesPrice - 1) < 1e-3, 'graduated: reads the PumpSwap pool, its price matches the pool balances');
  ok(calls.find((c) => c.method === 'getTransactionsForAddress').params[0] === a.pool, 'graduated: the bulk read is of the record\'s ammPool');
}
// graduated, with the curve's saved history: curve minutes up to graduation, GeckoTerminal's minute closes
// after it, the chain's newest trades over those; graduation marked
{
  const a = FIX.amm[0];
  const g = Math.floor(a.tx.blockTime / 60) * 60 - 3600; // graduation an hour before the fixture's trade
  const curveHist = { curve: CURVE, graduated: { t: g + 11, tx: 'MIGRATE' }, points: [[g - 120, 1e-8], [g - 60, 2e-8], [g, 3e-8], [g + 60, 9e-9]] };
  const meta = { base: { address: FIX.coin }, quote: { address: 'So11111111111111111111111111111111111111112' } };
  const candles = [[g + 120, 0, 0, 0, 5e-8, 1], [g + 60, 0, 0, 0, 4e-8, 1], [g, 0, 0, 0, 3.5e-8, 1], [g - 60, 0, 0, 0, 1, 1]]; // newest first; one before graduation
  const { get, calls } = await load({ graduated: true, txs: () => [a.tx], curveHist, gt: () => ({ meta, data: { attributes: { ohlcv_list: candles } } }) });
  const b = (await get()).b;
  const m = new Map(b.points);
  ok(m.get(g - 120) === 1e-8 && m.get(g - 60) === 2e-8, 'history: the curve\'s minutes before graduation');
  ok(!m.has(g + 60) || m.get(g + 60) === 4e-8, 'history: no curve point after graduation');
  ok(m.get(g) === 3.5e-8 && m.get(g + 60) === 4e-8 && m.get(g + 120) === 5e-8 && m.get(g - 60) === 2e-8, 'history: geckoterminal closes from the graduation minute on, none before');
  const tick = ammTick(a.tx, a.pool);
  ok(m.get(Math.floor(a.tx.blockTime / 60) * 60) === tick.price, 'history: the chain\'s newest trade on top');
  ok(b.graduated?.t === g + 11 && b.graduated.tx === 'MIGRATE' && b.complete === true, 'history: graduation marked; complete');
  ok(b.points.every(([t], i, x) => i === 0 || t > x[i - 1][0]), 'history: points oldest first');
  ok(calls.filter((c) => c.method === 'gt').length === 1 && /currency=token&token=base/.test(calls.find((c) => c.method === 'gt').url), 'history: one geckoterminal read (SOL-quoted, coin as base)');
}
// graduated, geckoterminal down: the curve and the chain's newest trades still come
{
  const a = FIX.amm[0];
  const g = Math.floor(a.tx.blockTime / 60) * 60 - 3600;
  const { get } = await load({ graduated: true, txs: () => [a.tx], curveHist: { curve: CURVE, graduated: { t: g, tx: 'M' }, points: [[g - 60, 1e-8]] } });
  const b = (await get()).b;
  ok(b.points.length === 2 && b.points[0][1] === 1e-8 && b.complete === false, 'geckoterminal down: curve plus chain, not complete');
}
// candles of another market are not used
{
  const a = FIX.amm[0];
  const g = Math.floor(a.tx.blockTime / 60) * 60 - 3600;
  const meta = { base: { address: 'So11111111111111111111111111111111111111112' }, quote: { address: FIX.coin } };
  const { get } = await load({ graduated: true, txs: () => [a.tx], curveHist: { curve: CURVE, graduated: { t: g, tx: 'M' }, points: [] }, gt: () => ({ meta, data: { attributes: { ohlcv_list: [[g + 60, 0, 0, 0, 7, 1]] } } }) });
  ok(!(await get()).b.points.some(([, p]) => p === 7), 'geckoterminal candles quoted the other way round are left out');
}
// no bulk reads upstream: an error, never a per-transaction fallback
{
  const { get, calls } = await load({ bulk: false, txs: () => [] });
  const res = await get();
  ok(res.c === 503 && !calls.some((c) => c.method === 'getTransaction'), 'no bulk upstream: 503, no per-transaction reads');
}
// no curve in the record
{
  const { get } = await load({ pump: false, txs: () => [] });
  const res = await get();
  ok(res.c === 404, 'no pump.fun curve: 404');
}

for (const f of built) rmSync(f, { force: true });
console.log(`gt-pump: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
