// /arena, "beat the ai": draw a fee curve (the fee at four levels of recent movement), score it with
// the same test the ai's rules face (/api/gt/challenge: the loop's simulator on the loop's latest
// finished cycle), and see where it lands on the board. Everything but the curve stays the live rule's.
// ?mock serves made-up scores in the same shape, for working on the page offline; the page says so.
import { $, el, svgEl, tween, reduced } from './ui.mjs';
import { curveBook, formatGap } from './arena-records.mjs';
import { historyPanel, winnerList, miniature } from './arena-history.mjs';
import { validPoints, parseCurve, linkFor, pointsFromRule, exactFee, createTimeline } from './arena-remix.mjs';
import { STARTS, roundText, resultText, perThousand, walletAppLinks } from './arena-words.mjs';
import { feePct } from './fee-format.mjs';
import { decode, fromHex, feeOf, encode, toHex, MIN_FEE, MAX_FEE } from '../client/math.mjs';

// the four points: the fee when the pool is quiet, and after recent trades moved it about 1%, 5% and
// 25% (a trade of 1% of the pool adds 200 to the rule's movement signal)
const VOLS = [0, 200, 1000, 5000];
const AX = ['quiet', '1% move', '5% move', '25% move'];
const SAY = ['when it is quiet', 'after a 1% move', 'after a 5% move', 'after a 25% move'];
const MIN = 100, MAX = 100_000; // ppm: the program's floor and its proven 10% cap
// the versions' rules as they went on chain (site/data/gens), so the presets and the ghost need no fetch
const HEX = {
  1: '4547013b4c040000a0860100bc00000011000000bc01000023010000501a0000f1010000621b000054030000a08601000c00000063000000ae02000095000000e704000013010000db140000b3000000',
  2: '4547010d880300000d7f01007500000008000000dd010000970000003d1d0000f60100003d1d000054030000097f01001300000044000000b1020000ab000000d5060000bb000000931a000068010000',
  3: '45470101ac040000ce8201008d0000000f000000e3010000b900000025160000980200002516000059050000bd5f01000b00000055000000c30200001f010000ff0e0000d50000000c15000060000000',
  4: '4547010838020000a08601007f000000060000008d0200007b00000029260000460200002926000039060000a08601000900000071000000990200007f000000400d0000c0000000321e00008f020000',
};
const MOCK = new URLSearchParams(location.search).has('mock');

const fee = (ppm) => feePct(ppm);
const bps = (v) => `${v >= 0 ? '+' : '\u2212'}${Math.abs(v).toFixed(1)}`;
const clamp = (p) => Math.max(MIN, Math.min(MAX, p));
const snap = (p) => clamp(p < 1000 ? Math.round(p / 10) * 10 : p < 10_000 ? Math.round(p / 50) * 50 : Math.round(p / 500) * 500);
// the curve between points, as the program reads it: straight lines in the movement signal
const at = (pts, v) => {
  if (v <= VOLS[0]) return pts[0];
  for (let i = 1; i < VOLS.length; i++) if (v < VOLS[i]) return pts[i - 1] + ((pts[i] - pts[i - 1]) * (v - VOLS[i - 1])) / (VOLS[i] - VOLS[i - 1]);
  return pts[VOLS.length - 1];
};

const LATEST = Math.max(...Object.keys(HEX).map(Number));
let live = { version: LATEST, g: decode(fromHex(HEX[LATEST])), train: null, heldOut: null };
const sample = (g) => VOLS.map((v) => feeOf(g, v, 0, 'a2b'));
const presets = () => [
  ['flat 0.3%', VOLS.map(() => 3000)],
  ['pumpswap 1.25%', VOLS.map(() => 12_500)],
  ...Object.keys(HEX).map(Number).sort((a, b) => a - b).map((v) => [`v${v}`, sample(decode(fromHex(HEX[v])))]),
];
let pts = sample(live.g);
let preset = `v${live.version}`;
let mine = null; // the id of this visitor's latest score, marked on the board
let roundId = null, original = null, boardCurves = [];
let appLinks = []; // on a phone with no wallet: the links that open this curve in a wallet app
const timeline = createTimeline();
const samePoints = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const tools = { undo: $('ar-undo'), redo: $('ar-redo'), reset: $('ar-reset'), finish: $('ar-finish'), copy: $('ar-copy') };
const feedback = $('ar-share-status');

// ---- the editor ----------------------------------------------------------------------------------
const chart = $('ar-chart');
const svg = svgEl('svg', { class: 'ar-svg', role: 'group', 'aria-label': 'your fee curve: four points you can drag up and down' });
chart.append(svg);
let W = 640, H = 340, P = { l: 52, r: 18, t: 22, b: 40 };
const IN = 16; // the points sit in from the axis, clear of its labels
const xOf = (v) => P.l + IN + ((W - P.l - P.r - 2 * IN) * Math.log1p(v / 40)) / Math.log1p(VOLS.at(-1) / 40);
const yOf = (ppm) => P.t + (H - P.t - P.b) * (1 - (Math.log10(clamp(ppm)) - 2) / 3);
const ppmOf = (y) => 10 ** (2 + 3 * (1 - (y - P.t) / (H - P.t - P.b)));
const path = (f) => {
  let d = '';
  for (let i = 0; i <= 160; i++) { const v = Math.expm1((i / 160) * Math.log1p(VOLS.at(-1) / 40)) * 40; d += `${i ? 'L' : 'M'}${xOf(v).toFixed(1)} ${yOf(f(v)).toFixed(1)}`; }
  return d;
};
const layers = {};
for (const k of ['grid', 'cap', 'ghost', 'fill', 'original', 'line', 'pts']) svg.append((layers[k] = svgEl('g', { class: `arl-${k}` })));

function frame() {
  W = Math.max(300, Math.round(chart.clientWidth));
  H = Math.round(Math.min(380, Math.max(260, W * 0.56)));
  P = { l: W < 480 ? 40 : 52, r: W < 480 ? 14 : 22, t: 26, b: 40 };
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('width', W); svg.setAttribute('height', H);
  const g = layers.grid; g.replaceChildren();
  for (const p of [100, 1000, 10_000]) {
    g.append(svgEl('line', { x1: P.l, x2: W - P.r, y1: yOf(p), y2: yOf(p) }));
    const t = svgEl('text', { x: P.l - 8, y: yOf(p) + 4, 'text-anchor': 'end' }); t.textContent = fee(p); g.append(t);
  }
  VOLS.forEach((v, i) => {
    g.append(svgEl('line', { class: 'v', x1: xOf(v), x2: xOf(v), y1: P.t, y2: H - P.b }));
    const t = svgEl('text', { x: i === 0 ? xOf(v) - 10 : i === VOLS.length - 1 ? xOf(v) + 10 : xOf(v), y: H - P.b + 22, 'text-anchor': i === 0 ? 'start' : i === VOLS.length - 1 ? 'end' : 'middle' }); t.textContent = AX[i]; g.append(t);
  });
  const c = layers.cap; c.replaceChildren();
  c.append(svgEl('line', { x1: P.l, x2: W - P.r, y1: yOf(MAX), y2: yOf(MAX) }));
  const ct = svgEl('text', { x: P.l + 4, y: yOf(MAX) - 8, 'text-anchor': 'start' }); ct.textContent = '10% cap: proven, never more'; c.append(ct);
  ghost();
  draw();
}

function ghost() {
  const g = layers.ghost; g.replaceChildren();
  g.append(svgEl('path', { d: path((v) => feeOf(live.g, Math.round(v), 0, 'a2b')) }));
  $('ar-key-live').textContent = `live v${live.version}`;
}

function draw() {
  paintTools();
  const line = path((v) => at(pts, v));
  layers.line.replaceChildren(svgEl('path', { d: line }));
  layers.fill.replaceChildren(svgEl('path', { d: `${line}L${xOf(VOLS.at(-1))} ${H - P.b}L${xOf(0)} ${H - P.b}Z` }));
  const g = layers.pts; g.replaceChildren();
  pts.forEach((p, i) => {
    const x = xOf(VOLS[i]), y = yOf(p);
    const h = svgEl('g', { class: `ar-h${drag === i ? ' on' : ''}${p >= 10_000 ? ' hot' : ''}`, 'data-i': i, tabindex: 0, role: 'slider', 'aria-orientation': 'vertical', 'aria-label': `fee ${SAY[i]}`, 'aria-valuemin': MIN / 1e4, 'aria-valuemax': MAX / 1e4, 'aria-valuenow': p / 1e4, 'aria-valuetext': exactFee(p) });
    h.append(svgEl('circle', { class: 'hit', cx: x, cy: y, r: 24 }), svgEl('circle', { class: 'ring', cx: x, cy: y, r: 11 }), svgEl('circle', { class: 'dot', cx: x, cy: y, r: 5.5 }));
    const t = svgEl('text', { x: i === 0 ? x + 2 : i === VOLS.length - 1 ? x - 2 : x, y: y < P.t + 30 ? y + 30 : y - 18, 'text-anchor': i === 0 ? 'start' : i === VOLS.length - 1 ? 'end' : 'middle' });
    t.textContent = W < 500 ? fee(p) : exactFee(p); h.append(t);
    g.append(h);
  });
  cards();
}

// under the chart: the same four points as steppers, for thumbs and keyboards
const cardsEl = $('ar-pts');
function cards() {
  cardsEl.replaceChildren(...pts.map((p, i) => {
    const c = el('div', `ar-pt${p >= 10_000 ? ' hot' : ''}`);
    const dn = el('button', 'chip', '\u2212'), up = el('button', 'chip', '+');
    dn.type = up.type = 'button';
    dn.setAttribute('aria-label', `lower the fee ${SAY[i]}`); up.setAttribute('aria-label', `raise the fee ${SAY[i]}`);
    dn.dataset.i = up.dataset.i = i; dn.dataset.d = '-1'; up.dataset.d = '1';
    c.append(el('span', 'k', AX[i]), el('b', '', exactFee(p)));
    if (original) {
      const from = original.points[i];
      c.classList.toggle('rm-edited', from !== p);
      c.append(el('small', 'rm-was', from === p ? 'unchanged' : 'was ' + exactFee(from)));
    }
    c.append(el('span', 'ar-step', ''));
    c.lastChild.append(dn, up);
    return c;
  }));
}
const step = (i, d) => set(i, snap(pts[i] * (d > 0 ? 1.12 : 1 / 1.12) + d * (pts[i] < 1000 ? 10 : 0)));
cardsEl.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-i]');
  if (!b) return;
  step(+b.dataset.i, +b.dataset.d);
  cardsEl.querySelector(`button[data-i="${b.dataset.i}"][data-d="${b.dataset.d}"]`)?.focus({ preventScroll: true });
});

function set(i, p) {
  if (pts[i] === p) return;
  // the curve never goes down as the market gets wilder: a point pushes its neighbours along
  change(pts.map((q, j) => (j === i ? p : j > i ? Math.max(q, p) : Math.min(q, p))), drag === null);
}

let drag = null, gesture = null;
const svgY = (e) => { const r = svg.getBoundingClientRect(); return ((e.clientY - r.top) * H) / r.height; };
const svgX = (e) => { const r = svg.getBoundingClientRect(); return ((e.clientX - r.left) * W) / r.width; };
// a finger on a point drags it; anywhere else on the chart it still scrolls the page. the scroll is stopped at
// touchstart, which comes after pointerdown: the touched point must still be in the page then, so no redraw before it
svg.addEventListener('touchstart', (e) => { if (e.target.closest?.('.ar-h')) e.preventDefault(); }, { passive: false });
svg.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary || e.button !== 0 || drag !== null) return;
  const h = e.target.closest('.ar-h');
  // a finger on the open chart scrolls the page; only a handle moves a point
  if (!h && e.pointerType === 'touch') return;
  const x = svgX(e);
  gesture = pts.slice();
  drag = h ? +h.dataset.i : VOLS.reduce((b, v, i) => (Math.abs(xOf(v) - x) < Math.abs(xOf(VOLS[b]) - x) ? i : b), 0);
  svg.setPointerCapture(e.pointerId);
  e.preventDefault();
  if (h) h.classList.add('on'); else { set(drag, snap(ppmOf(svgY(e)))); draw(); }
});
svg.addEventListener('pointermove', (e) => { if (drag !== null && svg.hasPointerCapture(e.pointerId)) set(drag, snap(ppmOf(svgY(e)))); });
const end = (e) => {
  if (drag === null || !e.isPrimary) return;
  const i = drag;
  drag = null;
  timeline.push(gesture, pts);
  gesture = null;
  draw();
  svg.querySelector(`.ar-h[data-i="${i}"]`)?.focus({ preventScroll: true });
};
svg.addEventListener('pointerup', end);
svg.addEventListener('pointercancel', end);
svg.addEventListener('lostpointercapture', end);
svg.addEventListener('keydown', (e) => {
  const h = e.target.closest('.ar-h'); if (!h) return;
  const i = +h.dataset.i, k = e.key;
  if (k === 'ArrowUp' || k === 'ArrowRight') step(i, 1);
  else if (k === 'ArrowDown' || k === 'ArrowLeft') step(i, -1);
  else if (k === 'PageUp') set(i, snap(pts[i] * 2));
  else if (k === 'PageDown') set(i, snap(pts[i] / 2));
  else if (k === 'Home') set(i, MIN);
  else if (k === 'End') set(i, MAX);
  else return;
  e.preventDefault();
  svg.querySelector(`.ar-h[data-i="${i}"]`)?.focus({ preventScroll: true });
});

// presets: where to start, and the flat fees to lose with
const preEl = $('ar-pre'), startsEl = $('ar-starts');
startsEl.append(...STARTS.map((s) => {
  const b = el('button', 'ar-start');
  b.type = 'button';
  b.dataset.start = s.id;
  b.append(miniature(s.points), el('b', '', s.id), el('span', '', s.say));
  b.addEventListener('click', () => change(s.points, true, s.id));
  return b;
}));
function paintPresets() {
  for (const b of startsEl.children) b.setAttribute('aria-pressed', String(preset === b.dataset.start));
  preEl.replaceChildren(...presets().map(([name, p]) => {
    const b = el('button', 'chip', name);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(preset === name));
    b.addEventListener('click', () => { change(p, true, name); preEl.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true }); });
    return b;
  }));
}

// A link is a starting shape. Results only come from the current board or a new score.
function matchedEntry() {
  return original && boardCurves.find((row) => row.round === roundId && samePoints(row.points, original.points));
}

function paintTools() {
  tools.undo.disabled = !timeline.canUndo || drag !== null;
  tools.redo.disabled = !timeline.canRedo || drag !== null;
  tools.copy.disabled = !validPoints(pts);
  keepCurve();
  $('ar-source').hidden = $('ar-key-source').hidden = !original;
  const layer = layers.original;
  layer.replaceChildren();
  if (!original) return;
  const start = original.points;
  const changed = start.filter((v, i) => pts[i] !== v).length;
  const row = matchedEntry();
  tools.reset.disabled = !changed;
  const label = row ? 'board #' + row.rank : original.label;
  $('ar-source-name').textContent = 'remix · ' + label;
  const score = row ? bps(row.score) + ' bps a day · ' : '';
  $('ar-changes').textContent = score + (changed ? changed + ' of 4 changed' : 'move a point to remix');
  if (changed) {
    layer.append(svgEl('path', { d: path((v) => at(start, v)) }));
    start.forEach((v, i) => {
      if (pts[i] === v) return;
      layer.append(svgEl('line', { x1: xOf(VOLS[i]), y1: yOf(v), x2: xOf(VOLS[i]), y2: yOf(pts[i]) }),
        svgEl('circle', { cx: xOf(VOLS[i]), cy: yOf(v), r: 4.5 }));
    });
  }
}

function change(points, record = true, name = null) {
  if (!validPoints(points)) return;
  if (record) timeline.push(pts, points);
  pts = points.slice();
  preset = name;
  feedback.replaceChildren();
  paintPresets();
  draw();
  stale();
}

function clearCurveHash() {
  if (location.hash.startsWith('#curve=')) history.replaceState(history.state, '', location.pathname + location.search);
}

function startCurve(points, label, { fromLink = false, initial = false } = {}) {
  if (!validPoints(points)) return;
  if (!fromLink) clearCurveHash();
  original = { points: points.slice(), label };
  change(points, !initial);
}

function openLinkedCurve(initial = false) {
  const p = parseCurve(location.hash);
  if (!p) {
    if (location.hash.startsWith('#curve=')) feedback.textContent = 'invalid curve link. your points have not changed.';
    return;
  }
  if (original?.label === 'shared curve' && samePoints(original.points, p)) return;
  startCurve(p, 'shared curve', { fromLink: true, initial });
  // The link never fills identity fields, connects a wallet or sends a request to score.
  requestAnimationFrame(() => chart.closest('.ar-ed').scrollIntoView({ block: 'start', behavior: 'instant' }));
}

function navigateEdits(action) {
  if (drag !== null) return;
  const restored = timeline[action](pts);
  if (restored) change(restored, false);
}
tools.undo.addEventListener('click', () => navigateEdits('undo'));
tools.redo.addEventListener('click', () => navigateEdits('redo'));
tools.reset.addEventListener('click', () => { if (original) change(original.points); });
tools.finish.addEventListener('click', () => {
  clearCurveHash();
  original = null;
  draw();
  tools.copy.focus({ preventScroll: true });
});
chart.closest('.ar-ed').addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.altKey || !(e.ctrlKey || e.metaKey) || e.target.matches('input,textarea,[contenteditable]')) return;
  const key = e.key.toLowerCase();
  if (key !== 'z' && key !== 'y') return;
  e.preventDefault();
  navigateEdits(e.shiftKey || key === 'y' ? 'redo' : 'undo');
});

function manualCopy(target, text) {
  const field = el('input', 'ar-in');
  field.readOnly = true;
  field.value = text;
  field.setAttribute('aria-label', 'copy this curve link');
  target.replaceChildren('copy the selected text to share', field);
  field.focus();
  field.select();
}

tools.copy.addEventListener('click', async () => {
  const link = linkFor(location.origin, pts);
  try {
    await navigator.clipboard.writeText(link);
    feedback.textContent = 'link copied · opens these four fees in the arena';
  } catch { manualCopy(feedback, link); }
});
window.addEventListener('hashchange', () => openLinkedCurve());

// ---- scoring --------------------------------------------------------------------------------------
// the bounty's refusals, in the page's words
const ERR = {
  claimed: 'another wallet already signed this exact curve. move a point a little and score your own.',
  not_yours: 'someone else scored this exact curve first, so only they can sign it. move a point a little and score your own.',
  bad_sig: 'the wallet\u2019s signature did not check out, so nothing was scored. score again to sign once more.',
  bad_wallet: 'that wallet address did not read as a solana address. reconnect and try again.',
};
const book = curveBook(MOCK);
let recent = [], checkedTree = false;
const showRecords = historyPanel(book, (row) => {
  startCurve(row.points, 'saved curve');
  $('ar-name').value = row.name;
  msg.classList.add('info');
  msg.textContent = !roundId ? 'points restored. retry the round to check the live rule.'
    : row.round !== roundId ? 'new round. these points now use the current live rule. score again to enter.'
    : row.wallet ? 'curve restored. use the same wallet to update its entry.'
    : 'curve restored. connect your wallet and score these exact points to sign.';
  svg.querySelector('.ar-h')?.focus({ preventScroll: true });
  chart.closest('.ar-ed').scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
});
function refreshRecords() {
  showRecords(roundId, bounty?.winners || [], recent);
  if (!checkedTree && !MOCK && book.rows.some((r) => r.eligible)) {
    checkedTree = true;
    api('/api/gt/tree').then((tree) => {
      if (Array.isArray(tree.nodes)) { recent = tree.nodes; refreshRecords(); }
    }).catch(() => {}); // a missing tree says nothing about selection
  }
}
async function api(path, opt) {
  if (MOCK) return mock(path, opt);
  const r = await fetch(path, { cache: 'no-store', ...opt });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(ERR[j?.error] || j?.message || (r.status === 429 ? 'one score at a time: try again in a minute.' : 'the scorer is not answering right now. try again in a minute.')), { code: j?.error, sign: j?.sign });
  return j;
}
// the rule sent: the live rule, its volatility curve replaced by these four points. Its floor drops to
// the lowest point and its ceiling rises to the highest (never past 10%), so the fee drawn is the fee charged
function ruleOf(p) {
  const g = live.g;
  return { rebate: g.rebate, feeMin: Math.max(MIN_FEE, Math.min(g.feeMin, ...p)), feeMax: Math.min(MAX_FEE, Math.max(g.feeMax, ...p)), halfLife: g.halfLife, vol: VOLS.map((x, i) => ({ x, y: p[i] })), drift: g.drift.map(({ x, y }) => ({ x, y })) };
}
// the scorer's reply, read in one place
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(+v) ? null : +v);
function readScore(j) {
  return {
    id: j?.rule?.hash ?? null,
    pass: j?.margin?.pass === true,
    lead: num(j?.margin?.lead),
    margin: num(j?.margin?.needed) ?? 1,
    train: { you: num(j?.score?.train), live: num(j?.champion?.train) },
    // the ai's own best this round on the training days: the loop's search picks its winner there
    aiTrain: num(j?.ai?.train),
    heldOut: { you: num(j?.score?.heldOut), live: num(j?.champion?.heldOut) },
    version: num(j?.champion?.version) ?? live.version,
    rank: num(j?.board?.rank),
    note: j?.rule?.adjusted ? 'the scorer adjusted your curve to fit the program\u2019s limits.' : '',
    wallet: j?.bounty?.signed ? readHeld(j.bounty) : null,
    author: typeof j?.champion?.author === 'string' && j.champion.author !== 'ai' ? j.champion.author : null,
  };
}

const btn = $('ar-score'), msg = $('ar-msg'), res = $('ar-res');
let last = null, sent = [];
function stale() {
  if (last) res.classList.toggle('stale', last.round !== roundId || !samePoints(sent, pts));
  if (held) { held = null; paintMe(); }
  if (msg.classList.contains('info')) msg.textContent = '';
}
btn.addEventListener('click', async () => {
  btn.disabled = true;
  btn.classList.add('busy');
  btn.textContent = 'scoring…';
  msg.classList.remove('info');
  msg.textContent = '';
  const name = $('ar-name').value.trim().toLowerCase().replace(/[^a-z0-9_. -]/g, '').slice(0, 20);
  try {
    if (!roundId) { await loadRound(true); return; }
    const submitted = pts.slice(), signer = bountyOn ? me : null, round = roundId;
    const start = matchedEntry();
    const rule = ruleOf(submitted);
    const payload = { rule, round, ...(name ? { name } : {}) };
    if (signer) {
      const hex = toHex(encode(rule)), hash = await W8.ruleHash(hex);
      const wallet = signer.address, at = new Date().toISOString();
      btn.textContent = 'sign in your wallet…';
      let signature;
      try { signature = await signer.sign(W8.message({ round, hash, address: wallet, at })); }
      catch { throw new Error('nothing was signed. try again or disconnect to score without a wallet.'); }
      if (me !== signer) throw new Error('the wallet changed. review the curve and score again.');
      btn.textContent = 'scoring…';
      Object.assign(payload, { rule: hex, wallet, signature, at, claimToken: book.claim(round, hash) });
    }
    const j = await api('/api/gt/challenge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    book.record(j, submitted, signer?.address);
    last = readScore(j);
    last.round = j.dataset.id;
    last.points = submitted;
    if (start && start.round === last.round && !samePoints(start.points, submitted) &&
        Number.isFinite(last.heldOut.you) && !j.rule.adjusted) {
      last.comparison = { gap: last.heldOut.you - start.score, rank: start.rank };
    }
    sent = submitted;
    const saved = book.rows.find((r) => r.round === round && r.hash === last.id);
    last.saved = Boolean(saved);
    last.previousWallet = saved?.wallet;
    mine = saved ? last.id : null;
    if (last.wallet && me === signer) { held = last.wallet; paintMe(); }
    result(last);
    if (!samePoints(pts, sent)) stale();
    refreshRecords();
    board(true);
  } catch (e) {
    if (e.code === 'round_changed') {
      mine = null; preset = null; stale();
      await loadRound(true);
      if (roundId) msg.textContent = 'new round. your points are still here. review the updated rule before scoring again.';
    } else msg.textContent = String(e.message || e).toLowerCase();
  } finally {
    btn.classList.remove('busy');
    btn.textContent = roundId ? 'score it' : 'retry round';
    // one score every ten seconds from this page; the scorer keeps its own limit
    setTimeout(() => { btn.disabled = false; }, MOCK ? 800 : 10_000);
  }
});

function result(r) {
  res.hidden = false;
  res.classList.remove('stale', 'pass', 'fail');
  res.classList.add(r.pass ? 'pass' : 'fail');
  const gap = r.lead ?? r.heldOut.you - r.heldOut.live;
  const words = resultText({ gap, margin: r.margin, version: r.version, pass: r.pass });
  const head = el('div', 'ar-v');
  const big = el('b', 'ar-gap', perThousand(0));
  head.append(el('b', 'ar-head', words.head), big, el('span', 'ar-than', words.than),
    el('span', 'ar-gap-k', `${formatGap(gap)} bps a day on held-out days, the ones the ai never trained on. ${words.bar} (${bps(r.margin)} bps).`));
  const rows = el('div', 'ar-rows');
  for (const [k, sub, s] of [['training days', 'what the ai tunes on', r.train], ['held-out days', 'the days that decide it', r.heldOut]]) {
    // each row on its own scale: training scores run far larger than held-out ones
    const all = [s.you, s.live, 0, ...(s === r.heldOut ? [s.live + r.margin] : []), ...(s === r.train ? [r.aiTrain] : [])].filter(Number.isFinite);
    const lo = Math.min(...all), span = Math.max(...all) - lo || 1;
    const pos = (v) => ((v - lo) / span) * 100;
    const row = el('div', 'ar-row');
    row.append(el('p', 'ar-rk', ''));
    row.firstChild.append(el('b', '', k), el('span', '', sub));
    // training: you against the ai's best this round (to ship, a curve must out-train it); held-out: against the live rule
    const vs = s === r.train && Number.isFinite(r.aiTrain) ? ['ai', r.aiTrain] : [`v${r.version}`, s.live];
    for (const [who, v] of [['you', s.you], vs]) {
      if (!Number.isFinite(v)) continue;
      const tr = el('div', `ar-tr ${who === 'you' ? 'you' : 'ai'}`);
      const track = el('span', 'ar-track');
      const bar = el('i', `ar-bar${v < 0 ? ' neg' : ''}`);
      const z = pos(0);
      bar.style.left = `${z}%`; bar.style.width = '0%';
      track.append(el('i', 'ar-zero'), bar);
      track.firstChild.style.left = `${z}%`;
      if (s === r.heldOut && who === 'you' && Number.isFinite(r.heldOut.live)) {
        const m = el('i', 'ar-mark');
        m.style.left = `${pos(r.heldOut.live + r.margin)}%`;
        m.title = `the bar: v${r.version} + ${r.margin}`;
        track.append(m);
      }
      const val = el('b', 'ar-n', bps(0));
      tr.append(el('span', 'ar-who', who), track, val);
      row.append(tr);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        bar.style.left = `${Math.min(z, pos(v))}%`;
        bar.style.width = `${Math.abs(pos(v) - z)}%`;
      }));
      tween(val, v, bps, reduced() ? 0 : 1100);
    }
    rows.append(row);
  }
  rows.append(el('p', 'ar-tick', `white tick: the bar, v${r.version} + ${r.margin}`));
  const say = el('p', 'ar-say');
  const short = Number(Math.max(0, r.margin - gap).toFixed(4));
  if (r.pass) say.textContent = 'your curve cleared the held-out bar against v' + r.version + '.';
  else if (gap > 0) say.textContent = 'you beat the live score, but missed the qualifying margin by ' + short + ' bps a day.';
  else say.textContent = short + ' bps a day short of the bar. try moving one point at a time.';
  const next = el('p', 'ar-next');
  if (!r.saved) next.textContent = 'this curve is already on the board. change a point to enter your own version.';
  else if (!r.wallet && r.previousWallet) next.textContent = 'this curve is already signed by ' + W8short(r.previousWallet) + '.';
  else if (r.pass && !r.wallet) next.textContent = 'connect your wallet and score these same points again to sign for the bounty this round.';
  else if (r.wallet?.eligible) next.textContent = 'the ai will compare selected curves on training trades. only a curve that passes the checks and goes live can win.';
  const share = el('button', 'btn glass ar-share', 'share your score');
  if (MOCK) share.textContent = 'share practice curve';
  share.type = 'button';
  share.addEventListener('click', () => shareIt(r, gap, share));
  const tail = el('div', 'ar-tail');
  const bw = bountyLine(r);
  if (r.rank) tail.append(el('span', 'ar-rank', `#${r.rank} on the board`));
  if (r.saved) {
    const link = el('a', '', 'my curves ↓');
    link.href = '#ar-history';
    tail.append(link);
  }
  tail.append(share);
  res.replaceChildren(head, rows, say, ...(next.textContent ? [next] : []), ...(r.note ? [el('p', 'ar-note', r.note)] : []), ...(bw ? [bw] : []), tail, ...(MOCK ? [el('p', 'ar-mock', 'made-up scores: this page is in test mode')] : []));
  if (r.comparison) {
    const { gap: delta, rank } = r.comparison;
    const comparison = el('p', 'rm-comparison');
    comparison.append(el('b', '', formatGap(delta) + ' bps a day'), ' vs. your starting curve (#' + rank + ' before scoring) on the same held-out trades.');
    head.after(comparison);
  }
  res.prepend(el('p', 'rm-stale', 'previous result · score your edits to update'));
  tween(big, gap, perThousand, reduced() ? 0 : 1100);
  if (matchMedia('(max-width: 900px)').matches) res.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'nearest' });
}

async function shareIt(r, gap, b) {
  const url = linkFor(location.origin, r.points);
  const text = MOCK ? 'try these four fees in the calm arena.' : 'this curve scored ' + formatGap(gap) + ' bps a day vs. calm v' + r.version + ' on held-out trades. can you improve it in the current round?';
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) { await navigator.share({ text, url }); return; }
    await navigator.clipboard.writeText(`${text} ${url}`);
    b.textContent = 'copied';
  } catch (error) {
    if (error?.name === 'AbortError' || !b.isConnected) return;
    const target = res.querySelector('.rm-fallback') || el('div', 'rm-feedback rm-fallback');
    res.append(target);
    manualCopy(target, text + ' ' + url);
  }
  setTimeout(() => { b.textContent = MOCK ? 'share practice curve' : 'share your score'; }, 2000);
}

// ---- the board --------------------------------------------------------------------------------------
const boardEl = $('ar-board');
let boardRequest = 0;
// after a score the board is read past the edge's 15-second cache, so the new line shows
async function board(fresh = false) {
  const request = ++boardRequest;
  let j;
  try { j = await api(fresh ? `/api/gt/challenge?board=1&t=${Date.now()}` : '/api/gt/challenge/board'); }
  catch {
    if (request === boardRequest) boardEl.replaceChildren(el('p', 'ar-empty', 'the board is not answering right now.'));
    return;
  }
  if (!roundId || request !== boardRequest) return;
  if (j?.dataset?.id !== roundId) {
    if (!fresh) return board(true);
    boardEl.replaceChildren(el('p', 'ar-empty', 'the round has changed. reload for the latest board.'));
    return;
  }
  const lv = j?.champion ?? {};
  live.train = num(lv.train); live.heldOut = num(lv.heldOut);
  liveLine();
  const rows = Array.isArray(j?.entries) ? j.entries : [];
  boardCurves = [];
  const shapes = rows.slice(0, 20).map((row, i) => {
    const p = pointsFromRule(row.rule);
    if (!p) return null;
    // A matching shape with different drift, limits or half-life isn't the same rule.
    if (num(row.heldOut) === null || toHex(encode(ruleOf(p))) !== row.rule.toLowerCase()) return null;
    boardCurves.push({ points: p, round: roundId, score: num(row.heldOut), rank: i + 1 });
    return p;
  });
  paintTools();
  if (!rows.length) { boardEl.replaceChildren(el('p', 'ar-empty', 'no scores yet. be the first.')); return; }
  const ol = el('ol', 'ar-list');
  const hd = el('li', 'ar-li hd');
  for (const t of ['#', 'name', 'held-out', `vs. v${live.version}`, '', 'curve']) hd.append(el('span', '', t));
  ol.append(hd);
  rows.slice(0, 20).forEach((row, i) => {
    const h = num(row.heldOut), g = num(row.lead) ?? (Number.isFinite(h) && Number.isFinite(live.heldOut) ? h - live.heldOut : null);
    const pass = row.pass === true;
    const shipped = row.shipped === true;
    const li = el('li', `ar-li${row.hash && row.hash === mine ? ' me' : ''}${pass ? ' pass' : ''}${shipped ? ' shipped' : ''}`);
    const who = el('span', 'ar-nm');
    const wa = typeof row.wallet === 'string' ? row.wallet : row.wallet?.address;
    // names read lowercase like the rest of the site; an address keeps its case, it is the address
    if (row.name || !wa) who.append(el('b', '', String(row.name || `anon #${String(row.hash ?? i + 1).slice(0, 6)}`).toLowerCase().slice(0, 20)));
    else who.append(el('code', 'ar-wa me-only', W8short(wa)));
    if (shipped) { const c = el('span', 'ar-crown', 'shipped'); c.prepend(crown()); who.append(c); }
    if (wa && row.name) who.append(el('code', 'ar-wa', W8short(wa)));
    if (row.eligible) who.append(el('span', 'ar-elig', 'eligible'));
    li.append(el('span', 'ar-i', String(row.rank ?? i + 1)), who,
      el('b', 'ar-ho', Number.isFinite(h) ? bps(h) : '\u00b7'), el('span', `ar-g${g !== null && g > 0 ? ' up' : ''}`, g === null ? '' : bps(g)),
      el('span', `ar-pill ${shipped ? 'ship' : pass ? 'pass' : 'fail'}`, pass || shipped ? 'beat it' : 'below the bar'));
    const actions = el('div', 'rm-board');
    const points = shapes[i];
    if (points) {
      const remix = el('button', 'chip ar-remix', 'remix');
      remix.type = 'button';
      remix.setAttribute('aria-label', 'remix curve #' + (i + 1));
      remix.addEventListener('click', () => {
        startCurve(points, 'board curve');
        svg.querySelector('.ar-h')?.focus({ preventScroll: true });
        chart.closest('.ar-ed').scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
      });
      actions.append(miniature(points), remix);
    }
    li.append(actions);
    ol.append(li);
  });
  boardEl.replaceChildren(ol, ...(Number.isFinite(+j.total) && +j.total > rows.length ? [el('p', 'ar-empty', `${(+j.total).toLocaleString('en-US')} curves scored so far.`)] : []));
}

// ---- made-up scores, only with ?mock ----------------------------------------------------------------
const MOCK_ROWS = [];
async function mock(path, opt) {
  await new Promise((r) => setTimeout(r, path.includes('board') || path.includes('bounty') ? 200 : 1400));
  if (path.includes('bounty')) {
    const funded = !new URLSearchParams(location.search).has('unfunded');
    return { ok: true, wallet: '9mFq5xU7tTqKpVJm1rWbGzDk3aN2sQe4HcLyZ8vRbN6x', balanceSol: funded ? 12.48 : 0, rules: { mint: CA, minHold: 100_000, margin: 1, champion: { version: 4, author: 'ai' } }, eligible: 1, winners: [{ version: 3, wallet: '7xQmB2c9TwJ4rTq1h6LkE8pVZ3sD5yN9uFgA2kW3k', rule: 'c0ffee00aa' }] };
  }
  if (!MOCK_ROWS.length) MOCK_ROWS.push({ hash: 'c0ffee00aa', name: 'tidepool', heldOut: 8.9, train: 51.2, wallet: '7xQm…kW3k', eligible: true, shipped: true }, { hash: 'beef0011bb', name: null, heldOut: 7.6, train: 49.8, wallet: '4kPz…T6rQ', eligible: false });
  const L = { version: 4, train: 9.4, heldOut: 6.1 };
  for (const [i, points] of [[0, [1196, 5669, 45882, 90045]], [1, [650, 9750, 47000, 100000]]]) {
    MOCK_ROWS[i].rule ??= toHex(encode(ruleOf(points)));
  }
  const ds = { id: 'mock', cycle: 0, trainHours: 36, heldOutHours: 12 };
  if (path.includes('board')) return { ok: true, dataset: ds, champion: L, bar: L.heldOut + 1, entries: MOCK_ROWS.slice().sort((a, b) => b.heldOut - a.heldOut).map((e, i) => ({ ...e, rank: i + 1, lead: e.heldOut - L.heldOut, pass: e.heldOut - L.heldOut >= 1 })), total: MOCK_ROWS.length + 41 };
  if (!opt) return { ok: true, dataset: ds, champion: { ...L, version: 4, rule: HEX[4] }, bar: L.heldOut + 1, margin: 1 };
  const body = JSON.parse(opt.body), ref = sample(live.g), rl = typeof body.rule === 'string' ? decode(fromHex(body.rule)) : body.rule, ys = rl.vol.map((p) => p.y);
  const dist = ys.reduce((s, y, i) => s + Math.abs(Math.log10(Math.max(1, y) / ref[i])), 0);
  const tilt = Math.log10(ys[3] / ys[0]);
  const train = L.train + 1.6 - dist * 4.2 + Math.min(0, tilt - 1) * 3;
  const heldOut = L.heldOut + 0.6 + (/win/.test(location.search) ? 1.2 : 0) - dist * 5.1 + Math.min(0, tilt - 1) * 3.4; // ?mock=win: a curve that clears the bar
  const hash = await (await walletMod()).ruleHash(toHex(encode(rl)));
  const lead = heldOut - L.heldOut;
  const held = body.wallet ? (/q$/i.test(body.wallet) ? 0 : 250_000) : null;
  const reason = body.wallet ? (held < 100_000 ? 'hold' : lead >= 1 ? null : 'below_bar') : 'unsigned';
  const mw = body.wallet ? { signed: true, wallet: body.wallet, held, minHold: 100_000, eligible: reason === null, reason } : { signed: false, reason, claimToken: 'ab'.repeat(16) };
  MOCK_ROWS.push({ hash, rule: toHex(encode(rl)), name: body.name || null, heldOut: +heldOut.toFixed(4), train: +train.toFixed(4), wallet: body.wallet ? `${body.wallet.slice(0, 4)}\u2026${body.wallet.slice(-4)}` : null, eligible: Boolean(mw.eligible) });
  return { ok: true, cached: false, rule: { hash, adjusted: false, adjustments: [] }, score: { train: +train.toFixed(4), heldOut: +heldOut.toFixed(4) }, champion: L, margin: { needed: 1, lead, pass: lead >= 1 }, dataset: { id: 'mock', cycle: 0 }, board: { rank: MOCK_ROWS.filter((r) => r.heldOut > heldOut).length + 1, total: MOCK_ROWS.length + 41 }, name: body.name || null, ai: { train: +(L.train + 1.2).toFixed(4), heldOut: null }, bounty: mw };
}

// ---- start --------------------------------------------------------------------------------------------
let round = null;
function liveLine() {
  const t = [];
  if (Number.isFinite(live.heldOut)) t.push(`to beat: v${live.version}${live.author ? ` (written by ${W8short(live.author)})` : ''}, at ${bps(live.heldOut)} bps a day on days the ai never trained on. you need ${bps(live.heldOut + 1)}.`);
  if (MOCK) t.unshift('test mode. all scores, wallets and prizes are simulated.');
  $('ar-live').textContent = t.join(' ');
  $('ar-round').textContent = round && !MOCK ? roundText(round) : '';
}
paintPresets();
frame();
new ResizeObserver(() => { if (Math.abs(chart.clientWidth - W) > 2) frame(); }).observe(chart);
// the round: the live rule as the scorer holds it (it can be newer than the ones baked in here)
async function loadRound(fresh = false) {
  roundId = null;
  boardCurves = [];
  stale();
  paintTools();
  let j;
  try { j = await api('/api/gt/challenge' + (fresh ? '?t=' + Date.now() : '')); }
  catch {}
  if (!j?.dataset?.id || !j.champion?.rule) {
    msg.textContent = 'the round is unavailable. try again in a minute.';
    round = null;
    $('ar-live').textContent = 'the round is not answering. you can still draw a curve and copy its link.';
    $('ar-round').textContent = '';
    btn.textContent = 'retry round';
    boardEl.replaceChildren(el('p', 'ar-empty', 'waiting for the next round.'));
    refreshRecords();
    return;
  }
  const c = j?.champion ?? {};
  const g = typeof c.rule === 'string' ? decode(fromHex(c.rule)) : null;
  if (g && (+c.version !== live.version || c.rule !== HEX[live.version])) {
    const was = preset === `v${live.version}`;
    live = { ...live, version: +c.version || live.version, g };
    HEX[live.version] = c.rule;
    if (was) { pts = sample(g); preset = `v${live.version}`; }
    paintPresets(); ghost(); draw();
  }
  live.train = num(c.train); live.heldOut = num(c.heldOut);
  live.author = typeof c.author === 'string' && c.author !== 'ai' ? c.author : null;
  roundId = j?.dataset?.id ?? null;
  const d = j?.dataset ?? {}, hh = (num(d.trainHours) ?? 0) + (num(d.heldOutHours) ?? 0);
  round = { cycle: num(d.cycle), at: d.at, hours: hh > 0 ? Math.round(hh) : null };
  liveLine();
  refreshRecords();
  if (fresh) boardEl.replaceChildren(el('p', 'ar-empty', 'reading the new board…'));
  if (fresh) { checkedTree = false; loadBounty(); }
  board(fresh);
}

// ---- the bounty -----------------------------------------------------------------------------------------
// The public bounty record distinguishes missing funding from an unreadable balance.
let bountyOn = false, me = null, held = null, pre = null, W8 = null, bounty = null;
const CA = '5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump'; // $calm
const W8short = (a) => (a && a.length > 10 ? `${a.slice(0, 3)}\u2026${a.slice(-2)}` : a || '');
const kcalm = (n) => (n >= 1e6 ? `${Number((n / 1e6).toFixed(n >= 1e7 ? 0 : 1))}m` : n >= 1e3 ? `${Number((n / 1e3).toFixed(n >= 1e4 ? 0 : 1))}k` : String(Math.round(n)));
const readHeld = (b) => ({ address: b.wallet ?? me?.address ?? null, verified: true, eligible: b.eligible === true, held: num(b.held), needed: num(b.minHold) ?? bounty?.hold ?? null, reason: b.reason ?? null });
function crown() {
  const s = svgEl('svg', { viewBox: '0 0 16 12', 'aria-hidden': 'true', class: 'ar-cr' });
  s.append(svgEl('path', { d: 'M1 11h14L13.6 3.2 10.2 6.6 8 1 5.8 6.6 2.4 3.2z' }));
  return s;
}
function readBounty(j) {
  if (!j || j.ok === false) return null;
  const bal = num(j.balanceSol);
  const r = j.rules ?? {};
  return {
    funded: typeof j.wallet === 'string' && Number.isFinite(bal) && bal > 0,
    balance: bal,
    wallet: typeof j.wallet === 'string' ? j.wallet : null,
    hold: num(r.minHold),
    mint: r.mint || CA,
    version: num(r.champion?.version) ?? live.version,
    margin: num(r.margin) ?? 1,
    winners: Array.isArray(j.winners) ? j.winners : [],
  };
}
const bx = $('ar-bounty');
function paintBounty() {
  const b = bounty;
  if (!b) { bx.hidden = true; return; }
  bx.hidden = false;
  bx.classList.toggle('bo-open', b.funded);
  const unknown = b.wallet && b.balance === null;
  $('bo-v').textContent = b.funded ? b.balance.toLocaleString('en-US', { maximumFractionDigits: 9 }) + ' sol' : unknown ? 'balance unknown' : 'funding pending';
  $('bo-v-k').textContent = b.funded ? 'in the bounty wallet now' : unknown ? 'check the wallet on solscan' : 'no funded prize confirmed';
  const hold = b.hold ? 'hold ' + b.hold.toLocaleString('en-US') + ' $calm' : 'hold $calm';
  $('bo-rule').textContent = hold + ', sign your curve and clear the +' + b.margin + ' bps bar. to win, your exact rule must pass the checks and go live.';
  const wl = $('bo-w');
  if (MOCK) { wl.textContent = 'practice only'; return; }
  if (b.wallet) {
    const a = el('a', '', `${W8short(b.wallet)} \u2197`);
    a.href = `https://solscan.io/account/${b.wallet}`; a.target = '_blank'; a.rel = 'noopener';
    a.setAttribute('aria-label', `the bounty wallet on solscan: ${b.wallet}`);
    wl.replaceChildren(el('span', 'k', 'bounty wallet'), a);
  } else wl.replaceChildren();
}
async function loadBounty() {
  try {
    const b = readBounty(await api('/api/gt/bounty'));
    if (!b) return;
    // Opening a shared link jumps to the editor. Keep it there if the bounty
    // arrives later and pushes the chart down, unless the visitor moved on.
    const editor = chart.closest('.ar-ed');
    const top = editor.getBoundingClientRect().top;
    const anchored = !bounty && parseCurve(location.hash) && Math.abs(top - parseFloat(getComputedStyle(editor).scrollMarginTop)) < 3;
    bounty = b; bountyOn = true;
    paintBounty();
    winnerList(b.winners);
    $('ar-wal').hidden = false;
    refreshRecords();
    if (anchored) editor.scrollIntoView({ block: 'start', behavior: 'instant' });
  } catch { bx.hidden = true; }
}
// on connect: what the wallet holds, read from chain, so it knows before scoring whether it can enter
async function readHolding() {
  const a = me?.address;
  if (!a || !bounty) return;
  try { const n = MOCK ? (/q$/i.test(a) ? 0 : 250_000) : await W8.holding(a, bounty.mint); if (me?.address === a) { pre = n; paintMe(); } } catch {}
}

// connect: sign-message only, never a transaction
const wBtn = $('ar-connect'), wList = $('ar-wlist'), wMe = $('ar-me');
async function walletMod() { return (W8 ||= await import('./arena-wallet.mjs')); }
wBtn.addEventListener('click', async () => {
  const m = await walletMod();
  // No real wallet or real signature is involved in a practice round.
  const ws = MOCK ? [{ name: 'practice wallet' }] : m.signers();
  wList.hidden = false;
  if (!ws.length) { noWallet(); return; }
  appLinks = [];
  wList.replaceChildren(...ws.map((w) => {
    const b = el('button', 'chip ar-wpick');
    b.type = 'button';
    if (w.icon) { const i = el('img'); i.src = w.icon; i.alt = ''; i.width = 18; i.height = 18; b.append(i); }
    b.append(w.name.toLowerCase());
    b.addEventListener('click', async () => {
      try {
        me = MOCK ? { address: 'T'.repeat(43), sign: async () => 'practice', disconnect: async () => {} } : await m.connect(w);
      } catch { msg.textContent = 'the wallet did not connect.'; return; }
      wList.hidden = true; held = null; pre = null; paintMe(); readHolding();
    });
    return b;
  }));
});
// a phone's browser has no wallet: the wallet app opens this page itself, with the curve on screen
function keepCurve() {
  if (!appLinks.length || !validPoints(pts)) return;
  walletAppLinks(location.origin, pts).forEach((l, i) => { appLinks[i].href = l.href; });
}
function noWallet() {
  wList.hidden = false;
  if (!matchMedia('(pointer: coarse)').matches) { wList.replaceChildren(el('p', 'ar-wnone', 'no solana wallet found in this browser. install phantom or solflare, copy your curve link, then reload this page.')); return; }
  appLinks = walletAppLinks(location.origin, pts).map(({ name, href }) => { const a = el('a', 'chip ar-wapp', `open in ${name}`); a.href = href; a.rel = 'noopener noreferrer'; return a; });
  wList.replaceChildren(el('p', 'ar-wnone', 'no wallet in this browser. open this page in your wallet app: your curve comes with you.'), ...appLinks);
}
function paintMe() {
  wBtn.hidden = Boolean(me);
  wMe.hidden = !me;
  if (!me) return;
  const st = el('span', 'ar-mst');
  const need = bounty?.hold ?? null;
  const buy = () => { const a = el('a', 'ar-buy', 'buy $calm \u2192'); a.href = '/trade#swap'; return a; };
  if (held && held.address === me.address && held.eligible) st.append(el('span', 'ar-elig', 'bounty-eligible'));
  else if ((held && held.address === me.address && held.reason === 'hold') || (pre !== null && need && pre < need)) st.append(el('span', 'ar-hold', `hold ${need ? kcalm(need) : 'more'} $calm to enter`), buy());
  else if (pre !== null && need && pre >= need) st.append(el('span', 'ar-mq', `holds ${kcalm(pre)} $calm \u00b7 can enter`));
  else st.append(el('span', 'ar-mq', 'scores from here are signed'));
  const off = el('button', 'chip ar-off', 'disconnect');
  off.type = 'button';
  off.addEventListener('click', async () => { await me?.disconnect(); me = null; held = null; pre = null; paintMe(); });
  wMe.replaceChildren(el('code', 'ar-addr', W8short(me.address)), st, off);
}
function bountyLine(r) {
  const w = r.wallet;
  if (!w) return null;
  const p = el('p', 'ar-bline');
  const by = ` signed by ${W8short(w.address)}.`;
  if (w.eligible) { p.classList.add('ok'); p.append(el('b', '', 'bounty-eligible.'), by + ' your balance is checked again before selection.'); }
  else if (w.reason === 'hold') { p.append(`${by.trim()} hold ${w.needed ? kcalm(w.needed) : 'more'} $calm to enter the bounty. `); const a = el('a', '', 'buy $calm \u2192'); a.href = '/trade#swap'; p.append(a); }
  else if (w.reason === 'below_bar') p.append(`${by.trim()} clear the bar to enter the bounty.`);
  else if (w.reason === 'balance_unread') p.append(`${by.trim()} the chain did not answer for your $calm balance. score again in a minute.`);
  else p.append(by.trim());
  return p;
}
openLinkedCurve(true);
loadRound().finally(() => { btn.disabled = false; });
if (MOCK) {
  wBtn.textContent = 'try a practice wallet';
  $('bo-k').append(' · test mode');
  $('ah-h').textContent = 'my curves · test mode';
  $('aw-h').textContent = 'community wins · test mode';
}
// on a phone the way into the wallet app is offered without a tap, once wallets have had time to appear
walletMod().then((m) => setTimeout(() => { if (!MOCK && !me && wList.hidden && matchMedia('(pointer: coarse)').matches && !m.signers().length) noWallet(); }, 1500)).catch(() => {});
loadBounty();
