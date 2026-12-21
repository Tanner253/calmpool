// api/fee-lab.js: the market data behind the Fee Lab (/lab). Given a Solana token mint or pool
// address, it finds the token's main pool on GeckoTerminal and returns what engine/fetch.mjs pulls
// for the replay pools: minute candles (price in the quote token), the last 300 trades and depth.
// The page builds the simulator's input from it and runs the simulator itself (WebAssembly); this
// function does no simulation and keeps nothing.
//
//   GET /api/fee-lab?q=<mint or pool address>
//   200 { pool, candles: [[t, o, h, l, c, v]], trades: [{ t, usd, side }], fetchedAt }
//   200 with stale: true when GeckoTerminal is busy and an earlier read is all there is (fetchedAt says when)
//   errors { error: { code, message } }: 400 not an address · 404 no pool · 429 this visitor asked
//   too often · 503 upstream busy and nothing earlier to serve · 502 upstream failed
//
// A lookup costs GeckoTerminal four or five calls, and its free tier allows only a few dozen a minute
// (engine/fetch.mjs spaces its own calls 6.5 s apart), so: each address is cached at the edge for ten
// minutes and served stale for an hour while it refreshes, a shared link costs nothing more; a
// visitor gets six fresh lookups a minute; one instance makes one upstream call at a time, at most 20
// a minute, and after a second 429 makes none for 30 seconds. When it can't read fresh data it serves
// the last good read of that address: its own (kept 24 hours), else the snapshot the loop keeps of the
// example buttons in /data/fee-lab/ (loop/lib/lab-warm.mjs). Only with neither is it a 503.
// With CG_DEMO_KEY set (a free CoinGecko Demo key, in Vercel's environment), a call the keyless API
// refuses with 429 is made again through CoinGecko's onchain API under that key's own limit.
//
// The pool's own fee is read from chain (loop/lib/pool-fees.mjs, the board's code, through the index
// RPC baked in at build): pool.feePpm, feeDynamic and feeSource, or feeError when it can't be read. No
// assumed fees: the page passes such a pool over, saying why.
//
// Each fresh read also carries share: { r, n, fee }, the headline the share link (/lab/<address>)
// puts in its preview: the live generation against the pool's own flat fee, scored here by the same
// WebAssembly simulator the page runs, on the same data, and signed (site-src/lab-sign.mjs) so the
// preview (/api/og-lab) can trust it without reading the market again. With the header
// x-eidos-cache-only: 1 (the preview's fallback) it never calls upstream: a kept read, the snapshot,
// or 404 not_cached.
import { headline, shareFields, liveGenOf } from './fee-lab-core.mjs';
import { hexOf, flat } from '../engine/genome.mjs';
import { sign } from './lab-sign.mjs';
import { readFee } from '../loop/lib/pool-fees.mjs';
import { siteOrigin } from './origin.mjs';

/* global __EIDOS_INDEX_RPC__ */
const RPC = () => (typeof __EIDOS_INDEX_RPC__ === 'string' && __EIDOS_INDEX_RPC__) || process.env.EIDOS_INDEX_RPC_URL || 'https://api.mainnet-beta.solana.com';
let web3 = null;
async function chainFee(address, dex) {
  web3 ??= await import('@solana/web3.js');
  return readFee(new web3.Connection(RPC(), 'confirmed'), web3.PublicKey, address, dex);
}
let feeReader = chainFee;
/** For the tests: read fees with this instead of the chain. */
export function setFeeReader(fn) { feeReader = fn || chainFee; }

const GT = 'https://api.geckoterminal.com/api/v2/networks/solana';
const CG = 'https://api.coingecko.com/api/v3/onchain/networks/solana';
const ORIGIN = siteOrigin; // CALM_SITE_ORIGIN
const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const PER_IP_MIN = 6;
const UPSTREAM_MIN = 20;
const PAGES = 2; // up to 2,000 minutes of candles: four 6-hour windows on an active pool
const MAX_MIN = 72 * 60; // the same 72 hours the loop replays

const FRESH_MS = 10 * 60_000, KEEP_MS = 24 * 3600_000, MAX_KEEP = 300, PAUSE_MS = 30_000;

const hits = new Map();
let upstream = [];
const kept = new Map(); // address asked → { data, at }: the last good read
const inflight = new Map(); // address asked → the lookup under way, shared by everyone asking for it
let queue = Promise.resolve(); // one upstream call at a time in this instance
let pauseUntil = 0; // after GeckoTerminal says 429 twice: no upstream calls until then

/** For the tests: forget everything this instance kept. */
export function resetCache() { kept.clear(); inflight.clear(); upstream = []; pauseUntil = 0; queue = Promise.resolve(); hits.clear(); waiting = 0; }

function keep(q, data, now = Date.now()) {
  kept.delete(q);
  kept.set(q, { data, at: now });
  if (kept.size > MAX_KEEP) kept.delete(kept.keys().next().value);
}

export function allow(ip, now = Date.now()) {
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.at > 60_000) hits.delete(k);
  const h = hits.get(ip);
  const cur = h && now - h.at < 60_000 ? h : { at: now, n: 0 };
  cur.n += 1;
  hits.set(ip, cur);
  return cur.n <= PER_IP_MIN;
}

class Busy extends Error {}

// One call at a time, at least GAP_MS apart (GeckoTerminal refuses bursts), and one retry after a
// 429; a second 429 pauses this instance's upstream calls for PAUSE_MS.
const GAP_MS = 300, RETRY_MS = 2000;
let lastCall = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_WAITING = 12; // calls queued past this: busy now, rather than a visitor waiting out the function
let waiting = 0;
function gt(path, fetchImpl) {
  if (waiting >= MAX_WAITING) return Promise.reject(new Busy('queue full'));
  waiting += 1;
  const run = queue.then(() => gtCall(path, fetchImpl)).finally(() => { waiting -= 1; });
  queue = run.catch(() => {});
  return run;
}
async function gtCall(path, fetchImpl, retry = true, viaKey = false) {
  const now = Date.now();
  if (now < pauseUntil) throw new Busy('paused after 429');
  upstream = upstream.filter((t) => now - t < 60_000);
  if (upstream.length >= UPSTREAM_MIN) throw new Busy('busy');
  const wait = lastCall + GAP_MS - now;
  lastCall = Math.max(now, lastCall + GAP_MS);
  if (wait > 0 && fetchImpl === fetch) await sleep(wait);
  upstream.push(Date.now());
  const key = viaKey ? (process.env.CG_DEMO_KEY || '').trim() : '';
  const r = await fetchImpl(key ? `${CG}${path}` : `${GT}${path}`, { headers: key ? { accept: 'application/json', 'x-cg-demo-api-key': key } : { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (r.status === 404) return null;
  if (r.status === 429) {
    // the Demo key has a monthly cap, so it is the fallback for a keyless 429, not the first try
    if (!viaKey && (process.env.CG_DEMO_KEY || '').trim()) return gtCall(path, fetchImpl, retry, true);
    if (!retry) { pauseUntil = Date.now() + PAUSE_MS; throw new Busy('rate limited upstream'); }
    if (fetchImpl === fetch) await sleep(RETRY_MS);
    return gtCall(path, fetchImpl, false);
  }
  if (!r.ok) throw new Error(`upstream ${r.status}`);
  return r.json();
}

// The simulator and the live generation, read once per instance from the site itself.
let simX = null, genAt = 0, genP = null;
async function simExports(fetchImpl) {
  simX ??= (async () => {
    const r = await fetchImpl(`${ORIGIN()}/assets/calm-sim.wasm`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`sim ${r.status}`);
    return (await WebAssembly.instantiate(await r.arrayBuffer())).instance.exports;
  })().catch((e) => { simX = null; throw e; });
  return simX;
}
function liveGen(fetchImpl) {
  if (!genP || Date.now() - genAt > 5 * 60_000) {
    genAt = Date.now();
    genP = fetchImpl(`${ORIGIN()}/data/lineage.json`, { signal: AbortSignal.timeout(5000) }).then((r) => { if (!r.ok) throw new Error(`lineage ${r.status}`); return r.json(); }).then(liveGenOf)
      .catch((e) => { genP = null; throw e; });
  }
  return genP;
}
/** The signed headline for a read, or null (no key, or the replay can't run on this data). */
export async function shareOf(q, data, fetchImpl = fetch) {
  try {
    const [x, gen] = await Promise.all([simExports(fetchImpl), liveGen(fetchImpl)]);
    const h = headline(x, data, gen, (fee) => hexOf(flat(fee)));
    if (!h) return null;
    const fields = shareFields(h), n = data.pool.name.slice(0, 60), sig = sign(q, n, fields);
    return sig ? { r: `${fields}.${sig}`, n, fee: h.fee } : null;
  } catch { return null; }
}

/** The last good read of q: this instance's, else the loop's snapshot of an example button. */
async function stale(q, fetchImpl, now = Date.now()) {
  const k = kept.get(q);
  if (k && now - k.at < KEEP_MS) return k.data;
  try {
    const r = await fetchImpl(`${ORIGIN()}/data/fee-lab/${q}.json`, { signal: AbortSignal.timeout(3000) });
    if (!r.ok) return null;
    const j = await r.json();
    if (!j?.pool?.address || !Array.isArray(j.candles)) return null;
    // a snapshot from before the Lab read fees from chain: read its fee now (the chain, not GeckoTerminal)
    if (j.pool.feePpm == null && j.pool.feeError == null) {
      const f = await feeReader(j.pool.address, j.pool.dex).catch(() => null);
      Object.assign(j.pool, f?.ppm >= 1 ? { feePpm: f.ppm, feeDynamic: Boolean(f.dynamic), feeSource: f.source || null, feeError: null } : { feePpm: null, feeError: String(f?.error || 'its fee could not be read') });
      delete j.share;
    }
    // a snapshot from before share links: score its headline here (no upstream call), and keep it
    if (!j.share) { const sh = await shareOf(q, j, fetchImpl); if (sh) j.share = sh; }
    keep(q, j, now - FRESH_MS);
    return j;
  } catch { return null; }
}

const mintOf = (rel) => String(rel?.data?.id || '').replace(/^solana_/, '');
const sig = (x) => Number(Number(x).toPrecision(7));

/** The token's main pool: the deepest one that has the token as its base, else the deepest. */
export function pickPool(list, mint) {
  const pools = (list || []).filter((p) => p?.attributes?.address);
  if (!pools.length) return null;
  const depth = (p) => Number(p.attributes.reserve_in_usd) || 0;
  const own = pools.filter((p) => mintOf(p.relationships?.base_token) === mint);
  return (own.length ? own : pools).sort((a, b) => depth(b) - depth(a))[0];
}

export async function lookup(q, fetchImpl = fetch, { fee: withFee = true } = {}) {
  let pool = null;
  const byToken = await gt(`/tokens/${q}/pools?page=1`, fetchImpl);
  if (byToken?.data?.length) pool = pickPool(byToken.data, q);
  if (!pool) pool = (await gt(`/pools/${q}`, fetchImpl))?.data || null;
  if (!pool) return null;
  const a = pool.attributes;
  const addr = a.address;
  const dexId = mintOf(pool.relationships?.dex) || String(pool.relationships?.dex?.data?.id || '');
  // the fee from chain, beside the market reads
  const feeP = withFee ? feeReader(addr, dexId).catch((e) => ({ error: String(e?.message || e).split('\n')[0].replace(/https?:\/\/\S+/g, '<rpc>').slice(0, 80) })) : Promise.resolve(null);
  const candles = new Map();
  let before = Math.floor(Date.now() / 1000), meta = null;
  for (let page = 0; page < PAGES; page++) {
    const j = await gt(`/pools/${addr}/ohlcv/minute?aggregate=1&limit=1000&currency=token&before_timestamp=${before}`, fetchImpl);
    meta ??= j?.meta || null;
    const list = j?.data?.attributes?.ohlcv_list || [];
    for (const [t, o, h, l, c, v] of list) candles.set(t, [t, sig(o), sig(h), sig(l), sig(c), sig(v)]);
    if (list.length < 1000) break;
    const oldest = Math.min(...list.map((x) => x[0]));
    if (oldest <= before - MAX_MIN * 60) break;
    before = oldest;
  }
  const tr = await gt(`/pools/${addr}/trades`, fetchImpl);
  const series = [...candles.values()].sort((x, y) => x[0] - y[0]);
  const cut = series.length ? series.at(-1)[0] - MAX_MIN * 60 : 0;
  const f = await feeP;
  return {
    pool: {
      address: addr,
      name: String(a.name || ''),
      dex: dexId,
      baseMint: mintOf(pool.relationships?.base_token),
      quoteMint: mintOf(pool.relationships?.quote_token),
      baseSymbol: String(meta?.base?.symbol || String(a.name || '').split(' / ')[0] || ''),
      quoteSymbol: String(meta?.quote?.symbol || String(a.name || '').split(' / ')[1] || ''),
      tvlUsd: Number(a.reserve_in_usd) || 0,
      vol24Usd: Number(a.volume_usd?.h24) || 0,
      quoteUsd: Number(a.quote_token_price_usd) || 0,
      feePpm: f?.ppm >= 1 ? f.ppm : null,
      feeDynamic: Boolean(f?.ppm >= 1 && f.dynamic),
      feeSource: f?.ppm >= 1 ? f.source || null : null,
      feeError: f && !(f.ppm >= 1) ? String(f.error || 'its fee could not be read') : null,
      createdAt: a.pool_created_at || null,
    },
    candles: series.filter((c) => c[0] >= cut),
    trades: (tr?.data || []).map((t) => ({ t: Date.parse(t.attributes.block_timestamp) / 1000, usd: sig(t.attributes.volume_in_usd), side: t.attributes.kind === 'sell' ? 'sell' : 'buy' })),
    fetchedAt: Math.floor(Date.now() / 1000),
  };
}

export default async function handler(req, res, fetchImpl = fetch) {
  const send = (code, body, cache) => { res.setHeader('cache-control', cache); return res.status(code).json(body); };
  const err = (code, message, cache) => send(code, { error: { code, message } }, cache);
  if (req.method !== 'GET') { res.setHeader('allow', 'GET'); return err(405, 'GET only.', 'no-store'); }
  const q = String(req.query?.q || '').trim();
  if (!ADDR.test(q)) return err(400, 'Paste a Solana token mint or pool address.', 'public, max-age=3600');
  const ip = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const cacheOnly = String(req.headers?.['x-eidos-cache-only'] || '') === '1';
  if (!cacheOnly && !allow(ip)) { res.setHeader('retry-after', '60'); return err(429, 'Too many lookups: wait a minute.', 'no-store'); }
  const OK = 'public, max-age=60, s-maxage=600, stale-while-revalidate=86400, stale-if-error=86400';
  const k = kept.get(q);
  if (k && Date.now() - k.at < FRESH_MS) return send(200, k.data, OK);
  if (cacheOnly) {
    const old = await stale(q, fetchImpl);
    return old ? send(200, { ...old, stale: true }, 'public, max-age=30, s-maxage=60') : err(404, 'No earlier read of that address.', 'no-store');
  }
  try {
    let p = inflight.get(q);
    if (!p) {
      p = lookup(q, fetchImpl).then(async (d) => { if (d) { const sh = await shareOf(q, d, fetchImpl); if (sh) d.share = sh; } return d; }).finally(() => inflight.delete(q));
      inflight.set(q, p);
    }
    const data = await p;
    if (!data) return err(404, 'GeckoTerminal has no pool for that address.', 'public, s-maxage=600');
    keep(q, data);
    return send(200, data, OK);
  } catch (e) {
    const old = await stale(q, fetchImpl);
    if (old) return send(200, { ...old, stale: true }, 'public, max-age=30, s-maxage=60');
    if (e instanceof Busy) { res.setHeader('retry-after', '20'); return err(503, 'The market data source is busy: try again in a minute.', 'no-store'); }
    return err(502, 'Could not read the market data: try again shortly.', 'no-store');
  }
}
