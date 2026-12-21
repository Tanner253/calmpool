// The realized-fee tracker: reads the $EIDOS pool's own swaps on chain since Gen I went live and
// writes /data/realized.json (site-src/realized.mjs has the totals, the page and the image). Run by
// the loop once an hour between generations; a pass reads only the transactions newer than the last
// one it kept (data/realized.rows.json, the loop's own state). Returns { r, added }: added > 0 means
// new swaps, and the caller redeploys only then.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PublicKey } from '@solana/web3.js';
import { connection, deployment } from './chain.mjs';
import { DATA, siteData } from './paths.mjs';
import { decodePool } from '../../client/state.mjs';
import { decode, fromHex } from '../../client/math.mjs';
import { eventsFromTx } from '../../site-src/pool-events.mjs';
import { rowOf, realizedOf } from '../../site-src/realized.mjs';

export const SINCE_GEN = 1;
const STATE = () => join(DATA, 'realized.rows.json');
export const realizedPath = () => join(siteData(), 'realized.json');

async function rawTx(conn, sig) {
  const cfg = { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 1 };
  for (let i = 0; i < 3; i++) {
    try { const r = await conn._rpcRequest('getTransaction', [sig, cfg]); if (r?.result) return r.result; if (!r?.error) return null; } catch { /* retry */ }
    await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
  }
  throw new Error(`could not read a transaction of the pool`);
}

async function solUsd() {
  try {
    const r = await fetch('https://api.coinbase.com/v2/prices/SOL-USD/spot', { signal: AbortSignal.timeout(8000) });
    const v = Number((await r.json())?.data?.amount);
    return Number.isFinite(v) && v > 0 ? +v.toFixed(2) : null;
  } catch { return null; }
}

/** Every generation's genome from the site's lineage, by number. */
function genomes() {
  const l = JSON.parse(readFileSync(join(siteData(), 'lineage.json'), 'utf8'));
  return new Map(l.generations.map((g) => [g.gen, decode(fromHex(g.genome))]));
}

export async function runRealized({ log = () => {}, conn = connection('mainnet'), dep = deployment('mainnet'), now = Date.now() } = {}) {
  const pool = new PublicKey(dep.pool);
  const p = decodePool((await conn.getAccountInfo(pool)).data);
  const acts = p.history.filter((h) => h.generation >= SINCE_GEN);
  const start = acts.find((h) => h.generation === SINCE_GEN);
  if (!start) return { r: null, added: 0 };
  const startSlot = Number(start.slot);
  const genAt = (slot) => { let g = SINCE_GEN; for (const h of acts) if (Number(h.slot) <= slot) g = Math.max(g, h.generation); return g; };
  let st = { v: 1, since: startSlot, newest: null, rows: [] };
  if (existsSync(STATE())) { try { const o = JSON.parse(readFileSync(STATE(), 'utf8')); if (o.since === startSlot) st = o; } catch { /* start again */ } }
  // the pool's transactions newer than the last one kept, newest first, back to Gen I's activation
  const sigs = [];
  let before;
  for (let page = 0; page < 50; page++) {
    const got = await conn.getSignaturesForAddress(pool, { limit: 1000, ...(before ? { before } : {}), ...(st.newest ? { until: st.newest } : {}) });
    let done = got.length < 1000;
    for (const s of got) { if (s.slot < startSlot) { done = true; break; } sigs.push(s); }
    if (done || !got.length) break;
    before = got.at(-1).signature;
  }
  const G = genomes();
  const fresh = [];
  for (const s of sigs.reverse()) { // oldest first
    if (s.err) continue;
    const tx = await rawTx(conn, s.signature);
    const evs = eventsFromTx(tx, s.signature, 0, dep, { raw: true }).filter((e) => e.eventType === 'swap' && e.raw);
    evs.forEach((e, k) => {
      const gen = genAt(s.slot);
      const row = rowOf({ ...e.raw, sig: s.signature, t: tx?.blockTime ?? s.blockTime ?? 0, slot: s.slot, gen }, G.get(gen));
      fresh.push(k ? { ...row, k } : row);
    });
  }
  if (sigs.length) st.newest = sigs.at(-1).signature;
  st.rows.push(...fresh);
  writeFileSync(STATE(), JSON.stringify(st));
  const g1 = G.get(SINCE_GEN);
  const r = realizedOf(st.rows, {
    at: Math.floor(now / 1000), pool: dep.pool,
    since: { gen: SINCE_GEN, slot: startSlot, t: (await conn.getBlockTime(startSlot).catch(() => null)) ?? null },
    solUsd: await solUsd(), calmBelow: g1 ? g1.vol[0].x : null,
  });
  if (r.since.t == null && st.rows.length) r.since.t = st.rows[0].t;
  writeFileSync(realizedPath(), JSON.stringify(r));
  if (fresh.length) log(`realized fee: ${fresh.length} new swap(s), ${r.all.swaps} since Gen ${SINCE_GEN} went live`);
  return { r, added: fresh.length };
}
