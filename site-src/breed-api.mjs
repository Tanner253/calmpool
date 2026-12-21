// /api/breed: queue a pool for "Bred for this pool" (site-src/bred.mjs). The Fee Lab's button posts
// the address it looked up; this function reads that lookup through /api/fee-lab (the edge copy the
// page just made, so usually no new upstream call), applies the board's tests, reads the pool's fee
// from chain, and, if it all passes, writes one log line naming the pool. The loop machine collects
// those lines from the production request logs (loop/lib/breed-queue.mjs, as tools/visits.mjs does
// for /api/v) and breeds the pools in its idle time, at most DAILY a day, first come first served.
// Nothing else is kept: no IP address, no cookie, only the pool's address in the log line.
//
//   POST /api/breed?q=<mint or pool address, as the Lab looked it up>
//   202 { state: 'queued', pool, fee }       queued (the loop checks it again before breeding)
//   200 { state: 'done', pool, at }          bred within the last REDO_DAYS: /data/bred/<pool>.json
//   422 { error: { code, message } }         it can't be bred, and why
//   400 not an address · 429 too many requests from this visitor · 503 market data busy
//
// The per-visitor limit is kept in this instance's memory: PER_IP requests an hour.
import { breedCheck, current, ADDR, DAILY } from './bred.mjs';
import { readFee } from '../loop/lib/pool-fees.mjs';
import { siteOrigin } from './origin.mjs';

const ORIGIN = siteOrigin; // CALM_SITE_ORIGIN
const RPC = typeof __EIDOS_INDEX_RPC__ === 'string' ? __EIDOS_INDEX_RPC__ : '';
const PER_IP = 4, WINDOW_MS = 3600_000, STALE_OK_MS = 6 * 3600_000;
export const LOG_TAG = 'eidos-breed-q1';

const hits = new Map();
export function resetLimits() { hits.clear(); }
export function allow(ip, now = Date.now()) {
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.at > WINDOW_MS) hits.delete(k);
  const h = hits.get(ip);
  const cur = h && now - h.at < WINDOW_MS ? h : { at: now, n: 0 };
  cur.n += 1;
  hits.set(ip, cur);
  return cur.n <= PER_IP;
}

let web3 = null;
async function chainFee(addr, dex) {
  web3 ??= await import('@solana/web3.js');
  const conn = new web3.Connection(RPC || 'https://api.mainnet-beta.solana.com', 'confirmed');
  return readFee(conn, web3.PublicKey, addr, dex);
}

/** The Lab's read of q: the edge copy first, then (busy) whatever /api/fee-lab already holds. */
async function market(q, fetchImpl) {
  const url = `${ORIGIN()}/api/fee-lab?q=${encodeURIComponent(q)}`;
  let r = await fetchImpl(url, { signal: AbortSignal.timeout(20_000) });
  if (r.status === 429 || r.status === 503) r = await fetchImpl(url, { headers: { 'x-eidos-cache-only': '1' }, signal: AbortSignal.timeout(8000) });
  const j = await r.json().catch(() => null);
  return { status: r.status, j };
}

export default async function handler(req, res, fetchImpl = fetch, { fee = chainFee, now = Date.now(), log = console.log } = {}) {
  res.setHeader('cache-control', 'no-store');
  const send = (code, body) => res.status(code).json(body);
  const err = (code, message) => send(code, { error: { code, message } });
  if (req.method !== 'POST') { res.setHeader('allow', 'POST'); return err(405, 'POST only.'); }
  const q = String(req.query?.q || req.body?.q || '').trim();
  if (!ADDR.test(q)) return err(400, 'Not a Solana address.');
  const ip = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (!allow(ip, now)) { res.setHeader('retry-after', '3600'); return err(429, 'Too many breeding requests from here: try again in an hour.'); }
  try {
    const { status, j } = await market(q, fetchImpl);
    if (status === 404) return err(422, j?.error?.message || 'GeckoTerminal has no pool for that address.');
    if (!j?.pool?.address) return err(503, 'The market data source is busy: try again in a minute.');
    if (j.stale && now - (j.fetchedAt || 0) * 1000 > STALE_OK_MS) return err(503, 'The market data is out of date right now: try again later.');
    const pool = j.pool.address, name = j.pool.name;
    const why = breedCheck(j, now);
    if (why) return err(422, `${name} can't be bred: ${why}.`);
    const done = await fetchImpl(`${ORIGIN()}/data/bred/${pool}.json`, { signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (done && !done.skip && current(done, now)) return send(200, { state: 'done', pool, at: done.at });
    const f = j.pool.feePpm >= 1 ? { ppm: j.pool.feePpm, dynamic: j.pool.feeDynamic } : await fee(pool, j.pool.dex).catch((e) => ({ error: String(e.message || e).split('\n')[0] }));
    if (f.error || !(f.ppm >= 1)) return err(422, `${name} can't be bred: its fee couldn't be read from chain (${String(f.error || 'no fee').replace(/https?:\/\/\S+/g, '').slice(0, 120)}).`);
    log(`${LOG_TAG} ${JSON.stringify({ q: pool })}`);
    return send(202, { state: 'queued', pool, fee: f.ppm, dynamic: Boolean(f.dynamic), message: `Queued. The loop breeds up to ${DAILY} pools a day, first come first served, and the result appears on this page.` });
  } catch {
    return err(503, 'Could not check the pool right now: try again in a minute.');
  }
}
