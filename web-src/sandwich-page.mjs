// /sandwich: paste a pump.fun coin that trades on PumpSwap, pick a buy, and see the most a sandwich bot could take from it,
// the slippage limit that leaves it nothing, the same buy under calm's rule, and the coin's latest trades that look
// like one. The box and the reading are coin-box.mjs (/api/gt/replay's answer, nothing else), the maths is sandwich.mjs,
// the words sandwich-words.mjs, the drawing sandwich-art.mjs. No wallet, nothing signed. Names from the chain are cleaned,
// and only ever set as text.
import { $, el, svgEl, reduced, exUrl } from './ui.mjs';
import { CA } from './launch.mjs';
import { coinName, sandwichUrl, shareUrl, bagUrl } from './coin-words.mjs';
import { coinBox, DOWN, say, explorer, warmCard } from './coin-box.mjs';
import { clockText } from './shadow-player.mjs';
import { readPool, pumpVenue, calmVenue, freeSize, drifts, looksLike } from './sandwich.mjs';
import { sayCheck, sayPool, sayScan, checkBuy, adviceFor, curveFor, layersOf, ASK, readBuy, readLimit, unfinished, typed, limitText, SIZES, LIMITS, STOPS, TICKS, stopOf } from './sandwich-words.mjs';
import { sandwichArt, heightOf } from './sandwich-art.mjs';

const q = (id) => $(`sw-${id}`);
const put = (id, text) => { q(id).textContent = text; };
const box = $('rp-res'), buyIn = q('buy'), limitIn = q('limit'), range = q('range'), line = q('say');
const TIP = line.textContent, TITLE = document.title;
let cur = null; // { mint, body, view, venues, label, found, free (calm's) }: the coin on screen
let buy = readBuy(buyIn.value).raw, limit = readLimit(limitIn.value).bps;
let slow = null; // what goes with the size and not the limit: { buy, advice, drift }

/* ── the drawing, and the words beside its layers ── */
const steps = [...q('steps').children];
const stack = sandwichArt(q('stack'), {
  // each line of words stands level with its layer, or as near as the one above it allows
  place(mid, right, H, W) {
    const x = Math.min(right + Math.max(20, W * 0.075), W - 90), y = [];
    for (const s of steps) s.style.width = `${(W - x).toFixed(0)}px`;
    const h = steps.map((s) => s.offsetHeight);
    let from = 0;
    mid.forEach((m, i) => { y[i] = Math.max(from, m - h[i] / 2); from = y[i] + h[i] + 10; });
    let to = H;
    for (let i = 2; i >= 0; i--) { y[i] = Math.min(y[i], to - h[i]); to = y[i] - 10; }
    steps.forEach((s, i) => { s.style.transform = `translate(${x.toFixed(1)}px, ${y[i].toFixed(1)}px)`; });
    return { x, y: y.map((v) => v + 11) };
  },
});
const minis = [sandwichArt(q('mini-p'), { mini: true }), sandwichArt(q('mini-c'), { mini: true })];

/* ── one coin ── */
const shares = (on) => { q('link').disabled = on || !cur; };
const paste = coinBox({
  base: '/sandwich', link: (mint) => sandwichUrl('', mint), keep: ['buy', 'limit'], go: 'check', busy: shares, show,
  read(body, mint) { const view = readPool(body); return view && { mint, body, view, label: coinName({ ...body, mint }).label }; },
  pending(mint) { name({ mint, ...(mint === CA ? { symbol: 'calm', name: 'calm pool' } : {}) }); },
  words: {
    'on-curve': 'this coin is still on pump.fun\u2019s curve. it can be checked once it trades on pumpswap.',
    quiet: 'fewer than 20 trades to read. try again once it has traded more.',
    gapped: 'its trades did not link up one to the next, so its pool is not certain. try again in a minute.',
  },
  waits(text) { if (!cur) { box.classList.remove('sw-down'); put('verdict', text); } },
  failed(current) { if (!current() || cur) return; box.classList.add('sw-down'); put('verdict', 'no check just now.'); put('less', DOWN); put('live', `no check just now. ${DOWN}`); const b = el('button', 'sh-link', 'try again'); b.type = 'button'; b.onclick = () => { put('verdict', 'reading the pool…'); put('less', '\u00a0'); put('why', '\u00a0'); q('head').focus({ preventScroll: true }); paste.start(); }; q('why').replaceChildren(b); put('scan-h', 'its latest trades could not be read'); box.setAttribute('aria-busy', 'false'); },
});
function name(o) {
  const n = coinName(o);
  put('coin', n.label); put('name', n.name);
  explorer(q('ex'), o.mint, exUrl('address', o.mint));
  q('replay').href = q('back').href = shareUrl('', o.mint); q('bag').href = bagUrl('', o.mint);
}
function show(next, how) {
  const { view, body, mint } = next;
  cur = { ...next, venues: { pump: pumpVenue(view.rates), calm: calmVenue(view.rule), pool: view.pool }, found: looksLike(view.trades) };
  cur.free = freeSize(cur.venues.calm, view.pool);
  slow = null;
  if (!works(buy)) setBuy([1n, 1000n, 1_000_000n].map((x) => x * 1_000_000_000n).find(works) ?? buy); // too small for a single unit of this coin
  name({ ...body, mint }); shares(false);
  meta(); scan(); check();
  box.classList.remove('wait', 'sw-down'); box.setAttribute('aria-busy', 'false');
  if (location.hash === '#sw-how' && how === 'link') { q('how').open = true; q('how').scrollIntoView({ block: 'start' }); } // the home page's "how the split is read"
  document.title = how === 'start' ? TITLE : `${next.label} \u00b7 sandwich check \u00b7 calm`;
}
function meta() {
  if (!cur) return;
  const s = sayPool(cur.view, Date.now());
  put('size', s.size); put('fee', s.fee); put('read', s.read); q('old').hidden = !cur.body.stale;
}
setInterval(() => { if (!document.hidden) meta(); }, 10_000);

/* ── one buy ── */
/** Whether a buy brings at least one coin unit here, on both sides. */
const works = (raw) => !cur || Boolean(cur.venues.pump.buy(cur.venues.pool, raw) && cur.venues.calm.buy(cur.venues.pool, raw));
const big = (text) => { q('big').style.setProperty('--n', String(text.length)); put('big', text); }; // it is sized to fit its column
let ready = 0, aloud = 0;
function check() {
  if (!cur || !buy) return;
  const { venues, view, body } = cur, r = checkBuy(venues, buy, limit);
  if (!r) return; // the inputs only let through what works
  if (slow?.buy !== buy) { slow = { buy, advice: adviceFor(venues.pump, view.pool, buy), drift: drifts(view.trades, buy, view.bps) }; chart(curveFor(venues.pump, view.pool, buy, slow.drift)); }
  const s = sayCheck(r, { body: { ...body, mint: cur.mint }, view, ...slow, calmFree: cur.free });
  box.dataset.kind = s.kind;
  big(s.big); put('verdict', s.verdict); put('less', s.less); put('why', s.why); put('other', s.other); put('cap', s.caption);
  // the picture
  s.three.forEach((t, i) => { for (let k = 0; k < 3; k++) steps[i].children[k + 1].textContent = t[k] || ''; });
  q('fig').dataset.kind = s.kind;
  q('stack').setAttribute('aria-label', s.picture);
  const p = layersOf(r.p, buy), c = layersOf(r.c, buy), all = Math.max(heightOf(p), heightOf(c));
  stack.set(layersOf(r.m, r.m.buy, r.m.bite)); minis[0].set({ ...p, all }); minis[1].set({ ...c, all });
  // the setting
  q('two').toggleAttribute('data-all', s.safe.all); // nothing to weigh up: no chart, and the two cards one above the other
  put('safe-n', s.safe.big); put('safe-t', s.safe.text); put('safe-f', s.safe.fails);
  put('odds-t', s.safe.now[0]); put('odds-f', s.safe.now[1]);
  const b = q('safe-b'); b.hidden = !s.safe.button; b.textContent = s.safe.button || 'set it'; b.setAttribute('aria-disabled', String(limit === s.safe.bps)); b.dataset.bps = String(s.safe.bps);
  put('free-t', s.free.text);
  const f = q('free-b'); f.hidden = !s.free.button; f.textContent = s.free.button || 'try it'; f.dataset.raw = String(s.free.raw);
  // calm
  put('take-p', s.calm.pump); put('take-c', s.calm.take); put('calm-t', s.calm.head); put('calm-w', `${s.calm.why} ${s.calm.you}`);
  q('calm-t').dataset.side = s.calm.side;
  q('take-p').className = s.calm.pumpKind === 'hit' ? 'red' : ''; q('take-c').className = s.calm.kind === 'hit' ? 'red' : '';
  q('rows').replaceChildren(...s.calm.rows.map(([k, x, y]) => { const tr = el('tr'), th = el('th', '', k); th.scope = 'row'; tr.append(th, ...[x, y].map((t) => el('td', t.length > 12 ? 'long' : '', t))); return tr; }));
  put('lp', s.stays);
  clearTimeout(aloud); aloud = setTimeout(() => { if (ready++) put('live', s.aloud); }, 900); // not on opening, and not at every stop of the slider
}
const later = () => { if (!later.raf) later.raf = requestAnimationFrame(() => { later.raf = 0; check(); }); };

/* ── the trade-off: a lower limit leaves the bot less, and stops more buys ── */
function chart(points) {
  const end = STOPS.length - 1, X = (i) => ((100 * i) / end).toFixed(2);
  for (const [id, k, least] of [['odds-ts', 1, 0.002], ['odds-fs', 2, 1]]) {
    const most = Math.max(least, ...points.map((p) => p[k])), d = points.map((p, i) => `${i ? 'L' : 'M'}${X(p[0])} ${(38 - (36 * p[k]) / most).toFixed(2)}`).join('');
    q(id).replaceChildren(svgEl('path', { class: 'a', d: `${d}L100 40L0 40Z` }), svgEl('path', { class: 'l', d }));
  }
  q('odds-r').hidden = slow.drift.length < 20;
}
// the slider and the chart share one uneven scale: say where each limit is on it
for (const id of ['ticks', 'odds-k']) q(id).append(...TICKS.map(([stop, text]) => { const t = el('span', '', text); t.style.setProperty('--p', (stop / (STOPS.length - 1)).toFixed(4)); return t; }));

/* ── the two inputs ── */
const warn = (why) => { line.textContent = why || TIP; line.dataset.kind = why ? 'no' : 'tip'; };
const chips = (id, list, text, pick) => { const all = list.map((v) => { const b = el('button', 'chip', text(v)); b.type = 'button'; b.onclick = () => pick(v); q(id).append(b); return b; }); return (is) => all.forEach((b, i) => b.setAttribute('aria-pressed', String(is(list[i])))); };
const sizes = chips('sizes', SIZES, (v) => v, (v) => setBuy(readBuy(v).raw)), limits = chips('limits', LIMITS, limitText, (v) => setLimit(v));
function mark() {
  sizes((v) => readBuy(v).raw === buy); limits((v) => v === limit);
  range.value = String(stopOf(limit)); range.setAttribute('aria-valuetext', limitText(limit)); put('now', limitText(limit));
  q('odds').style.setProperty('--at', `${((100 * stopOf(limit)) / (STOPS.length - 1)).toFixed(2)}%`);
}
function fine(input) { clearTimeout(input.t); warn(''); input.removeAttribute('aria-invalid'); keep(); mark(); later(); }
function bad(input, why) { clearTimeout(input.t); warn(why); input.setAttribute('aria-invalid', 'true'); }
function setBuy(raw, from) { buy = raw; if (from !== buyIn) buyIn.value = typed(raw); fine(buyIn); }
function setLimit(bps, from) { limit = bps; if (from !== limitIn) limitIn.value = String(bps / 100); fine(limitIn); }
const buyOf = (text) => { const r = readBuy(text); return r.raw && !works(r.raw) ? { why: 'that is too little to buy a single unit of this coin.' } : r; };
// "0." is on its way to 0.05: nobody is told off in the middle of a number, only after a pause
const typing = (input, read, set) => input.addEventListener('input', () => {
  const r = read(input.value);
  if (!r.why) { set(r); return; }
  if (unfinished(input.value)) { fine(input); input.t = setTimeout(() => bad(input, r.why), 1500); } else bad(input, r.why);
});
typing(buyIn, buyOf, (r) => setBuy(r.raw, buyIn)); typing(limitIn, readLimit, (r) => setLimit(r.bps, limitIn));
// left half-typed: back to the last one that could be read, which is the one the numbers are for
buyIn.addEventListener('blur', () => { if (buyOf(buyIn.value).why) setBuy(buy); });
limitIn.addEventListener('blur', () => { if (readLimit(limitIn.value).why) setLimit(limit); });
for (const e of [buyIn, limitIn]) e.addEventListener('focus', () => e.select());
q('form').addEventListener('submit', (e) => { e.preventDefault(); document.activeElement?.blur?.(); });
range.max = String(STOPS.length - 1);
range.addEventListener('input', () => setLimit(STOPS[Number(range.value)]));
// one tap: the setting goes into the calculator, and the answer into view. The button may go away with it, so the focus moves:
// from a key to the input that changed, from a finger to the answer (an input would bring up the phone's keyboard)
function applied(e, input) {
  const to = q('main');
  (e.detail ? q('head') : input).focus({ preventScroll: true });
  if (to.getBoundingClientRect().top < 70) to.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
}
q('safe-b').onclick = (e) => { if (Number(q('safe-b').dataset.bps) !== limit) { setLimit(Number(q('safe-b').dataset.bps)); applied(e, limitIn); } };
q('free-b').onclick = (e) => { setBuy(BigInt(q('free-b').dataset.raw)); applied(e, buyIn); };

/* ── the coin's own trades ── */
function scan() {
  const s = sayScan(cur.found, cur.view);
  put('scan-h', s.head); put('scan-t', s.note);
  const tx = (sig, text, aria) => { const a = el('a', '', text); a.href = exUrl('tx', sig); a.target = '_blank'; a.rel = 'noopener'; a.setAttribute('aria-label', aria); return a; };
  q('scan').replaceChildren(...s.rows.slice(0, 8).map((x) => {
    const li = el('li'), t = el('span', 'sw-when', new Date(x.t * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' }).toLowerCase() + ', ' + clockText(x.t)), what = el('span', 'sw-what'), go = el('span', 'sw-go');
    const gain = el('b', '', `+${x.gain}`);
    what.append(el('span', '', `in with ${x.in}, out with ${x.out}`), el('small', '', x.buys));
    go.append(tx(x.sig, 'its buy \u2197', 'the first buy on the solana explorer'), tx(x.end, 'its sale \u2197', 'the sale on the solana explorer'));
    li.append(t, what, gain, go);
    return li;
  }));
}

/* ── sharing ── */
q('link').onclick = async (e) => {
  const b = e.currentTarget;
  if (!cur) return;
  warmCard(cur.mint, 'sandwich');
  // the page opens on ASK's buy and limit: a link to those is the coin's alone
  const what = buy === ASK.buy && limit === ASK.limit ? {} : { buy: typed(buy), limit: String(limit / 100) };
  try { await navigator.clipboard.writeText(sandwichUrl(location.origin, cur.mint, what)); say(b, 'copied \u2713'); } catch { say(b, 'copy blocked'); }
};
// a shared link can carry the buy as well as the coin. When it does, it goes on saying what is on screen
function linked() {
  const u = new URLSearchParams(location.search), b = readBuy(u.get('buy')), l = readLimit(u.get('limit'));
  if (b.raw && works(b.raw)) { buy = b.raw; buyIn.value = typed(b.raw); }
  if (!l.why) { limit = l.bps; limitIn.value = String(l.bps / 100); }
}
function keep() {
  clearTimeout(keep.t);
  keep.t = setTimeout(() => {
    const u = new URL(location.href), to = { buy: typed(buy), limit: String(limit / 100) };
    if (!['buy', 'limit'].some((k) => u.searchParams.has(k) && u.searchParams.get(k) !== to[k])) return;
    for (const k of ['buy', 'limit']) if (u.searchParams.has(k)) u.searchParams.set(k, to[k]);
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  }, 300); // a slider moves faster than a browser lets the address change
}
addEventListener('popstate', () => { clearTimeout(keep.t); linked(); fine(buyIn); limitIn.removeAttribute('aria-invalid'); });
linked();
mark();
paste.start();
