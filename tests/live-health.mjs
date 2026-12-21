// The live page's data (web-src/live.mjs) when its sources fail: the pool comes from the edge-cached
// /api/gt/pool, else the relay; a stale answer is marked; with both down after a good read the page keeps
// its state, marked stale, and never throws. Offline: fetch, the page globals and the timers are stubbed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const DEP = JSON.parse(readFileSync(join(ROOT, 'web', 'data', 'deployment.json'), 'utf8'));
const POOL = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'pool-devnet.json'), 'utf8'));
let pass = 0, fail = 0;
const check = (ok, what) => { ok ? pass++ : fail++; console.log(ok ? '  ok  ' : '  FAIL', what); };

globalThis.location = { origin: 'https://site.test' };
globalThis.document = { hidden: false, getElementById: () => null, querySelectorAll: () => [], documentElement: { dataset: {} }, addEventListener() {} };
const timers = [];
globalThis.setInterval = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };

const state = { pool: 'ok', relay: 'ok', calls: [] };
const json = (status, body, headers = {}) => ({ ok: status === 200, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => body, text: async () => JSON.stringify(body) });
globalThis.fetch = async (url, init = {}) => {
  const u = String(url).replace('https://site.test', '');
  state.calls.push(u);
  if (u === '/api/gt/pool') {
    if (state.pool === 'down') return json(503, { error: 'upstream did not answer; try again' });
    if (state.pool === 'stale') return json(200, { ...POOL, stale: true, staleSec: 40 }, { age: '3' });
    return json(200, { slot: POOL.slot, data: POOL.data, slotMs: POOL.slotMs, at: 0 }, { age: '2' });
  }
  if (u === '/api/rpc') {
    if (state.relay === 'down') return json(429, { jsonrpc: '2.0', id: null, error: { code: -32601, message: 'busy' } });
    const body = JSON.parse(init.body);
    const one = (c) => ({ jsonrpc: '2.0', id: c.id, result: c.method === 'getAccountInfo' ? { context: { slot: POOL.slot }, value: { data: [POOL.data, 'base64'] } } : c.method === 'getSlot' ? POOL.slot : [{ numSlots: 150, samplePeriodSecs: 60 }] });
    return json(200, Array.isArray(body) ? body.map(one) : one(body));
  }
  return json(503, { error: 'down' }); // chart, price, holders: not under test here
};

const { createLive } = await import('../web-src/live.mjs');
const settle = () => new Promise((r) => setTimeout(r, 50));

// 1. the edge-cached route
let live = await createLive(DEP);
await settle();
check(live.version >= 1 && live.rule, `pool read from /api/gt/pool: version ${live.version}`);
check(!state.calls.includes('/api/rpc'), 'no relay call when the route answers (slot length came with it)');
check(live.health.stale === false && live.health.staleSec === 2, `fresh, edge age carried: ${JSON.stringify(live.health)}`);

// 2. the route down: the relay
state.calls.length = 0; state.pool = 'down';
live = await createLive(DEP);
await settle();
check(live.version >= 1 && state.calls.filter((c) => c === '/api/rpc').length >= 1, 'route down: the pool read through the relay');
check(live.health.stale === false, 'a relay read is fresh');

// 3. the route serving its last good answer
state.pool = 'stale';
live = await createLive(DEP);
check(live.health.stale === true && live.health.staleSec === 43, `stale answer marked with its age: ${JSON.stringify(live.health)}`);

// 4. both down after a good read: the 15 s refresh keeps the state, marked stale, and does not throw
state.pool = 'ok'; timers.length = 0;
live = await createLive(DEP);
const v = live.version;
state.pool = 'down'; state.relay = 'down';
const tick = timers.find((t) => t.ms === 15_000);
let threw = false;
try { await tick.fn(); await settle(); } catch { threw = true; }
check(!threw && live.version === v && live.rule, 'both down: the page keeps the last pool state');
check(live.health.stale === true, `both down: marked stale ${JSON.stringify(live.health)}`);

// 5. no pool at all on first load: createLive fails (the page shows its error state), after its retries
state.pool = 'down'; state.relay = 'down';
let failed = false;
const t0 = Date.now();
try { await createLive(DEP); } catch { failed = true; }
check(failed && Date.now() - t0 >= 5000, `nothing to show: createLive throws after its retries (${Date.now() - t0} ms)`);

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
