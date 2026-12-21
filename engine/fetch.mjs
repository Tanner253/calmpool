// Observe: pull real Solana swap flow for the replay pools from public APIs.
//
// For each pool: minute candles (price in the quote token, volume), the last 300 trades (sizes and
// sides) and pool depth, from GeckoTerminal; for Meteora DLMM pools, the realized fee rate from
// Meteora's data API. Cached in data/cache/market/<id>.json and extended incrementally.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { DATA } from '../loop/lib/paths.mjs';
import { toSimInput, marketText } from './market.mjs';
import { archiveSet } from './archive.mjs';

export const POOLS = JSON.parse(readFileSync(new URL('./pools.json', import.meta.url), 'utf8'));
const CACHE = join(DATA, 'cache', 'market');
const GT = 'https://api.geckoterminal.com/api/v2/networks/solana';
const WINDOW_MIN = Number(process.env.EIDOS_WINDOW_MIN || 72 * 60);
const GAP_MS = 6500; // GeckoTerminal's free tier allows about 10 calls a minute

let lastCall = 0;
async function get(url, tries = 5) {
  for (let i = 0; i < tries; i++) {
    const wait = lastCall + GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    try {
      const r = await fetch(url, { headers: { accept: 'application/json' } });
      if (r.status === 429) { await new Promise((res) => setTimeout(res, 20000 * (i + 1))); continue; }
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return await r.json();
    } catch (e) {
      if (i === tries - 1) throw e;
      await new Promise((res) => setTimeout(res, 5000 * (i + 1)));
    }
  }
  throw new Error('rate limited: ' + url);
}

async function solUsd() {
  const r = await fetch('https://api.coinbase.com/v2/prices/SOL-USD/spot');
  return Number((await r.json()).data.amount);
}

async function candles(addr, sinceSec) {
  const out = new Map();
  let before = Math.floor(Date.now() / 1000);
  for (let page = 0; page < 12; page++) {
    const j = await get(`${GT}/pools/${addr}/ohlcv/minute?aggregate=1&limit=1000&currency=token&before_timestamp=${before}`);
    const list = j?.data?.attributes?.ohlcv_list || [];
    if (!list.length) break;
    for (const [t, o, h, l, c, v] of list) out.set(t, [t, +o, +h, +l, +c, +v]);
    const oldest = Math.min(...list.map((x) => x[0]));
    if (oldest <= sinceSec || list.length < 1000) break;
    before = oldest;
  }
  return [...out.values()].filter((x) => x[0] >= sinceSec).sort((a, b) => a[0] - b[0]);
}

async function meteoraFeeRate(addr, startSec, endSec) {
  try {
    const r = await fetch(`https://dlmm.datapi.meteora.ag/pools/${addr}/volume/history?timeframe=1h&start_time=${startSec}&end_time=${endSec}`);
    const j = await r.json();
    const vol = j.data.reduce((s, x) => s + x.volume, 0);
    const fees = j.data.reduce((s, x) => s + x.fees, 0);
    return vol > 0 ? Math.round((fees / vol) * 1e6) : null;
  } catch {
    return null;
  }
}

/** Refresh every pool; returns the datasets the simulator reads. */
export async function observe(log = console.log) {
  mkdirSync(CACHE, { recursive: true });
  const now = Math.floor(Date.now() / 1000);
  const start = now - WINDOW_MIN * 60;
  const sol = await solUsd();
  const sets = [];
  for (const p of POOLS) sets.push(await observeOne(p, { sol, start, now, log }));
  return sets;
}

/**
 * One market pool: refresh its cache (data/cache/market/<id>.json) and return its dataset. `p` is a
 * pools.json-shaped entry ({ id, dex, address, base, quote, feeRef, regime }).
 */
export async function observeOne(p, { sol, start, now, log = console.log } = {}) {
  mkdirSync(CACHE, { recursive: true });
  now ??= Math.floor(Date.now() / 1000);
  start ??= now - WINDOW_MIN * 60;
  sol ??= await solUsd();
  const file = join(CACHE, `${p.id}.json`);
  const old = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  const info = (await get(`${GT}/pools/${p.address}`)).data.attributes;
  const since = old?.candles?.length ? old.candles.at(-1)[0] - 60 : start;
  const fresh = await candles(p.address, Math.max(since, start));
  const merged = new Map((old?.candles || []).map((c) => [c[0], c]));
  for (const c of fresh) merged.set(c[0], c);
  const series = [...merged.values()].filter((c) => c[0] >= start).sort((a, b) => a[0] - b[0]);
  const tr = await get(`${GT}/pools/${p.address}/trades`);
  const trades = (tr.data || []).map((t) => ({
    id: t.id,
    t: Date.parse(t.attributes.block_timestamp) / 1000,
    usd: Number(t.attributes.volume_in_usd),
    side: t.attributes.kind,
  }));
  const quoteUsd = p.quote === 'SOL' ? sol : 1;
  let feeRef = p.feeRef;
  if (p.dex === 'Meteora DLMM') feeRef = (await meteoraFeeRate(p.address, start, now)) ?? p.feeRef;
  const set = {
    ...p,
    feeRef,
    name: info.name,
    tvlUsd: Number(info.reserve_in_usd),
    vol24Usd: Number(info.volume_usd.h24),
    quoteUsd,
    fetchedAt: now,
    coverFrom: start, // candles are complete from here to fetchedAt (minutes without trades have none)
    candles: series,
    trades: trades.length ? trades : old?.trades || [],
  };
  writeFileSync(file, JSON.stringify(set));
  // the archive keeps everything beyond the 72-hour cache (engine/archive.mjs); a failure there never
  // stops an observe
  try { archiveSet(set); } catch (e) { log(`archive ${p.id}: ${e.message}`); }
  log(`observe ${p.id}: ${series.length} minutes, ${set.trades.length} trades, TVL $${Math.round(set.tvlUsd).toLocaleString()}, fee ref ${feeRef} ppm`);
  return set;
}

/** A cached dataset by id, or null. */
export function cachedOne(id) {
  const f = join(CACHE, `${id}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
}

/** GeckoTerminal, rate-spaced like observe: a token's pools (for picking a coin's main market). */
export { get as gtGet }; // the same paced, retrying GeckoTerminal read, for loop/lib/lab-board.mjs
export const tokenPools = async (mint) => (await get(`${GT}/tokens/${mint}/pools?page=1`))?.data || [];

export { toSimInput };

/** The simulator's text input (see engine/sim/src/lib.rs). */
export function writeMarket(inputs, file) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, marketText(inputs));
}

/** Read the cached datasets without touching the network. */
export function cached() {
  return POOLS.map((p) => JSON.parse(readFileSync(join(CACHE, `${p.id}.json`), 'utf8')));
}

if (process.argv[1] && import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  observe().then((s) => console.log('done', s.map((x) => x.id).join(', '))).catch((e) => { console.error(e); process.exit(1); });
}
