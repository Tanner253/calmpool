// /trade's shadow fee panel (#shadow): the player (shadow-player.mjs: the river, the trade in hand, a table of
// every trade), the version switch, the three numbers, and a link to any one trade. All of it reads one public
// response, /api/gt/pump's tape; nothing here touches a wallet.
import { $, el, reduced } from './ui.mjs';
import { readTape, rulesOf, replay, summarize, warmupSlots, linkOf, readLink, MIN_TRADES, oldTape, spanText as since } from './shadow.mjs';
import { feeText, aSol } from './shadow-river.mjs';
import { tapePlayer, sideText } from './shadow-player.mjs';

export const EVERY = 60_000; // the tape is read again once a minute while the panel is on screen
export async function readPump() {
  const r = await fetch('/api/gt/pump?tape=1', { signal: AbortSignal.timeout?.(20_000) });
  if (!r.ok) throw new Error(`pump ${r.status}`);
  return r.json();
}

export function shadowPanel(root, { live, toast } = {}) {
  const state = $('sh-state'), foot = $('sh-foot');
  let rules = rulesOf(), v = rules.find((r) => r.live).v, trades = null, done = [], sum = null, body = null, readAt = 0, triedAt = 0, warm = 0;
  let opened = false, waiting = null, failed = false, timer = 0;
  const rule = () => rules.find((r) => r.v === v);
  const pumpPpm = () => (sum?.pumpBps ?? trades?.at(-1)?.bps ?? 125) * 100;

  const pl = tapePlayer({ copy, caption: (n) => `${n} trades, newest first, under calm's v${v} rule` }), rv = pl.rv, choose = pl.choose;

  /* ── the versions ── */
  function switcher() {
    $('sh-ver').replaceChildren(...rules.map((r) => {
      const b = el('button', '', `v${r.v}`);
      b.type = 'button'; b.setAttribute('aria-pressed', String(r.v === v));
      if (r.known) { b.append(el('i', 'sh-live', 'live')); b.title = 'the rule the pool runs now'; }
      b.onclick = () => { if (r.v === v) return; v = r.v; pl.touched = true; switcher(); $('sh-ver').children[rules.findIndex((x) => x.v === v)].focus(); run(); if (pl.sel >= 0) { choose(pl.sel); } };
      return b;
    }));
  }

  /* ── the numbers ── */
  function run() {
    if (!trades) return;
    warm = warmupSlots(rules);
    done = replay(trades, rule().rule, { warm });
    sum = summarize(done, rule().rule);
    pl.set(done, rule().rule, sum, pumpPpm());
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
      const go = el('button', 'sh-link', by ? `${aSol(by.sol)} ${sideText(by)} set it off` : 'see the trade');
      go.type = 'button'; go.onclick = () => { pl.touched = true; choose(sum.trigger >= 0 ? sum.trigger : sum.top, { center: true }); };
      ts.replaceChildren(go);
    }
    $('sh-river').setAttribute('aria-label', dash ? `${trades.length} trades on the tape, too few to sum up` : `${trades.length} pumpswap trades over ${since(trades.at(-1).t - trades[0].t)}. under calm's v${r.v} rule the fee ran from ${feeText(Math.min(...done.map((x) => x.fee)))} to ${feeText(top.fee)}, against pumpswap's ${pumpTxt}. use the slider below to step through the trades.`);
    footer();
  }
  function footer() {
    if (!body) return;
    const age = Date.now() / 1000 - trades.at(-1).t, stale = oldTape(body, (Date.now() - readAt) / 1000, failed);
    foot.classList.toggle('stale', Boolean(stale));
    foot.textContent = `${stale}${trades.length} trades over ${since(trades.at(-1).t - trades[0].t)}, the first ${done.filter((x) => x.warm).length} only warming up. latest trade ${since(age)} ago.`;
  }

  async function copy(e, t) {
    const b = e.currentTarget, url = `${location.origin}/trade${linkOf(t.sig, v)}`;
    history.replaceState(null, '', linkOf(t.sig, v));
    try { await navigator.clipboard.writeText(url); b.textContent = 'copied ✓'; } catch { b.textContent = 'copy the address bar'; }
    setTimeout(() => { b.textContent = 'copy link'; }, 1800);
  }

  /* ── reading the tape ── */
  function say(text, retry = false) {
    state.replaceChildren(el('span', '', text));
    if (retry) { const b = el('button', 'chip', 'try again'); b.type = 'button'; b.onclick = () => { say('reading the tape…'); read(); }; state.append(b); }
    state.hidden = false; root.setAttribute('aria-busy', 'false');
  }
  function show(next) {
    const first = !trades, key = first ? null : done[pl.sel]?.sig, lastWas = trades?.at(-1)?.sig;
    trades = next;
    run();
    state.hidden = true; root.setAttribute('aria-busy', 'false');
    pl.ready();
    if (!first) {
      const was = done.findIndex((x) => x.sig === lastWas), fresh = done.length - 1 - was;
      pl.sel = Math.max(0, done.findIndex((x) => x.sig === key));
      pl.show(pl.sel);
      const nb = $('sh-new');
      if (was >= 0 && fresh > 0) { nb.hidden = false; nb.textContent = `${fresh} new trade${fresh > 1 ? 's' : ''}: watch`; nb.onclick = () => { nb.hidden = true; pl.touched = true; rv.play(rv.xOf(was) - 60, Infinity, () => choose(done.length - 1)); }; }
      return;
    }
    if (!opened) {
      opened = true;
      if (follow()) return;
      choose(sum.trigger >= 0 ? sum.trigger : sum.top >= 0 ? sum.top : done.length - 1, { center: true, jump: true });
      // once, when it is first seen: the biggest storm on the tape goes by
      if (!reduced() && sum.top >= 0 && done[sum.top].fee > pumpPpm()) pl.seen(() => { if (!pl.touched) pl.storm(); });
    }
  }
  // a link to one trade: its version, then the trade, in the middle of the view
  function follow() {
    const l = readLink(location.hash);
    if (!l) return false;
    pl.touched = true;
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
    if (v === was && !pl.touched) v = rules.find((r) => r.live).v;
    switcher(); run(); if (pl.sel >= 0) choose(pl.sel);
  });
  return { destroy() { clearInterval(timer); rv.destroy(); } };
}
