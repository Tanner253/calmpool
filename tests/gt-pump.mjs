// /api/gt/pump (web-src/gt-api.mjs), offline, the RPC stubbed with real mainnet transactions
// (tests/fixtures/pump-ticks.json): the curve's TradeEvent and PumpSwap's Buy/Sell events give the price each
// trade left behind (PumpSwap's checked against what each trade really got), one point a minute, failed
// transactions skipped, only succeeded ones asked for, no per-transaction reads, at most 3 bulk reads, cached; graduated reads the PumpSwap pool; no curve is a 404.
import { build } from 'esbuild';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import { curveTick, ammTick, ammTrades } from '../site-src/venue-legs.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'pump-ticks.json'), 'utf8'));
const P = 'CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw', CURVE = '3S1jbAQkzXVxbhfprQiLYvontsPLBaRXLtz3qUoMPZ9Q';
let pass = 0, fail = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}`); if (c) pass++; else fail++; };
const built = [];

// the decoders on their own
for (const c of FIX.curve) { const k = curveTick(c.tx, FIX.coin); ok(k && k.price === c.expect.price && k.t === c.tx.blockTime, `curve tick ${c.tx.transaction.signatures[0].slice(0, 8)}: ${k?.price.toExponential(4)} SOL a coin, at the block's time`); }
ok(curveTick(FIX.curve[0].tx, 'So11111111111111111111111111111111111111112') === null, 'a curve trade of another coin gives no tick');
// balancesPrice is the vaults' alone: PumpSwap quotes on the quote vault plus its virtual reserve
const withVirtual = (k, a) => a.balancesPrice * (1 + Number(k.virtualQuote) / Number(k.quote));
for (const a of FIX.amm) { const k = ammTick(a.tx, a.pool); ok(k && k.virtualQuote > 0n && Math.abs(k.price / withVirtual(k, a) - 1) < 1e-3, `PumpSwap ${a.side} ${a.tx.transaction.signatures[0].slice(0, 8)}: matches the pool's post-trade balances and virtual reserve (${((k.price / withVirtual(k, a) - 1) * 100).toFixed(4)}%)`); }
// PumpSwap prices a trade on its vault plus the pool's virtual quote reserve, both in the event: on each real
// trade, the constant product on those reserves gives the exact amount the trade got (the vault alone does not)
for (const a of FIX.amm) {
  const [k] = ammTrades(a.tx, a.pool), tick = ammTick(a.tx, a.pool), name = `PumpSwap ${a.side} ${a.tx.transaction.signatures[0].slice(0, 8)}`;
  const net = k.buy ? k.sol - k.fee : k.sol, want = k.buy ? (k.base * net) / (k.quote + net) : (k.quote * k.coin) / (k.base + k.coin), got = k.buy ? k.coin : k.sol;
  ok(k.buy === (a.side === 'buy') && Math.abs(Number(want - got) / Number(got)) < 1e-6, `${name}: the reserves in the event give the trade's exact output`);
  ok(tick.price === Number(k.quote2) / Number(k.base2) / 1000 && tick.t === k.t, `${name}: the tick is the price those reserves leave behind`);
  ok(k.bps > 0 && Math.abs(Number(k.fee) / Number(k.buy ? net : k.sol) - k.bps / 1e4) < 1e-6, `${name}: the fee charged is the event's ${k.bps} bps`);
}
ok(ammTick(FIX.amm[0].tx, CURVE) === null, 'a PumpSwap trade on another pool gives no tick');

async function load({ graduated = false, ammPool = FIX.amm[0].pool, coin = FIX.coin, pump = true, txs, bulk = true, curveHist = null, gt = null }) {
  const dep = { cluster: 'mainnet', programId: P, pool: 'POOL', mintA: coin, mintB: 'So11111111111111111111111111111111111111112', decimalsA: 6, decimalsB: 9, graduated,
    ...(pump ? { pump: { curve: CURVE, curveAtas: [], coinSide: 'A', ammPool } } : {}) };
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
  const get = async (q = '?tape=1') => { const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.c = c; return this; }, json(b) { this.b = b; return this; } }; await h({ method: 'GET', url: `/api/gt/pump${q}`, headers: { 'x-forwarded-for': `8.8.8.${Math.floor(Math.random() * 200)}` }, query: {} }, res); return res; };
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
  ok(b.tape === null, 'curve: no tape before graduation');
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
  ok(res.c === 200 && res.b.source === 'pumpswap' && res.b.points.length === 1 && res.b.points[0][1] === ammTick(a.tx, a.pool).price, 'graduated: reads the PumpSwap pool, its price is the trade\'s');
  ok(calls.find((c) => c.method === 'getTransactionsForAddress').params[0] === a.pool, 'graduated: the bulk read is of the record\'s ammPool');
}
// graduated: `pool`, PumpSwap's reserves as its newest trade left them (real $calm trades)
{
  const C = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'calm-amm.json'), 'utf8')), newest = [...C.txs].reverse();
  const run = async (txs) => (await (await load({ graduated: true, ammPool: C.pool, coin: C.coin, txs: () => txs })).get()).b;
  const b = await run(newest), p = b.pool, t = C.txs.at(-1);
  ok(p && p.sig === t.transaction.signatures[0] && p.slot === t.slot && p.t === t.blockTime, 'pool: the newest trade\'s signature, slot and time');
  ok(p.base === C.read.base && BigInt(p.quote) + BigInt(p.virtualQuote) === BigInt(C.read.quoteVault) + BigInt(C.read.virtualQuote) && p.supply === C.read.supply && JSON.stringify(p.fees) === JSON.stringify(C.read.fees), 'pool: reserves, supply and fees as the chain held them right after it');
  ok(b.points.at(-1)[1] === (Number(p.quote) + Number(p.virtualQuote)) / Number(p.base) / 1000, 'pool: the last point is its price');
  // liquidity added after the newest trade: the trade no longer says what the pool holds
  const other = { ...t, slot: t.slot + 1, transaction: { ...t.transaction, signatures: ['ADD'] }, meta: { ...t.meta, innerInstructions: [], preTokenBalances: t.meta.postTokenBalances } };
  const moved = JSON.parse(JSON.stringify(other)); for (const x of moved.meta.postTokenBalances) x.uiTokenAmount.amount = `${x.uiTokenAmount.amount}0`;
  ok((await run([moved, ...newest])).pool === null, 'pool: null once something other than a trade moved the coin in its vault');
  ok((await run([other, ...newest])).pool?.sig === p.sig, 'pool: a transaction that moved nothing changes nothing');
  ok((await run([])).pool === null, 'pool: null with no trade read');
}
// graduated: the tape, every trade of the same read in chain order, compact (web-src/shadow.mjs reads it)
{
  const a = FIX.amm[0], sig = a.tx.transaction.signatures[0];
  const at = (slot, i, name) => ({ ...a.tx, slot, transactionIndex: i, transaction: { ...a.tx.transaction, signatures: [name] } });
  // newest first, as the upstream gives them, a failed one among them
  const { get, calls } = await load({ graduated: true, txs: () => [at(902, 4, 'D'), failed(at(901, 9, 'X')), at(901, 7, 'C'), at(901, 2, 'B'), { ...a.tx, slot: 900 }] });
  const { b } = await get();
  const f = b.tape?.fields, row = (n) => Object.fromEntries(f.map((k, i) => [k, b.tape.rows[n][i]]));
  const [k] = ammTrades(a.tx, a.pool);
  { const bare = (await get('')).b; ok(!('tape' in bare) && bare.trades === b.trades && JSON.stringify(bare.pool) === JSON.stringify(b.pool), 'without ?tape=1 the answer leaves the trades out and keeps the rest'); }
  ok(b.tape.rows.length === 4 && b.trades === 4, 'tape: one row a trade, the failed one left out');
  ok(JSON.stringify(b.tape.rows.map((_, n) => { const r = row(n); return [r.slot, r.i, r.sig]; })) === JSON.stringify([[900, a.tx.transactionIndex ?? null, sig], [901, 2, 'B'], [901, 7, 'C'], [902, 4, 'D']]), 'tape: chain order, oldest first, with the slot and the place in it');
  const r = row(0);
  ok(r.t === a.tx.blockTime && r.sell === 0 && r.sol === Number(k.sol) && r.coin === Number(k.coin) && r.base === Number(k.base) && r.quote === Number(k.quote) && r.fee === Number(k.fee) && r.bps === k.bps, 'tape: the side, both amounts, the reserves before it and the fee PumpSwap charged');
  ok(b.tape.rows.flat().every((v) => v === null || typeof v === 'string' || Number.isSafeInteger(v)), 'tape: every number is an exact integer');
  ok(calls.filter((c) => c.method === 'getTransactionsForAddress').length === 1 && !calls.some((c) => c.method === 'getTransaction'), 'tape: no upstream read of its own');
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
