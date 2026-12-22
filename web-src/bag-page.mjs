// /bag: paste a pump.fun coin that trades on PumpSwap, say how big the bag is, and see what the pool would pay for all of it,
// against what the screen says. The box and the reading are coin-box.mjs (/api/gt/replay's answer, nothing else), the maths is
// bag.mjs, the words bag-words.mjs, the drawing sack.mjs and bag-art.mjs. No wallet, nothing signed, and nothing is looked up
// before it is asked for: until then a made-up pool stands here, and says so.
//
// While a first coin is being read there is nothing to weigh: `cur` is null, the made-up pool's numbers are gone from the page, and
// what is typed waits for the coin. If none comes, rest() puts the made-up pool back.
//
// The visitor's number of coins stays here. It is in no request; a link they copy has it after the #, which browsers do not send.
// Names from the chain are cleaned, and only ever set as text.
import { $, el, reduced, exUrl } from './ui.mjs';
import { coinName, bagUrl, sandwichUrl, shareUrl } from './coin-words.mjs';
import { coinBox, say, explorer, warmCard } from './coin-box.mjs';
import { decode, fromHex } from '../client/math.mjs';
import { SHIPPED } from './shadow.mjs';
import { readPool } from './sandwich.mjs';
import { sayPool } from './sandwich-words.mjs';
import { coinsWorth } from './bag.mjs';
import { ASK, taken, readBagCoin, exampleCoin, saleOf, sayAll, readBag, typedCoins, plainCoins, endsOf, stopOf, coinsAt, ticksOf, axisOf, sizesOf, STOPS } from './bag-words.mjs';
import { bagArt, still } from './bag-art.mjs';
import { wordsAt } from './sack.mjs';

const q = (id) => $(`bg-${id}`);
const put = (id, text) => { q(id).textContent = text; };
const box = $('rp-res'), input = q('coins'), range = q('range'), line = q('say'), TITLE = document.title;
const EXAMPLE = exampleCoin(decode(fromHex(SHIPPED[Math.max(...Object.keys(SHIPPED).map(Number))])));
let cur = null; // { mint, coin (bag-words.mjs readBagCoin), ends }: what is on screen. mint is '' for the made-up pool
let bag = 0n, mine = false; // the bag, in units, and whether the visitor chose it
let asked = null; // { mint, text }: the bag that the address came with
let early = ''; // a bag typed while the first coin is still being read
let drag = null; // a finger or a mouse on the sack: { x, y, stop, on }

/* ── the drawing, and the words beside its layers ── */
const rows = [...q('rows').children], full = q('full'), [you, share] = full.children;
let sits = null; // the top of the words on the bag: they ride down with the water and glide past its surface when there is too little of it
let tall = null; // the height of each line of words, for as long as they and the width stay what they are
const sack = bagArt(q('sack'), ({ mid, sea, cx, right, top, h, W, H }) => {
  const x = Math.min(right + (W < 420 ? 16 : 34), W - 96), y = [];
  if (tall?.W !== W) { for (const r of rows) r.style.width = `${(W - x).toFixed(0)}px`; tall = { W, h: rows.map((r) => r.offsetHeight), w: full.offsetWidth, f: full.offsetHeight }; }
  let from = 4;
  mid.forEach((m, i) => { y[i] = Math.max(from, m - tall.h[i] / 2); from = y[i] + tall.h[i] + 12; });
  let to = H - 4;
  for (let i = 2; i >= 0; i--) { y[i] = Math.min(y[i], to - tall.h[i]); to = y[i] - 12; }
  rows.forEach((r, i) => { r.style.transform = `translate(${x.toFixed(1)}px, ${y[i].toFixed(1)}px)`; });
  const goal = wordsAt({ y: top, h }, sea, tall.f);
  sits = sits === null || reduced() || Math.abs(goal - sits) < 0.3 ? goal : sits + (goal - sits) * 0.2;
  full.style.transform = `translate(${(cx - tall.w / 2).toFixed(1)}px, ${sits.toFixed(1)}px)`;
  return { x, y: y.map((v) => v + 11) };
});
document.fonts?.ready.then(() => { tall = null; sack.again(); });

/* ── the price as the bag goes, in the bag's colours: the areas are its layers' ── */
const [redP, goldP, blueP, curveP] = q('curve').children;
function curve(coin, r) {
  // the coins the pool would refuse (takes) bring nothing: past them all is red
  const u = Number(r.takes) / Number(coin.view.pool.base), end = r.coins > 0n ? 100 * (Number(r.takes) / Number(r.coins)) : 100, keep = r.gross > 0n ? Number(r.paid) / Number(r.gross) : 1, n = 60, X = (i) => (end * (i / n) ** 1.6).toFixed(2);
  const p = Array.from({ length: n + 1 }, (_, i) => 1 / (1 + u * (i / n) ** 1.6) ** 2), y = (v) => (100 - 100 * v).toFixed(2), go = (f) => p.map((v, i) => `${i ? 'L' : ''}${X(i)} ${y(f * v)}`).join(''), back = (f) => p.map((v, i) => `L${X(n - i)} ${y(f * p[n - i])}`).join('');
  redP.setAttribute('d', `M0 0L100 0L100 100L${end.toFixed(2)} 100${back(1)}Z`); goldP.setAttribute('d', `M${go(1)}${back(keep)}Z`); blueP.setAttribute('d', `M${go(keep)}L${end.toFixed(2)} 100L0 100Z`); curveP.setAttribute('d', `M${go(1)}`);
}

/* ── one coin ── */
const shares = (on) => { q('link').disabled = on || !cur?.mint; };
const paste = coinBox({
  base: '/bag', link: (mint) => bagUrl('', mint), go: 'weigh it', busy: shares, show, rest, first: q('fig'),
  read(body, mint) { const view = readPool(body); if (!view) return null; const coin = readBagCoin({ ...body, mint }, view); return { mint, coin, label: coin.name.label }; },
  pending(mint) {
    cur = drag = held = null; early = ''; care = ''; mine = false; clearTimeout(aloud); // nothing on the page can weigh the made-up pool under this coin's name
    name({ mint }); box.classList.add('wait'); box.removeAttribute('data-example');
    put('screen', '\u00a0'); big('\u00a0'); put('verdict', 'reading the pool…'); put('live', ''); for (const i of ['size', 'fee', 'read']) put(i, '\u00a0'); q('old').hidden = true;
    input.value = ''; sized(); input.removeAttribute('aria-invalid'); put('unit', 'coins'); sits = null; sack.clear(); tip();
  },
  words: {
    'on-curve': 'this coin is still on pump.fun\u2019s curve. it can be weighed once it trades on pumpswap.',
    quiet: 'fewer than 20 trades to read. try again once it has traded more.',
    gapped: 'its trades did not link up one to the next, so its pool is not certain. try again in a minute.',
  },
});
function name(o) {
  const n = coinName(o);
  put('coin', n.label); put('name', n.name);
  explorer(q('ex'), o.mint, exUrl('address', o.mint));
  links(o.mint);
}
function links(mint) { q('replay').href = mint ? shareUrl('', mint) : '/replay'; q('sand').href = q('back').href = mint ? sandwichUrl('', mint) : '/sandwich'; }
/** The made-up pool: what stands here while no coin has been asked for. */
function rest() {
  if (cur && !cur.mint) return;
  box.setAttribute('data-example', '');
  put('coin', 'example pool'); put('name', '100 sol deep, with a 1% fee'); links('');
  open({ mint: '', coin: EXAMPLE }, null, 10n * ASK);
  document.title = TITLE;
}
function show(next, how) {
  box.removeAttribute('data-example');
  name({ ...next.coin.body, mint: next.mint });
  // the bag that came with a link is for that link's coin; any other coin starts from its own example
  // the same coin pasted again, for its latest price, keeps the bag that was put in; so does a bag typed while it was being read
  const { dec } = next.coin, raw = asked && (asked.mint === next.mint || asked.mint === null) && how === 'link' ? readBag(asked.text, dec).raw : cur?.mint === next.mint && mine ? bag : early ? readBag(early, dec).raw : null;
  asked = null; early = '';
  open(next, raw, ASK);
  document.title = `${next.label} \u00b7 bag check \u00b7 calm`;
}
function open(next, raw, worth) {
  const { pool } = next.coin.view;
  cur = { ...next, ends: endsOf(pool) }; drag = held = null; // a hand still on the old bag does not move the new one
  scale(cur.coin); meta(); shares(false);
  put('unit', cur.coin.name.label);
  mine = Boolean(raw); bag = raw || coinsWorth(pool, worth);
  box.classList.remove('wait'); box.setAttribute('aria-busy', 'false');
  written(typedCoins(bag, cur.coin.dec)); input.removeAttribute('aria-invalid');
  weigh(3); mark(); tip();
}
function meta() {
  if (!cur) return;
  if (!cur.mint) { put('size', 'a made-up pool to play with: 100 sol deep, a 1% fee'); put('fee', 'nothing is looked up until you ask'); put('read', ''); q('old').hidden = true; return; }
  const s = sayPool(cur.coin.view, Date.now());
  put('size', cur.coin.real ? `${s.size}, ${cur.coin.real}` : s.size); put('fee', s.fee); put('read', s.read); q('old').hidden = !cur.coin.body.stale && !s.old;
  q('old').textContent = cur.coin.body.stale ? 'an older copy: the chain is slow just now' : 'its price may have moved since. paste it again for the latest';
}
setInterval(() => { if (!document.hidden) meta(); }, 10_000);

/* ── one bag ── */
const big = (text) => { q('big').style.setProperty('--n', String(Math.max(7, text.length))); put('big', text); }; // it is sized to fit its column
let ready = 0, aloud = 0;
function weigh(drop = 0) {
  if (!cur) return;
  const { coin } = cur, sale = saleOf(coin, bag), s = sayAll(sale, coin);
  q('screen').replaceChildren('the screen says ', el('b', '', s.screen));
  big(s.paid); put('verdict', s.verdict); put('now', s.bag); care = s.care; if (line.dataset.kind !== 'no') tip();
  s.rows.forEach(([, amount, what], i) => { rows[i].children[0].textContent = i < 2 ? taken(amount) : amount; rows[i].children[1].textContent = what; });
  you.textContent = s.you; share.textContent = s.full.replace('under ', '<'); tall = null;
  q('sack').setAttribute('aria-label', s.picture);
  sack.set(s.kind === 'ok' ? s.shares : [0, 0, 0], drop);
  // the price
  put('push', s.push); put('fall', s.fall); curve(coin, sale.pump);
  // the bag that keeps most of it
  put('kept', s.kept.big); put('kept-t', s.kept.text); put('pieces', s.pieces);
  const b = q('kept-b'); b.hidden = !s.kept.button; b.textContent = s.kept.button || 'try that bag'; b.setAttribute('aria-disabled', String(s.kept.on)); b.dataset.raw = String(s.kept.raw);
  if (s.kept.raw !== weigh.kept) { weigh.kept = s.kept.raw; still(q('kept-s'), s.kept.shares); }
  // calm
  put('calm-t', s.calm.head); put('calm-w', s.calm.why);
  fees(s.calm.rows); put('depth', s.depth); put('axis', axisOf(coin.view.pool, cur.ends, bag));
  put('proof', s.proof); put('stays', s.stays); put('tested', coin.example ? 'on a coin\u2019s page it is tried on that coin\u2019s own latest sells.' : `${s.proof}.`);
  range.setAttribute('aria-valuetext', `${s.bag}. the screen says ${s.screen}, the pool would pay ${s.paid}`);
  clearTimeout(aloud); aloud = setTimeout(() => { if (ready++) put('live', s.aloud); }, 900); // not on opening, and not at every stop of the slider
}
/** The fees, one line a pool. The lines stay while the bag changes, so that their bars move. */
function fees(list) {
  const body = q('fees');
  body.parentNode.hidden = !list.length;
  if ([...body.children].map((r) => r.dataset.id).join() !== list.map((r) => r.id).join()) {
    body.replaceChildren(...list.map((r) => { const tr = el('tr'), th = el('th', '', r.who), bar = el('td'); th.scope = 'row'; bar.append(el('i')); tr.dataset.id = r.id; tr.append(th, el('td', '', r.rate), bar, el('td')); return tr; }));
  }
  list.forEach((r, i) => { const [, , bar, paid] = body.children[i].children; body.children[i].classList.toggle('less', i > 0 && r.less); body.children[i].classList.toggle('range', / to /.test(r.paid)); bar.firstChild.style.width = `${(100 * r.bar).toFixed(2)}%`; bar.firstChild.style.setProperty('--from', `${(100 * r.from).toFixed(1)}%`); body.children[i].children[1].textContent = r.rate; paid.textContent = r.paid; });
}
/** The number of coins, as it stands in its box: a long one is written smaller, and has the box to itself. */
function written(text) { input.value = text; sized(); }
function sized() { const n = input.value.length; input.parentNode.dataset.long = n > 17 ? 'very' : n > 10 ? 'yes' : ''; }
const later = (drop) => { later.drop = (later.drop || 0) + drop; if (!later.raf) later.raf = requestAnimationFrame(() => { later.raf = 0; weigh(Math.min(8, Math.ceil(later.drop))); later.drop = 0; }); };

/* ── setting it: typed, dragged or tapped ── */
const TIP = { ex: 'an example bag. put in your own: it stays in this page, and only a link you copy carries it.', own: 'your bag. it stays in this page, and only a link you copy carries it.' };
let care = ''; // what cannot be known about a bag this big: it stands where the tip was, so that nothing below it moves
function tip(why) { const t = why || care || (mine ? TIP.own : TIP.ex); if (line.textContent !== t) line.textContent = t; line.dataset.kind = why ? 'no' : care ? 'care' : 'tip'; }
function setBag(raw, from) {
  if (!cur) return;
  const grew = raw > bag ? Math.min(6, 0.6 + 7 * Math.log10(Number(raw) / Number(bag || 1n))) : 0;
  bag = raw; mine = true;
  clearTimeout(input.t); input.removeAttribute('aria-invalid');
  if (from !== input) written(typedCoins(raw, cur.coin.dec));
  if (location.hash.startsWith('#bag=')) history.replaceState(history.state, '', location.pathname + location.search); // the address had another bag in it
  tip(); mark(from); later(grew);
}
/* a thumb that comes down on the slider or the bag to scroll the page: the browser takes the touch over and says so (pointercancel),
   and then the bag goes back to what it was before the touch */
let held = null;
const hold = () => { held = cur && { bag, mine, text: input.value, hash: location.hash }; };
function undo() {
  if (!held || !cur) return;
  const was = held; held = null;
  if (was.bag === bag && was.mine === mine) { mark(); return; }
  ({ bag, mine } = was); written(was.text);
  if (was.hash && !location.hash) history.replaceState(history.state, '', location.pathname + location.search + was.hash);
  tip(); mark(); later(0);
}
let chips = [];
function scale({ view: { pool, rates } }) {
  const near = ticksOf(pool), one = near.find(([, t]) => t === '100%');
  q('ticks').replaceChildren(...near.map(([x, t]) => { const s = el('span', '', t); s.style.setProperty('--p', x.toFixed(4)); return s; }));
  range.style.setProperty('--deep', String((one?.[0] ?? 0.8).toFixed(3)));
  chips = sizesOf(pool, rates).map((v) => { const b = el('button', 'chip', v.toLocaleString('en-US')), raw = coinsWorth(pool, BigInt(Math.round(v * 1e9))); b.type = 'button'; b.onclick = () => setBag(raw); return [b, raw]; });
  q('sizes').replaceChildren(...chips.map(([b]) => b));
}
function mark(from) {
  if (from !== range) range.value = String(stopOf(cur.ends, bag));
  for (const [b, raw] of chips) b.setAttribute('aria-pressed', String(raw === bag));
}
input.addEventListener('input', () => {
  sized();
  if (!cur) { early = input.value; return; }
  const r = readBag(input.value, cur.coin.dec);
  if (r.raw) { setBag(r.raw, input); return; }
  // "0." is on its way to 0.05: nobody is told off in the middle of a number, only after a pause
  clearTimeout(input.t);
  const no = () => { tip(r.why); input.setAttribute('aria-invalid', 'true'); };
  if (/^\s*[0.,]*\s*$/.test(input.value)) { tip(); input.t = setTimeout(no, 1500); } else no();
});
// left half-typed: back to the last one that could be read, which is the one the numbers are for
input.addEventListener('blur', () => { if (!cur) return; clearTimeout(input.t); input.removeAttribute('aria-invalid'); written(typedCoins(bag, cur.coin.dec)); tip(); });
input.addEventListener('focus', () => input.select());
q('form').addEventListener('submit', (e) => { e.preventDefault(); document.activeElement?.blur?.(); });
range.max = String(STOPS);
range.addEventListener('pointerdown', hold); range.addEventListener('pointercancel', undo); range.addEventListener('pointerup', () => { held = null; });
range.addEventListener('input', () => { if (cur) setBag(coinsAt(cur.ends, Number(range.value)), range); });
{ // the bag itself: drag it sideways. Up and down still scrolls the page, and so does a swipe that is only a little aslant
  const cv = q('sack');
  cv.addEventListener('pointerdown', (e) => { if (cur && e.button === 0) { hold(); drag = { x: e.clientX, y: e.clientY, stop: stopOf(cur.ends, bag), on: false }; cv.setPointerCapture(e.pointerId); } });
  cv.addEventListener('pointermove', (e) => {
    if (!drag || !cur) return;
    const dx = e.clientX - drag.x;
    if (!drag.on && (Math.abs(dx) < 6 || Math.abs(dx) < 1.5 * Math.abs(e.clientY - drag.y))) return;
    drag.on = true;
    const stop = Math.max(0, Math.min(STOPS, Math.round(drag.stop + (dx / cv.clientWidth) * STOPS * 0.8)));
    if (stop !== stopOf(cur.ends, bag)) setBag(coinsAt(cur.ends, stop));
  });
  cv.addEventListener('pointercancel', () => { drag = null; undo(); });
  for (const t of ['pointerup', 'lostpointercapture']) cv.addEventListener(t, () => { drag = null; });
}
q('kept-b').onclick = (e) => {
  const raw = BigInt(q('kept-b').dataset.raw);
  if (!cur || raw === bag || !raw) return;
  setBag(raw);
  // from a key the focus moves to the input that changed, from a finger to the answer: an input would bring up the phone's keyboard
  (e.detail ? q('head') : input).focus({ preventScroll: true });
  const to = q('main'); if (to.getBoundingClientRect().top < 70) to.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
};

/* ── sharing ── */
q('link').onclick = async (e) => {
  const b = e.currentTarget;
  if (!cur?.mint) return;
  warmCard(cur.mint, 'bag');
  try { await navigator.clipboard.writeText(bagUrl(location.origin, cur.mint, mine ? plainCoins(bag, cur.coin.dec) : '')); say(b, 'copied \u2713'); } catch { say(b, 'copy blocked'); }
};
/** The bag an address came with. */
function linked() { const m = /^#bag=(\d{1,20}(?:\.\d{1,18})?)$/.exec(location.hash), c = /^\/bag\/([^/]+)/.exec(location.pathname)?.[1] ?? null; asked = m ? { mint: c, text: m[1] } : null; }
addEventListener('popstate', () => {
  linked();
  if (asked && cur?.mint && asked.mint === cur.mint) { const r = readBag(asked.text, cur.coin.dec); asked = null; if (r.raw && r.raw !== bag) { bag = r.raw; mine = true; written(typedCoins(bag, cur.coin.dec)); mark(); tip(); weigh(); } }
}, true);
linked();
paste.start();
