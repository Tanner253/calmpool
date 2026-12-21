// The chart's stats on a pool with more history than one read (web-src/gt-api.mjs, offline, the RPC stubbed):
// pool age from the oldest end, sevenDays, 7-day sums only when the read reaches back a week, and a bound
// (firstTradeBefore) when the history is too long to reach. Also the share facts (lp).
import { build } from 'esbuild';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdirSync, rmSync } from 'node:fs';
const built = [];
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const P = 'CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw';
const dep = { cluster: 'devnet', programId: P, pool: 'POOL', vaultA: 'VA', vaultB: 'VB', mintA: 'MA', mintB: 'MB', decimalsA: 6, decimalsB: 9, lpMint: 'LPM', teamWallet: 'TEAM' };
let pass = 0, fail = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}`); if (c) pass++; else fail++; };

const keys = ['USER', 'POOL', 'VA', 'VB', 'SRC', 'DST', 'TOKEN', P];
const k = (n) => keys.indexOf(n);
const bal = (name, amt) => ({ accountIndex: k(name), uiTokenAmount: { amount: String(amt) } });
const swapTx = (t) => ({ slot: 1, blockTime: t, meta: { err: null, logMessages: [`Program ${P} invoke [1]`, 'Program log: calm:swap dir=b2a in=50000000 out=519595580571 fee_ppm=3000 vol=5263 drift=5263', `Program ${P} success`], innerInstructions: [], preTokenBalances: [bal('VA', 2_500_000_000_000n), bal('VB', 190_000_000n)], postTokenBalances: [], loadedAddresses: { writable: [], readonly: [] } }, transaction: { message: { accountKeys: keys, instructions: [{ programIdIndex: k(P), accounts: ['USER', 'POOL', 'VA', 'VB', 'SRC', 'DST', 'TOKEN'].map(k) }] } } });
const plainTx = (t) => ({ ...swapTx(t), meta: { ...swapTx(t).meta, logMessages: [`Program ${P} invoke [1]`, 'Program log: calm:init', `Program ${P} success`] } });

async function load(history) {
  // history: newest first, [{ signature, blockTime, swap }]
  const out = join(ROOT, 'data', 'cache', `gt-stats-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
  mkdirSync(dirname(out), { recursive: true });
  built.push(out);
  await build({ entryPoints: [join(ROOT, 'web-src', 'gt-api.mjs')], outfile: out, bundle: true, format: 'esm', platform: 'node', target: ['node20'], logLevel: 'warning', define: { __CALM_DEPLOYMENTS__: JSON.stringify({ devnet: dep }), __CALM_DEFAULT_CLUSTER__: '"devnet"' } });
  const by = new Map(history.map((h) => [h.signature, h]));
  const pool = Buffer.alloc(300); pool.writeBigUInt64LE(1_000_000n, 232);
  globalThis.fetch = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    const r = (result) => ({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result }) });
    if (method === 'getGenesisHash') return r('EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG');
    // a standard RPC: no bulk transaction reads (Helius' getTransactionsForAddress), so the chart reads them one by one
    if (method === 'getTransactionsForAddress') return { ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found' } }) };
    if (method === 'getSignaturesForAddress') {
      const { limit, before } = params[1];
      const start = before ? history.findIndex((h) => h.signature === before) + 1 : 0;
      return r(history.slice(start, start + limit).map((h) => ({ signature: h.signature, blockTime: h.blockTime, slot: 1, err: null })));
    }
    if (method === 'getTransaction') { const h = by.get(params[0]); return r(h.swap ? swapTx(h.blockTime) : plainTx(h.blockTime)); }
    if (method === 'getAccountInfo') return r({ value: { data: [pool.toString('base64'), 'base64'] } });
    if (method === 'getTokenSupply') return r({ value: { amount: '899000' } }); // 100,000 burned, 1,000 locked
    if (method === 'getTokenAccountsByOwner') return r({ value: [{ account: { data: { parsed: { info: { tokenAmount: { amount: '450000' } } } } } }] });
    throw new Error(`unexpected ${method}`);
  };
  const { default: h } = await import(pathToFileURL(out).href);
  return async () => { const res = { setHeader() {}, status(c) { this.c = c; return this; }, json(b) { this.b = b; return this; }, send(b) { this.b = b; return this; }, end(b) { this.b = b; return this; } }; await h({ method: 'GET', url: '/api/gt/chart', headers: { 'x-forwarded-for': `9.9.9.${Math.floor(Math.random() * 200)}` }, query: {} }, res); return typeof res.b === 'string' ? JSON.parse(res.b) : res.b; };
}
const now = Math.floor(Date.now() / 1000);
const hist = (n, newest, step, oldestPlain = 0) => Array.from({ length: n }, (_, i) => ({ signature: `S${i}`, blockTime: newest - i * step, swap: i < n - oldestPlain }));

// a busy pool: 2,500 transactions a minute apart over the last ~42 hours, the first two (init, deposit) not swaps
{
  const H = hist(2500, now - 10, 60, 2);
  const chart = await load(H);
  const b = await chart();
  ok(b.stats.complete === false, 'busy: 300 transactions do not reach back 24 h, complete=false');
  ok(b.stats.firstTradeTs === H[2497].blockTime, 'busy: the first trade found from the oldest end (the init and deposit skipped)');
  ok(b.stats.sevenDays === false && b.stats.fees7dSol === null && b.stats.volume7dSol === null, 'busy: under 7 days old, no 7-day sums');
  ok(b.stats.vol24hSol === b.stats.volumeSol24h, 'vol24hSol is the 24 h volume');
  ok(b.lp && b.lp.supply === '1000000' && b.lp.teamSharePct === 45 && b.lp.burnedSharePct === 10 && b.lp.permanentSharePct === 10.1, `lp: team 45%, burned 10% (${JSON.stringify(b.lp)})`);
}
// an old quiet pool: 120 transactions, a day apart: the whole history in one read
{
  const H = hist(120, now - 10, 86400, 2);
  const b = await (await load(H))();
  ok(b.stats.complete === true && b.stats.firstTradeTs === H[117].blockTime && b.stats.sevenDays === true, 'quiet: whole history read, first trade 117 days ago, sevenDays');
  ok(b.stats.fees7dSol > 0 && b.stats.volume7dSol > 0, 'quiet: 7-day sums given (the read reaches back a week)');
}
// history beyond 20 pages: no exact age, a bound instead
{
  const H = hist(21_500, now - 10, 40); // the 20 pages reach 9.3 days back
  const b = await (await load(H))();
  ok(b.stats.firstTradeTs === null && b.stats.firstTradeBefore <= H[19_999].blockTime, 'too long to reach: firstTradeTs null, bounded by the oldest seen');
  ok(b.stats.sevenDays === true, 'too long: the bound (over 7 days back) still settles sevenDays');
}
for (const f of built) rmSync(f, { force: true });
console.log(`gt stats: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
