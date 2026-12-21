// the proof as sonar on the seabed: a sweep runs when the section comes into view, and each of the
// four blips locks when its real check (proof-tiles.mjs) finishes in the visitor's browser.
import { reduced } from './ui.mjs';

const LAB = ['cap', 'wait', 'code', 'coin', 'upgrade'];
const POS = [[-0.7, 0.5], [0.35, 0.62], [2.35, 0.55], [3.5, 0.5], [1.4, 0.4]]; // angle (rad), radius (0..1)

export function sonar(canvas) {
  const ctx = canvas.getContext('2d');
  const still = reduced();
  const blips = POS.map(([a, r], i) => ({ a, r, lab: LAB[i], ok: undefined, lock: 0, ping: 0, text: '' }));
  let W = 0, dpr = 1, on = false, raf = 0, last = 0, ang = -Math.PI / 2, done = 0;

  function size() {
    const b = canvas.getBoundingClientRect();
    dpr = Math.min(2, devicePixelRatio || 1); W = b.width;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(W * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function frame(t) {
    raf = on ? requestAnimationFrame(frame) : 0;
    const dt = Math.min(0.05, (t - (last || t)) / 1000); last = t;
    const prev = ang;
    ang += dt * (done >= LAB.length ? 0.9 : 2.6);
    for (const b of blips) {
      // the sweep passing over a blip pings it
      const d = ((b.a - prev) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
      if (d < ang - prev) b.ping = 1;
      b.ping = Math.max(0, b.ping - dt * 1.4);
      if (b.ok !== undefined) b.lock = Math.min(1, b.lock + dt * 2.5);
    }
    draw();
  }
  function draw() {
    if (!W) size();
    // not laid out yet (a jump past the section): try again on the next frame
    if (W < 24) { W = 0; return; }
    const c = W / 2, R = W / 2 - 6;
    ctx.clearRect(0, 0, W, W);
    // the disc
    const g = ctx.createRadialGradient(c, c, 0, c, c, R);
    g.addColorStop(0, 'rgba(18,44,64,.9)'); g.addColorStop(1, 'rgba(4,14,22,.95)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c, c, R, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(169,203,230,.14)'; ctx.lineWidth = 1;
    for (let k = 1; k <= 4; k++) { ctx.beginPath(); ctx.arc(c, c, (R * k) / 4, 0, Math.PI * 2); ctx.stroke(); }
    for (let k = 0; k < 6; k++) { const a = (k * Math.PI) / 6; ctx.beginPath(); ctx.moveTo(c - Math.cos(a) * R, c - Math.sin(a) * R); ctx.lineTo(c + Math.cos(a) * R, c + Math.sin(a) * R); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(169,203,230,.4)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(c, c, R, 0, Math.PI * 2); ctx.stroke();
    // the sweep: a fading wedge behind the beam
    if (!still) {
      const N = 28, span = 0.9;
      for (let k = 0; k < N; k++) {
        const a0 = ang - span * ((k + 1) / N), a1 = ang - span * (k / N);
        ctx.fillStyle = `rgba(140,190,225,${(0.16 * (1 - k / N)).toFixed(3)})`;
        ctx.beginPath(); ctx.moveTo(c, c); ctx.arc(c, c, R, a0, a1); ctx.closePath(); ctx.fill();
      }
      ctx.strokeStyle = 'rgba(210,235,250,.75)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(c, c); ctx.lineTo(c + Math.cos(ang) * R, c + Math.sin(ang) * R); ctx.stroke();
    }
    // the blips. A locked blip gets a filled core, a ping that keeps going out, and a chip beside it,
    // set outward from the centre so it never lies over the rings' middle or another chip
    const fs = Math.max(12, Math.round(W * 0.028)), now = performance.now() / 1000;
    for (const [i, b] of blips.entries()) {
      const x = c + Math.cos(b.a) * b.r * R, y = c + Math.sin(b.a) * b.r * R;
      const col = b.ok === 'warn' ? [227, 194, 122] : b.ok === false ? [229, 72, 77] : b.ok === null ? [150, 160, 168] : [205, 232, 250];
      if (b.ok === undefined) {
        const a = 0.25 + b.ping * 0.6;
        ctx.fillStyle = `rgba(${col},${a.toFixed(3)})`;
        ctx.shadowColor = `rgba(${col},.9)`; ctx.shadowBlur = 6 * b.ping;
        ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
        ctx.shadowBlur = 0;
        continue;
      }
      // closing ring while it locks, then a ping every couple of seconds
      if (b.lock < 1) {
        ctx.strokeStyle = `rgba(${col},${(0.4 + 0.5 * b.lock).toFixed(3)})`; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(x, y, 9 + 18 * (1 - b.lock), 0, Math.PI * 2); ctx.stroke();
      } else if (!still) {
        const k = ((now + i * 0.6) % 2.4) / 2.4;
        ctx.strokeStyle = `rgba(${col},${(0.6 * (1 - k)).toFixed(3)})`; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(x, y, 7 + 20 * k, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.fillStyle = `rgba(${col},.35)`; ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = `rgba(${col},1)`; ctx.shadowColor = `rgba(${col},.9)`; ctx.shadowBlur = 14;
      ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
      ctx.fillStyle = '#f6fbff'; ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fill();
      // the chip
      ctx.globalAlpha = b.lock;
      ctx.font = `650 ${fs}px Inter, system-ui, sans-serif`;
      const mark = b.ok === 'warn' ? '!' : b.ok ? '✓' : b.ok === false ? '✗' : '·';
      const txt = `${mark} ${b.lab}`;
      const tw = ctx.measureText(txt).width, ph = fs + 12, pw = tw + 20;
      const ux = Math.cos(b.a), uy = Math.sin(b.a);
      let cx = x + ux * 22 + (ux >= 0 ? 0 : -pw), cy = y + uy * 14 - ph / 2;
      cx = Math.max(4, Math.min(W - pw - 4, cx)); cy = Math.max(4, Math.min(W - ph - 4, cy));
      ctx.fillStyle = 'rgba(4,14,22,.88)'; ctx.strokeStyle = `rgba(${col},.55)`; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(cx, cy, pw, ph, ph / 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(236,244,250,.96)'; ctx.textBaseline = 'middle';
      ctx.fillText(txt, cx + 10, cy + ph / 2 + 0.5);
      ctx.textBaseline = 'alphabetic'; ctx.globalAlpha = 1;
    }
  }
  new ResizeObserver(() => { size(); if (!raf) draw(); }).observe(canvas);
  new IntersectionObserver(([e]) => {
    on = e.isIntersecting && !still;
    if (on && !raf) { last = 0; raf = requestAnimationFrame(frame); }
    if (!on) draw();
  }).observe(canvas);
  return {
    lock(i, ok, text) {
      const b = blips[i]; if (!b) return;
      b.ok = ok; b.text = text || ''; done++;
      if (still) { b.lock = 1; draw(); }
    },
  };
}
