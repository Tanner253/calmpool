// calm's market API (web-src/gt-api.mjs; events decoded by site-src/pool-events.mjs).
//   node tests/gt-adapter.mjs          offline: event decoding from synthetic transactions
//   node tests/gt-adapter.mjs --live   also the built functions (web/api/gt/*.js, node tools/calm-api-build.mjs)
//                                      against the deployment's cluster (CALM_RPC_URL if set): every route,
//                                      the full event history, the reserves after the last event equal to
//                                      the pool account's, and the chart's trades agreeing with the events
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { eventsFromTx, dec, ratio } from '../site-src/pool-events.mjs';

const ROOT = join(import.meta.dirname, '..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log(`  FAIL ${m}`); } };

// ── offline ──
const P = 'CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw';
const dep = { programId: P, pool: 'POOL', vaultA: 'VA', vaultB: 'VB', mintA: 'MA', mintB: 'MB', decimalsA: 6, decimalsB: 9 };
const keys = ['USER', 'POOL', 'VA', 'VB', 'SRC', 'DST', 'TOKEN', P, 'EVIL', 'POOL2', 'JUP'];
const k = (n) => keys.indexOf(n);
const bal = (name, amt) => ({ accountIndex: k(name), uiTokenAmount: { amount: String(amt) } });
const tx = ({ instructions, inner = [], logs, pre = [bal('VA', 2_500_000_000_000n), bal('VB', 190_000_000n)], err = null }) => ({
  slot: 1, blockTime: 1,
  meta: { err, logMessages: logs, innerInstructions: inner, preTokenBalances: pre, postTokenBalances: [], loadedAddresses: { writable: [], readonly: [] } },
  transaction: { message: { accountKeys: keys, instructions } },
});
const swapIx = (pool = 'POOL') => ({ programIdIndex: k(P), accounts: ['USER', pool, 'VA', 'VB', 'SRC', 'DST', 'TOKEN'].map(k) });

// a plain swap, SOL in
let ev = eventsFromTx(tx({
  instructions: [swapIx()],
  logs: [`Program ${P} invoke [1]`, 'Program log: calm:swap dir=b2a in=50000000 out=519595580571 fee_ppm=3000 vol=5263 drift=5263', `Program ${P} success`],
}), 'SIG', 7, dep);
ok(ev.length === 1 && ev[0].eventType === 'swap', 'one swap');
ok(ev[0].asset1In === '0.05' && ev[0].asset0Out === '519595.580571' && !ev[0].asset0In && !ev[0].asset1Out, `swap amounts ${JSON.stringify(ev[0])}`);
ok(ev[0].metadata.fees1In === '0.00015', `fee ${ev[0].metadata.fees1In}`);
ok(ev[0].reserves.asset0 === '1980404.419429' && ev[0].reserves.asset1 === '0.24', `reserves ${JSON.stringify(ev[0].reserves)}`);
ok(ev[0].priceNative === '0.000000096228686058209772032245', `price ${ev[0].priceNative}`);
ok(ev[0].txnIndex === 7 && ev[0].eventIndex === 0 && ev[0].maker === 'USER' && ev[0].pairId === 'POOL', 'indexes and maker');

// another program logging a fake eidos line, and a swap on another calm pool: neither counts
ev = eventsFromTx(tx({
  instructions: [{ programIdIndex: k('EVIL'), accounts: [] }, swapIx('POOL2'), swapIx()],
  logs: [
    'Program EVIL invoke [1]', 'Program log: calm:swap dir=a2b in=1 out=999999999 fee_ppm=1 vol=0 drift=0', 'Program EVIL success',
    `Program ${P} invoke [1]`, 'Program log: calm:swap dir=a2b in=5 out=7 fee_ppm=3000 vol=0 drift=0', `Program ${P} success`,
    `Program ${P} invoke [1]`, 'Program log: calm:swap dir=a2b in=1000000 out=75000 fee_ppm=3000 vol=0 drift=0', `Program ${P} success`,
  ],
}), 'SIG', 0, dep);
ok(ev.length === 1 && ev[0].asset0In === '1' && ev[0].asset1Out === '0.000075', `only our pool, only our program: ${JSON.stringify(ev)}`);
ok(ev[0].eventIndex === 1, `event index counts this program's events in the transaction (${ev[0]?.eventIndex})`);

// routed through another program (Jupiter-style CPI), then a deposit in the same transaction
ev = eventsFromTx(tx({
  instructions: [{ programIdIndex: k('JUP'), accounts: [] }, { programIdIndex: k(P), accounts: ['USER', 'POOL', 'VA', 'VB', 'X', 'USER', 'SRC', 'DST', 'TOKEN'].map((n) => (k(n) < 0 ? 0 : k(n))) }],
  inner: [{ index: 0, instructions: [swapIx()] }],
  logs: [
    'Program JUP invoke [1]', `Program ${P} invoke [2]`, 'Program log: calm:swap dir=a2b in=1000000 out=75000 fee_ppm=3000 vol=0 drift=0', `Program ${P} success`, 'Program JUP success',
    `Program ${P} invoke [1]`, 'Program log: calm:add a=2000000 b=150000 shares=12', `Program ${P} success`,
  ],
}), 'SIG', 3, dep);
ok(ev.length === 2 && ev[0].eventType === 'swap' && ev[1].eventType === 'join', `routed swap then join: ${ev.map((e) => e.eventType)}`);
ok(ev[1].amount0 === '2' && ev[1].amount1 === '0.00015' && ev[1].reserves.asset0 === '2500003' && ev[1].reserves.asset1 === '0.190075', `join ${JSON.stringify(ev[1])}`);

// a failed transaction, a truncated log
ok(eventsFromTx(tx({ instructions: [swapIx()], logs: [], err: { InstructionError: [0, 'x'] } }), 'S', 0, dep).length === 0, 'failed tx: no events');
ok(eventsFromTx(tx({ instructions: [swapIx()], logs: [`Program ${P} invoke [1]`, 'Log truncated'] }), 'S', 0, dep).length === 0, 'truncated log: no events');
// number formatting: no exponents, no trailing zeros
ok(dec(1n, 9) === '0.000000001' && dec(1000n, 3) === '1' && dec(0n, 6) === '0', 'dec');
ok(ratio(1n, 3n) === '0.333333333333333333333333333333' && ratio(76n, 1_000_000_000n) === '0.000000076', 'ratio');

// ── live ──
if (process.argv.includes('--live')) {
  const built = join(ROOT, 'web', 'api', 'gt', 'events.js');
  if (!existsSync(built)) throw new Error('build the functions first: node tools/calm-api-build.mjs');
  const D = JSON.parse(readFileSync(join(ROOT, 'web', 'data', process.env.CALM_CLUSTER === 'mainnet' ? 'deployment.mainnet.json' : 'deployment.json'), 'utf8'));
  const RPC = (process.env.CALM_RPC_URL || '').trim() || (D.cluster === 'mainnet' ? 'https://solana-rpc.publicnode.com' : 'https://api.devnet.solana.com');
  const call = async (route, q = '') => {
    const { default: h } = await import(`file://${join(ROOT, 'web', 'api', 'gt', `${route}.js`).replace(/\\/g, '/')}`);
    let code = 0, body = null;
    const res = { setHeader() {}, status(c) { code = c; return res; }, json(o) { body = o; return res; } };
    await h({ method: 'GET', url: `/api/gt/${route}${q}`, headers: { 'x-forwarded-for': 'test' } }, res);
    return { code, body };
  };
  const lb = await call('latest-block');
  ok(lb.code === 200 && lb.body.block.blockNumber > 0 && lb.body.block.blockTimestamp > 1.7e9 && lb.body.block.blockTimestamp < 2.2e9, `latest-block ${JSON.stringify(lb.body)}`);
  for (const m of [D.mintA, D.mintB]) {
    const a = await call('asset', `?id=${m}`);
    ok(a.code === 200 && a.body.asset.id === m && a.body.asset.name && a.body.asset.symbol && Number.isInteger(a.body.asset.decimals), `asset ${JSON.stringify(a.body)}`);
  }
  ok((await call('asset', '?id=11111111111111111111111111111111')).code === 404, 'other assets: 404');
  const pr = await call('pair', `?id=${D.pool}`);
  ok(pr.code === 200 && pr.body.pair.asset0Id === D.mintA && pr.body.pair.asset1Id === D.mintB && pr.body.pair.createdAtBlockNumber > 0, `pair ${JSON.stringify(pr.body)}`);
  ok((await call('pair', '?id=x')).code === 404, 'other pairs: 404');
  ok((await call('events', '?fromBlock=10&toBlock=5')).code === 400, 'reversed range: 400');
  const from = pr.body.pair.createdAtBlockNumber, to = lb.body.block.blockNumber;
  const evs = await call('events', `?fromBlock=${from}&toBlock=${to}`);
  ok(evs.code === 200 && Array.isArray(evs.body.events), `events ${evs.code} ${JSON.stringify(evs.body).slice(0, 200)}`);
  const E = evs.body.events || [];
  const seen = new Set();
  for (const e of E) {
    const id = `${e.block.blockNumber}/${e.txnIndex}/${e.eventIndex}`;
    ok(!seen.has(id), `unique ${id}`); seen.add(id);
    if (e.eventType === 'swap') ok(Number(e.priceNative) > 0 && ((e.asset0In && e.asset1Out && !e.asset1In && !e.asset0Out) || (e.asset1In && e.asset0Out && !e.asset0In && !e.asset1Out)), `swap shape ${JSON.stringify(e)}`);
  }
  // the reserves after the last event equal the pool account's own
  const pool = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [D.pool, { encoding: 'base64', commitment: 'finalized' }] }) }).then((r) => r.json());
  const d = Buffer.from(pool.result.value.data[0], 'base64');
  const ra = dec(d.readBigUInt64LE(216), D.decimalsA), rb = dec(d.readBigUInt64LE(224), D.decimalsB);
  const last = E.at(-1);
  ok(last && last.reserves.asset0 === ra && last.reserves.asset1 === rb, `reserves after the last event ${JSON.stringify(last?.reserves)} = pool ${ra} / ${rb}`);
  // the site's own routes
  const ch = await call('chart');
  const swaps = E.filter((e) => e.eventType === 'swap');
  ok(ch.code === 200 && ch.body.trades.length === swaps.length && ch.body.pool.length === E.length, `chart: ${ch.body?.trades?.length} trades, ${ch.body?.pool?.length} points vs ${swaps.length} swaps, ${E.length} events`);
  ok(ch.body.trades.every((t, i) => t.sig === swaps[i].txnId && (t.side === 'sell') === Boolean(swaps[i].asset0In) && t.coin === (swaps[i].asset0In || swaps[i].asset0Out) && t.sol === (swaps[i].asset1In || swaps[i].asset1Out)), 'chart trades match the events');
  ok(ch.body.trades.every((t) => t.feePct > 0 && t.feePct <= 10), 'every fee within the 10% cap');
  const sum = ch.body.trades.filter((t) => t.t >= Date.now() / 1000 - 86400).reduce((a, t) => a + Number(t.sol), 0);
  ok(Math.abs(ch.body.stats.volumeSol24h - sum) < 1e-9, `24h volume ${ch.body.stats.volumeSol24h} = sum of trades ${sum}`);
  const px = await call('price');
  ok(px.code === 200 && px.body.solUsd > 1 && px.body.solUsd < 100000 && ['coinbase', 'kraken'].includes(px.body.source), `price ${JSON.stringify(px.body)}`);
  const ho = await call('holders');
  ok(ho.code === 200 && Number.isInteger(ho.body.holders) && ho.body.holders >= 1 && ho.body.accounts >= ho.body.holders, `holders ${JSON.stringify(ho.body)}`);
  { // a path no route matches, sent to one of the functions
    const { default: h } = await import(`file://${join(ROOT, 'web', 'api', 'gt', 'chart.js').replace(/\\/g, '/')}`);
    let code = 0; const res = { setHeader() {}, status(c) { code = c; return res; }, json() { return res; } };
    await h({ method: 'GET', url: '/api/gt/nope', headers: { 'x-forwarded-for': 'test' } }, res);
    ok(code === 404, 'unknown route: 404');
  }
  console.log(`  live: ${E.length} events (${E.map((e) => e.eventType).join(', ')}) from slot ${from} to ${to}`);
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
