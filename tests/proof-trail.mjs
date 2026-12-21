// The proof trail of each shipped version (web-src/proof-trail.mjs) and its place in /api/gt/tree,
// offline: the RPC is answered from tests/fixtures/proof-trail.json, the calm mainnet pool's account,
// its PQ account and every succeeded transaction that touched it (read 2026-12-20, slot 484002700).
//   node tests/proof-trail.mjs
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { proofTrail, decodePool, calmLines } from '../web-src/proof-trail.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FX = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'proof-trail.json'), 'utf8'));
const PROGRAM = 'CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log(`  FAIL ${m}`); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);

/** A JSON-RPC answering from the fixture, as Helius does (filters, order, limit, pages); counts calls. */
function fakeRpc(txs = FX.txs) {
  const calls = [];
  const rpc = async (method, params) => {
    calls.push({ method, params });
    if (method === 'getMultipleAccounts') {
      eq(params[0], [FX.pool, FX.pq], 'accounts asked for');
      return { context: { slot: FX.slot }, value: [{ data: [FX.accounts.pool, 'base64'] }, { data: [FX.accounts.pq, 'base64'] }] };
    }
    if (method === 'getTransactionsForAddress') {
      const [addr, o] = params;
      ok(addr === FX.pool && o.filters?.status === 'succeeded' && o.transactionDetails === 'full', 'bulk read of the pool, succeeded only');
      const s = o.filters.slot || {};
      let list = txs.filter((t) => (s.gte == null || t.slot >= s.gte) && (s.gt == null || t.slot > s.gt) && (s.lte == null || t.slot <= s.lte) && (s.lt == null || t.slot < s.lt));
      if (o.sortOrder === 'desc') list = [...list].reverse();
      const start = o.paginationToken ? Number(o.paginationToken) : 0;
      const data = list.slice(start, start + o.limit);
      return { data, paginationToken: start + o.limit < list.length ? String(start + o.limit) : null };
    }
    throw new Error(`unexpected ${method}`);
  };
  return { rpc, calls };
}

const sha = (f) => createHash('sha256').update(readFileSync(join(ROOT, f))).digest('hex');
const V1 = {
  cert: { path: '/source/v1.lean', sha256: sha('web/source/v1.lean') },
  opened: { tx: FX.initTx, slot: 483984718 },
  proposed: null, timelock: null, activated: null,
  firstSwap: { tx: '4A4yUHGJdpogq4PZ8z4719M58BQdg2WrLMFBgzTpQRB7JRjtop3RpTGFQ78YHmw1w18aL9AiTqJHZQYgimctE4Jd', slot: 483988113, feePpm: 1100 },
};
const V2 = {
  cert: { path: '/source/v2.lean', sha256: sha('web/source/v2.lean') },
  opened: null,
  proposed: { tx: '376cEg58zEuZFEnEDdrKVs1eqSbAbeY7ks7gyaWN6D9vxkcnWdcqzxFTd9q44iUbeaAGTdCK84Ci7kX1sdNhZ9B8', slot: 483988556, eta: 483990806, wotsKey: 0 },
  timelock: { slots: 2250 },
  activated: { tx: '46coFE49hZgZjgfMkrcCwE3D7CzudHJNAe7D98RV7iFUVhXZgjBgpyHGYfmnJnnHHjro5WALtka5ar2dUEcWCf3E', slot: 483990815, slotsAfterEta: 9, manual: null },
  firstSwap: { tx: '5cqFG75Nf2ocerqKN87RoyBsLKLyupsMqzvyfA3qvCXS2qFn6mnjr4ZZMmyDpF7xLw4FkMfw1sgo4YZJsQ4Az7YQ', slot: 483995465, feePpm: 904 },
};

// ---- the pool account and the program's own log lines
{
  const d = decodePool(Buffer.from(FX.accounts.pool, 'base64'));
  eq([d.generation, d.timelock, d.pending], [1, 2250, false], 'pool: generation, timelock, pending');
  eq(d.history.map((h) => [h.generation, h.slot]), [[0, 483984718], [1, 483990815]], 'pool history: generation 0 at init, 1 at activation');
  eq(d.history.map((h) => h.cert), [V1.cert.sha256, V2.cert.sha256], 'the certificate hashes the pool stores = sha256 of /source/v1.lean and v2.lean');
  const forged = ['Program Fake111 invoke [1]', 'Program log: calm:swap dir=b2a in=1 out=1 fee_ppm=1', 'Program Fake111 success'];
  eq(calmLines(forged, PROGRAM), [], 'a calm: line logged by another program is ignored');
  const nested = [`Program ${PROGRAM} invoke [1]`, 'Program Tok invoke [2]', 'Program log: calm:swap x', 'Program Tok success', 'Program log: calm:swap dir=a2b fee_ppm=7', `Program ${PROGRAM} success`];
  eq(calmLines(nested, PROGRAM), ['calm:swap dir=a2b fee_ppm=7'], 'only the calm program\'s own lines, not a CPI child\'s');
}

// ---- the trail on the real history, and what it costs in RPC
{
  let t = 0;
  const { rpc, calls } = fakeRpc();
  const trail = proofTrail({ rpc, pool: FX.pool, pq: FX.pq, programId: PROGRAM, initTx: FX.initTx, now: () => t });
  const got = await trail();
  eq(got[1], V1, 'v1: opened at init, first swap 4A4yUHGJ at fee_ppm 1100');
  eq(got[2], V2, 'v2: proposed with one-time key 0, 2,250-slot timelock, activated 9 slots after eta, first swap 5cqFG75N at 904');
  const first = calls.length;
  ok(first <= 6, `first read: ${first} RPC calls`);
  ok(calls.filter((c) => c.method === 'getTransactionsForAddress').every((c) => c.params[1].filters.slot), 'every history read is limited to a slot range');
  await trail();
  eq(calls.length, first, 'within a minute: no RPC at all');
  t += 60_000;
  eq(await trail(), got, 'a minute on: the same trail');
  eq(calls.slice(first).map((c) => c.method), ['getMultipleAccounts'], 'complete versions are never searched again: one account read a minute');
}

// ---- a live version still waiting for its first swap, then getting one
{
  let t = 0;
  const swapSlot = 483995465;
  const early = FX.txs.filter((x) => x.slot < swapSlot);
  const f = fakeRpc(early);
  const trail = proofTrail({ rpc: f.rpc, pool: FX.pool, pq: FX.pq, programId: PROGRAM, initTx: FX.initTx, now: () => t });
  const a = await trail();
  eq(a[2].firstSwap, null, 'no swap under v2 yet: firstSwap null');
  eq(a[2].activated, V2.activated, '...but the other steps are there');
  const n = f.calls.length;
  await trail();
  eq(f.calls.length, n, 'within a minute: no RPC');
  t += 60_000;
  early.push(...FX.txs.filter((x) => x.slot >= swapSlot)); // the swap lands
  const b = await trail();
  eq(b[2], V2, 'a minute on, the first swap is found');
  eq(f.calls.slice(n).map((c) => c.method + (c.params[1]?.sortOrder ? ':' + c.params[1].sortOrder : '')), ['getMultipleAccounts', 'getTransactionsForAddress:asc'], 'and only the first swap was looked for');
}

// ---- a cancelled proposal in the history: the key index cannot be placed, so it is null
{
  const pq = Buffer.from(FX.accounts.pq, 'base64');
  pq.writeUInt32LE(2, 12);
  const f = fakeRpc();
  const rpc = async (m, p) => (m === 'getMultipleAccounts' ? { value: [{ data: [FX.accounts.pool] }, { data: [pq.toString('base64')] }] } : f.rpc(m, p));
  const got = await proofTrail({ rpc, pool: FX.pool, pq: FX.pq, programId: PROGRAM, initTx: FX.initTx })();
  eq(got[2].proposed.wotsKey, null, 'keys used (2) != proposals seen (1): wotsKey null');
}

// ---- /api/gt/tree: shipped trunk nodes carry the trail, and the chain's cert
{
  const dir = mkdtempSync(join(tmpdir(), 'calm-tree-'));
  process.env.CALM_TREE_DIR = dir;
  process.env.CALM_CLUSTER = 'mainnet';
  delete process.env.BLOB_READ_WRITE_TOKEN;
  globalThis.__CALM_DEFAULT_CLUSTER__ = 'mainnet';
  const store = await import('../web-src/tree-store.mjs');
  const node = (id, version, status, cert) => ({ id, parents: [], op: 'seed', cycle: 1, round: 0, status, version, cert, rule: 'ab' });
  await store.treeStore().put(store.indexKey('mainnet'), {
    schema: store.SCHEMA, latestCycle: 1, updated: '2026-12-20T23:51:08Z', cycles: [],
    trunk: [node('a', 1, 'retired', V1.cert.sha256), node('b', 2, 'live', 'store-cert-v2'), node('c', undefined, 'proposed', 'cc')],
  });
  const api = await import('../web-src/tree-api.mjs');
  const call = async () => {
    let body, status;
    const res = { setHeader() {}, end(b) { body = b; } };
    Object.defineProperty(res, 'statusCode', { set(v) { status = v; } });
    await api.default({ method: 'GET', url: '/api/gt/tree' }, res);
    return { status, body: JSON.parse(body) };
  };
  const f = fakeRpc();
  api.setTrail(proofTrail({ rpc: f.rpc, pool: FX.pool, pq: FX.pq, programId: PROGRAM, initTx: FX.initTx }));
  const r = await call();
  eq(r.status, 200, 'tree 200');
  const [n1, n2, n3] = r.body.trunkNodes;
  eq(n1.proof, V1, 'v1 node: proof');
  eq(n1.cert, V1.cert.sha256, 'v1 node: the store\'s cert, the pool\'s hash 7f63ea2b…');
  eq(n2.cert, 'store-cert-v2', 'the store\'s cert passes through unchanged (no override)');
  eq(n2.proof, V2, 'v2 node: proof');
  ok(n3.proof === undefined && n3.cert === 'cc', 'a proposal (no version) gets no proof');
  ok(!('rule' in n1), 'trunk nodes still leave out rule');

  api.setTrail(() => Promise.reject(new Error('upstream down')));
  const down = await call();
  ok(down.status === 200 && down.body.trunkNodes.every((n) => n.proof === undefined), 'chain unreadable: tree still 200, nodes without proof');
  eq(down.body.trunkNodes[0].cert, V1.cert.sha256, '...and the store\'s cert');

  api.setTrail(() => new Promise(() => {}), 50);
  const t0 = Date.now();
  const slow = await call();
  ok(slow.status === 200 && Date.now() - t0 < 2000 && slow.body.trunkNodes.every((n) => n.proof === undefined), 'chain slow: the tree answers without waiting for it');
  rmSync(dir, { recursive: true, force: true });
}

console.log(`proof-trail: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
