// a strip of water behind a form: still when nothing is happening, rain on it while something is read. One canvas,
// no DOM, nothing drawn off screen or in a hidden tab, and a flat line for a reader who asked for less motion.
import { reduced } from './ui.mjs';
import { waveLine } from './line.mjs';

/** shore: the element whose top the still water reaches. most: how much of the strip it may fill at rest. */
export function tide(cv, shore, most = 0.6) {
  const ctx = cv.getContext('2d'), wave = waveLine();
  let W = 0, H = 0, dpr = 1, rest = 0.3, level = 0.3, want = 0.3, rain = false, red = 0, drops = [], next = 0, clock = 0, last = 0, raf = 0, on = false;
  const top = () => H * (1 - level), high = () => rest + Math.min(0.16, 34 / (H || 1)); // while it reads the water comes up a little, however tall the strip
  function size() {
    const r = cv.getBoundingClientRect();
    if (!r.width || !r.height) return;
    dpr = Math.min(2, devicePixelRatio || 1); W = r.width; H = r.height;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    wave.resize(W);
    const was = rest;
    rest = Math.max(0.12, Math.min(most, (r.bottom - shore.getBoundingClientRect().top + 5) / H));
    level += rest - was; want = rain ? high() : rest;
    draw();
  }
  function draw() {
    if (!W) return;
    const still = reduced(), y = (x) => top() + wave.y(x) + (still ? 0 : 1.6 * Math.sin(x * 0.011 + clock * 0.8) + 0.9 * Math.sin(x * 0.027 - clock * 0.6));
    const c = (a) => `rgba(${Math.round(110 + 119 * red)},${Math.round(155 - 80 * red)},${Math.round(192 - 110 * red)},${a})`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const path = () => { ctx.beginPath(); for (let x = 0; ; x = Math.min(W, x + 3)) { if (x) ctx.lineTo(x, y(x)); else ctx.moveTo(0, y(0)); if (x >= W) break; } };
    const g = ctx.createLinearGradient(0, top() - 4, 0, H);
    g.addColorStop(0, c(0.34)); g.addColorStop(1, c(0.06));
    path(); ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fillStyle = g; ctx.fill();
    path(); ctx.lineWidth = 7; ctx.strokeStyle = c(0.16); ctx.stroke(); ctx.lineWidth = 1.8; ctx.strokeStyle = c(0.95); ctx.stroke();
    for (const d of drops) { ctx.fillStyle = c(0.18); ctx.fillRect(d.x - 0.5, d.y - 26, 1, 26); ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, 7); ctx.fillStyle = c(0.95); ctx.fill(); }
  }
  function frame(now) {
    raf = 0;
    if (!on || document.hidden) { last = 0; return; }
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now; clock += dt;
    level += (want - level) * (1 - Math.exp(-dt * 1.6)); red *= Math.exp(-dt * 0.9);
    if (rain) { next -= dt; if (next <= 0) { next = 0.02 + Math.random() * 0.07; drops.push({ x: 10 + Math.random() * (W - 20), y: -8, v: 220, r: 1.8 + Math.random() * 3.4 }); } }
    drops = drops.filter((d) => { d.v += 900 * dt; d.y += d.v * dt; if (d.y < top()) return true; wave.hit(d.x, 40 + d.r * 26, 2); return false; });
    wave.step(dt, 2.2, Math.min(42, H * 0.2));
    draw();
    if (!reduced()) raf = requestAnimationFrame(frame);
  }
  const wake = () => { if (!raf && on && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); } };
  new IntersectionObserver((es) => { on = es.at(-1).isIntersecting; wake(); }).observe(cv);
  new ResizeObserver(() => { size(); wake(); }).observe(cv);
  document.addEventListener('visibilitychange', wake);
  return {
    /** Reading: it rains and the water comes up. */
    read() { rain = true; want = high(); if (reduced()) { level = want; draw(); } wake(); },
    /** Read: one splash in the middle, then still. */
    done() { rain = false; want = rest; if (reduced()) { level = want; draw(); } else wave.hit(W / 2, 420, 6); wake(); },
    /** Refused: the line jumps, red for a moment. */
    no() { rain = false; want = rest; if (reduced()) { level = want; draw(); } else { red = 1; wave.shake(150, clock); } wake(); },
  };
}
