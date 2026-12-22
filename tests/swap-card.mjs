// The swap card (web-src/trade.mjs) and the two readers beside it, on a small stand-in page: the order the card
// hands to the wallet code, that the pumpswap comparison (web-src/fill-compare.mjs) and the price gap strip
// (web-src/gap.mjs) never change it, what the comparison says in each state, and the strip's button doing only
// what a person typing would do. No browser, no network, no wallet: the wallet module is a stub that records
// what it was asked to prepare, and nothing is signed or sent.
import { build } from 'esbuild';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import { ammTick } from '../site-src/venue-legs.mjs';
import { decodePool } from '../client/state.mjs';
import { decode, swap, feeOf, decay } from '../client/math.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', f), 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}`); if (c) pass++; else fail++; };

/* ── a page small enough to read ── */
const watched = new Map(); // element -> the observers' callbacks
class El {
  constructor(tag = 'div') { this.tag = tag; this.kids = []; this.dataset = {}; this.attrs = {}; this.on = {}; this.hidden = false; this.disabled = false; this.value = ''; this._t = ''; this.className = ''; this.clientWidth = 300; this.clientHeight = 90; this.style = { p: {}, setProperty(k, v) { this.p[k] = v; } }; }
  get textContent() { return this._t + this.kids.map((k) => (typeof k === 'string' ? k : k.textContent)).join(''); }
  set textContent(t) { this._t = String(t); this.kids = []; for (const f of watched.get(this) || []) queueMicrotask(f); }
  get classList() { const e = this, set = () => new Set(e.className.split(' ').filter(Boolean)); return { contains: (c) => set().has(c), add: (c) => { e.className = [...set().add(c)].join(' '); }, remove: (c) => { const s = set(); s.delete(c); e.className = [...s].join(' '); }, toggle: (c, on = !set().has(c)) => { const s = set(); on ? s.add(c) : s.delete(c); e.className = [...s].join(' '); return on; } }; }
  get parentElement() { return (this._p ||= new El()); }
  setAttribute(k, v) { this.attrs[k] = v; } getAttribute(k) { return this.attrs[k] ?? null; } toggleAttribute() {}
  append(...x) { this.kids.push(...x); } replaceChildren(...x) { this._t = ''; this.kids = x; }
  after(x) { if (x.id) ids.set(x.id, x); } remove() {} closest() { return this.parentElement; } querySelector(s) { return ((this._q ||= {})[s] ||= new El(s)); }
  scrollIntoView() {} focus() {} getBoundingClientRect() { return { top: 100, bottom: 500, left: 0 }; }
  addEventListener(k, f) { (this.on[k] ||= []).push(f); }
  dispatchEvent(e) { this[`on${e.type}`]?.({ target: this }); for (const f of this.on[e.type] || []) f({ target: this }); }
  click() { this.dispatchEvent({ type: 'click' }); }
}
const ids = new Map();
const byId = (id) => { if (!ids.has(id)) ids.set(id, id === 'q-young' || gone.has(id) ? null : new El()); return ids.get(id); };
const gone = new Set(['vs-calm']); // the fee-against-fee box the comparison took the place of
let sideB, quick, slips, timers;
function page() {
  ids.clear(); watched.clear(); timers = [];
  sideB = ['buy', 'sell'].map((s) => { const b = new El('button'); b.dataset.side = s; b.attrs['aria-pressed'] = String(s === 'buy'); return b; });
  quick = ['0.5', '1', '5', '25'].map((v) => { const b = new El('button'); b.dataset.amt = v; return b; });
  slips = ['50', '100', '300'].map((s) => { const b = new El('button'); b.dataset.slip = s; b.attrs['aria-pressed'] = String(s === '100'); return b; });
  byId('amt').value = '1';
}
Object.assign(globalThis, {
  location: { origin: 'https://site.test', pathname: '/trade' }, innerHeight: 900, matchMedia: () => ({ matches: true }), requestAnimationFrame: (f) => f(),
  MutationObserver: class { constructor(f) { this.f = f; } observe(e) { watched.set(e, [...(watched.get(e) || []), this.f]); } }, ResizeObserver: class { observe() {} },
  Event: class { constructor(type) { this.type = type; } }, setInterval: (f) => { timers.push(f); return timers.length; },
  document: {
    hidden: false, documentElement: { dataset: {} }, addEventListener() {}, createElement: (t) => new El(t), createElementNS: (_, t) => new El(t), getElementById: byId,
    querySelector: (s) => (s === '[data-side="buy"]' && inFeeBox(s) ? inFeeBox(s) : s.startsWith('[data-slip]') ? slips.find((b) => b.attrs['aria-pressed'] === 'true') : s === '[data-side="buy"]' || s === '#swap .seg [data-side="buy"]' ? sideB[0] : s === '#swap .seg [data-side="sell"]' ? sideB[1] : null),
    querySelectorAll: (s) => ({ '[data-side]': sideB, '[data-amt]': quick, '[data-slip]': slips })[s] || [],
  },
});
// the fee strip stands above the card on /trade: a query for a side button meets whatever it holds first
let feeBox = null;
const walkEl = (e) => (e?.kids ? [e, ...e.kids.flatMap(walkEl)] : []);
const inFeeBox = () => walkEl(feeBox).find((e) => e.dataset.side === 'buy');
const wait = () => new Promise((r) => setTimeout(r, 15));
const tick = async () => { for (const f of timers) f(); await wait(); };

/* ── the build: the page's own code, its wallet module swapped for a stub ── */
const out = join(ROOT, 'data', 'cache', `swap-card-${process.pid}.mjs`);
mkdirSync(dirname(out), { recursive: true });
await build({
  stdin: { contents: "export { trade } from './trade.mjs'; export { fillCompare } from './fill-compare.mjs'; export { gapStrip } from './gap.mjs'; export { paintNowFee } from './feenow.mjs';", resolveDir: join(ROOT, 'web-src') },
  outfile: out, bundle: true, format: 'esm', platform: 'neutral', logLevel: 'warning', define: { __CALM_GRADUATED__: 'true' },
  plugins: [{ name: 'stub', setup(b) { b.onResolve({ filter: /wallet-entry\.mjs$/ }, () => ({ path: 'w', namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'module.exports = globalThis.__wallet;' })); } }],
});
const prepared = [];
globalThis.__wallet = {
  walletsFor: () => [{ name: 'Stub' }], connectStandard: async () => ({ kind: 'Stub', burner: false, publicKey: 'STUBSTUBSTUB' }),
  balances: async () => ({ sol: 5, a: 1_000_000, b: 5 }), position: async () => null,
  prepareSwap: async (o) => { prepared.push(o); throw new Error('stop here'); }, signAndSend: async () => { throw new Error('never reached'); },
};

/* ── a small live pool beside a real PumpSwap reading ── */
const raw = read('pool-devnet.json'), st = decodePool(Uint8Array.from(Buffer.from(raw.data, 'base64'))), rule = decode(st.genome);
const C = read('calm-amm.json'), k = ammTick(C.txs.at(-1), C.pool);
const pool = { ra: 25_849_473_521_367n, rb: 5_237_530_000n, supply: 379_816_484_356n, sig: st.pool.sig };
const slot = BigInt(raw.slot) + 1_000_000n;
const src = {
  pool, rule, slotNow: () => slot, health: { stale: false, staleSec: 0, at: Date.now(), asOf: Date.now() },
  quote: (d, x, from = pool, at = slot) => swap(rule, from, d, x, 0n, at),
  feesNow() { const s = decay(rule.halfLife, pool.sig, slot); return { buy: feeOf(rule, s.vol, s.drift, 'b2a'), sell: feeOf(rule, s.vol, s.drift, 'a2b') }; },
  priceSolPerCoin: () => Number(pool.rb) / Number(pool.ra) / 1000, stats: () => ({ fees: 0.001 }), refresh: async () => {},
};
const body = (o = {}) => { const now = Math.floor(Date.now() / 1000); return { source: 'pumpswap', points: [], to: now - (o.age || 0), pool: o.pool === null ? null : { sig: 's', slot: 1, t: now - 60, base: String(k.base), quote: String(o.quote ?? k.quote), virtualQuote: String(k.virtualQuote), supply: String(k.supply), fees: k.fees } }; };
const DEP = { cluster: 'mainnet', decimalsA: 6, decimalsB: 9, mintA: 'M' };
let n = 0;
async function open(answer, { readers = true, source = src } = {}) {
  page(); prepared.length = 0;
  globalThis.fetch = async (u) => { const b = u === '/api/gt/pump' ? answer() : null; if (!b) return { ok: false, status: 503 }; return { ok: true, status: 200, headers: { get: (h) => (h === 'date' ? new Date().toUTCString() : null) }, json: async () => b }; };
  const M = await import(`${pathToFileURL(out).href}?n=${++n}`);
  const card = M.trade(source, DEP, { demo: false, toast() {} });
  if (readers) { M.fillCompare(source, { demo: false, graduated: true }); M.gapStrip(source, { graduated: true }); }
  await wait();
  return card;
}
const T = (id) => byId(id).textContent;
const type = async (v) => { byId('amt').value = v; byId('amt').dispatchEvent({ type: 'input' }); await wait(); };
const connect = async () => { byId('go').click(); await wait(); byId('wallets').kids[0].click(); await wait(); };
const go = async () => { byId('go').click(); await wait(); };
const order = (o) => o && [Object.keys(o).sort().join(), o.dir, o.amountIn, o.minOut].join();
const shown = () => ['q-out', 'q-fee', 'q-rate', 'q-impact', 'q-min', 'go', 'st'].map(T).join('|');

/* 1. what the card hands over, and that the readers change none of it */
const walk = async (opts, answer) => {
  await open(answer, opts); await connect();
  const log = [];
  for (const [side, amt, slip] of [[0, '0.05', 1], [0, '1', 0], [1, '50000', 1], [1, '1,5', 2], [0, '', 1], [0, '99999999999999', 1]]) {
    sideB[side].click(); slips[slip].click(); await type(amt); log.push(shown()); await go(); log.push(order(prepared.pop()));
  }
  quick[2].click(); await wait(); log.push(byId('amt').value, shown());
  return JSON.stringify(log.map(String));
};
{
  await open(() => body()); await connect(); await type('0.05'); await go();
  const o = prepared[0], q = src.quote('b2a', 50_000_000n);
  ok(prepared.length === 1 && o.dir === 'b2a' && o.amountIn === 50_000_000n && o.minOut === (q.out * 9900n) / 10000n && Object.keys(o).sort().join() === 'amountIn,dir,minOut,rpc,wallet', 'a 0.05 sol buy: the amount, the direction and the 1% minimum, handed over once');
  const alone = await walk({ readers: false }, () => body());
  ok(alone.includes('b2a,50000000,') && alone.includes('a2b,50000000000,') && alone.includes('a2b,1500000,'), 'the walk really buys and sells, a comma amount included');
  ok(await walk({}, () => body()) === alone, 'with the comparison and the strip on the page: same words, same button, same orders');
  ok(await walk({}, () => null) === alone, 'pumpswap down: the same');
  ok(await walk({}, () => ({ source: 'pumpswap', points: null, to: 'x', pool: { base: '-1', quote: {}, t: null } })) === alone, 'a pumpswap answer that is nonsense: the same');
}

/* 2. the comparison */
await open(() => body()); await type('0.05');
ok(byId('bf').dataset.state === 'ok' && /^pumpswap gives about 4\d% more \$calm for this size right now\.$/.test(T('bf-say')), `buying: "${T('bf-say')}"`);
ok(!byId('bf-link').hidden && byId('bf-ps').classList.contains('best') && !byId('bf-calm').classList.contains('best'), 'buying: pumpswap marked, with the link to it');
ok(/calm 0\.\d+%, pumpswap 1\.25%/.test(T('bf-fees')) && /^an estimate/.test(T('bf-src')) && /read \d+s ago, its last trade 1m ago/.test(T('bf-src')), 'fees are the detail line; the estimate gives its age');
ok(!/cheap|lower fee/.test(T('bf-say') + T('bf-fees') + T('bf-src')), 'nothing calls the worse fill cheaper');
ok(T('bf-calm-n').startsWith(T('q-out')), `calm's row is the card's own number: ${T('bf-calm-n')}`);
sideB[1].click(); await wait();
ok(/^calm gives about \d+% more sol for this size right now\.$/.test(T('bf-say')) && byId('bf-link').hidden, `selling: "${T('bf-say')}", no link away`);
ok(T('bf-calm-n').startsWith(T('q-out')), 'selling: the card\'s own number again');
await type('');
ok(['bf-calm-n', 'bf-ps-n'].every((i) => T(i) === '·') && T('bf-fees') === '' && byId('bf-link').hidden && /enter an amount/.test(T('bf-say')), 'cleared: no number of the old quote is left');
await open(() => body(), { source: { ...src, quote: (d, x, ...o) => (x > 10n ** 12n ? null : src.quote(d, x, ...o)) } }); await type('5000');
ok(T('q-out') === 'too large for the pool' && byId('bf').dataset.state === 'empty' && T('bf-ps-n') === '·' && T('bf-say') === 'more than this pool can fill.', 'a size the pool cannot fill is not compared, and says why');
await open(() => body()); await type('0.000000001');
ok(T('bf-say') === 'too small to quote.', `dust: "${T('bf-say')}"`);
sideB[1].click(); await type('999999999999');
ok(T('bf-ps-n') === 'not compared' && T('bf-say') === 'pumpswap cannot fill this size, so there is nothing to compare.', `a sell past pumpswap's limit: "${T('bf-say')}"`);

/* 3. missing, old and failing readings: never a guess */
await open(() => body({ pool: null }));
ok(byId('bf').dataset.state === 'error' && T('bf-ps-n') === 'not compared' && /not compared/.test(T('bf-say')), `no reserves: "${T('bf-say')}"`);
await open(() => null);
ok(byId('bf').dataset.state === 'error' && T('bf-ps-n') === 'not compared', 'the route down: not compared');
await open(() => body({ age: 400 }));
ok(byId('bf').dataset.state === 'stale' && /last read 6m ago\. that is too old to compare/.test(T('bf-say')), `older than 5 minutes: "${T('bf-say')}"`);
await open(() => body({ age: 200 }));
ok(byId('bf').dataset.state === 'ok', '200 seconds old: compared');
let up = true;
await open(() => (up ? body() : null)); up = false; await tick();
ok(byId('bf').dataset.state === 'ok', 'one failed read: the last fresh one still stands');
const lateBy = (s) => ({ source: { ...src, health: { stale: true, staleSec: s, at: Date.now(), asOf: Date.now() - s * 1000 } } });
const nowWords = () => T('bf-say') + T('bf-src') + T('gap-k') + T('gap-note');
await open(() => body(), lateBy(10)); await type('0.05');
ok(/for this size right now/.test(T('bf-say')) && T('gap-k') === 'who pays you more right now', 'both read just now: "right now"');
await open(() => body(), lateBy(45)); await type('0.05');
ok(!/right now/.test(nowWords()) && /for this size at the last read, 4\ds ago\.$/.test(T('bf-say')) && /calm\u2019s pool read 4\ds ago, pumpswap read/.test(T('bf-src')) && /^who pays you more at the last read/.test(T('gap-k')), `calm's reading 45 s old: "${T('bf-say')}"`);
await open(() => body(), lateBy(65)); await type('0.05');
ok(byId('bf').dataset.state === 'stale' && byId('gap').dataset.state === 'stale' && byId('gap-go').hidden && !/right now/.test(T('bf-say')), 'past a minute the light says not answering: no comparison and no fill-in button');
await open(() => body({ age: 150 })); await type('0.05');
ok(!/right now/.test(nowWords()) && /at the last read, 2m ago/.test(T('bf-say')), 'an old pumpswap reading is not "right now" either');
await open(() => body(), { source: { ...src, health: { stale: true, staleSec: 900, at: Date.now(), asOf: Date.now() - 900_000 } } });
ok(byId('bf').dataset.state === 'stale' && /^calm.s pool was last read 15m ago/.test(T('bf-say')), 'calm\'s own pool read too old: not compared');

/* 4. the strip's button does what a person would: press the side, type the amount, and no more */
await open(() => body()); await connect();
ok(!byId('gap-go').hidden && /^fill in a sell of 260k \$calm$/.test(T('gap-go')), `the strip offers: "${T('gap-go')}"`);
byId('gap-go').click(); await wait();
const filled = shown();
ok(byId('amt').value === '260000' && sideB[1].attrs['aria-pressed'] === 'true' && T('unit') === 'calm' && prepared.length === 0, 'it fills in a 260000 calm sell; nothing is prepared or sent');
await go(); const byStrip = order(prepared.pop());
await open(() => body(), { readers: false }); await connect(); sideB[1].click(); await type('260000');
ok(shown() === filled, 'the card reads exactly as if a person had typed it');
await go();
ok(byStrip && order(prepared.pop()) === byStrip, 'and hands over the same order');
await open(() => body()); sideB[1].click(); await type('7'); let pressed = 0; const was = sideB[1].onclick; sideB[1].onclick = (e) => { pressed++; was(e); };
byId('gap-go').click(); await wait();
ok(pressed === 0 && byId('amt').value === '260000', 'already selling: only the amount changes');

/* 5. the fee strip above the card has a buy and a sell box: a quick amount while selling still goes to buy */
{
  await open(() => body());
  const M = await import(`${pathToFileURL(out).href}?n=${n}`); // the copy of the page's code open() loaded
  feeBox = new El(); M.paintNowFee(src.feesNow(), src.rule, { querySelectorAll: () => [feeBox] });
  ok(walkEl(feeBox).filter((e) => e.dataset.nf).length === 2, 'the fee strip is on the page');
  sideB[1].click(); await wait(); quick[2].click(); await wait();
  ok(sideB[0].attrs['aria-pressed'] === 'true' && T('unit') === 'sol' && byId('amt').value === '5' && T('q-out') !== '0', 'selling, then 5 pressed: the card buys with 5 sol');
  feeBox = null;
}

rmSync(out, { force: true });
console.log(`swap-card: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
