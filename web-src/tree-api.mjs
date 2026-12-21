// GET /api/gt/tree: the family tree the loop publishes (loop/lib/tree.mjs) from the tree store
// (web-src/tree-store.mjs: Vercel Blob, or local files before a Blob store exists).
//
//   /api/gt/tree?since=<cycle>   { schema, cluster, latestCycle, updated, cycles, trunk, trunkNodes, nodes, from, source }
//                                nodes: those of cycles after `since` (default: the last 6), at most 12
//                                cycles; list nodes leave out `rule`
//   /api/gt/tree?cycle=<n>       { schema, cluster, cycle, started, created, outcome, nodes }, rules included
//   /api/gt/tree?cert=<N>        version N's certificate as text (web/vercel.json sends /source/v<N>.lean
//                                here when the build has no such file: versions shipped since the last deploy)
//
// The trunk's status wins over a cycle file's (a proposal written as "proposed" may since be live or
// retired). An empty store answers with an empty tree (source "none"), never an error.
//
// Gate record: each listed cycle (the window nodes use) carries cycles[i].gate, from what the loop
// already publishes (the index's cycle entries and each cycle's nodes); it reads no chain.
//   gate: { scored, claude: { candidates, model } | null,
//           train: { best, live }, heldOut: { best, live },             // bps/day, the cycle's best vs the live rule
//           margin,                                                    // bps/day the best had to lead by, held out
//           verdict: 'shipped' | 'proposed' | 'held' | 'failed',
//           proposal: { generation, version, tx } | null }             // tx once that version has shipped
//   gateRollup: { live: { version, since }, heldSinceLive, scoredSinceLive, scoredTotal, cycles }
//   next: { at, everyMin } | null   the next search: the later of the last cycle's start and the live
//                                   version's activation, plus the interval; null while a proposal waits
//                                   out its timelock (the loop searches again once it activates)
//
// Each shipped trunk node (one with a version) also carries `proof`, its trail on chain
// (web-src/proof-trail.mjs: certificate hash, opened or proposed, timelock, activated, first swap).
// `cert` stays the store's (the loop's record); proof.cert.sha256 is the hash the pool stores, and the
// two agree. When the chain cannot be read in time, the nodes go out without `proof`; the tree never
// fails for it.
import { treeStore, indexKey, cycleKey, certKey, SCHEMA } from './tree-store.mjs';
import { proofTrail } from './proof-trail.mjs';

const CLUSTER = (process.env.CALM_CLUSTER || __CALM_DEFAULT_CLUSTER__) === 'mainnet' ? 'mainnet' : 'devnet';
const DEP = (typeof __CALM_TREE_DEPLOYMENTS__ === 'undefined' ? {} : __CALM_TREE_DEPLOYMENTS__)[CLUSTER] || {};
const PUBLIC = { devnet: 'https://api.devnet.solana.com', mainnet: 'https://api.mainnet-beta.solana.com' }[CLUSTER];
let PROOF_WAIT = 6_000;

const upstream = () => (process.env.CALM_INDEX_RPC_URL || '').trim() || (process.env.CALM_RPC_URL || '').trim() || PUBLIC;
async function rpc(method, params) {
  console.log(`calm-upstream ${method}`); // the method only: never the URL or the params
  const r = await fetch(upstream(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15_000) });
  if (r.status === 429 || r.status >= 500) throw new Error(`upstream ${method}: http ${r.status}`);
  const j = await r.json();
  if (j.error) throw new Error(`upstream ${method}: ${j.error.code}`);
  return j.result;
}
let trail = DEP.pool && DEP.pq && DEP.programId ? proofTrail({ rpc, pool: DEP.pool, pq: DEP.pq, programId: DEP.programId, initTx: DEP.initTx }) : null;
/** for tests: the trail finder (or null for none), and how long a request waits for it */
export function setTrail(t, waitMs = 6_000) { trail = t; PROOF_WAIT = waitMs; }

/** { version: proof } within PROOF_WAIT, else null (the search goes on and is kept for the next call). */
async function proofs() {
  if (!trail) return null;
  const p = trail().catch((e) => { console.log(`calm-proof ${e.message}`); return null; });
  let timer;
  const late = new Promise((r) => { timer = setTimeout(() => r(null), PROOF_WAIT); });
  try { return await Promise.race([p, late]); } finally { clearTimeout(timer); }
}
const DEFAULT_BACK = 6, MAX_CYCLES = 12, TTL = 15_000;
const cache = new Map();

async function cached(key, fresh) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const value = await treeStore().get(key, { fresh });
  cache.set(key, { at: Date.now(), value });
  return value;
}

const slim = ({ rule, ...n }) => n;
const EVERY_MIN = Number(process.env.CALM_INTERVAL_MIN) > 0 ? Number(process.env.CALM_INTERVAL_MIN) : 120; // = the loop's CALM_INTERVAL_MIN

/** One cycle's gate, from its index entry, its nodes as the loop wrote them, and the proof trail. */
export function gateOf(c, nodes, proof) {
  const live = nodes?.find((n) => n.op === 'seed' && n.status === 'live') ?? null;
  const best = nodes?.find((n) => n.status === 'rejected' || n.status === 'proposed') ?? null;
  const margin = /needs \+(\d+(?:\.\d+)?)/.exec(c.note || '');
  const verdict = c.outcome === 'proposed' ? (c.shipped != null ? 'shipped' : 'proposed') : c.outcome === 'failed' ? 'failed' : 'held';
  return {
    scored: c.evaluated ?? null,
    claude: c.claude ? { candidates: nodes ? nodes.filter((n) => n.op === 'claude').length : null, model: c.claude.model ?? null } : null,
    train: { best: best?.score ?? null, live: live?.score ?? null },
    heldOut: { best: best?.heldOut ?? null, live: live?.heldOut ?? null },
    margin: margin ? Number(margin[1]) : null,
    verdict,
    proposal: c.outcome === 'proposed' ? { generation: c.shipped != null ? c.shipped - 1 : null, version: c.shipped ?? null, tx: c.shipped != null ? proof?.[c.shipped]?.proposed?.tx ?? null : null } : null,
  };
}

/** When the loop searches next (see the header). */
export function nextSearch(index, everyMin = EVERY_MIN) {
  const last = index.cycles[index.cycles.length - 1];
  if (!last) return null;
  if (last.outcome === 'proposed' && last.shipped == null) return null; // in its timelock
  const live = index.trunk.find((n) => n.status === 'live');
  const from = Math.max(Date.parse(last.started) || 0, Date.parse(live?.activated) || 0);
  return from ? { at: new Date(from + everyMin * 60_000).toISOString(), everyMin } : null;
}

/** Totals over every cycle in the index: what the live version has held off since it switched on. */
export function gateRollup(index) {
  const live = index.trunk.find((n) => n.status === 'live') ?? null;
  const since = live?.activated ?? live?.joined ?? null;
  const after = index.cycles.filter((c) => since && Date.parse(c.started) >= Date.parse(since));
  const sum = (l) => l.reduce((s, c) => s + (c.evaluated || 0), 0);
  return {
    live: live ? { version: live.version ?? null, since } : null,
    heldSinceLive: after.filter((c) => c.outcome !== 'proposed' && c.outcome !== 'failed').length,
    scoredSinceLive: sum(after),
    scoredTotal: sum(index.cycles),
    cycles: index.cycles.length,
  };
}

export async function tree({ since, cycle } = {}) {
  const index = await cached(indexKey(CLUSTER), true);
  if (!index) return { schema: SCHEMA, cluster: CLUSTER, latestCycle: 0, updated: null, cycles: [], trunk: [], trunkNodes: [], nodes: [], from: 0, source: 'none' };
  const trunkById = new Map(index.trunk.map((n) => [n.id, n]));
  const overlay = (n) => {
    const t = trunkById.get(n.id);
    return t ? { ...n, status: t.status, version: t.version ?? n.version, cert: t.cert ?? n.cert } : n;
  };
  if (cycle != null) {
    const c = await cached(cycleKey(CLUSTER, cycle), false);
    return c ? { ...c, nodes: c.nodes.map(overlay) } : null;
  }
  const latest = index.latestCycle;
  const from = Math.max(Number.isFinite(since) ? since : latest - DEFAULT_BACK, latest - MAX_CYCLES, 0);
  const [files, proof] = await Promise.all([
    Promise.all(index.cycles.filter((c) => c.cycle > from).map((c) => cached(cycleKey(CLUSTER, c.cycle), false))),
    proofs(),
  ]);
  const withProof = (n) => (n.version != null && proof?.[n.version] ? { ...n, proof: proof[n.version] } : n);
  const listed = index.cycles.filter((c) => c.cycle > from);
  return {
    schema: SCHEMA, cluster: CLUSTER, latestCycle: latest, updated: index.updated,
    cycles: index.cycles.map((c) => { const k = listed.indexOf(c); return k < 0 ? c : { ...c, gate: gateOf(c, files[k]?.nodes, proof) }; }),
    trunk: index.trunk.map((n) => n.id), trunkNodes: index.trunk.map((n) => withProof({ ...slim(n), ...(n.version != null || n.status === 'proposed' ? { author: n.author ?? 'ai' } : {}) })),
    nodes: files.filter(Boolean).flatMap((f) => f.nodes.map((n) => slim(overlay(n)))), from,
    gateRollup: gateRollup(index), next: nextSearch(index),
    source: treeStore().kind,
  };
}

export default async function handler(req, res) {
  const send = (status, body, cacheControl = 'public, s-maxage=15, stale-while-revalidate=60') => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', status === 200 ? cacheControl : 'no-store');
    res.setHeader('access-control-allow-origin', '*');
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body));
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, { error: 'GET only' });
  const u = new URL(req.url, 'http://x');
  const int = (k) => (u.searchParams.has(k) && /^\d{1,9}$/.test(u.searchParams.get(k)) ? Number(u.searchParams.get(k)) : undefined);
  if (u.searchParams.has('cycle') && int('cycle') == null) return send(400, { error: 'cycle must be a whole number' });
  if (u.searchParams.has('since') && int('since') == null) return send(400, { error: 'since must be a whole number' });
  if (u.searchParams.has('cert')) {
    if (int('cert') == null) return send(400, { error: 'cert must be a whole number' });
    try {
      const c = await cached(certKey(CLUSTER, int('cert')), false);
      if (!c?.lean) return send(404, { error: 'no such certificate' });
      res.statusCode = 200;
      res.setHeader('content-type', 'text/plain; charset=utf-8');
      res.setHeader('cache-control', 'public, s-maxage=300, stale-while-revalidate=3600'); // written once
      res.setHeader('access-control-allow-origin', '*');
      return res.end(req.method === 'HEAD' ? undefined : c.lean);
    } catch { return send(503, { error: 'tree store unavailable' }); }
  }
  try {
    const body = await tree({ since: int('since'), cycle: int('cycle') });
    if (!body) return send(404, { error: 'no such cycle' });
    return send(200, body, u.searchParams.has('cycle') ? 'public, s-maxage=300, stale-while-revalidate=3600' : undefined);
  } catch (e) {
    return send(503, { error: 'tree store unavailable' });
  }
}
