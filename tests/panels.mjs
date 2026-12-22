// Panels that must survive a bad moment: /unlocks keeps its last verified board when a check fails,
// focus comes back after a repaint, the open wallet list on /stake is left alone, and the sea is
// built again after the browser takes its graphics context away. A small stand-in for the DOM; no network.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { base58 } from '../client/state.mjs';
import { retryDelay, isOlder, DEMO_WALLET } from '../web-src/unlocks-core.mjs';
import { focusKeeper } from '../web-src/focus.mjs';
import deployment from '../web/data/stake.json' with { type: 'json' };

const ROOT = join(import.meta.dirname, '..');
class Node {
  constructor(tag = 'div') { Object.assign(this, { tagName: tag.toUpperCase(), kids: [], parent: null, dataset: {}, style: { setProperty() {} }, attrs: {}, on: {}, textContent: '', hidden: false, disabled: false, value: '' }); const cls = new Set(); this.classList = { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c), toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), [Symbol.iterator]: () => cls[Symbol.iterator]() }; }
  get className() { return [...this.classList].join(' '); }
  set className(v) { for (const c of String(v).split(/\s+/).filter(Boolean)) this.classList.add(c); }
  get children() { return this.kids; }
  append(...n) { for (const k of n) if (k instanceof Node) { k.parent = this; this.kids.push(k); } }
  replaceChildren(...n) { for (const k of this.kids) k.parent = null; this.kids = []; this.append(...n); }
  setAttribute(k, v) { this.attrs[k] = v; if (k === 'class') this.className = v; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(k, f) { (this.on[k] ||= []).push(f); }
  emit(k, e = {}) { for (const f of this.on[k] || []) f({ target: this, preventDefault() {}, ...e }); }
  contains(n) { for (; n; n = n.parent) if (n === this) return true; return false; }
  closest(sel) { for (let n = this; n; n = n.parent) if (sel === '[data-position]' && n.dataset.position) return n; return null; }
  all() { return this.kids.flatMap((k) => [k, ...k.all()]); }
  // enough of a selector engine for focus.mjs: [id="x"], [data-position="p"] tag[class~="c"]
  querySelectorAll(sel) {
    if (sel === 'details[open]') return this.all().filter((n) => n.tagName === 'DETAILS' && n.open);
    const id = /^\[id="(.+)"\]$/.exec(sel)?.[1];
    if (id) return this.all().filter((n) => n.id === id);
    const pos = /^\[data-position="([^"]+)"\] /.exec(sel)?.[1], rest = sel.replace(/^\[data-position="[^"]+"\] /, '');
    const tag = /^[a-z0-9]+/.exec(rest)[0], cls = [...rest.matchAll(/\[class~="([^"]+)"\]/g)].map((m) => m[1]);
    return this.all().filter((n) => n.tagName.toLowerCase() === tag && cls.every((c) => n.classList.contains(c)) && (!pos || n.parent?.closest('[data-position]')?.dataset.position === pos));
  }
  get isConnected() { return doc.body.contains(this); }
  focus() { doc.active = this; doc.emit('focusin', { target: this }); }
}
const doc = new Node('document');
doc.body = new Node('body'); doc.append(doc.body); doc.documentElement = new Node('html'); doc.hidden = false;
Object.defineProperty(doc, 'activeElement', { get: () => (doc.active?.isConnected ? doc.active : doc.body) });
const byId = {};
doc.getElementById = (id) => { if (!byId[id]) { byId[id] = new Node(id === 'ut-items' ? 'div' : 'p'); byId[id].id = id; (['ut-items', 'ut-refresh'].includes(id) ? doc.getElementById('ut-board') : doc.body).append(byId[id]); } return byId[id]; };
doc.createElement = (t) => new Node(t); doc.createElementNS = (_, t) => new Node(t);
globalThis.document = doc; globalThis.window = globalThis; globalThis.devicePixelRatio = 1; globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });

test('the wait between failed checks grows from 5 seconds to a minute', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(retryDelay), [5000, 10_000, 20_000, 40_000, 60_000, 60_000]);
  const a = { address: 'x', slot: 10, asOf: 5 };
  assert.equal(isOlder({ ...a, slot: 9 }, a), true); assert.equal(isOlder({ ...a, asOf: 4 }, a), true);
  assert.equal(isOlder(a, a), false); assert.equal(isOlder({ ...a, slot: 9, address: 'y' }, a), false); assert.equal(isOlder(a, null), false);
});

test('focus returns to the same control after a repaint, never away from a new one', () => {
  const root = new Node(), other = new Node('button'); doc.body.append(root, other);
  const paint = () => root.replaceChildren(...['p1', 'p2'].map((p) => { const li = new Node('li'); li.dataset.position = p; const b = new Node('button'); b.className = 'chip sk-claim'; li.append(b); return li; }));
  const keep = focusKeeper(root, doc);
  paint(); root.kids[1].kids[0].focus();
  paint(); assert.equal(doc.activeElement, doc.body); keep();
  assert.equal(doc.activeElement, root.kids[1].kids[0]);
  root.kids[1].kids[0].disabled = true; paint(); root.kids[1].kids[0].disabled = true; keep();
  assert.equal(doc.activeElement, doc.body, 'a disabled control is not focused, but is remembered');
  root.kids[1].kids[0].disabled = false; keep(); assert.equal(doc.activeElement, root.kids[1].kids[0]);
  other.focus(); paint(); keep(); assert.equal(doc.activeElement, other);
  root.kids[0].kids[0].focus(); doc.emit('pointerdown'); paint(); keep(); assert.equal(doc.activeElement, doc.body);
});

test('/unlocks keeps the verified board through failed checks, then catches up', async () => {
  const dev = deployment.devnet, net = { down: false, slot: dev.upgradeSlot + 100, calls: 0 };
  const position = base58(new Uint8Array(32).fill(7));
  globalThis.fetch = async () => {
    net.calls++;
    if (net.down) return { ok: false, status: 503, json: async () => ({}) };
    return { ok: true, json: async () => ({ ok: true, cluster: 'devnet', deployed: true, testMint: dev.testMint, decimals: 6, program: dev.programId, programSha256: dev.programSha256, config: dev.config, vault: dev.vault, mint: dev.mint, tokenProgram: dev.tokenProgram, slot: net.slot, chainTime: '2026-12-28T23:15:06.000Z',
      wallet: { address: DEMO_WALLET, staked: '100', claimableSol: '0.00005', positions: [{ position, days: 14, amountRaw: '100000000', claimableLamports: '50000', start: '2026-12-21T23:15:06.000Z', unlock: '2027-01-04T23:15:06.000Z', unlocked: false }] } }) };
  };
  let tick; const setI = globalThis.setInterval; globalThis.setInterval = (f) => { tick = f; return 1; };
  let shift = 0; const perf = performance.now.bind(performance), date = Date.now;
  performance.now = () => perf() + shift; Date.now = () => date() + shift;
  const settle = () => new Promise((r) => setTimeout(r, 30));
  try {
    const $ = (id) => doc.getElementById('ut-' + id);
    net.down = true;
    await import('../web-src/unlocks.mjs'); await settle();
    assert.equal($('board').hidden, true); assert.match($('message').textContent, /keeps trying/);
    net.down = false; tick(); await settle(); assert.equal(net.calls, 1, 'not before the wait is over');
    shift += 5100; tick(); await settle();
    assert.equal(net.calls, 2); assert.equal($('board').hidden, false); assert.equal($('items').children.length, 1); assert.equal($('message').hidden, true);
    const row = $('items').children[0]; row.kids[0].focus();
    // a failed background check: same rows, marked with the time of the last good one
    net.down = true; shift += 60_100; tick(); await settle();
    assert.equal($('items').children[0], row); assert.equal($('board').hidden, false); assert.ok($('board').classList.contains('ut-stale'));
    assert.match($('stamp').textContent, /^last checked /); assert.match($('message').textContent, /last good check/);
    tick(); await settle(); assert.equal(net.calls, 3, 'waits before the next try');
    // an answer from a node that is behind changes nothing
    net.down = false; net.slot -= 50; shift += 5100; tick(); await settle();
    assert.equal(net.calls, 4); assert.equal($('items').children[0], row);
    net.slot += 100; shift += 5100; tick(); await settle();
    assert.ok(!$('board').classList.contains('ut-stale')); assert.equal($('message').hidden, true); assert.match($('stamp').textContent, /^devnet · slot/);
    assert.notEqual($('items').children[0], row); assert.equal(doc.activeElement, $('items').children[0].kids[0], 'the row a keyboard user was on');
  } finally { performance.now = perf; Date.now = date; globalThis.setInterval = setI; }
});

test('/stake: a refresh leaves the open wallet list alone', () => {
  const src = readFileSync(join(ROOT, 'web-src', 'stake.mjs'), 'utf8');
  const fn = src.slice(src.indexOf('function paintWallet()'), src.indexOf('async function pick()'));
  assert.match(fn, /if \(!me\) \{\s*if \(choosing\) return;/);
  assert.match(fn, /offer \? \[offer\]/);
  assert.match(src, /cancel\.addEventListener\('click', \(\) => \{ choosing = false; paintWallet\(\);/);
});

for (const [file, make] of [['gl-sea', 'createSea'], ['gl-water', 'createGLWater']]) {
  test(`${file}: a lost context shows the css sea, a restored one builds it again`, async () => {
    const calls = { createProgram: 0, createTexture: 0, drawArrays: 0 };
    const gl = new Proxy({}, { get: (_, k) => (k in calls ? () => { calls[k]++; return {}; } : /^[A-Z_]+$/.test(String(k)) ? String(k) : k === 'getParameter' ? () => 64 : /^get(Shader|Program)Parameter$/.test(String(k)) ? () => true : () => ({})) });
    globalThis.ResizeObserver = class { observe() {} };
    globalThis.requestAnimationFrame = () => 1; globalThis.cancelAnimationFrame = () => {};
    const ctx2d = new Proxy({}, { get: (t, k) => t[k] ?? (() => ({ width: 1, addColorStop() {} })), set: (t, k, v) => { t[k] = v; return true; } });
    const old = doc.createElement; doc.createElement = (t) => { const n = old(t); if (t === 'canvas') n.getContext = () => ctx2d; return n; };
    const canvas = new Node('canvas'), box = new Node('section'); box.append(canvas);
    canvas.parentElement = box; canvas.getContext = () => gl; canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 390, height: 600 });
    (await import(`../web-src/${file}.mjs`))[make](canvas, {});
    doc.createElement = old;
    assert.equal(calls.createProgram, 1); const drawn = calls.drawArrays; assert.ok(drawn > 0);
    let kept = false; canvas.emit('webglcontextlost', { preventDefault: () => { kept = true; } });
    assert.ok(kept && box.classList.contains('sea-lost'));
    canvas.emit('webglcontextrestored');
    assert.equal(calls.createProgram, 2); assert.equal(calls.createTexture, 2); assert.ok(calls.drawArrays > drawn); assert.ok(!box.classList.contains('sea-lost'));
  });
}
test('the css sea is dark, with light ink whatever the weather last set', () => {
  const css = readFileSync(join(ROOT, 'web', 'assets', 'calm.css'), 'utf8');
  assert.match(css, /\.sea-lost \{ --ink-k: 1 !important; background: linear-gradient/);
});
