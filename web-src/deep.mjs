// the dive: one fixed canvas behind everything below the hero. Shafts of light from the surface
// that fade as you go down, marine snow drifting with a little parallax, and the pool's fees rising
// as bubbles, one per trade (red ones for what a panic paid). It deepens with the scroll; it sleeps
// in a hidden tab; with reduced motion it draws one still frame.
import { reduced } from './ui.mjs';

export function deep(canvas, { hero } = {}) {
  const ctx = canvas.getContext('2d');
  const still = reduced();
  const mobile = matchMedia('(max-width: 640px)').matches;
  let W = 1, H = 1, dpr = 1, raf = 0, last = performance.now(), t = 0;
  const snow = [], bubbles = [], glows = [];
  const AVOID = 'h1, h2, h3, p, li, dl, .nh, .card, .feed, .board, .pt, .tank, figure, .lead, table';
  let avoid = [], avoidAt = -1;
  const ptr = { x: -9999, y: -9999 };
  addEventListener('pointermove', (e) => { ptr.x = e.clientX; ptr.y = e.clientY; }, { passive: true });
  addEventListener('pointerdown', (e) => { ptr.x = e.clientX; ptr.y = e.clientY; }, { passive: true });
  // a soft dot, drawn once and stamped: marine snow is blurred, not pin-sharp
  const dot = document.createElement('canvas'); dot.width = dot.height = 32;
  { const g = dot.getContext('2d'), r = g.createRadialGradient(16, 16, 0, 16, 16, 16); r.addColorStop(0, 'rgba(225,238,248,1)'); r.addColorStop(0.35, 'rgba(200,225,245,.55)'); r.addColorStop(1, 'rgba(200,225,245,0)'); g.fillStyle = r; g.fillRect(0, 0, 32, 32); }
  const spark = document.createElement('canvas'); spark.width = spark.height = 48;
  { const g = spark.getContext('2d'), r = g.createRadialGradient(24, 24, 0, 24, 24, 24); r.addColorStop(0, 'rgba(210,245,255,1)'); r.addColorStop(0.2, 'rgba(90,190,255,.8)'); r.addColorStop(1, 'rgba(40,120,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 48, 48); }
  const R = (a, b) => a + Math.random() * (b - a);
  function size() {
    dpr = Math.min(devicePixelRatio || 1, 1.5);
    W = innerWidth; H = innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    // marine snow: soft flakes of every size, sinking slowly, never still enough to read as stars
    if (!snow.length) for (let i = 0; i < (mobile ? 80 : 170); i++) { const z = R(0.2, 1); snow.push({ x: Math.random(), y: Math.random(), z, s: R(0.4, 1) ** 2.2 * 4.2 + 0.5, v: R(3, 9), ph: R(0, 6.28), sw: R(6, 22) }); }
    if (!glows.length) for (let i = 0; i < (mobile ? 7 : 12); i++) glows.push({ x: Math.random(), y: Math.random(), r: R(1.2, 2.6), ph: R(0, 6.28), sp: R(0.4, 1.1), vx: R(-6, 6), vy: R(-4, 2) });
    if (still) draw(0);
  }
  const heroH = () => hero?.offsetHeight || H;
  // depth in metres, read the same way as the gauge's: 0 at the top, 240 at the seabed
  const metres = () => 240 * Math.max(0, Math.min(1, scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)));
  const showing = () => Math.max(0, Math.min(1, (scrollY - heroH() * 0.35) / (heroH() * 0.4)));

  let lastOp = '';
  function draw(dt) {
    t += dt;
    const m = metres(), d = m / 240, vis = showing();
    // layout reads first (only while bubbles are up), then the one style write, only on change
    if (bubbles.length && t - avoidAt > 0.25) { avoidAt = t; avoid = []; for (const e of document.querySelectorAll(AVOID)) { const q = e.getBoundingClientRect(); if (q.bottom > 0 && q.top < H && q.width) avoid.push(q); } }
    const op = vis.toFixed(3);
    if (op !== lastOp) { lastOp = op; canvas.style.opacity = op; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (vis <= 0.001) return;
    // three light zones on the depth rail: twilight (132 to 175 m) is teal with a few slow rays,
    // midnight (175 to 220 m) is near-black blue with sparse living sparks, the abyss (220 to 240 m)
    // is lit only by the roots, with a warm bounce off the sand
    const band = (a, b, c, e) => Math.max(0, Math.min(1, (m - a) / (b - a), (e - m) / (e - c)));
    const tw = band(118, 136, 168, 186), night = band(172, 190, 260, 261), abyss = Math.max(0, Math.min(1, (m - 214) / 20));
    if (tw > 0.01) { ctx.fillStyle = `rgba(14,64,72,${(0.5 * tw).toFixed(3)})`; ctx.fillRect(0, 0, W, H); }
    if (night > 0.01) { ctx.fillStyle = `rgba(3,8,22,${(0.45 * night).toFixed(3)})`; ctx.fillRect(0, 0, W, H); }
    if (abyss > 0.01) { const g = ctx.createRadialGradient(W / 2, H * 1.15, 0, W / 2, H * 1.15, H * 0.9); g.addColorStop(0, `rgba(150,112,72,${(0.22 * abyss).toFixed(3)})`); g.addColorStop(1, 'rgba(150,112,72,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
    // light from the surface: shafts that sway, fading with depth; in the twilight a few slow teal rays
    const light = 1.6 * Math.max(0, 1 - m / 190) ** 1.4 + 0.55 * tw;
    const nRay = m > 118 ? 4 : 6, ray = m > 118 ? '120,210,205' : '150,196,230';
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < nRay && light > 0.004; i++) {
      const cx = W * (0.08 + i * (nRay === 4 ? 0.26 : 0.17)) + Math.sin(t * (nRay === 4 ? 0.06 : 0.13) + i * 1.7) * W * 0.04;
      const wTop = W * (0.02 + (i % 3) * 0.012), wBot = wTop * 5;
      const skew = W * 0.18 + Math.sin(t * 0.09 + i) * W * 0.03;
      const a = light * (0.11 + 0.05 * Math.sin(t * 0.4 + i * 2.1));
      const g = ctx.createLinearGradient(0, 0, 0, H * 0.95);
      g.addColorStop(0, `rgba(${ray},${a.toFixed(3)})`);
      g.addColorStop(1, `rgba(${ray},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(cx - wTop, -10); ctx.lineTo(cx + wTop, -10);
      ctx.lineTo(cx + skew + wBot, H); ctx.lineTo(cx + skew - wBot, H);
      ctx.closePath(); ctx.fill();
    }
    // marine snow, with parallax on the scroll
    // deeper water, more marine snow
    const nSnow = Math.round(snow.length * (0.35 + 0.65 * d));
    const dim = 0.85 - d * 0.35;
    for (let si = 0; si < nSnow; si++) {
      const p = snow[si];
      p.y += (p.v * dt * (0.4 + p.z)) / H;
      const y = (((p.y - (scrollY * 0.00022 * p.z)) % 1) + 1) % 1 * H;
      const x = ((p.x * W + Math.sin(t * 0.21 + p.ph) * p.sw * p.z) % W + W) % W;
      const r = p.s * (0.5 + p.z) * 1.6;
      ctx.globalAlpha = Math.min(1, (0.16 + p.z * 0.42) * dim * (1.4 - Math.min(1, p.s / 4) * 0.6));
      ctx.drawImage(dot, x - r, y - r, r * 2, r * 2);
    }
    ctx.globalAlpha = 1;
    // in the midnight zone, now and then, a blue spark of something alive; they brighten near the
    // cursor or a finger
    const bio = Math.max(0, Math.min(1, (m - 172) / 16)) * (1 - abyss * 0.6);
    if (bio > 0.01) for (const g of glows) {
      g.x = (g.x + (g.vx * dt) / W + 1) % 1; g.y = (g.y + (g.vy * dt) / H + 1) % 1;
      const dx = g.x * W - ptr.x, dy = g.y * H - ptr.y, near = Math.exp(-(dx * dx + dy * dy) / (2 * 140 * 140));
      const pulse = Math.min(1, Math.max(0, Math.sin(t * g.sp + g.ph)) ** 3 + near * 0.9);
      if (pulse < 0.02) continue;
      const r = g.r * (5 + pulse * 7);
      ctx.globalAlpha = bio * pulse * 0.85;
      ctx.drawImage(spark, g.x * W - r, g.y * H - r, r * 2, r * 2);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    // the fees, rising; a bubble behind words or a card fades out, so bubbles never cross text
    for (let i = bubbles.length - 1; i >= 0; i--) {
      const b = bubbles[i];
      b.y -= b.v * dt; b.v = Math.min(b.v + dt * 30, 160 + b.r * 4);
      b.x += Math.sin(t * 2.2 + b.ph) * 0.35;
      if (b.y < -40) { bubbles.splice(i, 1); continue; }
      const hid = avoid.some((q) => b.x > q.left - b.r - 6 && b.x < q.right + b.r + 6 && b.y > q.top - b.r - 18 && b.y < q.bottom + b.r + 6);
      b.a = Math.max(0, Math.min(1, (b.a ?? 1) + (hid ? -6 : 3) * dt));
      if (b.a <= 0.01) continue;
      ctx.globalAlpha = b.a;
      const c = b.red ? '229,72,77' : '169,203,230';
      const g = ctx.createRadialGradient(b.x - b.r * 0.35, b.y - b.r * 0.35, b.r * 0.1, b.x, b.y, b.r);
      g.addColorStop(0, 'rgba(255,255,255,.55)');
      g.addColorStop(0.35, `rgba(${c},.10)`);
      g.addColorStop(1, `rgba(${c},.28)`);
      ctx.fillStyle = g;
      ctx.strokeStyle = `rgba(${c},.65)`;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, 6.283); ctx.fill(); ctx.stroke();
      if (b.label && b.r > 9) { ctx.fillStyle = `rgba(${b.red ? '255,190,192' : '220,235,248'},.85)`; ctx.font = '600 11px Inter, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(b.label, b.x, b.y + b.r + 14); }
    }
    ctx.globalAlpha = 1;
  }
  function frame(now) {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    draw(dt);
    // above the deep water there is nothing to draw: sleep until a scroll brings it back
    if (!document.hidden && (showing() > 0 || bubbles.length)) raf = requestAnimationFrame(frame);
  }
  const wake = () => { if (!raf && !document.hidden && showing() > 0) { last = performance.now(); raf = requestAnimationFrame(frame); } };
  size();
  addEventListener('resize', size);
  if (still) { addEventListener('scroll', () => draw(0), { passive: true }); return { fee() {} }; }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !raf) { last = performance.now(); raf = requestAnimationFrame(frame); } });
  addEventListener('scroll', wake, { passive: true });
  raf = requestAnimationFrame(frame);
  return {
    // a fee, in sol, rising from the bottom of the screen
    fee(feeSol, red = false, label = '') {
      if (showing() < 0.05 || bubbles.length > 60) return;
      const r = Math.max(3, Math.min(26, 4 + Math.log10(1 + feeSol * 200) * 6));
      const n = red ? 3 : 1;
      for (let i = 0; i < n; i++) bubbles.push({ x: R(W * 0.05, W * 0.95), y: H + 20 + i * 18, r: i ? r * R(0.35, 0.6) : r, v: R(40, 80), ph: R(0, 6.28), red, label: i ? '' : label });
    },
  };
}
