// the sandwich (/sandwich), drawn from one attack's numbers: the bot's buy on top, the visitor's buy as the filling, the
// bot's sale below. Every layer is as thick as its SOL on one scale, and the bite out of the filling is the share
// of its coins the attack costs. It glides from one set of numbers to the next; a reader who asked for less motion sees
// only the last. One canvas, no text on it: the page's own words stand beside the layers (place()).
import { reduced } from './ui.mjs';

const GAP = 5, EMPTY = 0.4; // with no attack the filling is this much of the height, between two outlines
/** The SOL the whole height stands for: what two drawings must share to be on one scale. */
export const heightOf = ({ front, buy, out, none }) => (none ? buy / EMPTY : front + buy + out);
/** How thick a layer of v SOL is in a drawing room px high that stands for all of them. */
export const thick = (v, all, room) => Math.max(1.5, (v * room) / all);
/** What the layers are made of: also on a shared link's card (sandwich-card.mjs). Seeds: across, down the dome, turned. */
export const CRUST = {
  lid: [[0, '#ffd3a8'], [0.45, '#f39a72'], [1, '#d9584f']], foot: [[0, '#ef7f66'], [1, '#b93c45']], water: [[0, '#b9dcf5'], [0.2, '#7db2dc'], [1, '#3f78a8']], gold: '#ffd873',
  seeds: [[0.26, 0.4, -0.5], [0.4, 0.2, 0.3], [0.53, 0.42, -0.2], [0.64, 0.2, 0.5], [0.77, 0.4, 0.2]],
};

/** mini: drawn small, still once it has settled. place([y, y, y], right): called as the layers move. */
export function sandwichArt(cv, { mini = false, place = null } = {}) {
  const ctx = cv.getContext('2d');
  let W = 0, H = 0, dpr = 1, cur = null, want = null, on = false, raf = 0, last = 0, clock = 0;

  function size() {
    const r = cv.getBoundingClientRect();
    if (!r.width || !r.height) return;
    dpr = Math.min(2, devicePixelRatio || 1); W = r.width; H = r.height;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    draw();
  }
  const shape = (x, y, w, h, [tl, bl], put) => { // corners as [across, down], the same on both sides
    const t = [Math.min(tl[0], w / 2), Math.min(tl[1], h)], b = [Math.min(bl[0], w / 2), Math.min(bl[1], h - t[1] < 0 ? 0 : h - t[1])];
    put.beginPath(); put.roundRect(x, y, w, h, [{ x: t[0], y: t[1] }, { x: t[0], y: t[1] }, { x: b[0], y: b[1] }, { x: b[0], y: b[1] }]);
  };
  function bread(x, y, w, h, top, alpha) {
    const dome = Math.min(h, w * 0.3), corners = top ? [[w * 0.36, dome], [7, Math.min(7, h / 3)]] : [[7, Math.min(7, h / 3)], [w * 0.13, Math.min(h * 0.7, w * 0.13)]];
    ctx.save(); ctx.globalAlpha = alpha;
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    for (const [o, c] of top ? CRUST.lid : CRUST.foot) g.addColorStop(o, c);
    ctx.shadowColor = 'rgba(229,72,77,.45)'; ctx.shadowBlur = (mini ? 9 : W < 420 ? 13 : 24) * dpr;
    shape(x, y, w, h, corners, ctx); ctx.fillStyle = g; ctx.fill();
    ctx.shadowBlur = 0; ctx.clip();
    if (h > 16) { // the cut side, pale like a crumb, and a lit crust
      const c = Math.min(9, h * 0.16);
      ctx.fillStyle = 'rgba(255,236,214,.6)'; ctx.fillRect(x, top ? y + h - c : y, w, c);
      const s = ctx.createRadialGradient(x + w * 0.32, y, 0, x + w * 0.32, y, w * 0.6);
      s.addColorStop(0, 'rgba(255,255,255,.42)'); s.addColorStop(1, 'rgba(255,255,255,0)'); if (top) { ctx.fillStyle = s; ctx.fillRect(x, y, w, h); }
    }
    if (top && h > 34) { // seeds
      ctx.globalAlpha = alpha * Math.min(1, (h - 34) / 24); ctx.fillStyle = 'rgba(255,248,232,.95)';
      for (const [a, b, r] of CRUST.seeds) {
        ctx.save(); ctx.translate(x + w * a, y + dome * (0.12 + b * 1.15)); ctx.rotate(r); ctx.beginPath(); ctx.ellipse(0, 0, w * 0.021, w * 0.0115, 0, 0, 7); ctx.fill(); ctx.restore();
      }
    }
    ctx.restore();
  }
  // where a layer of bread would be: nobody took the trouble
  function ghost(x, y, w, h, top, alpha) {
    if (alpha < 0.01) return;
    ctx.save(); ctx.globalAlpha = alpha; ctx.setLineDash([5, 6]); ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(232,236,238,.42)';
    shape(x, y, w, h, top ? [[w * 0.36, Math.min(h, w * 0.3)], [7, 7]] : [[7, 7], [w * 0.13, h * 0.7]], ctx); ctx.stroke(); ctx.restore();
  }
  // the visitor's buy: water, its line on top, as wide as the coins it brings. The rest of its width is the bite
  function filling(x, y, w, h, lost) {
    const amp = reduced() ? 0 : Math.min(2.4, h * 0.12), wave = (px) => y + amp * (Math.sin(px * 0.045 + clock * 1.7) + 0.5 * Math.sin(px * 0.093 - clock * 1.2));
    const gone = w * lost, edge = x + w - gone, r = Math.min(4, h / 3);
    if (gone > 0.5) { // what was quoted and never came
      ctx.save(); ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fillStyle = 'rgba(255,123,127,.12)'; ctx.fill();
      ctx.setLineDash([4, 5]); ctx.lineWidth = 1.3; ctx.strokeStyle = 'rgba(255,150,152,.75)'; ctx.stroke(); ctx.restore();
    }
    // teeth: as much in front of the true edge as behind it
    const deep = Math.min(mini ? 4 : 8, gone * 0.7, h * 0.3), n = Math.max(1, Math.round(h / (mini ? 13 : 24))), tooth = h / n;
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    for (const [o, c] of CRUST.water) g.addColorStop(o, c);
    const outline = () => {
      ctx.beginPath(); ctx.moveTo(x, wave(x) + 1);
      for (let px = x; px < edge; px += 3) ctx.lineTo(px, wave(px));
      ctx.lineTo(edge + deep / 2, wave(edge));
      for (let i = 0; i < n; i++) { const a = y + i * tooth, b = a + tooth; if (deep > 0.6) ctx.bezierCurveTo(edge - deep * 1.1, a + tooth * 0.12, edge - deep * 1.1, b - tooth * 0.12, edge + deep / 2, b); else ctx.lineTo(edge, b); }
      ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.closePath();
    };
    ctx.save(); ctx.shadowColor = 'rgba(110,170,220,.55)'; ctx.shadowBlur = (mini ? 8 : W < 420 ? 11 : 20) * dpr; outline(); ctx.fillStyle = g; ctx.fill(); ctx.shadowBlur = 0; ctx.clip();
    ctx.beginPath(); for (let px = x; px <= edge + deep; px += 3) ctx.lineTo(px, wave(px) + 1); ctx.lineWidth = 2.4; ctx.strokeStyle = 'rgba(240,250,255,.95)'; ctx.stroke();
    if (!mini && h > 18) for (let i = 0; i < 9; i++) { // bubbles
      const p = ((i * 0.37 + clock * (0.05 + (i % 3) * 0.02)) % 1), bx = x + ((i * 0.618 + 0.09) % 1) * (w - gone - 14) + 7;
      ctx.beginPath(); ctx.arc(bx, y + h - p * h, 1.2 + (i % 3) * 0.8, 0, 7); ctx.fillStyle = `rgba(235,247,255,${(0.42 * Math.sin(p * Math.PI)).toFixed(3)})`; ctx.fill();
    }
    ctx.restore();
  }
  // nothing read yet, or nothing to be had: the sandwich's outline, waiting for its numbers
  function empty() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const { w, x, over } = frameOf(), h1 = H * 0.27, h2 = H * 0.13, h3 = H * 0.2, gap = mini ? 7 : 12, y = (H - h1 - h2 - h3 - gap * 2) / 2;
    ghost(x, y, w, h1, true, 0.8); ghost(x, y + h1 + h2 + gap * 2, w, h3, false, 0.8);
    ctx.save(); ctx.globalAlpha = 0.8; ctx.setLineDash([5, 6]); ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(143,192,230,.6)';
    ctx.beginPath(); ctx.roundRect(x - over, y + h1 + gap, w + over * 2, h2, 4); ctx.stroke(); ctx.restore();
  }
  // how wide the layers are, where they start, and how far the filling sticks out, as a filling does
  const frameOf = () => { const w = mini ? Math.min(W - 20, 190) : Math.min(W * (W < 420 ? 0.46 : 0.5), 268); return { w, x: mini ? (W - w) / 2 : W < 420 ? 18 : 34, over: mini ? 3 : 7 }; };
  function draw() {
    if (!W) return;
    if (!cur) { empty(); return; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const { w, x, over } = frameOf(), pad = mini ? 10 : 18, room = H - pad * 2 - GAP * 2;
    const k = room / cur.all, gh = cur.none, gone = (v) => thick(v, cur.all, room) * (1 - gh);
    const g = mini ? 24 : 58, h1 = gone(cur.front) + g * gh, h2 = Math.max(2, cur.buy * k), h3 = gone(cur.out) + g * gh, apart = GAP + gh * (mini ? 5 : 12);
    let y = pad + (room + GAP * 2 - h1 - h2 - h3 - apart * 2) / 2;
    const y1 = y; ghost(x, y, w, h1, true, gh); if (gh < 0.99) bread(x, y, w, h1, true, 1 - gh); y += h1 + apart;
    const y2 = y; filling(x - over, y, w + over * 2, h2, cur.lost * (1 - gh)); y += h2 + apart;
    const y3 = y; ghost(x, y, w, h3, false, gh); if (gh < 0.99) {
      bread(x, y, w, h3, false, 1 - gh);
      // what it keeps: the part of the sale that was not in the buy
      const t = Math.min(h3, Math.max(mini ? 1.5 : 2.5, (cur.out - cur.front) * k));
      ctx.save(); shape(x, y, w, h3, [[7, Math.min(7, h3 / 3)], [w * 0.13, Math.min(h3 * 0.7, w * 0.13)]], ctx); ctx.clip(); ctx.globalAlpha = 1 - gh; ctx.fillStyle = ctx.shadowColor = CRUST.gold; ctx.shadowBlur = 10 * dpr; ctx.fillRect(x, y + h3 - t, w, t); ctx.restore();
    }
    if (!place) return;
    const mid = [y1 + h1 / 2, y2 + h2 / 2, y3 + h3 / 2], at = place(mid, x + w + over, H, W);
    if (!at) return;
    ctx.save(); ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(232,236,238,.34)';
    mid.forEach((m, i) => { const a = x + w + (i === 1 ? over : 0) + 6, b = at.x - 7, c = at.y[i]; ctx.beginPath(); ctx.moveTo(a, m); ctx.bezierCurveTo(a + (b - a) * 0.5, m, a + (b - a) * 0.5, c, b, c); ctx.stroke(); });
    ctx.restore();
  }
  const KEYS = ['front', 'buy', 'out', 'lost', 'all', 'none'];
  function frame(now) {
    raf = 0;
    if (!on || document.hidden || !want) { last = 0; return; }
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now; clock += dt;
    let moving = false;
    for (const k of KEYS) { const d = want[k] - cur[k]; if (Math.abs(d) > 0.0005 * Math.max(want.all * (k === 'lost' || k === 'none' ? 0 : 1), 1e-9) + (k === 'lost' || k === 'none' ? 0.0005 : 0)) { cur[k] += d * (1 - Math.exp(-dt * 9)); moving = true; } else cur[k] = want[k]; }
    draw();
    if (moving || (!mini && !reduced())) raf = requestAnimationFrame(frame);
  }
  const wake = () => { if (!raf && on && !document.hidden && want) { last = 0; raf = requestAnimationFrame(frame); } };
  new IntersectionObserver((es) => { on = es.at(-1).isIntersecting; wake(); }).observe(cv);
  new ResizeObserver(size).observe(cv);
  document.addEventListener('visibilitychange', wake);
  return {
    /** { front, buy, out } in SOL, lost 0 to 1, none: no attack. all: heightOf() of the taller of two drawings, to share a scale. */
    set({ front, buy, out, lost, none, all = heightOf({ front, buy, out, none }) }) {
      const next = { front, buy, out, lost, all, none: none ? 1 : 0 };
      // with nobody buying, the layers fade from where they were
      if (none && cur) { next.front = cur.front; next.out = cur.out; next.lost = 0; }
      want = next;
      if (!cur || reduced()) { cur = { ...want }; if (none) cur.front = cur.out = 0; if (!reduced() && !none) { cur.front = 0; cur.out = 0; cur.lost = 0; } draw(); }
      wake();
    },
  };
}
