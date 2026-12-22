// a shared sandwich check's preview (replay-card.mjs draws it on the server, on raster.mjs's canvas): 1200 x 630, the coin,
// the most a bot could take from 1 SOL at a 10% limit, and the sandwich to scale. The numbers and the words are /sandwich's
// (sandwich-words.mjs askOf), the layers are as thick as its drawing makes them (sandwich-art.mjs thick, CRUST), and what
// every card has is coin-card.mjs's. That canvas knows no clipping, dashes or curves, so each shape is worked out here.
import { pen, masthead, coinLine, fit, C, X0, X1 } from './coin-card.mjs';
import { layersOf } from './sandwich-words.mjs';
import { heightOf, thick, CRUST } from './sandwich-art.mjs';

export const SIZE = { width: 1200, height: 630 };
const FOOT = 584; // X lays the page's title over the bottom left (420 x 90): only the site's address is there
const LEFT = 600; // the words end here
const BUN = { x: 664, w: 226, over: 7, top: 112, bottom: 530, gap: 6 }, SAY = 936; // the sandwich, and where the words beside it start

/* ── shapes, as points ── */
const TURN = 14; // points to a corner
/** A box whose corners are quarters of an ellipse: tl and bl as [across, down], the same on both sides. */
function slab(x, y, w, h, tl, bl) {
  const p = [], corner = (cx, cy, [a, d], from) => { for (let i = 0; i <= TURN; i++) { const t = from + (i / TURN) * (Math.PI / 2); p.push([cx + a * Math.cos(t), cy + d * Math.sin(t)]); } };
  corner(x + w - tl[0], y + tl[1], tl, -Math.PI / 2); corner(x + w - bl[0], y + h - bl[1], bl, 0);
  corner(x + bl[0], y + h - bl[1], bl, Math.PI / 2); corner(x + tl[0], y + tl[1], tl, Math.PI);
  return p;
}
/** What of a shape is at line at or past it: down 1, above it: down -1. */
const part = (p, at, down) => p.flatMap(([x, y], i) => {
  const [a, b] = p[(i + 1) % p.length], here = (y - at) * down >= 0, next = (b - at) * down >= 0;
  return [...(here ? [[x, y]] : []), ...(here !== next ? [[x + ((a - x) * (at - y)) / (b - y), at]] : [])];
});
const trace = (ctx, p, closed = true) => { ctx.beginPath(); p.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); if (closed) ctx.closePath(); };
const paint = (ctx, p, style) => { if (p.length < 3) return; trace(ctx, p); ctx.fillStyle = style; ctx.fill(); };
/** A shape's edge in dashes. */
function dashed(ctx, p, on, off, width, colour) {
  let left = on, draw = true;
  ctx.beginPath(); ctx.moveTo(...p[0]);
  for (let i = 0; i < p.length; i++) {
    let [x, y] = p[i];
    const [a, b] = p[(i + 1) % p.length];
    for (let rest = Math.hypot(a - x, b - y); rest > 1e-6;) {
      const step = Math.min(rest, left), k = step / rest;
      x += (a - x) * k; y += (b - y) * k; rest -= step; left -= step;
      if (draw) ctx.lineTo(x, y); else if (left <= 0) ctx.moveTo(x, y);
      if (left <= 0) { draw = !draw; left = draw ? on : off; }
    }
  }
  ctx.lineCap = 'butt'; ctx.lineJoin = 'round'; ctx.lineWidth = width; ctx.strokeStyle = colour; ctx.stroke();
}
/** Light round a shape: wide faint edges, one over the other. */
function glow(ctx, p, rgb, most = 26) {
  ctx.lineJoin = 'round';
  for (let w = most; w > 2; w -= 4) { trace(ctx, p); ctx.lineWidth = w; ctx.strokeStyle = `rgba(${rgb},.05)`; ctx.stroke(); }
}
const down = (ctx, y, h, stops) => { const g = ctx.createLinearGradient(0, y, 0, y + h); for (const [o, c] of stops) g.addColorStop(o, c); return g; };

/* ── the layers, as sandwich-art.mjs has them ── */
const domeOf = (w, h) => [w * 0.36, Math.min(h, w * 0.3)], heel = (h) => [7, Math.min(7, h / 3)];
function lid(ctx, x, y, w, h) {
  const [ax, dome] = domeOf(w, h), low = heel(h), p = slab(x, y, w, h, [ax, Math.min(dome, h - low[1])], low);
  glow(ctx, p, '229,72,77'); paint(ctx, p, down(ctx, y, h, CRUST.lid));
  if (h > 16) {
    const c = Math.min(9, h * 0.16), g = ctx.createRadialGradient(x + w * 0.32, y, 0, x + w * 0.32, y, w * 0.6);
    paint(ctx, part(p, y + h - c, 1), 'rgba(255,236,214,.6)');
    g.addColorStop(0, 'rgba(255,255,255,.42)'); g.addColorStop(1, 'rgba(255,255,255,0)'); paint(ctx, p, g);
  }
  if (h > 44) for (const [a, b, r] of CRUST.seeds) {
    const cx = x + w * a, cy = y + dome * (0.12 + b * 1.15);
    paint(ctx, Array.from({ length: 20 }, (_, i) => { const t = (i / 20) * Math.PI * 2, u = w * 0.021 * Math.cos(t), v = w * 0.0115 * Math.sin(t); return [cx + u * Math.cos(r) - v * Math.sin(r), cy + u * Math.sin(r) + v * Math.cos(r)]; }), 'rgba(255,248,232,.95)');
  }
}
function foot(ctx, x, y, w, h, kept) {
  const top = heel(h), low = [w * 0.13, Math.min(h * 0.7, w * 0.13, h - top[1])], p = slab(x, y, w, h, top, low);
  glow(ctx, p, '229,72,77'); paint(ctx, p, down(ctx, y, h, CRUST.foot));
  if (h > 16) paint(ctx, part(p, y + Math.min(9, h * 0.16), -1), 'rgba(255,236,214,.6)');
  // what it keeps: the part of the sale that was not in the buy
  paint(ctx, part(p, y + h - Math.min(h, Math.max(3, kept)), 1), CRUST.gold);
}
function filling(ctx, x, y, w, h, lost) {
  const wave = (px) => y + Math.min(2.4, h * 0.12) * (Math.sin(px * 0.045) + 0.5 * Math.sin(px * 0.093)), gone = w * lost, edge = x + w - gone, r = Math.min(4, h / 3);
  if (gone > 0.5) { const box = slab(x, y, w, h, [r, r], [r, r]); paint(ctx, box, 'rgba(255,123,127,.12)'); dashed(ctx, box, 5, 5, 1.6, 'rgba(255,150,152,.85)'); } // what was quoted and never came
  const deep = Math.min(8, gone * 0.7, h * 0.3), n = Math.max(1, Math.round(h / 24)), tooth = h / n, p = [];
  for (let px = x; px < edge; px += 3) p.push([px, wave(px)]);
  p.push([edge + deep / 2, wave(edge)]);
  for (let i = 0; i < n; i++) for (let k = 1; k <= 10; k++) { // teeth: as much in front of the true edge as behind it
    const t = k / 10, u = 1 - t, a = y + i * tooth, side = 3 * u * t, mid = deep > 0.6 ? side * (edge - deep * 1.1) + (1 - side) * (edge + deep / 2) : edge;
    p.push([mid, u ** 3 * a + 3 * u * u * t * (a + tooth * 0.12) + 3 * u * t * t * (a + tooth * 0.88) + t ** 3 * (a + tooth)]);
  }
  p.push([x + r, y + h], [x + r * 0.3, y + h - r * 0.3], [x, y + h - r]);
  glow(ctx, p, '110,170,220'); paint(ctx, p, down(ctx, y, h, CRUST.water));
  ctx.lineJoin = 'round'; ctx.lineCap = 'butt'; trace(ctx, p.filter(([px], i) => px <= edge && i * 3 <= edge - x).map(([px, py]) => [px, py + 1]), false); ctx.lineWidth = 2.4; ctx.strokeStyle = 'rgba(240,250,255,.95)'; ctx.stroke();
}

/** s over at most `most` lines of w px, the last one cut to fit. No word is left alone on it. */
function lines(s, w, measure, most = 3) {
  if (measure(s) <= w || most < 2) return [fit(s, w, measure)];
  const all = s.split(' '), cut = (n) => [all.slice(0, n).join(' '), all.slice(n).join(' ')];
  let n = all.length - 1;
  while (n > 1 && measure(cut(n)[0]) > w) n--;
  while (n > 2 && measure(cut(n)[1]) < w * 0.25) n--;
  const [a, b] = cut(n);
  return [fit(a, w, measure), ...lines(b, w, measure, most - 1)];
}

/** a, s: sandwich-words.mjs askOf(). date: when the pool last traded, in words. mint: the coin's address, on every card. */
export function drawSandwichCard(ctx, { a, s, date, mint }) {
  const { width: W, height: H } = SIZE, { font, text } = pen(ctx), hit = s.kind === 'hit', plain = (t) => t.replaceAll('\u00a0', ' ');
  const cx = BUN.x + BUN.w / 2, sky = ctx.createLinearGradient(0, 0, 0, H), warm = ctx.createRadialGradient(cx + 60, 320, 0, cx + 60, 320, 620), cool = ctx.createRadialGradient(150, -60, 0, 150, -60, 700);
  sky.addColorStop(0, '#0a1c2a'); sky.addColorStop(1, '#050d14'); ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  cool.addColorStop(0, 'rgba(38,92,130,.6)'); cool.addColorStop(1, 'rgba(38,92,130,0)'); ctx.fillStyle = cool; ctx.fillRect(0, 0, W, H);
  warm.addColorStop(0, hit ? 'rgba(170,58,52,.4)' : 'rgba(52,112,154,.42)'); warm.addColorStop(1, hit ? 'rgba(170,58,52,0)' : 'rgba(52,112,154,0)'); ctx.fillStyle = warm; ctx.fillRect(0, 0, W, H);

  masthead(ctx, text, 'sandwich check');
  coinLine(ctx, { font, text }, s, mint, 138, LEFT);

  // the answer, and the buy it is for
  let size = 124;
  while (size > 40 && (font(size, 660, -size * 0.055), ctx.measureText(s.big).width > LEFT - X0)) size -= 2;
  text(s.big, X0 - 4, 262, size, hit ? '#ff9c86' : C.calm, 660, { spacing: -size * 0.055 });
  const ask = `a ${s.buy} buy at a ${s.limit} limit`;
  (hit ? ['is the most a bot could take', `from ${ask}.`] : [ask, 'is not worth attacking.']).forEach((t, i) => text(t, X0, 324 + i * 44, 35, C.text, 600, { spacing: -1, max: LEFT - X0 }));
  font(23, 450); lines(plain(s.less), LEFT - X0, (t) => ctx.measureText(t).width).forEach((t, i) => text(t, X0, 422 + i * 32, 23, C.mute, 450));

  // the sandwich, every layer as thick as its SOL
  const m = layersOf(a.m, a.m.buy, a.m.bite), all = heightOf(m), { x, w, over } = BUN, room = BUN.bottom - BUN.top - BUN.gap * 2, mid = [];
  if (hit) {
    const h = [m.front, m.buy, m.out].map((v) => thick(v, all, room));
    let y = BUN.top + (room - h[0] - h[1] - h[2]) / 2;
    mid.push(y + h[0] / 2); lid(ctx, x, y, w, h[0]); y += h[0] + BUN.gap;
    mid.push(y + h[1] / 2); filling(ctx, x - over, y, w + over * 2, h[1], m.lost); y += h[1] + BUN.gap;
    mid.push(y + h[2] / 2); foot(ctx, x, y, w, h[2], ((m.out - m.front) * room) / all);
  } else { // no bread: where it would have been
    const h2 = thick(m.buy, all, room), h = 78, gap = 14, y = (BUN.top + BUN.bottom) / 2 - h2 / 2, faint = 'rgba(232,236,238,.4)';
    dashed(ctx, slab(x, y - gap - h, w, h, [w * 0.36, w * 0.3], [7, 7]), 7, 8, 2, faint); filling(ctx, x - over, y, w + over * 2, h2, 0);
    dashed(ctx, slab(x, y + h2 + gap, w, h, [7, 7], [w * 0.13, w * 0.13]), 7, 8, 2, faint);
    mid.push(y - gap - h / 2, y + h2 / 2, y + h2 + gap + h / 2);
  }
  // the words beside it: level with their layers, or as near as the ones before them allow
  const say = s.three.map((t) => t.filter(Boolean).map(plain)), tall = say.map((t) => 26 + (t.length - 1) * 27), at = [];
  mid.forEach((v, i) => { at[i] = Math.max(i ? at[i - 1] + tall[i - 1] + 18 : BUN.top - 6, v - tall[i] / 2); });
  for (let i = 2, to = BUN.bottom + 6; i >= 0; i--) { at[i] = Math.min(at[i], to - tall[i]); to = at[i] - 18; }
  say.forEach((t, i) => {
    const y = at[i] + 21, you = i === 1, a0 = x + w + (you ? over : 0) + 9, b = SAY - 10, ly = at[i] + 13;
    ctx.beginPath(); for (let k = 0; k <= 16; k++) { const u = k / 16, e = u * u * (3 - 2 * u); if (k) ctx.lineTo(a0 + (b - a0) * u, mid[i] + (ly - mid[i]) * e); else ctx.moveTo(a0, mid[i]); }
    ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(232,236,238,.36)'; ctx.stroke();
    text(t[0], SAY, y, 23, hit || you ? C.text : C.mute, 600, { spacing: -0.5, max: X1 - SAY });
    t.slice(1).forEach((l, k) => text(l, SAY, y + 27 + k * 27, 21, k ? CRUST.gold : C.mute, k ? 600 : 450, { max: X1 - SAY }));
  });

  text('calmpool.fun/sandwich', X0, FOOT, 24, C.text, 620);
  text(`the most, not a forecast · pumpswap charges ${s.fee} · ${date}`, X1, FOOT, 20, '#b9c4cc', 450, { align: 'right', max: 690 });
}
