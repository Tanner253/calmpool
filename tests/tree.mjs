// The family tree: loop/lib/tree.mjs (nodes, cycles, trunk), web-src/tree-store.mjs (file backend)
// and the /api/gt/tree function (web/api/gt/tree.js, built by tools/calm-api-build.mjs).
//   node tests/tree.mjs           offline: a synthetic search result through the store and the API
//   node tests/tree.mjs --live    also a short real search on fresh market data (needs calm-sim.exe
//                                 and the GeckoTerminal API): parent links and the trimmed tree
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as G from '../engine/genome.mjs';

const dir = mkdtempSync(join(tmpdir(), 'calm-tree-'));
process.env.CALM_TREE_DIR = dir;
delete process.env.BLOB_READ_WRITE_TOKEN;
process.env.CALM_CLUSTER = 'devnet';
const { cycleNodes, publishCycle, markLive, readIndex, nodeId, publishCertToStore } = await import('../loop/lib/tree.mjs');

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log(`FAIL ${m}`); } };

// --- a synthetic search: live -> a, b (mutations); c = crossover(a, b); w = mutation(c) wins ---
const r = G.rng(7);
const hx = () => G.hexOf(G.random(r));
const [L, A, B, C, W, X] = [hx(), hx(), hx(), hx(), hx(), hx()];
const res = (winner, test) => ({
  evaluated: 1234,
  winner: { genome: winner, test: { score: test } }, parent: { genome: L, test: { score: 10 } },
  tree: [
    { genome: L, parents: [], op: 'seed', round: 0, score: 10, finalist: false, winner: false, live: true },
    { genome: A, parents: [L], op: 'mutation', round: 1, score: 11 },
    { genome: B, parents: [L], op: 'mutation', round: 1, score: 12 },
    { genome: C, parents: [A, B], op: 'crossover', round: 2, score: 13, finalist: true },
    { genome: W, parents: [C], op: 'mutation', round: 3, score: 14, finalist: true, winner: winner === W },
    { genome: X, parents: [L], op: 'claude', round: 0, score: 9 },
  ],
});
const live1 = { hex: L, version: 1, cert: 'aa'.repeat(32) };

let nodes = cycleNodes(res(W, 15), { cycle: null, created: 't', live: live1, outcome: 'proposed', proposedHex: W });
const by = (h) => nodes.find((n) => n.id === nodeId(h));
ok(nodes.length === 6, 'six nodes');
ok(by(C).parents.length === 2 && by(C).parents[0] === nodeId(A) && by(C).op === 'crossover', 'crossover has both parents');
ok(by(L).status === 'live' && by(L).version === 1 && by(L).op === 'seed' && by(L).cert === live1.cert, 'live node');
ok(by(W).status === 'proposed' && by(W).heldOut === 15 && by(C).status === 'finalist' && by(A).status === 'tested', 'statuses');
ok(by(L).heldOut === 10 && by(A).heldOut === null, 'held-out scores on the winner and live only');
ok(nodes.every((n) => /^[0-9a-f]{12}$/.test(n.id) && typeof n.feeCalm === 'number' && n.feeCalm > 0 && n.feeMax <= 10 && n.rule.length === 160), 'ids, fees, rules');
ok(Object.keys(by(W)).sort().join() === 'cert,created,cycle,feeCalm,feeMax,heldOut,id,op,parents,round,rule,score,status,version', 'schema v1 keys');

const c1 = await publishCycle('devnet', { started: 's', outcome: 'proposed', nodes, live: live1, evaluated: 1234, claude: { calls: 1, model: 'm', input: 10, output: 20 } });
let idx = await readIndex('devnet');
ok(c1 === 1 && idx.latestCycle === 1 && idx.cycles[0].proposed === nodeId(W) && idx.cycles[0].claude.output === 20, 'cycle 1 indexed');
ok(idx.trunk.map((n) => n.status).join() === 'live,proposed', 'trunk: live then proposed');

// W goes live: L retires, cycle 1 shipped version 2
await markLive('devnet', { hex: W, version: 2, cert: 'bb'.repeat(32) });
idx = await readIndex('devnet');
ok(idx.trunk.map((n) => `${n.version}:${n.status}`).join() === '1:retired,2:live' && idx.cycles[0].shipped === 2, 'trunk after activation');

// cycle 2: W is live, a rejected challenger X
nodes = cycleNodes({ ...res(X, 9), parent: { genome: W, test: { score: 14 } }, tree: [{ genome: W, parents: [C], op: 'mutation', round: 0, score: 14, live: true }, { genome: X, parents: [W], op: 'mutation', round: 1, score: 15, winner: true, finalist: true }] },
  { cycle: null, created: 't', live: { hex: W, version: 2 }, outcome: 'rejected' });
ok(nodes.find((n) => n.id === nodeId(X)).status === 'rejected' && nodes.find((n) => n.id === nodeId(W)).op === 'seed', 'rejected challenger');
await publishCycle('devnet', { started: 's', outcome: 'rejected', nodes, live: { hex: W, version: 2 }, evaluated: 9 });
idx = await readIndex('devnet');
ok(idx.trunk.length === 2 && idx.latestCycle === 2 && idx.cycles[1].proposed === null, 'a rejected cycle leaves the trunk alone');

// --- the API function ---
const fn = join(process.cwd(), 'web', 'api', 'gt', 'tree.js');
if (!existsSync(fn)) { console.log('web/api/gt/tree.js missing: run node tools/calm-api-build.mjs'); process.exit(1); }
const { default: handler } = await import(pathToFileURL(fn).href);
const call = (url, method = 'GET') => new Promise((resolve) => {
  const out = { headers: {} };
  handler({ url, method }, { setHeader: (k, v) => { out.headers[k] = v; }, end: (b) => resolve({ status: out.statusCode, headers: out.headers, body: b ? JSON.parse(b) : null }), set statusCode(s) { out.statusCode = s; }, get statusCode() { return out.statusCode; } });
});
let a = await call('/api/gt/tree');
ok(a.status === 200 && a.body.latestCycle === 2 && a.body.cycles.length === 2 && a.body.source === 'file', 'GET tree');
ok(a.body.trunk.join() === [nodeId(L), nodeId(W)].join() && a.body.trunkNodes.every((n) => !('rule' in n)), 'trunk ids, no rules in lists');
ok(a.body.nodes.length === 8 && a.body.nodes.every((n) => !('rule' in n)), 'nodes of both cycles, no rules');
const w1 = a.body.nodes.find((n) => n.id === nodeId(W) && n.cycle === 1);
ok(w1.status === 'live' && w1.version === 2, "the trunk's status wins over cycle 1's 'proposed'");
ok(a.headers['cache-control'].includes('s-maxage=15') && a.headers['access-control-allow-origin'] === '*', 'headers');
a = await call('/api/gt/tree?since=1');
ok(a.status === 200 && a.body.nodes.every((n) => n.cycle === 2) && a.body.from === 1, 'since');
a = await call('/api/gt/tree?cycle=1');
ok(a.status === 200 && a.body.nodes.length === 6 && a.body.nodes.every((n) => n.rule.length === 160), 'one cycle with rules');
ok((await call('/api/gt/tree?cycle=99')).status === 404, 'missing cycle 404');
ok((await call('/api/gt/tree?since=x')).status === 400 && (await call('/api/gt/tree?cycle=-1')).status === 400, 'bad params 400');
ok((await call('/api/gt/tree', 'POST')).status === 405, 'POST 405');
// a version's certificate, served as text for /source/v<N>.lean (web/vercel.json rewrites to it)
const lean = 'import Calm\r\n-- version 2, bytes as written\n';
await publishCertToStore('devnet', { version: 2, gen: 1, lean });
const raw = (url) => new Promise((resolve) => {
  const out = { headers: {} };
  handler({ url, method: 'GET' }, { setHeader: (k, v) => { out.headers[k] = v; }, end: (b) => resolve({ status: out.statusCode, headers: out.headers, body: b }), set statusCode(s) { out.statusCode = s; }, get statusCode() { return out.statusCode; } });
});
a = await raw('/api/gt/tree?cert=2');
ok(a.status === 200 && a.headers['content-type'].startsWith('text/plain') && a.body === lean, 'certificate as text, byte for byte');
ok((await raw('/api/gt/tree?cert=9')).status === 404 && (await raw('/api/gt/tree?cert=x')).status === 400, 'missing certificate 404, bad number 400');
rmSync(dir, { recursive: true, force: true });
// CALM_TREE_NAME files a tree apart from its network's (a rehearsal); a bad name is ignored
{
  const TS = await import('../web-src/tree-store.mjs');
  process.env.CALM_TREE_NAME = 'rehearsal';
  ok(TS.indexKey('devnet') === 'tree/rehearsal/index.json' && TS.certKey('devnet', 3) === 'tree/rehearsal/certs/v3.json', 'tree name override');
  process.env.CALM_TREE_NAME = '../x';
  ok(TS.indexKey('devnet') === 'tree/devnet/index.json', 'a bad tree name is ignored');
  delete process.env.CALM_TREE_NAME;
}
// an empty store: an empty tree, not an error (a fresh module instance, so its cache is empty)
process.env.CALM_TREE_DIR = mkdtempSync(join(tmpdir(), 'calm-tree-empty-'));
const { default: h2 } = await import(`${pathToFileURL(fn).href}?empty`);
a = await new Promise((resolve) => { const o = {}; h2({ url: '/api/gt/tree', method: 'GET' }, { setHeader() {}, end: (b) => resolve({ status: o.s, body: JSON.parse(b) }), set statusCode(s) { o.s = s; } }); });
ok(a.status === 200 && a.body.source === 'none' && a.body.nodes.length === 0, 'empty store');
rmSync(process.env.CALM_TREE_DIR, { recursive: true, force: true });

// --- live: a short real search ---
if (process.argv.includes('--live')) {
  const { evolve } = await import('../engine/evolve.mjs');
  const { observe, toSimInput, writeMarket } = await import('../engine/fetch.mjs');
  const { decode, fromHex } = await import('../client/math.mjs');
  const mdir = mkdtempSync(join(tmpdir(), 'calm-tree-market-'));
  const market = join(mdir, 'market.txt');
  const inputs = toSimInput(await observe(() => {}));
  writeMarket(inputs, market);
  const { V1_HEX: liveHex } = await import('../client/v1.mjs');
  const t = Date.now();
  const out = await evolve({ market, inputs, parent: decode(fromHex(liveHex)), seed: 42, rounds: 8, pop: 48, elite: 8, log: () => {}, useLLM: false });
  const secs = ((Date.now() - t) / 1000).toFixed(1);
  const ids = new Set(out.tree.map((n) => n.genome));
  ok(out.tree.length >= 20 && out.tree.length <= 200, `trimmed tree size ${out.tree.length}`);
  ok(out.tree.every((n) => n.parents.every((p) => ids.has(p))), 'every parent is in the tree (ancestry closed)');
  ok(out.tree.some((n) => n.parents.length === 2) && out.tree.some((n) => n.parents.length === 1), 'crossovers and mutations present');
  ok(ids.has(out.winner.genome) && ids.has(G.hexOf(decode(fromHex(liveHex)))), 'winner and live rule in the tree');
  const v1 = cycleNodes(out, { cycle: null, created: 't', live: { hex: G.hexOf(decode(fromHex(liveHex))), version: 1 }, outcome: 'rejected' });
  ok(v1.length === out.tree.length && v1.filter((n) => n.status === 'live').length === 1, 'schema v1 nodes from a real run');
  console.log(`live: ${out.evaluated} scored in ${secs}s; tree ${out.tree.length} nodes (${out.tree.filter((n) => n.parents.length === 2).length} crossovers, ${out.tree.filter((n) => n.op === 'random').length} random); winner held out ${out.winner.test?.score?.toFixed?.(2)} vs live ${out.parent.test?.score?.toFixed?.(2)} bps/day`);
  rmSync(mdir, { recursive: true, force: true });
}

console.log(`tree: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
