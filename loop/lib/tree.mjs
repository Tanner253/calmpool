// The family tree: every search run (a "cycle") publishes the candidates worth drawing, with their
// parents, to the tree store (web-src/tree-store.mjs), which /api/gt/tree serves. Node schema v1:
//   { id, parents[], op, cycle, round, score, heldOut, status, version, feeCalm, feeMax, created, cert, rule }
// id is the first 12 hex of sha256(rule hex), so the same rule is the same node in every cycle. The
// trunk (shipped versions, oldest first) lives in the index and carries each version's current status.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { ROOT } from './paths.mjs';
import { treeStore, indexKey, cycleKey, certKey, SCHEMA } from '../../web-src/tree-store.mjs';
import { decode, fromHex, feeOf } from '../../client/math.mjs';

export const nodeId = (hex) => createHash('sha256').update(hex).digest('hex').slice(0, 12);
const num = (v, d = 4) => (Number.isFinite(v) ? +v.toFixed(d) : null);
const fees = (hex) => {
  const g = decode(fromHex(hex));
  return { feeCalm: num(feeOf(g, 0, 0, 'a2b') / 1e4), feeMax: num(g.feeMax / 1e4) };
};
const MAX_CYCLES_LISTED = 5000;
// the loop's store: Blob when BLOB_READ_WRITE_TOKEN is set, else calm/data/tree whatever the working directory
// (the Blob token may also come from calm/.env, as the Claude key does; it is never logged)
function blobToken() {
  if (process.env.BLOB_READ_WRITE_TOKEN || process.env.CALM_TREE_DIR) return process.env.BLOB_READ_WRITE_TOKEN;
  const f = join(ROOT, '.env');
  try { return existsSync(f) ? (parseEnv(readFileSync(f, 'utf8')).BLOB_READ_WRITE_TOKEN || '').trim() || undefined : undefined; } catch { return undefined; }
}
const loopStore = () => treeStore({ ...process.env, BLOB_READ_WRITE_TOKEN: blobToken(), CALM_TREE_DIR: process.env.CALM_TREE_DIR || join(ROOT, 'data') });
export const storeKind = () => loopStore().kind;

const emptyIndex = (cluster) => ({ schema: SCHEMA, cluster, latestCycle: 0, updated: null, cycles: [], trunk: [] });

export async function readIndex(cluster, store = loopStore()) {
  return (await store.get(indexKey(cluster), { fresh: true })) || emptyIndex(cluster);
}

/**
 * Turn one evolve() result into schema-v1 nodes.
 * live: { hex, version, cert }  the rule on chain when the run started
 * outcome: 'proposed' | 'rejected' | 'waiting' | 'failed'; proposedHex: the rule proposed, if any
 */
export function cycleNodes(res, { cycle, created, live, outcome, proposedHex = null }) {
  const winnerHex = res.winner?.genome ?? null;
  const heldOut = new Map([[winnerHex, res.winner?.test?.score], [live.hex, res.parent?.test?.score]]);
  return (res.tree || []).map((t) => {
    let status = t.finalist || t.winner ? 'finalist' : 'tested';
    if (t.genome === live.hex) status = 'live';
    else if (proposedHex && t.genome === proposedHex) status = 'proposed';
    else if (t.genome === winnerHex && outcome === 'rejected') status = 'rejected';
    return {
      id: nodeId(t.genome),
      parents: t.parents.map(nodeId),
      op: t.genome === live.hex ? 'seed' : t.op,
      cycle, round: t.round,
      score: num(t.score),
      heldOut: num(heldOut.get(t.genome)),
      status,
      version: t.genome === live.hex ? live.version : null,
      ...fees(t.genome),
      created,
      cert: t.genome === live.hex ? live.cert ?? null : null,
      rule: t.genome,
      ...(t.author ? { author: t.author } : {}), // an arena rule: its author's wallet (loop/lib/community.mjs)
    };
  });
}

/** Publish one cycle: its nodes file, then the index (cycles list; the live rule joins the trunk). */
export async function publishCycle(cluster, { started, outcome, note, nodes, live, evaluated, claude }, store = loopStore()) {
  const index = await readIndex(cluster, store);
  const cycle = index.latestCycle + 1;
  const created = new Date().toISOString();
  const list = nodes.map((n) => ({ ...n, cycle }));
  await store.put(cycleKey(cluster, cycle), { schema: SCHEMA, cluster, cycle, started, created, outcome, nodes: list });
  addTrunk(index, list.find((n) => n.status === 'live') || liveNode(live, cycle, created), created);
  const proposed = list.find((n) => n.status === 'proposed');
  if (proposed) addTrunk(index, { ...proposed, status: 'proposed' }, created);
  index.cycles.push({
    cycle, started, finished: created, outcome, note: note || null, nodes: list.length, evaluated: evaluated ?? null,
    live: nodeId(live.hex), proposed: proposed?.id ?? null, shipped: null, claude: claude || null,
  });
  if (index.cycles.length > MAX_CYCLES_LISTED) index.cycles = index.cycles.slice(-MAX_CYCLES_LISTED);
  index.latestCycle = cycle;
  index.updated = created;
  await store.put(indexKey(cluster), index);
  return cycle;
}

/** A proposal's certificate, so the site serves it (/source/v<N>.lean) without a rebuild. */
export async function publishCertToStore(cluster, { version, gen, lean }, store = loopStore()) {
  await store.put(certKey(cluster, version), { version, gen, sha256: createHash('sha256').update(lean).digest('hex'), lean });
}

/** Correct a shipped version's certificate hash on the trunk (to the one the pool stores for it). */
export async function setTrunkCert(cluster, version, cert, store = loopStore()) {
  if (!/^[0-9a-f]{64}$/.test(cert)) throw new Error('cert must be a sha256 in hex');
  const index = await readIndex(cluster, store);
  const n = index.trunk.find((x) => x.version === version);
  if (!n) throw new Error(`no version ${version} on the ${cluster} trunk`);
  if (n.cert === cert) return false;
  n.cert = cert;
  index.updated = new Date().toISOString();
  await store.put(indexKey(cluster), index);
  return true;
}

/** A version went live on chain: it joins the trunk as live, and the one before it retires. */
export async function markLive(cluster, { hex, version, cert, author = null }, store = loopStore()) {
  const index = await readIndex(cluster, store);
  const id = nodeId(hex), now = new Date().toISOString();
  for (const n of index.trunk) if (n.status === 'live' && n.id !== id) { n.status = 'retired'; n.retired = now; }
  const have = index.trunk.find((n) => n.id === id);
  if (have) Object.assign(have, { status: 'live', version, cert: cert ?? have.cert ?? null, activated: now, author: author ?? have.author ?? 'ai' });
  else index.trunk.push({ ...liveNode({ hex, version, cert }, index.latestCycle, now), activated: now, author: author ?? 'ai' });
  const c = [...index.cycles].reverse().find((x) => x.proposed === id);
  if (c) { c.shipped = version; c.author = author ?? 'ai'; }
  index.updated = now;
  await store.put(indexKey(cluster), index);
}

function liveNode(live, cycle, created) {
  return { id: nodeId(live.hex), parents: [], op: 'seed', cycle, round: 0, score: null, heldOut: null, status: 'live', version: live.version, ...fees(live.hex), created, cert: live.cert ?? null, rule: live.hex };
}

function addTrunk(index, node, now) {
  const have = index.trunk.find((n) => n.id === node.id);
  if (have) {
    // keep the trunk's own status (live, retired); a re-proposed rule that is not live goes back to proposed
    if (node.status === 'proposed' && have.status !== 'live') Object.assign(have, { status: 'proposed', heldOut: node.heldOut, cycle: node.cycle });
    if (node.status === 'live' && have.version == null) Object.assign(have, { version: node.version, cert: node.cert, status: 'live' });
    return;
  }
  // a stale proposal (replaced before it went live) leaves the trunk
  if (node.status === 'proposed') index.trunk = index.trunk.filter((n) => n.status !== 'proposed');
  index.trunk.push({ ...node, joined: now });
}
