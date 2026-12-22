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

const state = { pool: 'ok', relay: 'ok', calls: [], poolSlot: POOL.slot, relaySlots: [POOL.slot], asked: [] };
const json = (status, body, headers = {}) => ({ ok: status === 200, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => body, text: async () => JSON.stringify(body) });
globalThis.fetch = async (url, init = {}) => {
  const u = String(url).replace('https://site.test', '');
  state.calls.push(u);
  if (u === '/api/gt/pool') {
    if (state.pool === 'down') return json(503, { error: 'upstream did not answer; try again' });
    if (state.pool === 'stale') return json(200, { ...POOL, stale: true, staleSec: 40 }, { age: '3' });
    return json(200, { slot: state.poolSlot, data: POOL.data, slotMs: POOL.slotMs, at: 0 }, { age: '2' });
  }
  if (u === '/api/rpc') {
    if (state.relay === 'down') return json(429, { jsonrpc: '2.0', id: null, error: { code: -32601, message: 'busy' } });
    const body = JSON.parse(init.body);
    // the relay's slot moves on with each pool read, one step of state.relaySlots at a time
    const at = state.relaySlots.length > 1 ? state.relaySlots.shift() : state.relaySlots[0];
    for (const c of [body].flat()) if (c.method === 'getAccountInfo') state.asked.push(c.params[1].minContextSlot ?? null);
    const one = (c) => ({ jsonrpc: '2.0', id: c.id, result: c.method === 'getAccountInfo' ? { context: { slot: at }, value: { data: [POOL.data, 'base64'] } } : c.method === 'getSlot' ? POOL.slot : [{ numSlots: 150, samplePeriodSecs: 60 }] });
    return json(200, Array.isArray(body) ? body.map(one) : one(body), state.kept ? { 'x-kept-sec': String(state.kept) } : {});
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

// 4b. ages count from when the data was true, whoever served it
{
  const real = Date.now, age = () => (Date.now() - live.health.asOf) / 1000;
  state.relay = 'ok'; state.kept = 200;
  Date.now = () => real() + 70_000; await tick.fn(); await settle();
  check(age() >= 70 && live.health.stale, `the relay's kept copy never makes the page look fresh: ${Math.round(age())} s old`);
  state.kept = 0; await tick.fn(); await settle();
  check(age() < 2 && !live.health.stale, 'a real relay read does');
  state.pool = 'stale'; timers.length = 0; live = await createLive(DEP);
  state.pool = 'down'; state.relay = 'down'; const t0 = Date.now(); Date.now = () => t0 + 15_000;
  await timers.find((t) => t.ms === 15_000).fn(); await settle();
  check(live.health.staleSec >= 57, `a failed refresh keeps the age the answer already had: ${live.health.staleSec} s`);
  Date.now = real;
}

// 5. after your own trade: nothing from before the slot it landed in is ever shown
state.pool = 'ok'; state.relay = 'ok'; timers.length = 0;
live = await createLive(DEP);
state.calls.length = 0; state.asked.length = 0;
state.relaySlots = [POOL.slot + 5, POOL.slot + 9, POOL.slot + 10];
check(await live.refresh({ minSlot: POOL.slot + 10 }) === true && state.calls[0] === '/api/rpc' && state.asked.length === 3 && state.asked.every((x) => x === POOL.slot + 10), 'after a trade: read from the chain, for the slot it landed in, until an answer is that new');
check(live.slotNow() >= BigInt(POOL.slot + 10), 'the page is at the slot of the trade');
state.poolSlot = POOL.slot + 3; state.calls.length = 0; // the shared cache still holds the pool as it was before
const next = timers.find((t) => t.ms === 15_000);
await next.fn(); await settle();
check(live.health.slot >= POOL.slot + 10 && !live.health.stale, 'the next refresh: an older cached answer is refused, the newer reading stays');
{
  const real = Date.now; Date.now = () => real() + 35_000; state.calls.length = 0;
  await next.fn(); await settle();
  check(state.calls.includes('/api/rpc') && live.health.slot >= POOL.slot + 10 && real() + 35_000 - live.health.asOf < 5000, 'once that reading is late, the chain is read instead of the older copy');
  Date.now = real; await live.refresh({ minSlot: POOL.slot + 10 });
}
state.poolSlot = POOL.slot + 20; state.calls.length = 0;
await live.refresh();
check(live.slotNow() >= BigInt(POOL.slot + 20) && !state.calls.includes('/api/rpc'), 'the cache has caught up: it is used again, and the relay left alone');
state.relaySlots = [POOL.slot + 21];
check(await live.refresh({ minSlot: POOL.slot + 30 }) === false && live.health.stale === true, 'nothing new enough answers: the page says its reading is behind');
state.poolSlot = POOL.slot; state.relaySlots = [POOL.slot];

// 5b. one answer with a slot far too far ahead does not hold the page for good
{
  timers.length = 0; live = await createLive(DEP);
  const poll = timers.find((t) => t.ms === 15_000), real = Date.now;
  state.poolSlot = POOL.slot + 5000; await poll.fn(); await settle();
  state.poolSlot = POOL.slot + 40; state.relaySlots = [POOL.slot + 40];
  Date.now = () => real() + 45_000; await poll.fn(); await settle();
  check(live.health.slot === POOL.slot + 5000, 'a slot too far ahead: newer-looking for a minute, then');
  Date.now = () => real() + 75_000; await poll.fn(); await settle();
  check(live.health.slot === POOL.slot + 40 && !live.health.stale, 'a fresh chain read takes over, and the page follows the pool again');
  await live.refresh({ minSlot: POOL.slot + 60 }); Date.now = () => real() + 200_000; await poll.fn(); await settle();
  check(live.health.stale === true, 'but never one from before a trade of yours');
  Date.now = real; state.poolSlot = POOL.slot; state.relaySlots = [POOL.slot];
}

// 6. no pool at all on first load: createLive fails (the page shows its error state), after its retries
state.pool = 'down'; state.relay = 'down';
let failed = false;
const t0 = Date.now();
try { await createLive(DEP); } catch { failed = true; }
check(failed && Date.now() - t0 >= 5000, `nothing to show: createLive throws after its retries (${Date.now() - t0} ms)`);

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
