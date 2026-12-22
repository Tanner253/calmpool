// the tape player that /trade's shadow fee panel and /replay share: the river (shadow-river.mjs), play, the storm,
// the scrubber, the trade in hand and the table of every trade. The page around it reads the trades, replays them
// and hands them over with set(); nothing here fetches or knows whose coin it is. Ids: sh-river, sh-strip,
// sh-range, sh-play, sh-storm, sh-last, sh-card, sh-table (one player a page).
import { $, el, exUrl } from './ui.mjs';
import { signalMove } from './shadow.mjs';
import { river, strip, feeText, solText } from './shadow-river.mjs';

export const clockText = (t, sec = true) => new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', ...(sec ? { second: '2-digit' } : {}) }).toLowerCase();
export const sideText = (t) => (t.sell ? 'sell' : 'buy');

/** copy(event, trade): the card's "copy link" button, left out without it. note(trade): a line to add under a trade.
 *  caption(n): the table's. */
export function tapePlayer({ copy = null, note = null, caption }) {
  const card = $('sh-card'), range = $('sh-range'), play = $('sh-play'), storms = $('sh-storm'), last = $('sh-last');
  let done = [], rule = null, sum = null, pump = 12_500, flat = true, sel = -1, touched = false, painted = 0;

  const rv = river($('sh-river'), {
    onHead: (i) => { const t = performance.now(); sel = i; if (t - painted > 90 || !rv.playing) paint(i); },
    onState: (on) => { play.textContent = on ? 'pause' : rv.head < rv.width - 1 ? 'play on' : 'play the tape'; card.setAttribute('aria-live', on ? 'off' : 'polite'); if (!on && sel >= 0) paint(sel); },
    onPick: (i, how) => { if (how === 'pick') { touched = true; choose(i); } else paint(i >= 0 ? i : sel); },
  });

  /* ── the trade in hand ── */
  function paint(i) {
    painted = performance.now();
    const t = done[i];
    if (!t) return;
    if (document.activeElement !== range || rv.playing) range.value = String(Math.round(rv.xOf(i)));
    const move = signalMove(t.before.vol), hl = (rule.halfLife * (done.at(-1).t - done[0].t)) / Math.max(1, done.at(-1).slot - done[0].slot);
    range.setAttribute('aria-valuetext', `trade ${i + 1} of ${done.length}, ${clockText(t.t)}: a ${solText(t.sol)} ${sideText(t)}. calm's rule ${feeText(t.fee)}, pumpswap ${feeText(t.bps * 100)}`);
    if (!card.firstChild) build();
    const q = (k) => card.querySelector(`[data-s="${k}"]`);
    const badge = q('side'); badge.textContent = sideText(t); badge.className = `sh-side ${sideText(t)}`;
    q('size').textContent = solText(t.sol);
    q('time').textContent = `${clockText(t.t)} · ${i + 1} of ${done.length}`;
    // both bars on the river's log scale, so a bar and the water agree
    const w = (ppm) => `${Math.max(3, Math.min(100, (Math.log(ppm / 400) / Math.log(100_000 / 400)) * 100)).toFixed(1)}%`;
    q('cb').style.width = w(t.fee); q('pb').style.width = w(t.bps * 100);
    q('cb').classList.toggle('hot', t.fee > t.bps * 100);
    q('cv').textContent = feeText(t.fee); q('cs').textContent = solText(t.feeSol);
    q('pv').textContent = feeText(t.bps * 100); q('ps').textContent = solText(t.pumpFee);
    const say = q('say');
    say.textContent = t.warm ? 'warming up: this trade only fills the memory, so its fee is not counted.' : t.lower ? 'a lower fee under calm\u2019s rule.' : 'a higher fee under calm\u2019s rule.';
    say.className = `sh-say ${t.warm ? '' : t.lower ? 'lo' : 'hi'}`;
    q('why').textContent = `${i === sum.trigger ? `it pushed the fee behind it up to ${feeText(done[sum.top].fee)}. ` : ''}${move < 0.05 ? 'the pool was quiet when it arrived.' : `when it arrived, the trades just before it still added up to ${move >= 10 ? move.toFixed(0) : move.toFixed(1)}% of the pool. that fades by half every ${Math.round(hl)} seconds.`}${note?.(t) || ''}`;
    const a = q('ex'); a.href = exUrl('tx', t.sig);
    q('prev').disabled = i <= 0; q('next').disabled = i >= done.length - 1;
  }
  function build() {
    const s = (tag, cls, k, txt) => { const e = el(tag, cls, txt); if (k) e.dataset.s = k; return e; };
    const h = el('p', 'sh-t'); h.append(s('span', 'sh-side', 'side'), s('b', '', 'size'), s('span', 'sh-when', 'time'));
    const row = (name, b, val, amt, cls) => { const d = el('div', `sh-row ${cls}`); const bar = el('i', 'sh-b'); bar.append(s('b', '', b)); d.append(el('span', 'sh-n', name), s('b', 'sh-v', val), s('span', 'sh-a', amt), bar); return d; };
    const nav = el('div', 'sh-nav');
    const btn = (k, t, fn, aria) => { const b = s('button', 'chip', k, t); b.type = 'button'; if (aria) b.setAttribute('aria-label', aria); b.onclick = fn; return b; };
    const ex = s('a', 'chip', 'ex', 'explorer ↗'); ex.target = '_blank'; ex.rel = 'noopener';
    nav.append(btn('prev', '←', () => step(-1), 'the trade before'), btn('next', '→', () => step(1), 'the next trade'));
    if (copy) nav.append(btn('copy', 'copy link', (e) => { if (done[sel]) copy(e, done[sel]); }));
    nav.append(ex);
    card.replaceChildren(h, row('calm\u2019s rule', 'cb', 'cv', 'cs', 'c'), row('pumpswap', 'pb', 'pv', 'ps', 'p'), s('p', 'sh-say', 'say'), s('p', 'sh-why', 'why'), nav);
  }
  function choose(i, o = {}) {
    if (!done[i]) return;
    sel = i;
    rv.select(i, o);
    paint(i);
  }
  const step = (d) => { touched = true; choose(Math.max(0, Math.min(done.length - 1, sel + d))); };

  /* ── the scrubber: the whole tape, a trade at a time on the keyboard ── */
  function scrub() { strip($('sh-strip'), rv.layout, flat ? pump : 0); }
  new ResizeObserver(() => { if (done.length) scrub(); }).observe($('sh-strip'));
  range.addEventListener('input', () => { touched = true; choose(rv.nearest(Number(range.value))); });
  range.addEventListener('change', () => { if (sel >= 0) range.value = String(Math.round(rv.xOf(sel))); });
  range.addEventListener('keydown', (e) => {
    const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key], end = e.key === 'Home' ? 0 : e.key === 'End' ? done.length - 1 : null;
    if (d == null && end == null) return;
    e.preventDefault(); touched = true;
    choose(end ?? Math.max(0, Math.min(done.length - 1, sel + d)));
    range.value = String(Math.round(rv.xOf(sel)));
  });
  // from about two seconds before the trade that set the peak off, and on until the water has settled. At a wide
  // scale the two can be far apart: then from ten seconds before the peak
  const stormFrom = () => Math.max(rv.xOf(sum.trigger >= 0 ? sum.trigger : sum.top) - 380, rv.layout.px > 0.1 ? rv.xOf(sum.top) - 1700 : -Infinity);
  function storm() { const rest = sum.trigger >= 0 ? sum.trigger : sum.top; rv.play(stormFrom(), rv.xOf(sum.top) + 460, () => choose(rest)); }
  play.onclick = () => { touched = true; if (rv.playing) { rv.pause(); return; } rv.play(rv.head < rv.width - 1 ? rv.head : 0, Infinity, () => choose(done.length - 1)); };
  storms.onclick = () => { touched = true; storm(); };
  last.onclick = () => { touched = true; choose(done.length - 1, { center: true }); };

  /* ── the table: the same trades, for a screen reader or a careful eye ── */
  function table() {
    const box = $('sh-table').querySelector('.sh-tw'), tb = el('table'), cap = el('caption', '', caption(done.length));
    const hr = el('tr');
    for (const h of ['time', 'side', 'size', 'calm\u2019s rule', 'pumpswap', 'under calm\u2019s rule', 'transaction']) { const th = el('th', '', h); th.scope = 'col'; hr.append(th); }
    const head = el('thead'), bd = el('tbody'); head.append(hr);
    for (let i = done.length - 1; i >= 0; i--) {
      const t = done[i], tr = el('tr');
      const a = el('a', '', `${t.sig.slice(0, 4)}…${t.sig.slice(-4)}`); a.href = exUrl('tx', t.sig); a.target = '_blank'; a.rel = 'noopener';
      const td = el('td'); td.append(a);
      tr.append(el('td', '', clockText(t.t)), el('td', '', sideText(t)), el('td', '', solText(t.sol)), el('td', '', feeText(t.fee)), el('td', '', feeText(t.bps * 100)), el('td', t.warm ? '' : t.lower ? 'lo' : 'hi', t.warm ? 'warming up' : t.lower ? 'lower fee' : 'higher fee'), td);
      bd.append(tr);
    }
    tb.append(cap, head, bd); box.replaceChildren(tb);
  }
  $('sh-table').addEventListener('toggle', () => { if ($('sh-table').open && done.length) table(); });

  return {
    rv, choose, storm,
    get sel() { return sel; }, set sel(i) { sel = i; },
    get touched() { return touched; }, set touched(v) { touched = v; },
    /** The replayed trades, the rule, summarize()'s summary and PumpSwap's fee (ppm); view: river.set()'s last argument. */
    set(d, r, s, pumpPpm, view = {}) {
      done = d; rule = r; sum = s; pump = pumpPpm; flat = !view.rates;
      rv.set(done, rule, sum, pump, view);
      range.max = String(Math.max(1, Math.round(rv.width)));
      scrub();
      if ($('sh-table').open) table();
    },
    /** The controls, once there is something to play. */
    ready() { for (const b of [range, play, storms, last]) b.disabled = false; if (sum.top < 0) storms.disabled = true; },
    show(i) { rv.select(i, { jump: true }); paint(i); },
    /** Once, when the river is first seen. Returns a way to call it off. */
    seen(fn) { let t = 0; const io = new IntersectionObserver((es) => { if (es.at(-1).isIntersecting) { io.disconnect(); t = setTimeout(fn, 350); } }, { threshold: 0.6 }); io.observe($('sh-river')); return () => { io.disconnect(); clearTimeout(t); }; },
  };
}
