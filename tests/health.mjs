// The data light: the pool reading is live, late after 30 s and off after 60 s, by the data's own age.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const DEP = JSON.parse(readFileSync(join(ROOT, 'web', 'data', 'deployment.json'), 'utf8'));
const POOL = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'pool-devnet.json'), 'utf8'));
globalThis.location = { origin: 'https://site.test' };
const seen = {};
globalThis.document = { hidden: false, getElementById: () => null, querySelectorAll: () => [], documentElement: { dataset: {} }, addEventListener: (k, f) => { seen[k] = f; } };
const timers = [];
globalThis.setInterval = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
const net = { slot: POOL.slot, age: 0, down: false, hits: 0 };
globalThis.fetch = async (url) => {
  const ok = String(url).endsWith('/api/gt/pool') && !net.down;
  if (String(url).endsWith('/api/gt/pool')) net.hits++;
  return { ok, status: ok ? 200 : 503, headers: { get: (k) => (k.toLowerCase() === 'age' ? String(net.age) : null) }, json: async () => (ok ? { slot: net.slot, data: POOL.data, slotMs: POOL.slotMs } : { error: 'down' }) };
};
const H = await import('../web-src/health.mjs');
const { createLive } = await import('../web-src/live.mjs');
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const at = (sec, more = {}) => ({ asOf: 1e12 - sec * 1000, slot: 484366306, feeds: [], ...more });

test('live, delayed with its age, not answering', () => {
  assert.equal(H.lightText(at(5), 1e12), 'live · slot 484,366,306');
  assert.equal(H.lightText(at(41), 1e12), 'delayed 41 s');
  assert.equal(H.lightText(at(75), 1e12), 'not answering');
  assert.equal(H.lightText(at(41, { updating: true }), 1e12), 'updating…');
  assert.equal(H.lightText(at(5, { updating: true }), 1e12), 'live · slot 484,366,306');
});

test('"right now" ends at 30 s, an answer at 60 s', () => {
  assert.equal(H.whenText(at(29), 1e12), 'right now');
  assert.equal(H.whenText(at(30), 1e12), 'last read 30 s ago');
  assert.equal(H.whenText(at(130), 1e12), 'last read 2 min ago');
  assert.equal(H.poolState(at(59), 1e12), 'late');
  assert.equal(H.poolState(at(60), 1e12), 'off');
  assert.equal(H.poolState(undefined, 1e12), 'live', 'the demo has no feed to be late');
});

test('each feed has its own line', () => {
  const f = (sec, o = {}) => H.feedLine({ id: 'price', late: 900, failed: false, asOf: 1e12 - sec * 1000, ...o }, 1e12);
  assert.deepEqual(f(120), { state: 'live', text: '2 min ago' });
  assert.equal(f(1000).state, 'late');
  assert.equal(f(1000, { failed: true }).state, 'off');
  assert.equal(f(0, { asOf: 0 }).text, 'reading…');
  assert.equal(f(0, { asOf: 0, failed: true }).text, 'not answering');
  assert.equal(f(40, { id: 'pool', late: 30, failed: true }).state, 'late', 'the pool line says what the light says');
});

test('sums over trades wait until the trades were read once', () => {
  const src = (f) => ({ health: at(1, { feeds: [{ id: 'trades', ...f }] }) });
  assert.equal(H.tradesState(src({ asOf: 0, failed: false })), 'loading');
  assert.equal(H.tradesState(src({ asOf: 0, failed: true })), 'failed');
  assert.equal(H.tradesState(src({ asOf: 5, failed: true })), 'ok');
  assert.equal(H.tradesState({}), 'ok', 'the demo');
});

test('the live source reports the age of its data, not of its fetch', async () => {
  const src = await createLive(DEP);
  await settle();
  let h = src.health;
  assert.equal(h.slot, Number(POOL.slot));
  assert.ok(Date.now() - h.asOf < 2000);
  assert.deepEqual(h.feeds.map((f) => f.id), ['pool', 'trades', 'price', 'holders']);
  assert.ok(h.feeds[0].asOf > 0 && h.feeds[2].failed, 'the pool was read, the price was not');
  // a quiet edge's old copy: its age counts, and the page asks again soon
  const tick = timers.find((t) => t.ms === 15_000).fn;
  net.age = 45; net.slot = Number(POOL.slot) + 10; net.hits = 0;
  tick(); await settle();
  h = src.health;
  assert.ok(Date.now() - h.asOf >= 45_000 && h.updating);
  assert.equal(H.poolState(h), 'late');
  net.age = 0; net.slot += 5;
  await settle(1700);
  assert.equal(net.hits, 2);
  assert.equal(H.poolState(src.health), 'live');
  assert.equal(src.health.updating, false);
  // an answer from an edge that is behind does not turn the page back
  const held = src.health.slot;
  net.slot -= 100; tick(); await settle();
  assert.equal(src.health.slot, held);
  // back from a hidden tab: read at once
  net.slot = held + 50; net.hits = 0;
  const real = Date.now; Date.now = () => real() + 20_000;
  seen.visibilitychange(); await settle(); Date.now = real;
  assert.equal(net.hits, 1);
});

test('the light says what the cards really do: they quote the last read, and no button waits', async () => {
  const card = readFileSync(join(ROOT, 'web-src', 'trade.mjs'), 'utf8');
  assert.ok(!/health\.mjs|\.health\b/.test(card), 'the card does not read the age of the pool');
  for (const s of Object.values(H.SAY)) assert.doesNotMatch(s, /\bwaits?\b|\bpaused?\b|\bheld\b/);
  assert.match(H.SAY.off, /from the last read, swap and deposit quotes included/);
});
