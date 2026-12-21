// The per-cycle gate record in /api/gt/tree (web-src/tree-api.mjs gateOf, gateRollup, nextSearch), offline, on
// the mainnet tree store as the loop wrote it (tests/fixtures/tree-gates.json: cycles 1 to 4).
//   node tests/tree-gates.mjs
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FX = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'tree-gates.json'), 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log(`  FAIL ${m}`); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
const r2 = (v) => (v == null ? null : Number(v.toFixed(2)));

const dir = mkdtempSync(join(tmpdir(), 'calm-gates-'));
process.env.CALM_TREE_DIR = dir;
process.env.CALM_CLUSTER = 'mainnet';
delete process.env.BLOB_READ_WRITE_TOKEN;
globalThis.__CALM_DEFAULT_CLUSTER__ = 'mainnet';
const store = await import('../web-src/tree-store.mjs');
const api = await import('../web-src/tree-api.mjs');
const PROPOSE_TX = '376cEg58zEuZFEnEDdrKVs1eqSbAbeY7ks7gyaWN6D9vxkcnWdcqzxFTd9q44iUbeaAGTdCK84Ci7kX1sdNhZ9B8';
const proof = { 2: { proposed: { tx: PROPOSE_TX } } };

// ---- each cycle, against the values the loop logged
const g = (c) => api.gateOf(FX.index.cycles.find((x) => x.cycle === c), FX.cycles[c].nodes, proof);
const want = {
  2: { scored: 1638, held: [11.49, 11.16] },
  3: { scored: 1675, held: [12.99, 13.3] },
  4: { scored: 1657, held: [18.11, 17.71] },
};
for (const [c, w] of Object.entries(want)) {
  const x = g(Number(c));
  eq(x.scored, w.scored, `cycle ${c}: genomes scored`);
  eq([r2(x.heldOut.best), r2(x.heldOut.live)], w.held, `cycle ${c}: held-out best vs live`);
  eq([x.verdict, x.margin, x.proposal], ['held', 1, null], `cycle ${c}: held, margin 1 bps/day`);
  eq(x.claude, { candidates: 6, model: 'claude-sonnet-5-5' }, `cycle ${c}: Claude's 6 candidates`);
}
eq([g(4).train.best, g(4).train.live], [100.8528, 36.3124], 'cycle 4: train best vs live');
const c1 = g(1);
eq([c1.verdict, c1.scored, c1.proposal], ['shipped', 1652, { generation: 1, version: 2, tx: PROPOSE_TX }], 'cycle 1: shipped as generation 1 (version 2), with its tx');
ok(c1.heldOut.best > c1.heldOut.live && c1.margin === null, 'cycle 1: the best beat live; no margin note on a proposal');
eq(api.gateOf(FX.index.cycles[0], FX.cycles[1].nodes, null).proposal.tx, null, 'without the proof trail: tx null, the rest stays');
const pending = api.gateOf({ ...FX.index.cycles[0], shipped: null }, FX.cycles[1].nodes, proof);
eq([pending.verdict, pending.proposal], ['proposed', { generation: null, version: null, tx: null }], 'a proposal in its timelock: verdict proposed');

// ---- the next search
eq(api.nextSearch(FX.index, 30), { at: '2026-12-21T01:40:48.175Z', everyMin: 30 }, 'next: cycle 4 started 01:10:48 + 30 min');
const inTimelock = { ...FX.index, cycles: [...FX.index.cycles, { cycle: 5, started: '2026-12-21T01:40:48Z', outcome: 'proposed', shipped: null }] };
eq(api.nextSearch(inTimelock, 30), null, 'next: null while a proposal waits out its timelock');
const justShipped = { ...FX.index, trunk: FX.index.trunk.map((n) => (n.status === 'live' ? { ...n, activated: '2026-12-21T01:30:00.000Z' } : n)) };
eq(api.nextSearch(justShipped, 30).at, '2026-12-21T02:00:00.000Z', 'next: from an activation later than the last start');

// ---- the rollup
eq(api.gateRollup(FX.index), { live: { version: 2, since: '2026-12-20T23:51:08.757Z' }, heldSinceLive: 3, scoredSinceLive: 4970, scoredTotal: 6622, cycles: 4 }, 'rollup: v2 held off 3 challengers, 4,970 scored since it switched on');

// ---- through the handler, from the store
const s = store.treeStore();
await s.put(store.indexKey('mainnet'), FX.index);
for (const [c, f] of Object.entries(FX.cycles)) await s.put(store.cycleKey('mainnet', Number(c)), f);
api.setTrail(async () => proof, 1000);
let body, status;
const res = { setHeader() {}, end(b) { body = b; } };
Object.defineProperty(res, 'statusCode', { set(v) { status = v; } });
await api.default({ method: 'GET', url: '/api/gt/tree' }, res);
const t = JSON.parse(body);
eq(status, 200, 'tree 200');
eq(t.cycles.map((x) => !!x.gate), [true, true, true, true], 'every listed cycle carries its gate');
eq(t.cycles[3].gate, g(4), 'the handler gives the same gate');
ok(t.cycles[3].note.startsWith('held out ') && t.cycles[3].evaluated === 1657, 'the cycle entry keeps its own fields');
eq(t.gateRollup.scoredSinceLive, 4970, 'the handler gives the rollup');
ok(typeof t.next?.at === 'string' && t.next.everyMin === 120, 'the handler gives next: every 2 hours');
await api.default({ method: 'GET', url: '/api/gt/tree?since=2' }, res);
eq(JSON.parse(body).cycles.map((x) => !!x.gate), [false, false, true, true], 'since=2: gates after cycle 2 only, like nodes');
eq(JSON.parse(body).gateRollup.scoredTotal, 6622, '...while the rollup still counts every cycle');
rmSync(dir, { recursive: true, force: true });

console.log(`tree gates: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
