// The Fee Lab board (/lab/board), once a day in the loop's idle time, for the mainnet site only.
// 1. GeckoTerminal's Solana pools by 24-hour volume (ten pages, the top 200, through
//    engine/fetch.mjs's paced, retrying read). Pools under $25k of liquidity, of a type whose fee
//    can't be read from chain, or younger than a day are passed over without a further call
//    (site-src/lab-board.mjs passOver).
// 2. Each pool's own fee, from chain (loop/lib/pool-fees.mjs). No assumed fees: a fee that can't be
//    read passes the pool over, named.
// 3. Its candles and trades: the live site's /api/fee-lab first (its own rate limits, stale reads and
//    retries), else the same lookup run here (site-src/fee-lab-api.mjs), its GeckoTerminal calls paced
//    6.5 s apart like the archive's. One pool every 15 s.
// 4. The Fee Lab's replay of Gen I and the pool's own flat fee over its latest 6-hour windows, with the
//    board's bounds (a day of history, a 10x price range, $500 a day), and the signed share link of
//    that result (site-src/lab-sign.mjs, keys/lab-sign.key read into this process only).
// 5. A rule bred for the pool: the loop's genetic search (engine/evolve.mjs, no Claude), from Gen I,
//    on the earlier three quarters of the windows; the latest quarter is held out, as in the loop. The
//    loop's gate decides what stands: the bred rule if it beats Gen I on the held-out windows, else
//    Gen I is kept. That rule's held-out net is compared with the pool's own flat fee on the same
//    windows.
// 6. The first 20 pools, to <site data>/lab-board.json (site-src/lab-board.mjs buildBoard).
// Nothing here signs a transaction or spends anything.
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { siteData, ROOT } from './paths.mjs';
import { lookup } from '../../site-src/fee-lab-api.mjs';
import { prepare, simRun, netOf, liveGenOf, shareFields } from '../../site-src/fee-lab-core.mjs';
import { sign } from '../../site-src/lab-sign.mjs';
import { toSimInput } from '../../engine/market.mjs';
import { evolve, sim } from '../../engine/evolve.mjs';
import * as G from '../../engine/genome.mjs';
import { cluster, connection } from './chain.mjs';
import { siteCluster } from './net.mjs';
import { gtGet } from '../../engine/fetch.mjs';
import { readFee } from './pool-fees.mjs';
import { buildBoard, passOver, BOARD_SIZE, summary, MIN_HOURS, MAX_RANGE, MAX_NET } from '../../site-src/lab-board.mjs';
import { priceRange } from '../../site-src/bred.mjs';
import { siteOrigin } from '../../site-src/origin.mjs';

export { priceRange };

const GT = 'https://api.geckoterminal.com/api/v2/networks/solana';
const ORIGIN = siteOrigin; // CALM_SITE_ORIGIN
const EVERY_MS = Number(process.env.EIDOS_BOARD_HOURS || 24) * 3600_000;
const RETRY_MS = 2 * 3600_000; // after a run that couldn't fill the board
const GAP_MS = Number(process.env.EIDOS_BOARD_GAP_MS || 15_000);
const STALE_OK_MS = 6 * 3600_000; // a stale read older than this is not today's board
export const boardFile = () => join(siteData(), 'lab-board.json');
let lastTry = 0;

/** Due: a day since the last board (and two hours since a failed try). */
export function due(now = Date.now()) {
  if (now - lastTry < RETRY_MS) return false;
  try { return now - JSON.parse(readFileSync(boardFile(), 'utf8')).at * 1000 >= EVERY_MS - 30 * 60_000; } catch { return true; }
}

/** The candidates, most traded first: { address, name, dex, vol24, tvl, createdAt }. */
export async function topPools(get = gtGet, pages = 10) {
  const out = [];
  for (let page = 1; page <= pages; page++) {
    const j = await get(`${GT}/pools?sort=h24_volume_usd_desc&page=${page}`);
    for (const p of j?.data || []) {
      const a = p.attributes || {};
      out.push({ address: a.address, name: a.name, dex: p.relationships?.dex?.data?.id || '', vol24: Number(a.volume_usd?.h24) || 0, tvl: Number(a.reserve_in_usd) || 0, createdAt: Date.parse(a.pool_created_at || '') || 0 });
    }
  }
  const seen = new Set();
  return out.filter((c) => c.address && !seen.has(c.address) && seen.add(c.address)).sort((a, b) => b.vol24 - a.vol24);
}

// GeckoTerminal calls made from here: one at a time, at least PACE_MS apart
const PACE_MS = 6500; // GeckoTerminal's free tier: about 10 calls a minute per IP, as engine/fetch.mjs
let lastGt = 0, gtChain = Promise.resolve();
const paced = (u, o) => {
  const go = async () => {
    const wait = lastGt + PACE_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastGt = Date.now();
    return fetch(u, o);
  };
  const p = gtChain.then(go, go);
  gtChain = p.catch(() => {});
  return p;
};

/** The Fee Lab's own read of a pool, run here. */
export async function localRead(q) {
  try {
    // q is a pool address (from the pools list), so lookup's first call, the token's pools, can only
    // 404: answer it here and save GeckoTerminal the call
    const skipToken = (u, o) => (String(u).includes(`/tokens/${q}/pools`) ? Promise.resolve(new Response('', { status: 404 })) : paced(u, o));
    const d = await lookup(q, skipToken, { fee: false }); // the board reads the fee itself
    return d ? { data: d } : { error: 'no pool found' };
  } catch (e) { return { error: String(e.message || e).split('\n')[0] || 'GeckoTerminal was busy' }; }
}

/** One pool's candles and trades: the live Fee Lab API, else (busy, failed, or too stale) the same read here. */
export async function readPool(q, { fetchImpl = fetch, now = Date.now(), local = localRead, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  try {
    const r = await fetchImpl(`${ORIGIN()}/api/fee-lab?q=${q}`, { headers: { 'user-agent': 'calm-loop lab-board' }, signal: AbortSignal.timeout(45_000) });
    const j = await r.json().catch(() => null);
    if (r.ok && j?.pool?.address && j.candles?.length && !(j.stale && now - (j.fetchedAt || 0) * 1000 > STALE_OK_MS)) return { data: j, via: 'site' };
    if (r.status === 404) return { error: j?.error?.message || 'no pool found' };
  } catch { /* the local read below */ }
  let l = await local(q);
  if (/rate limited|paused|busy|queue/i.test(l.error || '')) { await sleep(60_000); l = await local(q); } // a 429: wait it out once
  return { ...l, via: 'local' };
}

// The simulator, as the page runs it (WebAssembly), and the live generation, as the site shows it.
let wasmX = null;
const simX = async () => (wasmX ??= (await WebAssembly.instantiate(readFileSync(join(ROOT, 'site-src', 'fee-lab', 'calm-sim.wasm')))).instance.exports);
export const liveGen = () => liveGenOf(JSON.parse(readFileSync(join(siteData(), 'lineage.json'), 'utf8')));
const labKey = () => { if (!process.env.EIDOS_LAB_KEY) { try { process.env.EIDOS_LAB_KEY = readFileSync(join(ROOT, 'keys', 'lab-sign.key'), 'utf8').trim(); } catch { /* links unsigned: the row is skipped */ } } };

/**
 * The board's figures for one pool at its own fee: { row } or { skip }. Pure but for the simulator
 * runs (x: the WebAssembly simulator's exports; breed: the genetic search and held-out scoring).
 */
export async function scorePool(c, data, fee, { x, gen, breed, signFn = sign, run = simRun } = {}) {
  const d = { ...data, pool: { ...data.pool, feePpm: fee.ppm } };
  const prep = prepare(d, fee.ppm);
  if (prep.error) return { skip: `history: ${prep.error}` };
  const hours = prep.windows * 6;
  if (hours < MIN_HOURS) return { skip: `history: ${hours} hours of trading` };
  if (priceRange(d.candles, hours) > MAX_RANGE) return { skip: 'range: price moved over 10x' };
  const flatHex = G.hexOf(G.flat(fee.ppm));
  const out = run(x, 'score', 'all', gen.spm, [gen.genome, flatHex], prep.market);
  const eNet = Math.round(netOf(out[0], prep.windows) * 100), fNet = Math.round(netOf(out[1], prep.windows) * 100);
  // any rule beyond $500 a day, over the replay or in any one window: a price spike in the pool's own
  // trades (a one-minute wick), which the replay takes for the market price, carries the result
  const windows = [...out.flatMap((o) => o.pools?.[0]?.windows || [])].map((v) => Math.round(v * 100));
  if ([eNet, fNet, ...windows].some((v) => !Number.isFinite(v) || Math.abs(v) > MAX_NET)) return { skip: 'range: a 6-hour window beyond $500 a day' };
  const b = await breed(prep, d, fee.ppm, gen);
  if ([b.net, b.flat, ...(b.windows || []), ...(b.chart ? [...b.chart.rule, ...b.chart.flat] : [])].some((v) => !Number.isFinite(v) || Math.abs(v) > MAX_NET)) return { skip: 'range: a 6-hour window beyond $500 a day' };
  const h = { gen: gen.gen, fee: fee.ppm, eNet, fNet, hours, t: d.fetchedAt, chain: true };
  const name = d.pool.name.slice(0, 60), fields = shareFields(h), sig = signFn(c.address, name, fields);
  if (!sig) return { skip: 'read: the share link could not be signed' };
  return {
    row: {
      q: c.address, name, dex: c.dex, fee: fee.ppm, feeDynamic: Boolean(fee.dynamic), feeSource: fee.source,
      gen: gen.gen, eNet, fNet, diff: eNet - fNet, hours, t: d.fetchedAt, r: `${fields}.${sig}`,
      vol24: Math.round(c.vol24 || 0), tvl: Math.round(c.tvl || 0), bred: { ...b, diff: b.net - b.flat },
    },
  };
}

/**
 * A rule bred for the pool, the loop's way: genetic search only, from Gen I, on the training windows
 * (all but the latest quarter); the held-out gate keeps Gen I unless the winner beats it there.
 * Returns held-out nets in cents: { net, flat, hours, kept, genome }.
 */
export async function breedOnPool(prep, d, feePpm, gen, { seed = 1, dir = join(ROOT, 'data', 'cache', 'board'), chart = false } = {}) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${d.pool.address}.txt`);
  writeFileSync(file, prep.market);
  const p = d.pool;
  const [input] = toSimInput([{ id: 'pool', name: p.name, dex: p.dex, address: p.address, base: p.baseSymbol, quote: p.quoteSymbol, feeRef: feePpm, tvlUsd: p.tvlUsd, quoteUsd: p.quoteUsd, candles: d.candles, trades: d.trades }]);
  input.minutes = input.minutes.slice(-prep.windows * 360);
  const res = await evolve({ market: file, inputs: [input], parent: G.ofHex(gen.genome), seed, useLLM: false, log: () => {} });
  const flatHex = G.hexOf(G.flat(feePpm));
  const [flatTest] = sim('score', file, 'test', [flatHex], gen.spm);
  const w = res.winner.test?.score, pa = res.parent.test?.score;
  const kept = !(Number.isFinite(w) && Number.isFinite(pa) && w > pa);
  const held = Math.max(1, Math.floor(prep.windows / 4));
  // the simulator's score line keeps per-window nets under pools[0]
  const ws = [...((kept ? res.parent : res.winner).test?.pools?.[0]?.windows || []), ...(flatTest.pools?.[0]?.windows || [])].map((v) => Math.round(v * 100));
  const genome = kept ? gen.genome : res.winner.genome;
  const out = { net: Math.round((kept ? pa : w) * 100), flat: Math.round(flatTest.score * 100), hours: held * 6, kept, windows: ws, genome };
  // with chart: every window's net, the standing rule's and the flat fee's, oldest first; the last
  // `held` are the held-out ones (the bred result's window chart, site-src/bred.mjs)
  if (chart) {
    const [ra, fa] = sim('score', file, 'all', [genome, flatHex], gen.spm);
    out.chart = { rule: (ra.pools?.[0]?.windows || []).map((v) => Math.round(v * 100)), flat: (fa.pools?.[0]?.windows || []).map((v) => Math.round(v * 100)), held };
  }
  return out;
}
const seedOf = (q, day) => createHash('sha256').update(`${q}:${day}`).digest().readUInt32LE(0) % 1_000_000 + 1;

/** One run if due; returns the board written, or null. */
export async function runBoard({ log = console.log, force = false, fetchImpl = fetch, get = gtGet, sleep, conn = null, now = Date.now } = {}) {
  if (cluster() !== siteCluster() || siteCluster() !== 'mainnet' || process.env.EIDOS_LAB_BOARD === '0') return null;
  if (!force && !due()) return null;
  lastTry = Date.now();
  labKey();
  const pause = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const { PublicKey } = await import('@solana/web3.js');
  conn ??= connection('mainnet');
  const [x, gen] = [await simX(), liveGen()];
  const day = new Date().toISOString().slice(0, 10);
  const candidates = await topPools(get);
  const results = new Map();
  for (const c of candidates) {
    if (passOver(c)) continue;
    if (c.createdAt && now() - c.createdAt < MIN_HOURS * 3600_000) { results.set(c.address, { skip: 'history: under a day old' }); continue; }
    const fee = await readFee(conn, PublicKey, c.address, c.dex);
    if (fee.error) { results.set(c.address, { skip: `fee: ${fee.error}` }); continue; }
    const r = await readPool(c.address, { fetchImpl });
    if (r.error) results.set(c.address, { skip: `read: ${r.error}` });
    else {
      try { results.set(c.address, await scorePool(c, r.data, fee, { x, gen, breed: (prep, d, ppm, g) => breedOnPool(prep, d, ppm, g, { seed: seedOf(c.address, day), chart: true }) })); } catch (e) { results.set(c.address, { skip: `read: ${String(e.message || e).split('\n')[0].slice(0, 80)}` }); }
    }
    if (buildBoard(candidates, results).total >= BOARD_SIZE) break;
    await pause(GAP_MS);
  }
  const board = buildBoard(candidates, results, { at: Math.floor(Date.now() / 1000) });
  if (board.total < BOARD_SIZE) { log(`lab board: only ${board.total} pools replayed; keeping the last board, retrying in 2 h`); return null; }
  const f = boardFile(), tmp = `${f}.tmp`;
  writeFileSync(tmp, JSON.stringify(board));
  renameSync(tmp, f);
  log(`lab board: ${summary(board)} (${board.skipped.length} passed over)`);
  return board;
}

export const hasBoard = () => existsSync(boardFile());
