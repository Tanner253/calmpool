// The Fee Lab (/lab): its simulator, its market preparation and its data function, offline.
//   node tests/fee-lab.mjs
// 1. The committed WebAssembly simulator (site-src/fee-lab/calm-sim.wasm) is built from the current
//    sources, and it prints exactly what the native calm-sim prints for the same market and genomes
//    (when a native build is present: the loop's target/*/release/calm-sim).
// 2. prepare(): the 6-hour window trimming and the market text.
// 3. /api/fee-lab with a fake GeckoTerminal: pool choice, validation, limits, upstream failures.
import { readFileSync, existsSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as G from '../engine/genome.mjs';
import { marketText } from '../engine/market.mjs';
import { prepare } from '../site-src/fee-lab-core.mjs';
import handler, { pickPool, allow, resetCache, setFeeReader } from '../site-src/fee-lab-api.mjs';
import { parseShare, simRun, prepare as prep2, defaultFee, liveGenOf, netOf } from '../site-src/fee-lab-core.mjs';
import { verify } from '../site-src/lab-sign.mjs';
import { hexOf, flat } from '../engine/genome.mjs';
process.env.CALM_SITE_ORIGIN ||= 'https://site.test';

const ROOT = join(import.meta.dirname, '..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log(`  FAIL ${m}`); } };

// ── 1. the simulator ──
const check = spawnSync(process.execPath, [join(ROOT, 'tools', 'sim-wasm.mjs'), '--check'], { encoding: 'utf8' });
ok(check.status === 0, `committed calm-sim.wasm matches its sources (${check.stdout.trim()})`);

const { instance } = await WebAssembly.instantiate(readFileSync(join(ROOT, 'site-src', 'fee-lab', 'calm-sim.wasm')));
const X = instance.exports;
const wasm = (req) => {
  const b = new TextEncoder().encode(req);
  const p = X.alloc(b.length);
  new Uint8Array(X.memory.buffer, p, b.length).set(b);
  const code = X.run(p, b.length);
  return { code, out: new TextDecoder().decode(new Uint8Array(X.memory.buffer, X.out_ptr(), X.out_len())) };
};

// a synthetic two-pool market, deterministic
let seed = 12345;
const u = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const lines = [];
for (const [id, fee, n] of [['a', 2500, 1500], ['b', 12500, 760]]) {
  lines.push(`pool ${id} ${fee}`, 'sizes ' + Array.from({ length: 30 }, () => (u() * 0.004 + 1e-5).toPrecision(5)).join(' '));
  let px = 1;
  for (let i = 0; i < n; i++) {
    const o = px, c = px * Math.exp((u() - 0.5) * 0.03), h = Math.max(o, c) * (1 + u() * 0.01), l = Math.min(o, c) * (1 - u() * 0.01);
    lines.push(`m ${o} ${h} ${l} ${c} ${(u() < 0.3 ? 0 : u() * 0.05).toPrecision(5)}`);
    px = c;
  }
}
const market = lines.join('\n') + '\n';
const lineage = '45470100b1050000a086010027050000150000000d0b0000400200006a140000580f0000d275000024110000a086010005000000350000005e000000780000000c060000ea000000a01a0000ac030000';
const genomes = [lineage, ...[2500, 12500].map((f) => G.hexOf(G.flat(f))), 'zz'];
const scored = wasm(`score all 150\n${genomes.join('\n')}\n---\n${market}`);
const rows = scored.out.trim().split('\n').map((l) => JSON.parse(l));
ok(scored.code === 0 && rows.length === 4, 'wasm score: one line per genome');
ok(rows.slice(0, 3).every((r) => Number.isFinite(r.score) && r.pools.length === 2 && r.pools[0].windows.length === 4), 'wasm score: per-pool scores and windows');
ok(rows[3].error === 'invalid genome', 'wasm score: a bad genome is reported, not fatal');
ok(wasm('score all 10\n---\n').code === 1, 'wasm: slots per minute out of range is refused');
ok(wasm('nonsense').out.startsWith('error: '), 'wasm: a request without a market is refused');

const native = ['x86_64-pc-windows-gnu/release/calm-sim.exe', 'release/calm-sim.exe', 'release/calm-sim'].map((p) => join(ROOT, 'target', p)).find(existsSync);
if (native) {
  const dir = mkdtempSync(join(tmpdir(), 'eidos-lab-'));
  const mf = join(dir, 'market.txt');
  writeFileSync(mf, market);
  for (const [mode, spm] of [['score', 150], ['score', 157], ['trace', 150]]) {
    const n = spawnSync(native, [mode, mf, 'all', '--slots-per-min', String(spm)], { input: genomes.join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 26 });
    const w = wasm(`${mode} all ${spm}\n${genomes.join('\n')}\n---\n${market}`);
    ok(n.status === 0 && n.stdout === w.out, `wasm ${mode} at ${spm} slots a minute prints exactly what the native simulator prints`);
  }
  rmSync(dir, { recursive: true, force: true });
} else console.log('  (no native calm-sim build: the byte-for-byte comparison with it is skipped)');

// ── 2. prepare() ──
const t0 = 1_797_000_000;
const pool = { name: 'X / SOL', dex: 'pumpswap', address: 'P', baseSymbol: 'X', quoteSymbol: 'SOL', tvlUsd: 10_000, quoteUsd: 100 };
const candlesFor = (minutes) => Array.from({ length: minutes }, (_, i) => [t0 + i * 60, 1, 1.01, 0.99, 1 + (i % 7) / 1000, i % 3 ? 2 : 0]);
const trades = [{ t: t0, usd: 50, side: 'buy' }, { t: t0 + 60, usd: 0, side: 'sell' }, { t: t0 + 120, usd: 500, side: 'sell' }];
const mins = (p) => p.market.split('\n').filter((l) => l.startsWith('m ')).length;
let p = prepare({ pool, candles: candlesFor(1100), trades }, 2500);
ok(p.windows === 2 && mins(p) === 720, `1,100 minutes: two windows, the latest 720 minutes (${p.windows}, ${mins(p)})`);
ok(p.market.startsWith('pool pool 2500\nsizes 0.0050000 0.050000\n'), 'market text: the pool line and the trade sizes as fractions of depth (zero-size trades dropped)');
p = prepare({ pool, candles: candlesFor(1500), trades }, 2500);
ok(p.windows === 4, `1,500 minutes: four windows (${p.windows})`);
p = prepare({ pool, candles: candlesFor(1100 + 360), trades }, 2500);
ok(p.windows === 4, `1,460 minutes: four windows (${p.windows})`);
p = prepare({ pool, candles: candlesFor(3 * 360 + 10), trades }, 2500);
ok(p.windows === 2, `1,090 minutes: three windows round down to two (${p.windows})`);
p = prepare({ pool, candles: candlesFor(400), trades }, 2500);
ok(p.windows === 1 && mins(p) === 360, 'a young pool (400 minutes): one window');
ok(prepare({ pool, candles: candlesFor(300), trades }, 2500).error?.includes('6 hours'), 'under 6 hours: refused, saying why');
ok(prepare({ pool: { ...pool, tvlUsd: 0 }, candles: candlesFor(800), trades }, 2500).error, 'no depth: refused');
ok(marketText([{ id: 'q', feeRef: 100, sizeFracs: [0.001], tvlQuote: 10, minutes: [[1, 2, 0.5, 1.5, 5]] }]) === 'pool q 100\nsizes 0.0010000\nm 1 2 0.5 1.5 0.50000\n', 'marketText: the format calm-sim parses');

// ── 3. /api/fee-lab ──
const MINT = '4SEbZXjtYpsxCeMPnoswTH3iGezRjsNs4UHLh5Depump';
const poolJ = (addr, base, depth, dex = 'pumpswap') => ({
  attributes: { address: addr, name: 'X / SOL', reserve_in_usd: String(depth), volume_usd: { h24: '1000' }, quote_token_price_usd: '150', pool_fee_percentage: null, pool_created_at: '2026-12-01T00:00:00Z' },
  relationships: { base_token: { data: { id: `solana_${base}` } }, quote_token: { data: { id: 'solana_So11111111111111111111111111111111111111112' } }, dex: { data: { id: dex } } },
});
function fakeGT({ status = {} } = {}) {
  const calls = [];
  const f = async (url) => {
    if (url.startsWith(`${process.env.CALM_SITE_ORIGIN}/assets/calm-sim.wasm`)) return { ok: true, status: 200, arrayBuffer: async () => readFileSync(join(ROOT, 'site-src', 'fee-lab', 'calm-sim.wasm')) };
    if (url.startsWith(`${process.env.CALM_SITE_ORIGIN}/data/lineage.json`)) return { ok: true, status: 200, json: async () => JSON.parse(readFileSync(join(ROOT, 'site', 'data', 'lineage.json'), 'utf8')) };
    calls.push(url);
    const path = url.replace('https://api.geckoterminal.com/api/v2/networks/solana', '');
    const route = Object.keys(status).find((k) => path.includes(k));
    if (route) return { ok: false, status: status[route], json: async () => ({}) };
    const J = (body) => ({ ok: true, status: 200, json: async () => body });
    if (path.startsWith(`/tokens/${MINT}/pools`)) return J({ data: [poolJ('SHALLOW', MINT, 10), poolJ('DEEP', MINT, 5000), poolJ('OTHER', 'Y', 99999)] });
    if (path.startsWith('/tokens/')) return { ok: false, status: 404, json: async () => ({}) };
    if (path.startsWith('/pools/DEEP/ohlcv')) {
      const before = Number(new URL(url).searchParams.get('before_timestamp'));
      const list = Array.from({ length: 1000 }, (_, i) => [before - 60 * (i + 1), 1, 1, 1, 1, 1]);
      return J({ data: { attributes: { ohlcv_list: list } }, meta: { base: { symbol: 'X' }, quote: { symbol: 'SOL' } } });
    }
    if (path.startsWith('/pools/DEEP/trades')) return J({ data: [{ attributes: { block_timestamp: '2026-12-18T00:00:00Z', volume_in_usd: '12.5', kind: 'buy' } }] });
    return { ok: false, status: 404, json: async () => ({}) };
  };
  f.calls = calls;
  return f;
}
const call = async (q, fetchImpl, ip = '1.1.1.1') => {
  const out = { headers: {} };
  const res = { setHeader: (k, v) => { out.headers[k.toLowerCase()] = v; }, status(c) { out.code = c; return this; }, json(b) { out.body = b; return this; } };
  await handler({ method: 'GET', query: { q }, headers: { 'x-forwarded-for': ip } }, res, fetchImpl);
  return out;
};
resetCache();
process.env.EIDOS_LAB_KEY = 'test-lab-key';
// fees from chain, stood in for: DEEP reads 0.30% (PumpSwap events), anything else can't be read
const feeCalls = [];
setFeeReader(async (addr, dex) => { feeCalls.push([addr, dex]); return addr === 'DEEP' ? { ppm: 3000, dynamic: false, source: 'PumpSwap swap events' } : { error: 'not a pool type the board can read' }; });
let f = fakeGT();
let r = await call(MINT, f);
ok(r.body.pool.feePpm === 3000 && r.body.pool.feeSource === 'PumpSwap swap events' && r.body.pool.feeError === null && feeCalls[0]?.[0] === 'DEEP' && feeCalls[0]?.[1] === 'pumpswap', `the pool's fee is read from chain, for the pool found (${JSON.stringify(r.body.pool)})`);
ok(!('feePct' in r.body.pool), 'no fee figure from GeckoTerminal or a venue default');
ok(parseShare(r.body.share?.r)?.chain === true && parseShare(r.body.share?.r)?.fee === 3000, 'the share link carries the chain fee, marked as read from chain');
{
  const sh = r.body.share, ps = parseShare(sh?.r);
  ok(ps && verify(MINT, sh.n, ps.fields, ps.sig) && !verify(MINT, sh.n, ps.fields.replace(/^\d+/, '99'), ps.sig) && !verify('OTHER', sh.n, ps.fields, ps.sig), `a fresh read carries a signed headline; a changed field or address fails (${sh?.r})`);
  // the headline is what the page shows: the same rows scored beside the page's three flat alternatives
  const gen = liveGenOf(JSON.parse(readFileSync(join(ROOT, 'site', 'data', 'lineage.json'), 'utf8')));
  const fee = defaultFee(r.body.pool), p = prep2(r.body, fee);
  const page = simRun(instance.exports, 'score', 'all', gen.spm, [gen.genome, hexOf(flat(fee)), hexOf(flat(2500)), hexOf(flat(5000)), hexOf(flat(10000))], p.market);
  ok(ps && ps.gen === gen.gen && ps.fee === fee && ps.eNet === Math.round(netOf(page[0], p.windows) * 100) && ps.fNet === Math.round(netOf(page[1], p.windows) * 100) && ps.hours === p.windows * 6, `the signed headline matches the page's own rows (${ps?.eNet} vs ${Math.round(netOf(page[0], p.windows) * 100)})`);
}
ok(r.code === 200 && r.body.pool.address === 'DEEP', `a mint resolves to its deepest pool with the mint as base (${r.body?.pool?.address})`);
ok(r.body.candles.length === 2000 && r.body.candles[0][0] < r.body.candles[1][0], `two pages of candles, oldest first (${r.body.candles.length})`);
ok(r.body.trades[0].usd === 12.5 && r.body.pool.quoteUsd === 150 && r.body.pool.baseSymbol === 'X', 'trades, quote price and symbols');
ok(/s-maxage=600/.test(r.headers['cache-control']), 'success is cached at the edge');
ok(f.calls.length === 4, `four upstream calls for a mint (${f.calls.length})`);
f = fakeGT();
r = await call(MINT, f, '1.1.1.2');
ok(r.code === 200 && f.calls.length === 0 && !r.body.stale, `a second ask within ten minutes is served from memory (${f.calls.length} upstream calls)`);
{
  resetCache();
  const g = fakeGT();
  const [a, b] = await Promise.all([call(MINT, g, '1.1.1.3'), call(MINT, g, '1.1.1.4')]);
  ok(a.code === 200 && b.code === 200 && g.calls.length === 4, `two visitors asking at once share one lookup (${g.calls.length} upstream calls)`);
  const _now = Date.now;
  Date.now = () => _now() + 11 * 60_000; // past fresh: the next ask goes upstream, and upstream is busy
  r = await call(MINT, fakeGT({ status: { '/trades': 429 } }), '1.1.1.5');
  ok(r.code === 200 && r.body.stale === true && r.body.pool.address === 'DEEP' && /s-maxage=60\b/.test(r.headers['cache-control']), `busy upstream with an earlier read: that read, marked stale (${r.code})`);
  const h = fakeGT();
  r = await call(MINT, h, '1.1.1.6');
  ok(r.code === 200 && r.body.stale === true && h.calls.filter((u) => u.includes('geckoterminal')).length === 0, 'after two 429s: no upstream calls for a while, the earlier read meanwhile');
  Date.now = _now;
  resetCache();
}
{
  const snap = { pool: { address: 'SNAP' }, candles: [[1, 1, 1, 1, 1, 1]], trades: [], fetchedAt: 1 };
  const inner = fakeGT({ status: { '/tokens/': 429 } });
  const s2 = async (url, o) => (url.endsWith(`/data/fee-lab/${MINT}.json`) ? { ok: true, status: 200, json: async () => snap } : inner(url, o));
  r = await call(MINT, s2, '1.1.1.7');
  ok(r.code === 200 && r.body.stale === true && r.body.pool.address === 'SNAP', `busy upstream, nothing in memory: the loop's snapshot (${r.code})`);
  resetCache();
}
ok(pickPool([poolJ('A', 'Z', 5), poolJ('B', 'Z', 50)], MINT).attributes.address === 'B', 'no pool with the mint as base: the deepest');
r = await call('not-an-address', fakeGT(), '2.2.2.2');
ok(r.code === 400 && r.body.error.code === 400, 'a bad address: 400, nothing fetched');
r = await call('9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin', fakeGT(), '3.3.3.3');
ok(r.code === 404, 'unknown address: 404');
let unhandled = 0;
const onU = () => { unhandled++; };
process.on('unhandledRejection', onU);
resetCache();
r = await call(MINT, fakeGT({ status: { '/trades': 429 } }), '4.4.4.4');
await new Promise((res) => setTimeout(res, 20));
ok(r.code === 503 && /minute/i.test(r.body.error.message) && unhandled === 0, `upstream 429 on trades, twice: 503, no unhandled rejection (${r.code}, ${unhandled})`);
{
  const inner = fakeGT();
  let first = true;
  resetCache();
  const once = async (url, o) => { if (first && url.includes('/trades')) { first = false; return { ok: false, status: 429, json: async () => ({}) }; } return inner(url, o); };
  r = await call(MINT, once, '8.8.8.8');
  ok(r.code === 200, `one upstream 429 is retried (${r.code})`);
}
{
  resetCache();
  const inner = fakeGT();
  const seen = { gt: 0, cg: 0, key: 0 };
  const k = async (url, o) => {
    if (url.startsWith('https://api.geckoterminal.com')) { seen.gt++; return { ok: false, status: 429, json: async () => ({}) }; }
    if (url.startsWith('https://api.coingecko.com/api/v3/onchain/networks/solana')) { seen.cg++; if (o?.headers?.['x-cg-demo-api-key'] === 'test-key') seen.key++; return inner(url.replace('https://api.coingecko.com/api/v3/onchain/networks/solana', 'https://api.geckoterminal.com/api/v2/networks/solana'), o); }
    return inner(url, o);
  };
  process.env.CG_DEMO_KEY = 'test-key';
  r = await call(MINT, k, '9.9.9.9');
  delete process.env.CG_DEMO_KEY;
  ok(r.code === 200 && !r.body.stale && seen.cg === 4 && seen.key === 4 && seen.gt === 4, `with a Demo key, each keyless 429 is made again under the key (${r.code}, keyless ${seen.gt}, key ${seen.cg})`);
}
resetCache();
r = await call(MINT, fakeGT({ status: { '/ohlcv': 500 } }), '5.5.5.5');
ok(r.code === 502, `upstream failure: 502 (${r.code})`);
process.off('unhandledRejection', onU);
{
  resetCache();
  const out = { headers: {} };
  const res = { setHeader: (k, v) => { out.headers[k.toLowerCase()] = v; }, status(c) { out.code = c; return this; }, json(b) { out.body = b; return this; } };
  const g = fakeGT();
  await handler({ method: 'GET', query: { q: MINT }, headers: { 'x-forwarded-for': '10.0.0.1', 'x-eidos-cache-only': '1' } }, res, g);
  ok(out.code === 404 && g.calls.filter((u) => u.includes('geckoterminal')).length === 0 && out.headers['cache-control'] === 'no-store', `cache-only with nothing kept: 404, no upstream call (${out.code}, ${g.calls.length})`);
}
let last;
for (let i = 0; i < 7; i++) last = allow('6.6.6.6', 1_000_000);
ok(last === false && allow('7.7.7.7', 1_000_000) === true, 'six lookups a minute per visitor');

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
