// /trade's shadow fee panel (#shadow): the river (shadow-river.mjs), the version switch, the three numbers,
// the trade in hand, a table of every trade, and a link to any one of them. All of it reads one public
// response, /api/gt/pump's tape; nothing here touches a wallet.
import { $, el, exUrl, reduced } from './ui.mjs';
import { readTape, rulesOf, replay, summarize, warmupSlots, signalMove, linkOf, readLink, MIN_TRADES, oldTape, spanText as since } from './shadow.mjs';
import { river, strip, feeText, solText } from './shadow-river.mjs';

export const EVERY = 60_000; // the tape is read again once a minute while the panel is on screen
export async function readPump() {
  const r = await fetch('/api/gt/pump?tape=1', { signal: AbortSignal.timeout?.(20_000) });
  if (!r.ok) throw new Error(`pump ${r.status}`);
  return r.json();
}
const clockText = (t, sec = true) => new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', ...(sec ? { second: '2-digit' } : {}) }).toLowerCase();
const sideText = (t) => (t.sell ? 'sell' : 'buy');

export function shadowPanel(root, { live, toast } = {}) {
  const state = $('sh-state'), card = $('sh-card'), range = $('sh-range'), play = $('sh-play'), foot = $('sh-foot');
  let rules = rulesOf(), v = rules.find((r) => r.live).v, trades = null, done = [], sum = null, body = null, readAt = 0, triedAt = 0, warm = 0;
  let sel = -1, touched = false, opened = false, waiting = null, failed = false, timer = 0;
  const rule = () => rules.find((r) => r.v === v);
  const pumpPpm = () => (sum?.pumpBps ?? trades?.at(-1)?.bps ?? 125) * 100;

  const rv = river($('sh-river'), {
    onHead: (i) => { const t = performance.now(); sel = i; if (t - painted > 90 || !rv.playing) paint(i); },
    onState: (on) => { play.textContent = on ? 'pause' : rv.head < rv.width - 1 ? 'play on' : 'play the tape'; card.setAttribute('aria-live', on ? 'off' : 'polite'); if (!on && sel >= 0) paint(sel); },
    onPick: (i, how) => { if (how === 'pick') { touched = true; choose(i); } else paint(i >= 0 ? i : sel); },
  });
  let painted = 0;

  /* ── the versions ── */
  function switcher() {
    $('sh-ver').replaceChildren(...rules.map((r) => {
      const b = el('button', '', `v${r.v}`);
      b.type = 'button'; b.setAttribute('aria-pressed', String(r.v === v));
      if (r.known) { b.append(el('i', 'sh-live', 'live')); b.title = 'the rule the pool runs now'; }
      b.onclick = () => { if (r.v === v) return; v = r.v; touched = true; switcher(); $('sh-ver').children[rules.findIndex((x) => x.v === v)].focus(); run(); if (sel >= 0) { choose(sel); } };
      return b;
    }));
  }

  /* ── the numbers ── */
  function run() {
    if (!trades) return;
    warm = warmupSlots(rules);
    done = replay(trades, rule().rule, { warm });
    sum = summarize(done, rule().rule);
    rv.set(done, rule().rule, sum, pumpPpm());
    range.max = String(Math.max(1, Math.round(rv.width)));
    scrub();
    const r = rule(), pumpTxt = feeText(pumpPpm());
    const lead = $('sh-lead');
    lead.textContent = `${sum.enough ? `the last ${sum.n}` : 'the latest'} $calm trades on pumpswap, replayed through ${r.known ? 'calm\u2019s live fee rule' : r.live ? `the newest calm fee rule this page knows (v${r.v})` : `calm\u2019s v${r.v} fee rule`}. the water rises when trades pile in, and settles when they stop.`;
    const dash = !sum.enough;
    $('sh-lower').textContent = dash ? '·' : `${sum.lower} of ${sum.n}`;
    $('sh-lower-s').textContent = dash ? `needs ${MIN_TRADES} counted trades. there ${sum.n === 1 ? 'is' : 'are'} ${sum.n} so far.` : sum.lower === sum.n ? 'none would have paid a higher one' : `the other ${sum.n - sum.lower} would have paid a higher fee`;
    $('sh-med').textContent = dash ? '·' : feeText(sum.median);
    $('sh-med-s').textContent = dash ? '\u00a0' : `pumpswap charged ${pumpTxt}`;
    const top = done[sum.top], by = done[sum.trigger];
    $('sh-top').textContent = dash ? '·' : feeText(top.fee);
    $('sh-top').classList.toggle('red', !dash && top.fee > pumpPpm());
    const ts = $('sh-top-s');
    if (dash) ts.textContent = '\u00a0';
    else {
      const go = el('button', 'sh-link', by ? `a ${solText(by.sol)} ${sideText(by)} set it off` : 'see the trade');
      go.type = 'button'; go.onclick = () => { touched = true; choose(sum.trigger >= 0 ? sum.trigger : sum.top, { center: true }); };
      ts.replaceChildren(go);
    }
    $('sh-river').setAttribute('aria-label', dash ? `${trades.length} trades on the tape, too few to sum up` : `${trades.length} pumpswap trades over ${since(trades.at(-1).t - trades[0].t)}. under calm's v${r.v} rule the fee ran from ${feeText(Math.min(...done.map((x) => x.fee)))} to ${feeText(top.fee)}, against pumpswap's ${pumpTxt}. use the slider below to step through the trades.`);
    if ($('sh-table').open) table();
    footer();
  }
  function footer() {
    if (!body) return;
    const age = Date.now() / 1000 - trades.at(-1).t, stale = oldTape(body, (Date.now() - readAt) / 1000, failed);
    foot.classList.toggle('stale', Boolean(stale));
    foot.textContent = `${stale}${trades.length} trades over ${since(trades.at(-1).t - trades[0].t)}, the first ${done.filter((x) => x.warm).length} only warming up. latest trade ${since(age)} ago.`;
  }

  /* ── the trade in hand ── */
  function paint(i) {
    painted = performance.now();
    const t = done[i];
    if (!t) return;
    if (document.activeElement !== range || rv.playing) range.value = String(Math.round(rv.xOf(i)));
    const move = signalMove(t.before.vol), hl = (rule().rule.halfLife * (trades.at(-1).t - trades[0].t)) / Math.max(1, trades.at(-1).slot - trades[0].slot);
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
    q('why').textContent = `${i === sum.trigger ? `it pushed the fee behind it up to ${feeText(done[sum.top].fee)}. ` : ''}${move < 0.05 ? 'the pool was quiet when it arrived.' : `when it arrived, the trades just before it still added up to ${move >= 10 ? move.toFixed(0) : move.toFixed(1)}% of the pool. that fades by half every ${Math.round(hl)} seconds.`}`;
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
    nav.append(btn('prev', '←', () => step(-1), 'the trade before'), btn('next', '→', () => step(1), 'the next trade'), btn('copy', 'copy link', copy), ex);
    card.replaceChildren(h, row('calm\u2019s rule', 'cb', 'cv', 'cs', 'c'), row('pumpswap', 'pb', 'pv', 'ps', 'p'), s('p', 'sh-say', 'say'), s('p', 'sh-why', 'why'), nav);
  }
  function choose(i, o = {}) {
    if (!done[i]) return;
    sel = i;
    rv.select(i, o);
    paint(i);
  }
  const step = (d) => { touched = true; choose(Math.max(0, Math.min(done.length - 1, sel + d))); };
  async function copy(e) {
    const t = done[sel], b = e.currentTarget;
    if (!t) return;
    const url = `${location.origin}/trade${linkOf(t.sig, v)}`;
    history.replaceState(null, '', linkOf(t.sig, v));
    try { await navigator.clipboard.writeText(url); b.textContent = 'copied ✓'; } catch { b.textContent = 'copy the address bar'; }
    setTimeout(() => { b.textContent = 'copy link'; }, 1800);
  }

  /* ── the scrubber: the whole tape, a trade at a time on the keyboard ── */
  function scrub() { strip($('sh-strip'), rv.layout, pumpPpm()); }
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
  // from about two seconds before the trade that set the peak off, and on until the water has settled
  const stormFrom = () => rv.xOf(sum.trigger >= 0 ? sum.trigger : sum.top) - 380;
  function storm() { const rest = sum.trigger >= 0 ? sum.trigger : sum.top; rv.play(stormFrom(), rv.xOf(sum.top) + 460, () => choose(rest)); }
  play.onclick = () => { touched = true; if (rv.playing) { rv.pause(); return; } rv.play(rv.head < rv.width - 1 ? rv.head : 0, Infinity, () => choose(done.length - 1)); };
  $('sh-storm').onclick = () => { touched = true; storm(); };
  $('sh-last').onclick = () => { touched = true; choose(done.length - 1, { center: true }); };

  /* ── the table: the same trades, for a screen reader or a careful eye ── */
  function table() {
    const box = $('sh-table').querySelector('.sh-tw'), tb = el('table'), cap = el('caption', '', `${done.length} trades, newest first, under calm's v${v} rule`);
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

  /* ── reading the tape ── */
  function say(text, retry = false) {
    state.replaceChildren(el('span', '', text));
    if (retry) { const b = el('button', 'chip', 'try again'); b.type = 'button'; b.onclick = () => { say('reading the tape…'); read(); }; state.append(b); }
    state.hidden = false; root.setAttribute('aria-busy', 'false');
  }
  function show(next) {
    const first = !trades, key = first ? null : done[sel]?.sig, lastWas = trades?.at(-1)?.sig;
    trades = next;
    run();
    state.hidden = true; root.setAttribute('aria-busy', 'false');
    for (const b of [range, play, $('sh-storm'), $('sh-last')]) b.disabled = false;
    if (sum.top < 0) $('sh-storm').disabled = true;
    if (!first) {
      const was = done.findIndex((x) => x.sig === lastWas), fresh = done.length - 1 - was;
      sel = Math.max(0, done.findIndex((x) => x.sig === key));
      rv.select(sel, { jump: true }); paint(sel);
      const nb = $('sh-new');
      if (was >= 0 && fresh > 0) { nb.hidden = false; nb.textContent = `${fresh} new trade${fresh > 1 ? 's' : ''}: watch`; nb.onclick = () => { nb.hidden = true; touched = true; rv.play(rv.xOf(was) - 60, Infinity, () => choose(done.length - 1)); }; }
      return;
    }
    if (!opened) {
      opened = true;
      if (follow()) return;
      choose(sum.trigger >= 0 ? sum.trigger : sum.top >= 0 ? sum.top : done.length - 1, { center: true, jump: true });
      // once, when it is first seen: the biggest storm on the tape goes by
      if (!reduced() && sum.top >= 0 && done[sum.top].fee > pumpPpm()) seen(() => { if (!touched) storm(); });
    }
  }
  function seen(fn) { const io = new IntersectionObserver((es) => { if (es.at(-1).isIntersecting) { io.disconnect(); setTimeout(fn, 350); } }, { threshold: 0.6 }); io.observe($('sh-river')); }
  // a link to one trade: its version, then the trade, in the middle of the view
  function follow() {
    const l = readLink(location.hash);
    if (!l) return false;
    touched = true;
    if (l.v && rules.some((r) => r.v === l.v)) { v = l.v; switcher(); run(); }
    const i = done.findIndex((x) => x.sig === l.sig);
    // the page above is still filling in as this opens: go there now, and once more when it has settled
    const go = () => root.scrollIntoView({ block: 'start', behavior: 'instant' });
    go();
    const stay = setTimeout(go, 1600);
    for (const ev of ['wheel', 'touchstart', 'keydown', 'pointerdown']) addEventListener(ev, () => clearTimeout(stay), { once: true, passive: true });
    if (i >= 0) { choose(i, { center: true, jump: true }); return true; }
    toast?.('that trade has left the tape: it holds the last 300.');
    choose(done.length - 1, { center: true, jump: true });
    return true;
  }
  addEventListener('hashchange', () => { if (done.length) follow(); });
  async function read() {
    if (waiting) return waiting;
    triedAt = Date.now();
    waiting = (async () => {
      try {
        const b = await readPump();
        const t = readTape(b.tape);
        if (!t) { if (!trades) say('the tape is not here yet. it comes with the next read, in about a minute.', true); return; }
        if (!t.length) { if (!trades) say('no trades on the tape yet.', true); return; }
        body = b; readAt = Date.now(); failed = false;
        if (trades && t.at(-1).sig === trades.at(-1).sig && t.length === trades.length) { footer(); return; }
        if (rv.playing) { later = t; return; }
        show(t);
      } catch {
        failed = true;
        if (trades) footer(); else say('the tape could not be read.', true);
      } finally { waiting = null; }
    })();
    return waiting;
  }
  let later = null, on = true;
  new IntersectionObserver((es) => { on = es.at(-1).isIntersecting; }).observe(root);
  timer = setInterval(() => {
    if (later && !rv.playing) { const t = later; later = null; show(t); }
    if (!on || document.hidden) return;
    if (Date.now() - triedAt > EVERY) read(); else if (done.length) footer();
  }, 10_000);

  switcher();
  read();
  // the pool's own rule, when it answers: a version newer than this build still gets its button
  live?.then((src) => {
    if (!src?.rule || !src.version) return;
    const was = rules.find((r) => r.live).v, next = rulesOf(src);
    if (JSON.stringify(next.map((r) => [r.v, r.hex, r.known])) === JSON.stringify(rules.map((r) => [r.v, r.hex, r.known]))) return;
    rules = next;
    if (v === was && !touched) v = rules.find((r) => r.live).v;
    switcher(); run(); if (sel >= 0) choose(sel);
  });
  return { destroy() { clearInterval(timer); rv.destroy(); } };
}
