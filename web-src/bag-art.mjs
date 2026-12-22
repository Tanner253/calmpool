// the bag on the page (/bag): sack.mjs's drawing, alive. It glides from one sale to the next, the surface leans as the level
// moves, and a bag that grows has coins dropped into it. A reader who asked for less motion sees only the last of it, still.
// One canvas, no words on it: the page's own stand beside the layers (place()). Nothing is drawn off screen or in a hidden tab.
import { reduced } from './ui.mjs';
import { drawSack, levels, half, RUFF } from './sack.mjs';

/** place({ mid: [y, y, y], sea, cx, right, top, h, W, H }): where the layers are, for the words beside them: the falling price, the fee, what is
 *  paid. sea: the depth the water starts at. It gives back { x, y: [y, y, y] }, where a line from each layer should end. */
export function bagArt(cv, place) {
  const ctx = cv.getContext('2d');
  let W = 0, H = 0, dpr = 1, cur = null, want = null, on = false, raf = 0, last = 0, clock = 0.6, tilt = 0, pull = 0, coins = [], due = 0, next = 0;

  function size() {
    const r = cv.getBoundingClientRect();
    if (!r.width || !r.height) return;
    dpr = Math.min(2, devicePixelRatio || 1); W = r.width; H = r.height;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    draw();
  }
  const frameOf = () => { const up = W < 420 ? 12 : 22, low = 14, h = Math.min((H - up - low) / (1 + RUFF), W * (W < 420 ? 0.54 : 0.62)); return { cx: h / 2 + (W < 420 ? 8 : 18), y: up + (H - up - low - h * (1 + RUFF)) / 2 + h * RUFF, h }; };
  function draw() {
    if (!W) return;
    const at = frameOf(), { cx, y, h } = at, still = reduced();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    drawSack(ctx, at, cur || [0, 0, 0], { clock, tilt, still, coins, empty: !cur });
    if (!cur) return;
    const [a, b] = levels(cur), mid = [a / 2, (a + b) / 2, Math.min(0.93, b + Math.min(0.5, (1 - b) * 0.55))], to = place({ mid: mid.map((t) => y + t * h), sea: b, cx, right: cx + h / 2, top: y, h, W, H });
    if (!to) return;
    ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(232,236,238,.36)';
    // from low on the bag a line first goes clear of its side, so that none crosses the drawing
    mid.forEach((t, i) => { const from = cx + half(t) * h + 5, m = y + t * h, x = t > 0.5 ? Math.max(from, cx + h / 2 + 5) : from, e = to.x - 8, c = to.y[i], k = Math.max(x > from ? 4 : 12, (e - x) * 0.55); ctx.beginPath(); ctx.moveTo(from, m); ctx.lineTo(x, m); ctx.bezierCurveTo(x + k, m, e - k, c, e, c); ctx.stroke(); });
  }
  function frame(now) {
    raf = 0;
    if (!on || document.hidden || !want) { last = 0; return; }
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016, was = cur[0];
    last = now; clock += dt;
    let moving = false;
    for (let i = 0; i < 3; i++) { const d = want[i] - cur[i]; if (Math.abs(d) > 0.0002) { cur[i] += d * (1 - Math.exp(-dt * 10)); moving = true; } else cur[i] = want[i]; }
    if (!reduced()) {
      // the surface leans with the way the level goes, and rocks back
      pull += ((cur[0] - was) / dt) * 26 * dt * 3 - tilt * 46 * dt - pull * 4.2 * dt; tilt = Math.max(-11, Math.min(11, tilt + pull * dt * 3));
      const { cx, y, h } = frameOf(), sea = y + levels(cur)[1] * h;
      if (due > 0 && (next -= dt) <= 0) { due--; next = 0.035 + Math.random() * 0.05; const r = h * (0.021 + Math.random() * 0.012); coins.push({ x: cx + (Math.random() - 0.5) * h * 0.2, y: r + 1, v: 90, s: (Math.random() - 0.5) * 0.5, r, a: 0, on: 1 }); }
      // one fades in whole, below the picture's edge, and goes out in the water
      for (const c of coins) { c.v += 1050 * dt; c.y += c.v * dt; if (c.on && (c.a += dt * 14) >= 1) { c.a = 1; c.on = 0; } if (c.y > y) c.x += c.s * c.v * dt * 0.3; if (c.y > sea) { c.on = 0; c.a -= dt * 5; } }
      coins = coins.filter((c) => c.a > 0 && c.y < y + h * 0.94);
      moving = true;
    }
    draw();
    if (moving) raf = requestAnimationFrame(frame);
  }
  const wake = () => { if (!raf && on && !document.hidden && want) { last = 0; raf = requestAnimationFrame(frame); } };
  new IntersectionObserver((es) => { on = es.at(-1).isIntersecting; wake(); }).observe(cv);
  new ResizeObserver(size).observe(cv);
  document.addEventListener('visibilitychange', wake);
  return {
    /** shares: [paid, price, fee] of what the screen says. more: how many coins to drop in, for a bag that has grown. */
    set(shares, more = 0) {
      want = [...shares];
      if (!cur || reduced()) { cur = reduced() ? [...want] : [1, 0, 0]; draw(); }
      if (!reduced()) due = Math.min(14, due + more);
      wake();
    },
    /** No bag any more: the sack alone, until the next one. */
    clear() { cur = want = null; coins = []; due = 0; tilt = pull = 0; draw(); },
    /** The words beside it have changed size. */
    again: () => { if (!raf) draw(); },
  };
}
/** One small bag that does not move, drawn again when its canvas changes size. shares: null for none. */
export function still(cv, shares) {
  const draw = () => {
    const r = cv.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    if (!r.width) return;
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    const ctx = cv.getContext('2d'), h = Math.min((r.height - 12) / (1 + RUFF), r.width - 12);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (shares) drawSack(ctx, { cx: r.width / 2, y: 4 + h * RUFF, h }, shares);
  };
  cv.watch?.disconnect(); cv.watch = new ResizeObserver(draw); cv.watch.observe(cv);
}
