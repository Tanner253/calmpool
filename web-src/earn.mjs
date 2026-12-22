// #liquidity's two instruments.
// The calculator: "if you add [slider] sol" → your share of the pool and your cut of the last 24h of
// fees, from the pool's own reserves and stats (the deposit quote's math: your sol over the sol side).
// The impermanent-loss chart in "what can go wrong": your slice against holding the same coins as
// $calm's price moves, fees aside. For a 50/50 constant-product pool, if the price becomes r times
// what it was, a slice is worth √r of what went in and the same coins held are worth (1 + r) / 2:
// $calm −50% → slice −29%, holding −25%; $calm 2× → slice +41%, holding +50%.
import { $, num, svgEl, tinySol } from './ui.mjs';
import { tradesState } from './health.mjs';

const LO = 0.05, SPAN = 2000; // the slider runs 0.05 → 100 sol on a log scale
const nice = (v) => { const p = 10 ** (Math.floor(Math.log10(v)) - 1); return Math.round(v / p) * p; };
const pctTxt = (f) => { const v = f * 100; return v >= 10 ? `${v.toFixed(1)}%` : v >= 1 ? `${v.toFixed(2)}%` : v >= 0.001 ? `${v.toFixed(3)}%` : 'under 0.001%'; };
const signed = (f) => `${f >= 0 ? '+' : '−'}${Math.abs(Math.round(f * 100))}%`;

export function earn({ src, demo = false, decA = 6, onChange = () => {} }) {
  const inp = $('c-in');
  if (!inp) return { share: () => 0, amount: () => 0, refresh() {} };
  // a replay's pool holds another coin: the amounts name it
  const TK = demo && src.replay ? src.replay.coin.symbol.toLowerCase() : 'calm';
  const amount = () => nice(LO * SPAN ** (Number(inp.value) / 1000));
  let share = 0, touched = demo;

  function paint() {
    const x = amount(), p = src.pool, st = src.stats(), least = st.complete === false ? 'at least ' : '';
    $('c-amt').textContent = `${num(x, 2)} sol`;
    inp.setAttribute('aria-valuetext', `${num(x, 2)} sol`);
    const rb = p ? Number(p.rb) / 1e9 : 0, ra = p ? Number(p.ra) / 10 ** decA : 0;
    // live, the slider starts at about a tenth of the pool's sol side (a young pool is small), until it is moved
    if (!touched && rb > 0) { touched = true; const d = Math.min(10, Math.max(LO, rb / 10)); inp.value = String(Math.round((Math.log(d / LO) / Math.log(SPAN)) * 1000)); return paint(); }
    if (!(rb > 0)) { share = 0; for (const id of ['c-share', 'c-cut', 'c-pair']) $(id).textContent = '·'; il(); return; }
    share = x / (rb + x);
    const cut = st.fees * share;
    $('c-share').textContent = pctTxt(share);
    $('c-cut').textContent = tradesState(src) !== 'ok' ? '·' : `${least}${tinySol(cut, (x) => `${num(x, x >= 1 ? 2 : 4)} sol`)}`;
    $('c-pair').textContent = `${num(x, 2)} sol + ${num((x * ra) / rb, 0)} $${TK}`;
    il();
  }

  // ── what can go wrong: your slice against holding, as $calm moves ──
  const ilIn = $('il-in'), box = $('il-chart');
  // both axes log: the price as a multiple (−90% … 5×), the value as a multiple of what went in, so your
  // slice is a straight line (½ log r) and holding bends above it; the shaded gap is what the pool costs you
  const W = 520, H = 210, L = 8, R = 8, T = 16, B = 26, S0 = -100, S1 = 70, Y0 = -0.56, Y1 = 0.54;
  const X = (s) => L + ((s - S0) / (S1 - S0)) * (W - L - R), Y = (v) => T + (1 - (Math.log10(1 + v) - Y0) / (Y1 - Y0)) * (H - T - B);
  const rOf = (s) => 10 ** (s / 100);
  const pool = (s) => Math.sqrt(rOf(s)) - 1, hold = (s) => (1 + rOf(s)) / 2 - 1;
  let dot = null;
  if (box) {
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'il-svg', role: 'img' });
    const pts = (f) => { const a = []; for (let s = S0; s <= S1; s += 2) a.push([X(s), Y(f(s))]); return a; };
    const path = (a) => a.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
    const ph = pts(hold), pp = pts(pool);
    svg.append(
      svgEl('path', { d: `${path(ph)} ${pp.slice().reverse().map(([x, y]) => `L${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')} Z`, class: 'il-gap' }),
      svgEl('line', { x1: L, x2: W - R, y1: Y(0), y2: Y(0), class: 'il-zero' }),
      svgEl('path', { d: path(ph), class: 'il-hold' }),
      svgEl('path', { d: path(pp), class: 'il-pool' }),
    );
    const zl = svgEl('text', { x: L + 2, y: Y(0) - 6, class: 'il-ax' }); zl.textContent = 'what you put in'; svg.append(zl);
    for (const [s, t, a] of [[-100, '−90%', 'start'], [-30.1, '−50%', 'middle'], [0, 'no change', 'middle'], [30.1, '2×', 'middle'], [70, '5×', 'end']]) {
      const tx = svgEl('text', { x: X(s), y: H - 8, class: 'il-ax', 'text-anchor': a }); tx.textContent = t; svg.append(tx);
    }
    const lh = svgEl('text', { x: W - R - 4, y: Y(hold(S1)) - 8, class: 'il-lab il-lab-h', 'text-anchor': 'end' }); lh.textContent = 'holding';
    const lp = svgEl('text', { x: W - R - 4, y: Y(pool(S1)) + 17, class: 'il-lab il-lab-p', 'text-anchor': 'end' }); lp.textContent = 'your slice';
    for (const [v, t, end] of [[1, '2× what you put in', false], [-0.5, 'half what you put in', true]]) { const g = svgEl('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: 'il-grid' }); const tx = svgEl('text', { x: end ? W - R - 2 : L + 2, y: Y(v) - 5, class: 'il-ax', 'text-anchor': end ? 'end' : 'start' }); tx.textContent = t; svg.insertBefore(g, svg.firstChild); svg.append(tx); }
    const v = svgEl('line', { y1: T - 4, y2: H - B, class: 'il-v' });
    const dh = svgEl('circle', { r: 4.5, class: 'il-dh' }), dp = svgEl('circle', { r: 5.5, class: 'il-dp' });
    svg.append(lh, lp, v, dh, dp);
    box.replaceChildren(svg);
    dot = { svg, v, dh, dp };
  }
  function il() {
    if (!ilIn || !dot) return;
    const s = Number(ilIn.value), r = rOf(s), a = pool(s), h = hold(s);
    const move = r < 0.995 ? `falls ${Math.round((1 - r) * 100)}%` : r > 1.005 ? (r >= 1.95 ? `goes ${r.toFixed(1).replace(/\.0$/, '')}×` : `rises ${Math.round((r - 1) * 100)}%`) : `doesn't move`;
    $('il-v').textContent = move;
    ilIn.setAttribute('aria-valuetext', `$calm ${move}`);
    $('il-lp').textContent = signed(a); $('il-hold').textContent = signed(h);
    dot.v.setAttribute('x1', X(s)); dot.v.setAttribute('x2', X(s));
    dot.dh.setAttribute('cx', X(s)); dot.dh.setAttribute('cy', Y(h));
    dot.dp.setAttribute('cx', X(s)); dot.dp.setAttribute('cy', Y(a));
    dot.svg.setAttribute('aria-label', `if $calm ${move}, your slice is ${signed(a)} and holding the same coins is ${signed(h)}, fees aside`);
    // in sol, on the calculator's amount: what went in is the sol plus the matching $calm, 2 × the sol
    const V = 2 * amount(), d = V >= 10 ? 1 : V >= 1 ? 2 : 3;
    $('il-sol').textContent = `on ${num(amount(), 2)} sol + matching $${TK} (${V.toFixed(d)} sol): your slice ≈ ${(V * (1 + a)).toFixed(d)} sol, holding ≈ ${(V * (1 + h)).toFixed(d)} sol, fees aside.`;
  }

  inp.addEventListener('input', () => { touched = true; paint(); onChange(); });
  ilIn?.addEventListener('input', il);
  paint();
  return { share: () => share, amount, refresh: paint };
}
