// /quantum: a real calm swap, today and with ML-DSA-44 signatures, then any transaction a visitor pastes.
// The size model, the input rules and the lookup are in quantum-core.mjs. Nothing here signs or sends.
import { $, el, tween, reduced, exUrl } from './ui.mjs';
import { LIMITS, DEFAULT_LIMIT, MEASURED, PQ_SIGNER, TYPED_SIGNER, CheckError, advice, inspect, isSignature, limitToday, lookup,
  measure, modelParts, num, readHash, readInput, resultText, shareHash, total, verdict } from './quantum-core.mjs';
import EXAMPLES from './quantum-examples.json';

const q = (id) => $(`qc-${id}`);
const stage = q('stage');
const params = new URLSearchParams(location.search);
const demo = params.get('demo') === '1';
const put = (id, text) => { q(id).textContent = text; };
const short = (s) => `${s.slice(0, 4)}…${s.slice(-4)}`;
const plural = (n, one) => `${num(n)} ${one}${n === 1 ? '' : 's'}`;
const date = (t) => new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).toLowerCase();

const example = (slug) => {
  const e = EXAMPLES.find((x) => x.slug === slug);
  return { ...inspect(e.wire, undefined, e.tx), name: e.label, tx: e.tx, time: e.time, slug };
};
let cur = example('calm');
let mode = 'today', limit = DEFAULT_LIMIT, pq = cur.row.signers;
let touched = false; // the visitor did something: the opening sequence and the live swap stay out of the way
let timers = [];
const later = (ms, fn) => timers.push(setTimeout(fn, ms));
const calmDown = () => { touched = true; q('live').setAttribute('role', 'status'); /* announce from here on, not the opening */ timers.forEach(clearTimeout); timers = []; };

/* ── the bar: every block is a full-width layer moved and scaled by the compositor, never laid out ── */
const place = (node, x, w, domain) => {
  node.style.transform = `translate3d(${(100 * x / domain).toFixed(4)}%,0,0) scaleX(${(w / domain).toFixed(6)})`;
};
const PARTS = ['header', 'accounts', 'instructions'];
const blocks = Object.fromEntries(PARTS.map((k) => [k, el('i', `qc-b ${k}`)]));
q('track').append(...PARTS.map((k) => blocks[k]));
const MAX_BLOCKS = 16; // past that, the last block stands for the rest
let sigs = [];
const marks = LIMITS.map((l) => { const m = el('span', '', num(l.bytes)); q('axis').append(m); return [m, l.bytes]; });
const zero = el('span', 'zero', '0');
q('axis').prepend(zero);

function drawBar() {
  const { row, today } = cur, after = mode === 'after';
  const parts = after ? modelParts(row, pq) : today;
  const cap = after ? limit : limitToday(row.format), bytes = total(parts);
  const domain = 1.045 * Math.max(LIMITS.at(-1).bytes, row.message + PQ_SIGNER * row.signers);
  let x = 0;
  for (const k of PARTS) { place(blocks[k], x, parts[k], domain); x += parts[k]; }
  const count = Math.min(row.signers, MAX_BLOCKS);
  if (sigs.length !== count) {
    for (const s of sigs) s.remove();
    sigs = Array.from({ length: count }, (_, i) => { const b = el('i', 'qc-b sig'); b.style.transitionDelay = `${i * 70}ms`; place(b, total(today), 0, domain); return b; });
    q('track').append(...sigs);
    void q('track').offsetWidth; // start from the old place, so new blocks grow too
  }
  sigs.forEach((b, i) => {
    const upgraded = after && i < pq;
    let w = after ? (upgraded ? PQ_SIGNER : TYPED_SIGNER) : today.signatures / row.signers;
    if (i === count - 1) w = bytes - x;
    b.classList.toggle('pq', upgraded);
    place(b, x, w, domain);
    x += w;
  });
  const over = Math.max(0, bytes - cap);
  q('hatch').style.clipPath = over ? `inset(0 ${(100 - 100 * bytes / domain).toFixed(3)}% 0 ${(100 * cap / domain).toFixed(3)}%)` : `inset(0 ${(100 - 100 * Math.min(cap, bytes) / domain).toFixed(3)}% 0 ${(100 * Math.min(cap, bytes) / domain).toFixed(3)}%)`;
  const wasAt = 100 * total(today) / domain;
  q('was').style.transform = `translate3d(${wasAt.toFixed(4)}%,0,0)`;
  put('was-text', `${num(total(today))} today`);
  // names inside the big blocks, only where they fit
  const width = q('track').clientWidth;
  q('names').replaceChildren(...(after ? Array.from({ length: row.signers <= MAX_BLOCKS ? pq : 0 }, (_, i) => {
    const from = row.message + i * PQ_SIGNER;
    return [['public key', '1,312', from, 1314], ['signature', '2,420', from + 1314, 2420]].map(([name, size, at, w]) => {
      const line = width * (cap - at) / domain; // px from this block's start to the limit line
      if (width * w / domain < 82 || (line > 0 && line < 84)) return '';
      const s = el('span', line <= 0 ? 'light' : '');
      s.append(el('b', '', size), name);
      s.style.transform = `translate3d(${(width * at / domain).toFixed(1)}px,0,0)`;
      return s;
    });
  }).flat() : []));
  const lineAt = 100 * cap / domain;
  q('line').style.transform = `translate3d(${lineAt.toFixed(4)}%,0,0)`;
  q('line').classList.toggle('left', lineAt > 70);
  put('line-text', `${num(cap)} limit`);
  for (const [m, at] of marks) { m.style.transform = `translate3d(${(100 * at / domain).toFixed(4)}%,0,0)`; m.classList.toggle('on', after && at === limit); m.classList.toggle('end', at / domain > .9); }
  place(q('ref-rest'), 0, MEASURED.buy - PQ_SIGNER, domain);
  place(q('ref-sig'), MEASURED.buy - PQ_SIGNER, PQ_SIGNER, domain);
}

/* ── the words ── */
const fmt = (v) => num(Math.round(v));
const WORDS = {
  header: () => 'version, blockhash, settings',
  accounts: (r) => `${plural(r.keys, 'account')}, 32 bytes each${r.lookup ? `. ${r.lookup} from lookup tables` : ''}`,
  instructions: (r) => plural(r.ix, 'instruction'),
  signatures: (r) => `${plural(r.signers, 'signer')}${pq < r.signers ? `, ${pq} on ml-dsa-44` : ''}`,
};
function drawWords() {
  const { row, today } = cur, after = mode === 'after';
  const cap = after ? limit : limitToday(row.format), bytes = after ? measure(row, pq, limit).bytes : row.wire;
  const room = cap - bytes, model = modelParts(row, pq), info = LIMITS.find((l) => l.bytes === limit);
  stage.dataset.mode = mode;
  stage.dataset.fit = room < 0 ? 'no' : 'yes';
  put('name', cur.name);
  const bits = [cur.tx ? 'mainnet' : 'from your browser', cur.time ? date(cur.time) : '', row.format, plural(row.signers, 'signer'), cur.failed ? 'failed on chain' : ''].filter(Boolean);
  q('meta').replaceChildren(`${bits.join(' · ')}`);
  if (cur.tx) {
    const a = el('a', '', `${short(cur.tx)} ↗`);
    a.href = exUrl('tx', cur.tx); a.target = '_blank'; a.rel = 'noopener'; a.setAttribute('aria-label', 'open this transaction in the solana explorer');
    q('meta').append(' ', a);
  }
  put('verdict', verdict(room));
  tween(q('bytes'), bytes, fmt, 900);
  put('of', `of ${num(cap)} bytes · ${after ? `${info.state}${info.state === 'proposed' ? ` limit, ${info.note.split(',')[0]}` : ''}` : `today’s ${row.format} limit`}`);
  q('chart').setAttribute('aria-label', `${num(bytes)} of ${num(cap)} bytes, ${verdict(room)}. signatures take ${num(after ? model.signatures : today.signatures)} bytes. calm’s measured swap on edgenet is ${num(MEASURED.buy)} bytes.`);
  put('live', `${cur.name}, ${after ? 'post-quantum' : 'today'}: ${num(bytes)} bytes. ${verdict(room)} at ${num(cap)}.`);
  q('today').setAttribute('aria-pressed', String(!after));
  q('after').setAttribute('aria-pressed', String(after));
  for (const l of LIMITS) {
    const r = measure(row, pq, l.bytes).room, out = q(`l${l.bytes}`);
    out.textContent = r < 0 ? `${num(-r)} over` : `fits, ${num(r)} spare`;
    out.className = r < 0 ? 'over' : '';
    document.querySelector(`input[name="qc-limit"][value="${l.bytes}"]`).checked = l.bytes === limit;
  }
  put('count', `${pq} of ${row.signers}`);
  q('less').disabled = pq === 0;
  q('more').disabled = pq === row.signers;
  put('refnote', `1 signature, ${num(MEASURED.buy - PQ_SIGNER)} bytes of everything else. ${after ? `the one above, modelled: ${plural(pq, 'signature')}, ${num(row.message)} bytes of everything else.` : 'switch to post-quantum to compare like with like.'}`);
  q('parts').replaceChildren(...[...PARTS, 'signatures'].map((k) => {
    const tr = el('tr'), th = el('th');
    th.scope = 'row';
    th.append(el('i', k), el('b', '', k), el('small', '', WORDS[k](row)));
    tr.append(th, el('td', '', num(today[k])), el('td', '', num(model[k])));
    return tr;
  }));
  put('t0', num(row.wire));
  put('t1', num(total(model)));
  put('advice', advice(row, pq, limit));
  q('link').disabled = !cur.tx;
  q('link').title = cur.tx ? '' : 'a pasted base64 transaction has no public link';
  for (const b of q('try').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.slug === cur.slug));
}
const draw = () => { drawBar(); drawWords(); };

function show(next, { to = 'after', keep = false } = {}) {
  cur = next;
  if (!keep) pq = cur.row.signers;
  pq = Math.min(pq, cur.row.signers);
  mode = to;
  draw();
}
// today first, then the same transaction with the new signatures: the growth is the point
function grow(next, opts) {
  timers.forEach(clearTimeout); timers = [];
  if (reduced()) { show(next, opts); return; }
  show(next, { ...opts, to: 'today' });
  later(750, () => { mode = 'after'; draw(); });
}

/* ── reading one ── */
let reading = null;
const message = (text, kind = 'error') => { put('message', text); q('message').dataset.kind = kind; q('message').hidden = !text; };
const setHash = (h) => { try { history.replaceState(null, '', location.pathname + location.search + h); } catch { /* the page still works */ } };
const busy = (on) => { q('submit').disabled = on; q('submit').textContent = on ? 'reading…' : 'check'; stage.setAttribute('aria-busy', String(on)); stage.classList.toggle('busy', on); };
const toStage = () => { const r = stage.getBoundingClientRect(); if (r.top < 60 || r.top > innerHeight * .45) stage.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' }); };

async function check(input, opts = {}) {
  calmDown();
  reading?.abort();
  reading = null;
  busy(false);
  message('');
  let stop = null, timer = 0;
  try {
    const want = typeof input === 'string' ? readInput(input) : input;
    if (want.wire) {
      grow({ ...inspect(want.wire), name: 'pasted transaction', tx: '', time: null });
      setHash('');
      toStage();
      return;
    }
    const known = EXAMPLES.find((e) => e.tx === want.tx);
    let next;
    if (known) next = example(known.slug);
    else {
      stop = reading = new AbortController();
      timer = setTimeout(() => stop.abort(), 20_000);
      busy(true);
      const got = await lookup(want.tx, stop.signal);
      if (reading !== stop) return;
      next = { ...inspect(got.wire, got.version, got.tx), name: 'this transaction', tx: got.tx, time: got.time, failed: got.failed };
    }
    if (opts.limit) limit = opts.limit;
    if (opts.pq != null && opts.pq <= next.row.signers) { pq = opts.pq; grow(next, { keep: true }); } else grow(next);
    setHash(shareHash({ tx: next.tx, signers: next.row.signers }, limit, pq));
    if (!opts.quiet) toStage();
  } catch (e) {
    if (stop && reading !== stop) return; // a newer check took over
    message(`${e instanceof CheckError ? e.message : 'something went wrong reading that. try again.'} still showing: ${cur.name}.`);
  } finally {
    clearTimeout(timer);
    if (reading === stop && stop) { reading = null; busy(false); }
  }
}

/* ── controls ── */
const change = (fn) => { calmDown(); fn(); draw(); if (location.hash && cur.tx) setHash(shareHash({ tx: cur.tx, signers: cur.row.signers }, limit, pq)); };
q('today').onclick = () => change(() => { mode = 'today'; });
q('after').onclick = () => change(() => { mode = 'after'; });
q('less').onclick = () => change(() => { mode = 'after'; pq = Math.max(0, pq - 1); });
q('more').onclick = () => change(() => { mode = 'after'; pq = Math.min(cur.row.signers, pq + 1); });
q('limits').onchange = (e) => change(() => { mode = 'after'; limit = Number(e.target.value); });
q('form').onsubmit = (e) => { e.preventDefault(); check(q('input').value); };
q('input').oninput = () => message('');
for (const e of EXAMPLES) {
  const b = el('button', 'chip', e.label);
  b.type = 'button';
  b.dataset.slug = e.slug;
  b.onclick = () => { q('input').value = ''; check({ tx: e.tx }); };
  q('try').append(b);
}
const said = new WeakMap();
const say = (b, text) => {
  if (!said.has(b)) said.set(b, b.textContent);
  b.textContent = text;
  clearTimeout(b.sayTimer);
  b.sayTimer = setTimeout(() => { b.textContent = said.get(b); }, 1800);
};
const shareUrl = () => `${location.origin}/quantum${cur.tx ? shareHash({ tx: cur.tx, signers: cur.row.signers }, limit, pq) : ''}`;
const copy = async (b, text) => { try { await navigator.clipboard.writeText(text); say(b, 'copied ✓'); } catch { say(b, 'copy blocked'); } };
q('copy').onclick = () => copy(q('copy'), resultText({ name: cur.name, row: cur.row, pq, limit, link: shareUrl() }));
q('link').onclick = () => copy(q('link'), shareUrl());
q('image').onclick = async () => {
  const b = q('image');
  b.disabled = true;
  try {
    const { cardBlob } = await import('./quantum-card.mjs');
    const url = URL.createObjectURL(await cardBlob({ name: cur.name, row: cur.row, today: cur.today, pq, limit }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `calm-quantum-check-${cur.tx ? cur.tx.slice(0, 8) : 'pasted'}.png`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    say(b, 'saved ✓');
  } catch { say(b, 'not saved'); }
  b.disabled = false;
};

/* ── opening ── */
// ?demo=1, for filming: a fixed sequence on the bundled real examples. this module makes no request in it.
const DEMO = [
  [0, () => show(example('calm'), { to: 'today' })],
  [1500, () => { mode = 'after'; draw(); }],
  [5500, () => { limit = 4096; draw(); }],
  [8500, () => { limit = 8192; draw(); }],
  [11000, () => show(example('pumpswap'), { to: 'today' })],
  [12200, () => { mode = 'after'; draw(); }],
  [15500, () => show(example('multi'), { to: 'today' })],
  [16700, () => { mode = 'after'; draw(); }],
  [20500, () => { limit = 12288; draw(); }],
  [23500, () => { pq = 2; draw(); }],
  [26500, () => { limit = 8192; show(example('calm')); }],
];
// the newest calm swap, from the site's own market api. the bundled one stays if anything is off.
async function liveSwap() {
  try {
    const r = await fetch('/api/gt/chart', { signal: AbortSignal.timeout(8000) });
    const sig = r.ok ? (await r.json()).trades?.at(-1)?.sig : null;
    if (touched || !isSignature(sig) || sig === cur.tx) return;
    const got = await lookup(sig, AbortSignal.timeout(8000));
    const next = { ...inspect(got.wire, got.version, got.tx), name: 'latest calm swap', tx: got.tx, time: got.time, failed: got.failed, slug: 'calm' };
    if (!touched && !next.failed) show(next, { to: mode });
  } catch { /* the bundled swap is already on screen */ }
}
const shared = readHash(location.hash);
draw();
stage.classList.add('ready');
if (demo) {
  document.documentElement.dataset.qcDemo = 'running';
  document.fonts.ready.then(() => { for (const [at, fn] of DEMO) later(at, fn); later(29_000, () => { document.documentElement.dataset.qcDemo = 'done'; }); });
} else if (shared) check({ tx: shared.tx }, { ...shared, quiet: true });
else {
  if (location.hash.startsWith('#tx=')) message('that share link is not valid. showing a calm swap instead.');
  if (reduced()) { mode = 'after'; draw(); } else later(650, () => { mode = 'after'; draw(); });
  setTimeout(liveSwap, reduced() ? 0 : 2200);
}
let sized = 0;
addEventListener('resize', () => { cancelAnimationFrame(sized); sized = requestAnimationFrame(drawBar); });
addEventListener('hashchange', () => { const h = readHash(location.hash); if (h && h.tx !== cur.tx) check({ tx: h.tx }, { ...h, quiet: true }); });
