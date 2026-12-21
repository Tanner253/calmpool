// the seabed finale: the versions tree's trunk comes down from above into thick glowing roots, one ring
// on the roots for every shipped version, over a sand floor lit by moving caustics. It sleeps off
// screen and in a hidden tab; with reduced motion it draws one still frame.
import { reduced } from './ui.mjs';

export function seabed(canvas, { versions = 42, from = null } = {}) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const still = reduced();
  let W = 1, H = 1, dpr = 1, raf = 0, on = false, t = 0, last = 0, roots = [], rings = [];
  // the caustics are worked out on a small grid and drawn scaled up: soft, cheap and always moving
  const CW = 160, CH = 48;
  const cc = document.createElement('canvas'); cc.width = CW; cc.height = CH;
  const cx = cc.getContext('2d'), img = cx.createImageData(CW, CH);
  const rnd = (i) => { const x = Math.sin(i * 91.7 + 13.1) * 43758.5453; return x - Math.floor(x); };

  function layout() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(devicePixelRatio || 1, 1.5);
    W = Math.max(1, r.width); H = Math.max(1, r.height);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    const narrow = W < 700, mid = W / 2, top = 0, floor = H * 0.95;
    let fork = H * (narrow ? 0.7 : 0.64);
    // the trunk starts under the steps (at every width), never across the words, and forks below them
    let ox = mid, oy = top;
    const o = from?.();
    if (o) { const b = o.getBoundingClientRect(); ox = b.left + b.width / 2 - r.left; oy = b.bottom - r.top + 10; fork = Math.min(floor - 40, Math.max(fork, oy + 60)); }
    // the roots fan out from the fork into the sand: bent, uneven curves, thick at the trunk, each
    // with a rootlet or two off its side
    const n = narrow ? 5 : 7;
    roots = [];
    for (let i = 0; i < n; i++) {
      const u = n === 1 ? 0 : i / (n - 1) - 0.5, spread = W * (narrow ? 1.05 : 0.9), bend = (rnd(i + 4) - 0.5) * W * 0.08;
      const ex = mid + u * spread + (rnd(i) - 0.5) * W * 0.06, ey = floor + (rnd(i + 9) - 0.2) * H * 0.04;
      const w = (narrow ? 8 : 12) * (1 - Math.abs(u) * 0.6);
      const p = [[mid + u * 10, fork], [mid + u * spread * 0.05 + bend, fork + (floor - fork) * 0.55], [mid + u * spread * 0.55 - bend * 0.6, ey - (floor - fork) * 0.05], [ex, ey]];
      roots.push({ p, w });
      for (const k of [0.45, 0.7]) {
        if (rnd(i * 3 + k * 10) < 0.35) continue;
        const [x, y] = bez(p, k), side = rnd(i + k) < 0.5 ? -1 : 1, len = W * (0.05 + rnd(i * 7 + k) * 0.07);
        roots.push({ p: [[x, y], [x + side * len * 0.4, y + len * 0.1], [x + side * len * 0.8, y + len * 0.35], [x + side * len, Math.min(H, y + len * 0.5)]], w: w * 0.35, let: true });
      }
    }
    roots.trunk = { top: oy, ox, fork, mid, w: 7 };
    // the shipped versions as rings, spread along the roots, the newest nearest the trunk
    rings = Array.from({ length: Math.min(versions, 80) }, (_, i) => { const main = roots.filter((r) => !r.let).length, rt = i % main, k = 0.1 + (Math.floor(i / main) / Math.ceil(versions / main)) * 0.75; return { rt, k: Math.min(0.94, k + rnd(i) * 0.06), ph: rnd(i + 3) * 6.28, newest: i === 0 }; });
    if (still) draw(0);
  }
  const bez = (p, k) => { const m = 1 - k; return [0, 1].map((j) => m * m * m * p[0][j] + 3 * m * m * k * p[1][j] + 3 * m * k * k * p[2][j] + k * k * k * p[3][j]); };

  function caustics() {
    const d = img.data;
    for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) {
      const u = x * 0.11, v = y * 0.3;
      const a = Math.sin(u + t * 0.6) + Math.sin(v * 1.3 - u * 0.5 + t * 0.45) + Math.sin((u + v) * 0.7 - t * 0.35) + Math.sin(u * 1.7 - v * 0.4 + t * 0.25);
      const c = Math.max(0, 1 - Math.abs(Math.sin(a * 1.6)) * 2.2) ** 2;
      const o = (y * CW + x) * 4;
      d[o] = 170; d[o + 1] = 215; d[o + 2] = 240; d[o + 3] = Math.round(c * 200);
    }
    cx.putImageData(img, 0, 0);
  }

  function draw(dt) {
    t += dt;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // the sand: a low mound, lit from above, fading up into the water
    const sy = H * 0.84;
    const sand = new Path2D();
    sand.moveTo(0, H); sand.lineTo(0, sy + H * 0.08);
    for (let x = 0; x <= W; x += 24) sand.lineTo(x, sy + Math.sin(x / W * Math.PI * 2.2 + 0.6) * H * 0.025 + Math.sin(x / W * 13) * 3 + (1 + Math.cos((x / W) * 2 * Math.PI)) * H * 0.0175);
    sand.lineTo(W, H); sand.closePath();
    const g = ctx.createLinearGradient(0, sy - 20, 0, H);
    g.addColorStop(0, 'rgba(108,118,112,.5)'); g.addColorStop(0.3, 'rgba(52,64,70,.75)'); g.addColorStop(1, 'rgba(10,18,26,1)');
    ctx.fillStyle = g; ctx.fill(sand);
    // a pool of light on the sand under the roots
    const lg = ctx.createRadialGradient(W / 2, sy + H * 0.05, 0, W / 2, sy + H * 0.05, W * 0.5);
    lg.addColorStop(0, 'rgba(169,203,230,.22)'); lg.addColorStop(1, 'rgba(169,203,230,0)');
    ctx.fillStyle = lg; ctx.fill(sand);
    // moving caustics, clipped to the sand
    caustics();
    ctx.save(); ctx.clip(sand);
    ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.3;
    ctx.imageSmoothingEnabled = true; ctx.filter = 'blur(2px)';
    ctx.drawImage(cc, 0, sy - H * 0.04, W, H - sy + H * 0.04);
    ctx.restore();
    ctx.filter = 'none'; ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    // the trunk, coming down from the versions above, then the roots
    const tr = roots.trunk;
    if (!tr) return;
    ctx.lineCap = 'round';
    const glow = 0.75 + Math.sin(t * 0.8) * 0.1;
    const strokeRoot = (path, w) => {
      ctx.shadowColor = `rgba(110,170,220,${(0.7 * glow).toFixed(3)})`; ctx.shadowBlur = 24;
      ctx.strokeStyle = 'rgba(80,128,168,.5)'; ctx.lineWidth = w; ctx.stroke(path);
      ctx.shadowBlur = 0;
      ctx.strokeStyle = `rgba(190,225,248,${(0.55 * glow).toFixed(3)})`; ctx.lineWidth = Math.max(1, w * 0.28); ctx.stroke(path);
    };
    const tp = new Path2D(); tp.moveTo(tr.ox, tr.top); tp.bezierCurveTo(tr.ox, tr.top + (tr.fork - tr.top) * 0.5, tr.mid, tr.top + (tr.fork - tr.top) * 0.5, tr.mid, tr.fork + 4);
    ctx.save(); ctx.globalAlpha = 0.9; strokeRoot(tp, tr.w); ctx.restore();
    for (const r of roots) {
      const p = new Path2D(); p.moveTo(...r.p[0]); p.bezierCurveTo(...r.p[1], ...r.p[2], ...r.p[3]);
      // drawn as three passes of falling width, so a root tapers into the sand
      ctx.save();
      for (let k = 0; k < 3; k++) {
        ctx.beginPath(); ctx.rect(0, r.p[0][1] + (k * (r.p[3][1] - r.p[0][1])) / 3 - 2, W, H); ctx.clip();
        strokeRoot(p, r.w * (1 - k * 0.3));
      }
      ctx.restore();
    }
    // a ring for each shipped version
    for (const q of rings) {
      const r = roots.filter((z) => !z.let)[q.rt]; if (!r) continue;
      const [x, y] = bez(r.p, q.k);
      const rr = r.w * (1 - q.k * 0.55) * 0.62 + 2;
      const a = 0.55 + 0.35 * Math.sin(t * 1.1 + q.ph);
      ctx.strokeStyle = q.newest ? `rgba(230,245,255,${a})` : `rgba(169,214,240,${(a * 0.8).toFixed(3)})`;
      ctx.lineWidth = q.newest ? 2 : 1.3;
      ctx.shadowColor = 'rgba(130,190,235,.9)'; ctx.shadowBlur = q.newest ? 14 : 6;
      ctx.beginPath(); ctx.ellipse(x, y, rr * 1.1, rr * 0.55, 0, 0, 6.283); ctx.stroke();
    }
    ctx.shadowBlur = 0;
  }
  function frame(now) {
    raf = 0;
    if (!on || document.hidden) return;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016); last = now;
    draw(dt);
    raf = requestAnimationFrame(frame);
  }
  layout();
  new ResizeObserver(() => layout()).observe(canvas);
  if (still) return;
  new IntersectionObserver((es) => { on = es[0].isIntersecting; if (on && !raf) { last = 0; raf = requestAnimationFrame(frame); } }, { rootMargin: '80px' }).observe(canvas);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && on && !raf) { last = 0; raf = requestAnimationFrame(frame); } });
}
