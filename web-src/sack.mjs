// the bag (/bag), its shape and how it is drawn: a sack of glass, tied at the neck. From the string down, full, it is what
// the screen says; what the pool pays lies at the bottom, the fee on top of it, and above them is what the falling price
// takes. Each layer's area is its share of the bag: the level a share reaches is read off the shape's own area (level()).
//
// The page's canvas (bag-art.mjs) and the server's (raster.mjs, for a shared link's card) draw it with this one function, so
// it uses only what that one knows: straight lines, plain gradients, no clipping and no shadows.

/* ── the shape: half the width at each depth, from the string (0) to the bottom (1), in units of the depth ── */
const KNOTS = [[0, 0.118], [0.035, 0.14], [0.1, 0.225], [0.2, 0.335], [0.33, 0.425], [0.48, 0.482], [0.63, 0.5], [0.77, 0.49], [0.88, 0.455], [0.95, 0.4], [0.985, 0.33], [1, 0.25]];
// a curve through the knots that never overshoots them (Fritsch and Carlson's slopes)
const SLOPES = (() => {
  const d = KNOTS.slice(1).map(([t, w], i) => (w - KNOTS[i][1]) / (t - KNOTS[i][0]));
  return KNOTS.map((_, i) => (i === 0 ? d[0] : i === KNOTS.length - 1 ? d.at(-1) : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
})();
export function half(t) {
  if (t <= 0) return KNOTS[0][1];
  if (t >= 1) return KNOTS.at(-1)[1];
  let i = 0; while (t > KNOTS[i + 1][0]) i++;
  const [a, p] = KNOTS[i], [b, q] = KNOTS[i + 1], h = b - a, u = (t - a) / h, v = 1 - u;
  return p * v * v * (1 + 2 * u) + q * u * u * (3 - 2 * u) + h * u * v * (SLOPES[i] * v - SLOPES[i + 1] * u);
}
const N = 1200, FROM_TOP = (() => { const a = new Float64Array(N + 1); for (let i = 1; i <= N; i++) a[i] = a[i - 1] + (half((i - 1) / N) + 4 * half((i - 0.5) / N) + half(i / N)) / 6; const all = a[N]; return a.map((v) => v / all); })();
/** The share of the bag's area above a depth. */
export function above(t) { const x = Math.max(0, Math.min(1, t)) * N, i = Math.min(N - 1, Math.floor(x)); return FROM_TOP[i] + (FROM_TOP[i + 1] - FROM_TOP[i]) * (x - i); }
/** The depth down to which a share of the bag's area lies. */
export function level(share) {
  if (share <= 0) return 0;
  if (share >= 1) return 1;
  let lo = 0, hi = N; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (FROM_TOP[m] < share) lo = m; else hi = m; }
  return (lo + (share - FROM_TOP[lo]) / (FROM_TOP[hi] - FROM_TOP[lo])) / N;
}
/** Where the layers end: [below what the price takes, below the fee], as depths. shares: [paid, price, fee] of the screen's figure. */
export const levels = ([, price, fee]) => [level(price), level(price + fee)];

/** Where the words for what is paid stand, so that they are read as the blue's: in it, no higher than they need to be, and when there is
 *  too little of it for them, just above its surface. at: the bag's string (y) and depth (h); sea: the depth its water starts at;
 *  tall: the height of the words. Gives their top. */
export function wordsAt({ y, h }, sea, tall, gap = 8) {
  const top = y + sea * h + gap;
  return top + tall <= y + h * 0.95 ? Math.max(y + h * 0.56 - tall / 2, top) : y + sea * h - gap - tall;
}

export const RUFF = 0.215; // how far the cloth stands above the string, in units of the depth
export const INK = { price: '#ff7b7f', fee: '#ffd873', paid: '#8fc0e6' }; // the three layers, wherever they are named

/* ── drawing ── */
const poly = (ctx, p, style) => { if (p.length < 3) return; ctx.beginPath(); p.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fillStyle = style; ctx.fill(); };
const line = (ctx, p, width, style, closed = false) => { ctx.beginPath(); p.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); if (closed) ctx.closePath(); ctx.lineWidth = width; ctx.strokeStyle = style; ctx.stroke(); };
const fade = (ctx, y0, y1, stops) => { const g = ctx.createLinearGradient(0, y0, 0, y1); for (const [o, c] of stops) g.addColorStop(o, c); return g; };

/**
 * at: { cx, y, h }: the middle, the string, and the depth of the body, in px. shares: [paid, price, fee], which add up to 1 or less.
 * live: what only a moving picture has: clock (seconds), tilt (px the surface leans, at each side), still (no ripple),
 * coins: [{ x, y, r, a }] on their way in. empty: no numbers yet: the bag alone.
 */
export function drawSack(ctx, { cx, y: top, h }, shares, { clock = 0.6, tilt = 0, still = false, coins = [], empty = false, small = h < 150 } = {}) {
  const side = (t, s) => [cx + s * half(t) * h, top + t * h], depth = (y) => (y - top) / h, STEPS = small ? 34 : 64;
  const ease = (i) => (1 - Math.cos((Math.PI * i) / STEPS)) / 2; // closer together at the neck and the bottom, where it turns
  const body = []; for (let i = 0; i <= STEPS; i++) body.push(side(ease(i), 1)); for (let i = STEPS; i >= 0; i--) body.push(side(ease(i), -1));
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  // light round it, and the glass
  for (let w = small ? 14 : 30; w > 3; w -= small ? 4 : 6) line(ctx, body, w, 'rgba(120,176,220,.045)', true);
  poly(ctx, body, fade(ctx, top, top + h, [[0, 'rgba(20,44,64,.92)'], [1, 'rgba(6,20,32,.96)']]));

  const [d1, d2] = empty ? [1, 1] : levels(shares), ripple = still ? 0 : small ? 0.8 : 1.7;
  const lean = (u) => tilt * u + ripple * (Math.sin(u * 4.1 + clock * 1.7) + 0.45 * Math.sin(u * 9.3 - clock * 1.25)) * Math.min(1, (d2 * h) / 26);
  const surface = (t) => { const p = []; for (let i = 0; i <= 28; i++) { const u = i / 14 - 1, y = Math.max(top, Math.min(top + h, top + t * h + lean(u))); p.push([cx + u * half(depth(y)) * h, y]); } return p; };
  /** What lies between two depths, their surfaces rippling as one: a layer keeps its thickness. */
  const layer = (a, b) => {
    const up = a <= 0 ? [side(0, -1), side(0, 1)] : surface(a), low = b >= 1 ? [side(1, -1), side(1, 1)] : surface(b), p = [...up];
    const wall = (from, to, s) => { for (let i = 1; i < STEPS; i++) { const t = depth(from) + ((depth(to) - depth(from)) * (to >= top + h - 0.01 ? Math.sin((Math.PI * i) / STEPS / 2) : from >= top + h - 0.01 ? 1 - Math.cos((Math.PI * i) / STEPS / 2) : i / STEPS)); p.push(side(t, s)); } };
    wall(up.at(-1)[1], low.at(-1)[1], 1); p.push(...[...low].reverse()); wall(low[0][1], up[0][1], -1);
    return p;
  };
  if (!empty) {
    const y1 = top + d1 * h, y2 = top + d2 * h;
    if (shares[1] > 0) {
      poly(ctx, layer(0, d1), fade(ctx, top, y1 + 1, [[0, 'rgba(229,72,77,.3)'], [1, 'rgba(229,72,77,.62)']]));
      // the price on its way down
      if (y1 - top > (small ? 40 : 70)) for (let i = 0; i < (small ? 3 : 7); i++) {
        const q = (i * 0.381 + clock * 0.055) % 1, y = top + (y1 - top) * (0.1 + 0.84 * q), u = ((i * 0.618 + 0.21) % 1) * 1.36 - 0.68, x = cx + u * half(depth(y)) * h, r = small ? 3.4 : 6.5, a = 0.62 * Math.sin(Math.PI * q);
        line(ctx, [[x - r, y - r * 0.55], [x, y + r * 0.45], [x + r, y - r * 0.55]], small ? 1.3 : 2, `rgba(255,176,178,${a.toFixed(3)})`);
      }
    }
    if (shares[2] > 0) poly(ctx, layer(d1, d2), fade(ctx, y1 - 2, y2 + 2, [[0, '#ffe9a8'], [0.35, INK.fee], [1, '#eeb040']]));
    if (shares[0] > 0) {
      poly(ctx, layer(d2, 1), fade(ctx, y2, top + h, [[0, '#a5d2f1'], [0.14, '#74b0de'], [0.62, '#3f7fb2'], [1, '#235880']]));
      if (!small && !still) for (let i = 0; i < 12; i++) { // bubbles
        const q = (i * 0.37 + clock * (0.045 + (i % 3) * 0.018)) % 1, y = top + h - q * (top + h - y2) - 4, u = ((i * 0.618 + 0.09) % 1) * 1.6 - 0.8, w = half(depth(y)) * h;
        if (y > y2 + 6) { ctx.beginPath(); ctx.arc(cx + u * w, y, 1.3 + (i % 3) * 0.9, 0, 7); ctx.fillStyle = `rgba(235,247,255,${(0.4 * Math.sin(q * Math.PI)).toFixed(3)})`; ctx.fill(); }
      }
      if (d2 > 0 && d2 < 1) line(ctx, surface(d2).map(([x, y]) => [x, y + (small ? 0.8 : 1.2)]), small ? 1.4 : 2.2, 'rgba(242,250,255,.95)');
    }
  }
  for (const c of coins) coin(ctx, c);
  // light on the glass: a gloss down the left, its answer on the right
  const gloss = (s, a, b, wide, alpha) => { const p = [], q = []; for (let i = 0; i <= 18; i++) { const t = a + ((b - a) * i) / 18, k = Math.sin((Math.PI * i) / 18), w = half(t) * h; p.push([cx + s * w * 0.9, top + t * h]); q.unshift([cx + s * (w * 0.9 - wide * h * k), top + t * h]); } poly(ctx, [...p, ...q], `rgba(255,255,255,${alpha})`); };
  gloss(-1, 0.3, 0.86, 0.05, 0.2); gloss(1, 0.44, 0.74, 0.02, 0.13);
  // folds, from the string down
  for (const u of [-0.62, -0.22, 0.24, 0.66]) { const p = []; for (let i = 0; i <= 10; i++) { const t = (0.27 - 0.1 * Math.abs(u)) * (i / 10); p.push([cx + u * half(t) * h, top + t * h]); } line(ctx, p, small ? 1 : 1.8, 'rgba(243,240,232,.26)'); }
  line(ctx, body, small ? 1.8 : 3, fade(ctx, top, top + h, [[0, '#f3e9d6'], [0.4, 'rgba(214,226,236,.85)'], [1, 'rgba(150,190,220,.8)']]), true);
  neck(ctx, cx, top, h, small);
}
/** A coin on its way into the bag. */
function coin(ctx, { x, y, r, a = 1 }) {
  ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fillStyle = `rgba(243,240,232,${a.toFixed(3)})`; ctx.fill();
  ctx.lineWidth = Math.max(1, r * 0.22); ctx.strokeStyle = `rgba(74,120,158,${a.toFixed(3)})`; ctx.beginPath(); ctx.arc(x, y, r * 0.6, 0, 7); ctx.stroke();
}
/** The cloth above the string, and the string. */
function neck(ctx, cx, top, h, small) {
  const w0 = half(0) * h, up = RUFF * h, lobes = 5, wide = (k) => w0 * (1 + 1.02 * k ** 1.5), rim = [], left = [], right = [];
  for (let i = 0; i <= 10; i++) { const k = i / 10; right.push([cx + wide(k), top - up * 0.86 * k]); left.unshift([cx - wide(k), top - up * 0.86 * k]); }
  for (let i = 0; i <= 50; i++) { const u = i / 25 - 1; rim.push([cx - u * wide(1), top - up * (0.86 + 0.1 * Math.abs(Math.cos(((u + 1) * Math.PI * lobes) / 2 + Math.PI / 2)) + 0.05 * (1 - u * u))]); }
  poly(ctx, [...right, ...rim, ...left], fade(ctx, top - up, top, [[0, '#fbf3e2'], [0.55, '#e3d3b6'], [1, '#a98f6d']]));
  for (const u of [-0.6, -0.2, 0.2, 0.6]) line(ctx, [0, 0.3, 0.6, 0.86].map((k) => [cx + u * wide(k), top - up * k]), small ? 1 : 1.8, 'rgba(120,96,66,.5)');
  // the string: twice round, and a bow
  top -= h * 0.022;
  const t = Math.max(3, h * 0.026), r = w0 * 1.12, cord = '#d9734f', dark = '#a8492f';
  for (const [dy, c] of [[t * 0.55, dark], [-t * 0.45, cord]]) line(ctx, [[cx - r, top + dy], [cx - r * 0.4, top + dy + t * 0.28], [cx + r * 0.4, top + dy + t * 0.28], [cx + r, top + dy]], t, c);
  const loop = (s) => { const p = []; for (let i = 0; i <= 22; i++) { const v = (i / 22) * Math.PI * 2, a = h * 0.088, b = h * 0.036, x = a * (1 - Math.cos(v)), y = b * Math.sin(v) * (0.6 + 0.4 * (1 - Math.cos(v)) / 2); p.push([cx + s * (w0 * 0.12 + x * 0.94 + y * 0.12), top - x * 0.34 + y]); } line(ctx, p, t * 0.62, cord); };
  loop(1); loop(-1);
  for (const s of [-1, 1]) line(ctx, Array.from({ length: 9 }, (_, i) => { const k = i / 8; return [cx + s * (h * 0.01 + h * 0.15 * k), top + h * (0.02 * k + 0.045 * Math.sin(k * 2.6))]; }), t * 0.62, cord);
  ctx.beginPath(); ctx.arc(cx, top + t * 0.1, t * 0.78, 0, 7); ctx.fillStyle = dark; ctx.fill();
}
