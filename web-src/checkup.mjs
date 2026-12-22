// "check any coin" on the home page: one paste, one answer, three cards (checkup-words.mjs says what is in them). This
// file, the paste box and the drawings come only when somebody pastes, presses a chip or the button (home.mjs); until
// then the section is html and css and asks for nothing. No wallet, nothing signed. Names from the chain are cleaned
// (coin-words.mjs) and only ever set as text.
import { $, reduced, exUrl } from './ui.mjs';
import { CA } from './launch.mjs';
import { coinName, bagUrl } from './coin-words.mjs';
import { coinBox, say, explorer, warmCard } from './coin-box.mjs';
import { EXAMPLES } from './coin-replay.mjs';
import { readCheckup, windowOf } from './checkup-words.mjs';
import { layersOf } from './sandwich-words.mjs';
import { sandwichArt } from './sandwich-art.mjs';

const sec = $('check'), res = $('rp-res'), cards = [1, 2, 3].map((n) => $(`ck-${n}`)), part = (c, k) => c.querySelector(`[data-k="${k}"]`);
const canvases = cards.slice(0, 2).map((c) => c.querySelector('canvas'));

/* ── the drawings ── */
/** Every counted trade as a bar of calm's fee, those that would have paid less first, over PumpSwap's own fee for the
 *  same trade as a line. Blue would have paid less, red more, grey the same. The scale starts at zero, so a bar twice as high is twice the fee; as wide as their numbers. */
function feeArt(cv) {
  const ctx = cv.getContext('2d');
  let rows = [], split = [1, 0, 0], same = 0, label = '', top = 1, W = 0, H = 0, dpr = 1, k = 1, raf = 0;
  function draw() {
    if (!W) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const n = rows.length, foot = H, room = H - 14, at = (px) => rows[Math.min(n - 1, Math.floor(((px + 0.5) / W) * n))], y = (ppm) => foot - (ppm / top) * room, seen = W * k;
    const lower = W * split[0], moved = lower + W * split[1], tall = lower >= 1 ? y(at(Math.max(0, Math.min(W - 1, Math.round(moved) - 1))).fee) : foot, blue = ctx.createLinearGradient(0, Math.min(tall, foot - 24), 0, foot), red = ctx.createLinearGradient(0, 8, 0, foot);
    blue.addColorStop(0, '#a5cfee'); blue.addColorStop(1, '#4a86b8'); red.addColorStop(0, '#ff8b7a'); red.addColorStop(1, '#b93c45');
    ctx.beginPath(); ctx.roundRect(0, 0, W, H, 12); ctx.save(); ctx.clip();
    ctx.fillStyle = 'rgba(3,11,20,.42)'; ctx.fillRect(0, 0, W, H);
    for (let x = 0; x < seen; x++) { const h = Math.max(2, foot - y(at(x).fee)); ctx.fillStyle = x + 0.5 < lower || (x < moved && (x >> 2) % 2) ? blue : x + 0.5 >= moved && x + 0.5 < moved + W * same ? '#8fa1ae' : red; ctx.fillRect(x, foot - h, 1, h); }
    ctx.beginPath(); for (let x = 0; x < W; x++) { const v = y(at(x).bps * 100); if (x) ctx.lineTo(x, v); else ctx.moveTo(0, v); } // what each really paid
    ctx.lineJoin = 'round'; ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(6,18,29,.55)'; ctx.stroke(); ctx.lineWidth = 2; ctx.strokeStyle = '#f3e2be'; ctx.stroke();
    // the line's name, over it where the lowest fees are
    ctx.font = '550 12px Inter, system-ui, sans-serif'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(6,18,29,.8)';
    const v = Math.max(18, y(at(6).bps * 100) - 9); ctx.strokeText(label, 10, v); ctx.fillStyle = '#f3e2be'; ctx.fillText(label, 10, v);
    ctx.restore();
  }
  function size() { const r = cv.getBoundingClientRect(); if (!r.width) return; dpr = Math.min(2, devicePixelRatio || 1); W = Math.round(r.width); H = Math.round(r.height); cv.width = W * dpr; cv.height = H * dpr; draw(); }
  new ResizeObserver(size).observe(cv);
  return { set(r, s) {
    const side = (x) => Math.sign(x.out < x.pumpOut ? 1 : x.out > x.pumpOut ? -1 : 0);
    rows = r.done.filter((x) => !x.warm).sort((a, b) => (s.ranged ? 0 : side(a) - side(b)) || (a.fee - a.bps * 100) - (b.fee - b.bps * 100) || a.fee - b.fee);
    split = s.split; same = s.ranged ? 0 : rows.filter((x) => !side(x)).length / rows.length; label = `pumpswap ${s.rates || s.pump}`; top = Math.max(...rows.map((x) => Math.max(x.fee, x.bps * 160)));
    cancelAnimationFrame(raf);
    if (reduced()) { k = 1; draw(); return; }
    const t0 = performance.now(), step = (now) => { const t = Math.min(1, (now - t0) / 900); k = 1 - (1 - t) ** 3; draw(); if (t < 1) raf = requestAnimationFrame(step); };
    k = 0; raf = requestAnimationFrame(step);
  } };
}
/** The fee as a round, with the pool's part cut out of it and drawn aside, and beside it calm's, which is all pool. Both rounds
 *  are as large as their fees (calm's at its median), so blue can be held against blue; without a median calm's is only a sign. */
function pieArt(svg) {
  const MOST = 58, GAP = 28, OFF = 8, Y = 66, [sand, blue] = svg.querySelectorAll('path'), own = svg.querySelector('circle'), [t1, t2] = svg.querySelectorAll('text');
  let cur = [0, MOST, 30], raf = 0; // the pool's share, and the two sizes
  const wedge = (cx, cy, R, from, turn) => { // from: where it starts, clockwise from noon, in turns
    if (turn <= 0) return '';
    const at = (t) => `${(cx + R * Math.sin(t * 2 * Math.PI)).toFixed(3)} ${(cy - R * Math.cos(t * 2 * Math.PI)).toFixed(3)}`;
    return turn >= 1 ? `M${at(0)}A${R} ${R} 0 1 1 ${at(0.5)}A${R} ${R} 0 1 1 ${at(0)}z` : `M${cx} ${cy}L${at(from)}A${R} ${R} 0 ${turn > 0.5 ? 1 : 0} 1 ${at(from + turn)}z`;
  };
  function draw(next) {
    cur = next;
    const [share, R, r] = cur, x1 = (300 - 2 * R - 2 * r - GAP + OFF) / 2 + R, x2 = x1 + R + GAP + r;
    const mid = 0.875, from = mid - share / 2, off = share > 0 && share < 1 ? OFF : 0; // up and to the left
    blue.setAttribute('d', wedge(x1 + off * Math.sin(mid * 2 * Math.PI), Y - off * Math.cos(mid * 2 * Math.PI), R, from, share)); sand.setAttribute('d', wedge(x1, Y, R, from + share, 1 - share));
    own.setAttribute('cx', x2); own.setAttribute('cy', Y); own.setAttribute('r', r);
    [[t1, x1], [t2, x2]].forEach(([t, x]) => { const half = t.textContent.length * 3.2; t.setAttribute('x', Math.min(298 - half, Math.max(2 + half, x)).toFixed(1)); });
  }
  return { set({ share, fee }, calm) {
    const k = calm ? Math.sqrt(calm.size) : 0, R = calm ? Math.min(MOST, MOST / k, (300 - GAP - OFF - 8) / (2 + 2 * k)) : MOST, to = [share, R, calm ? R * k : 30];
    t1.textContent = `pumpswap ${fee}`; t2.textContent = calm ? `calm ${calm.text}` : 'calm\u2019s pool';
    cancelAnimationFrame(raf);
    if (reduced()) { draw(to); return; }
    const a = cur, t0 = performance.now(), step = (now) => { const t = 1 - (1 - Math.min(1, (now - t0) / 800)) ** 3; draw(a.map((v, i) => v + (to[i] - v) * t)); if (t < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
  } };
}
const fees = feeArt(canvases[0]), stack = sandwichArt(canvases[1], { mini: true }), pie = pieArt($('ck-pie'));

/* ── the cards ── */
/** Whose cards these are. */
function name({ label, name: more, mint, window }) {
  $('ck-name').textContent = label; $('ck-sub').textContent = more; $('ck-window').textContent = window; explorer($('ck-ex'), mint, exUrl('address', mint)); $('ck-bag').href = bagUrl('', mint);
}
let cur = null;
setInterval(() => { if (cur && !document.hidden && !sec.dataset.reading) $('ck-window').textContent = windowOf(cur, Date.now()); }, 10_000); // as the tools' own pages do
function show(v, how) {
  sec.dataset.on = 'yes'; cur = v;
  name({ ...v, window: windowOf(v, Date.now()) });
  v.cards.forEach((c, i) => {
    const card = cards[i], art = i < 2 ? canvases[i] : $('ck-pie'), big = part(card, 'big'), copy = card.querySelector('.ck-copy');
    for (const k of ['big', 'of', 'line', 'rest', 'cap']) part(card, k).textContent = c[k];
    big.style.setProperty('--n', String(c.big.length + c.of.length * 0.42)); // it is sized to fit its card
    card.dataset.tone = c.none ? 'none' : c.tone;
    art.toggleAttribute('hidden', Boolean(c.none)); art.setAttribute('aria-label', c.aria);
    part(card, 'go').href = c.href;
    if (copy) { copy.hidden = !c.share; copy.onclick = async () => { warmCard(v.mint, i ? 'sandwich' : ''); try { await navigator.clipboard.writeText(location.origin + c.share); say(copy, 'copied ✓'); } catch { say(copy, 'not copied'); } }; }
  });
  if (v.say) fees.set(v.r, v.say);
  if (v.ask) stack.set(layersOf(v.ask.a.m, v.ask.a.m.buy, v.ask.a.m.bite));
  if (v.fee) pie.set(v.fee, v.say && { size: v.r.sum.median / (v.view.bps * 100), text: v.say.calm });
  if (how !== 'start') $('ck-live').textContent = `${v.label}. ${v.cards.map((c, i) => `${cards[i].querySelector('h3').textContent} ${c.big} ${c.of} ${c.line}`.replace(/ +/g, ' ')).join(' ')}`;
}
/** Back to how the section was before anyone asked. */
function rest() { delete sec.dataset.on; delete sec.dataset.reading; $('ck-bag').href = '/bag'; }

const box = coinBox({
  within: sec, shore: res, first: part(cards[0], 'line'), base: '/', link: () => '/', go: 'check', show: (v, how) => { delete sec.dataset.reading; show(v, how); }, failed: rest,
  read: (body, mint) => readCheckup(body, mint),
  // a first read: the strip says whose, and the cards wait as they were
  pending(mint) { const t = EXAMPLES.find((x) => x[1] === mint)?.[0] || (mint === CA ? '$calm' : ''); name({ ...(t ? { label: t, name: '' } : coinName({ mint })), mint, window: 'reading its latest trades…' }); sec.dataset.reading = 'yes'; },
  words: {
    'on-curve': 'this coin is still on pump.fun\u2019s curve. it can be checked once it trades on pumpswap.',
    quiet: 'fewer than 20 trades to read. try again once it has traded more.',
    gapped: 'its trades did not link up one to the next, so its pool is not certain. try again in a minute.',
  },
});

sec.dataset.box = 'yes';

/** What brought the script here: the n-th chip, what is in the box, or that something is being typed: then the box looks at it
 *  as it does at every letter, and says nothing before a whole address is there. */
export function begin(chip, typed) { if (chip >= 0) $('rp-try').querySelectorAll('button')[chip].click(); else if (typed) $('rp-input').dispatchEvent(new Event('input')); else box.start(); }
