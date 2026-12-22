// The price gap strip on /trade: how far calm's pool price is from PumpSwap's now and over the coin's life,
// what each side receives here against there at a size this pool can take, and a button that fills in the
// side that does better. Two pools of one coin drift apart and a trade closes the difference; the strip
// states what it reads and promises nothing. The core (gapSeries, sides) is pure: tests/best-fill.mjs.
import { $, el, num, svgEl, reduced } from './ui.mjs';
import { pumpLive } from './pump-live.mjs';
import { poolAge, LATE_S, WAIT_S } from './health.mjs';
import { compareFill, sizeFor, pctOf, ageOf, trimmed, PUMP_LATE } from './best-fill.mjs';

const LEVEL = 0.005; // within 0.5% the two prices are level
const EDGE = 0.005; // a side is "better here" from 0.5% more received
export const SIZE = 0.01; // the size compared and filled in: about 1% of price impact here

/**
 * The gap over time, [[t, calm / pumpswap - 1]], oldest first. calm: [t, price] at each change of its pool
 * (the price holds until the next); pump: [t, price] minute closes. Only minutes after calm's pool opened.
 * At most `max` points: the last of each equal slice of time.
 */
export function gapSeries(calm, pump, { max = 240 } = {}) {
  const c = calm.filter((p) => p[1] > 0).sort((a, b) => a[0] - b[0]);
  if (!c.length) return [];
  const out = [];
  let i = 0;
  for (const [t, p] of pump) {
    if (!(p > 0) || t + 60 < c[0][0]) continue;
    // a minute's close is its last trade: calm's price at the minute's end
    while (i + 1 < c.length && c[i + 1][0] <= t + 60) i++;
    out.push([t, c[i][1] / p - 1]);
  }
  if (out.length <= max) return out;
  const t0 = out[0][0], step = (out.at(-1)[0] - t0) / max, thin = [];
  let slot = -1;
  for (const p of out) { const s = Math.min(max - 1, Math.floor((p[0] - t0) / step)); if (s === slot) thin[thin.length - 1] = p; else { thin.push(p); slot = s; } }
  return thin;
}

/**
 * Each side at a size that moves calm's pool about 1%: { buy, sell, pick }. A side is { amount (as typed),
 * better, pct, signed }: signed is what calm gives over PumpSwap, a part (-0.31: 31% less). pick: the side
 * that receives more here by at least half a percent, after both venues' fees and price impact, or null.
 * quote(dir, raw) is calm's own quote; held: the wallet's coins when known, which a sell never exceeds.
 */
export function sides({ pool, fees, quote, amm, held = null, decA = 6, decB = 9 }) {
  const raw = (s, d) => { const [i, f = ''] = s.split('.'); return BigInt(i) * 10n ** BigInt(d) + BigInt((f + '0'.repeat(d)).slice(0, d) || '0'); };
  const one = (side) => {
    const buy = side === 'buy';
    let amount = sizeFor(pool, side, SIZE, fees[side], { decA, decB });
    if (!amount) return null;
    if (!buy && held > 0 && held < Number(amount)) amount = (Math.floor(held * 10 ** decA) / 10 ** decA).toFixed(decA).replace(/\.?0+$/, '');
    const dir = buy ? 'b2a' : 'a2b', amt = raw(amount, buy ? decB : decA), q = quote(dir, amt);
    const c = q && compareFill({ dir, amount: amt, calmOut: q.out, amm });
    return c && { side, amount, ...c, signed: Number(c.calm) / Number(c.ps) - 1 };
  };
  const buy = one('buy'), sell = one('sell');
  const pick = [buy, sell].filter((s) => s && s.signed >= EDGE).sort((a, b) => b.signed - a.signed)[0] ?? null;
  return { buy, sell, pick };
}

const words = (g) => (Math.abs(g) < LEVEL ? 'level' : `${pctOf(g)} ${g > 0 ? 'above' : 'below'}`);
const clock = (t) => new Date(t * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).toLowerCase();

/** Put a side and an amount in the swap card, by the same two steps a person takes: press the side, type the amount. */
export function fillIn(side, amount) {
  const b = document.querySelector(`#swap .seg [data-side="${side}"]`), a = $('amt');
  if (b.getAttribute('aria-pressed') !== 'true') b.click();
  a.value = amount;
  a.dispatchEvent(new Event('input', { bubbles: true }));
}

/** The strip itself. */
export function gapStrip(src, { graduated }) {
  const box = $('gap');
  if (!box) return { paint() {} };
  if (!graduated) { box.hidden = true; return { paint() {} }; }
  const live = pumpLive();
  let calm = null, calmFailed = false, series = [], hoverAt = null;
  const put = (id, t) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };

  // calm's price at each change of its pool, from the market API the chart already reads
  const readCalm = () => fetch('/api/gt/chart').then((r) => (r.ok ? r.json() : null)).then((j) => { if (!j) throw new Error('chart'); calmFailed = false; if (Array.isArray(j.pool) && j.pool.length) calm = j.pool; draw(); }).catch(() => { calmFailed = true; draw(); });
  readCalm();
  setInterval(() => { if (!document.hidden) readCalm(); }, 60_000);

  /* ── the history line: zero is pumpswap's price, on a log scale so 2x and half sit alike ── */
  const plot = $('gap-plot'), svg = svgEl('svg', { 'aria-hidden': 'true', focusable: 'false' });
  const area = svgEl('path', { class: 'gp-a' }), zero = svgEl('line', { class: 'gp-0' }), line = svgEl('path', { class: 'gp-l' }), cur = svgEl('line', { class: 'gp-x' }), dot = svgEl('circle', { class: 'gp-d', r: 3.5 });
  svg.append(area, zero, line, cur, dot);
  const none = el('p', 'gp-none', 'reading the history…');
  plot.append(svg, none);
  let xy = [];
  function draw() {
    const w = plot.clientWidth, h = plot.clientHeight;
    const now = live.now() && poolAge(src) < WAIT_S ? [Date.now() / 1000, src.priceSolPerCoin() / live.px - 1] : null;
    series = calm && live.body?.points ? gapSeries(calm, live.body.points) : [];
    if (now && series.length) series = [...series.filter((p) => p[0] < now[0] - 30), now];
    const ok = series.length >= 2 && w > 0;
    svg.toggleAttribute('hidden', !ok); none.hidden = ok;
    if (!ok) {
      none.textContent = calm && live.body ? 'the history starts once both pools have traded.' : live.state === 'error' || calmFailed ? 'the history could not be read. trying again.' : 'reading the history…';
      for (const k of ['gap-from', 'gap-read', 'gap-to']) put(k, '');
      return;
    }
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const ys = series.map((p) => Math.log(1 + p[1])), lo = Math.min(0, ...ys), hi = Math.max(0, ...ys), pad = 7, span = Math.max(hi - lo, 0.02);
    const t0 = series[0][0], t1 = series.at(-1)[0];
    const X = (t) => pad + ((t - t0) / Math.max(1, t1 - t0)) * (w - 2 * pad), Y = (v) => pad + ((hi - v) / span) * (h - 2 * pad);
    xy = series.map((p, i) => [X(p[0]), Y(ys[i])]);
    const d = xy.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');
    const y0 = Y(0).toFixed(1);
    line.setAttribute('d', d);
    area.setAttribute('d', `${d}L${xy.at(-1)[0].toFixed(1)} ${y0}L${xy[0][0].toFixed(1)} ${y0}Z`);
    for (const [k, v] of Object.entries({ x1: 0, x2: w, y1: y0, y2: y0 })) zero.setAttribute(k, v);
    if (!line.dataset.in && !reduced()) { line.dataset.in = '1'; line.setAttribute('pathLength', '1'); area.classList.add('in'); line.classList.add('in'); }
    const g = series.map((p) => p[1]);
    plot.setAttribute('aria-label', `calm's pool price against pumpswap's since ${clock(t0)}: between ${words(Math.min(...g))} and ${words(Math.max(...g))}, ${now ? 'now' : 'last'} ${words(g.at(-1))}`);
    put('gap-from', clock(t0)); put('gap-to', now ? 'now' : clock(t1));
    mark();
  }
  function mark() {
    const on = hoverAt != null && xy.length, i = on ? hoverAt : xy.length - 1, p = xy[i];
    if (!p) return;
    dot.setAttribute('cx', p[0]); dot.setAttribute('cy', p[1]);
    cur.setAttribute('x1', p[0]); cur.setAttribute('x2', p[0]); cur.setAttribute('y1', 0); cur.setAttribute('y2', plot.clientHeight);
    cur.classList.toggle('on', Boolean(on));
    put('gap-read', on ? `${clock(series[i][0])}: ${words(series[i][1])}` : 'dashed: pumpswap\u2019s price');
  }
  plot.addEventListener('pointermove', (e) => {
    if (!xy.length) return;
    const x = e.clientX - plot.getBoundingClientRect().left;
    let b = 0;
    for (let i = 1; i < xy.length; i++) if (Math.abs(xy[i][0] - x) < Math.abs(xy[b][0] - x)) b = i;
    hoverAt = b; mark();
  });
  for (const k of ['pointerleave', 'pointercancel']) plot.addEventListener(k, () => { hoverAt = null; mark(); });
  new ResizeObserver(() => requestAnimationFrame(draw)).observe(plot);

  /* ── the numbers ── */
  let pick = null;
  const side = (id, s) => { const dd = $(id).querySelector('dd'), t = !s ? '·' : s.better === 'same' ? 'about the same' : `${pctOf(s.pct)} more ${s.better === 'calm' ? 'here' : 'on pumpswap'}`; if (dd.textContent !== t) dd.textContent = t; $(id).dataset.tone = !s || s.better === 'same' ? '' : s.signed > 0 ? 'good' : 'bad'; };
  function paint() {
    const amm = live.now(), calmAge = poolAge(src), pumpAge = live.age();
    // "right now" only while both readings are: past LATE_S it says when, past WAIT_S (the light: not answering) it stops
    const why = calmAge >= WAIT_S ? 'calm' : live.why();
    pick = null;
    if (why || !src.rule) {
      box.dataset.state = why === 'old' || why === 'calm' ? 'stale' : why === 'missing' ? 'error' : 'loading';
      put('gap-n', '·');
      put('gap-w', why === 'calm' ? `calm\u2019s pool was last read ${ageOf(calmAge)} ago` : why === 'old' ? `pumpswap was last read ${ageOf(live.age())} ago` : why === 'missing' ? 'pumpswap\u2019s price could not be read' : 'reading both pools…');
      side('gap-buy', null); side('gap-sell', null);
      $('gap-go').hidden = true;
      put('gap-note', why === 'loading' || !why ? '' : 'nothing to compare until both prices are fresh. trying again.');
      return;
    }
    box.dataset.state = 'ok';
    const g = src.priceSolPerCoin() / live.px - 1;
    put('gap-n', words(g));
    put('gap-w', Math.abs(g) < LEVEL ? 'calm\u2019s pool price and pumpswap\u2019s match' : 'calm\u2019s pool price against pumpswap\u2019s');
    const late = calmAge >= LATE_S, when = late || pumpAge > PUMP_LATE ? `at the last read, ${ageOf(late ? calmAge : pumpAge)} ago` : 'right now';
    put('gap-k', `who pays you more ${when}`);
    const s = sides({ pool: src.pool, fees: src.feesNow(), quote: (d, a) => src.quote(d, a), amm });
    side('gap-buy', s.buy); side('gap-sell', s.sell);
    pick = s.pick;
    const go = $('gap-go');
    go.hidden = !pick;
    if (pick) { const t = pick.side === 'buy' ? `fill in a ${num(Number(pick.amount), 4)} sol buy` : `fill in a sell of ${trimmed(num(Number(pick.amount)))} $calm`; if (go.textContent !== t) go.textContent = t; }
    put('gap-note', `${pick ? '' : `neither side does better here after fees ${when}. `}at a size that moves this pool about 1%, after both fees and price impact. an estimate: ${late ? `calm\u2019s pool read ${ageOf(calmAge)} ago, ` : ''}pumpswap read ${ageOf(pumpAge)} ago, and either price can move before a trade lands.`);
  }
  $('gap-go').onclick = () => {
    if (!pick) return;
    fillIn(pick.side, pick.amount);
    const card = $('swap'), r = card.getBoundingClientRect();
    if (r.top < 60 || r.bottom > innerHeight) card.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
    card.classList.remove('filled'); void card.offsetWidth; card.classList.add('filled');
    $('amt').focus({ preventScroll: true });
  };
  live.on(() => { paint(); draw(); });
  paint();
  return { paint };
}
