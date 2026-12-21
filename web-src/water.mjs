// the water behind the hero: a small height field (a few hundred cells across) stepped with the
// classic two-buffer ripple rule, shaded from its slopes, drawn at grid size and stretched by CSS so
// the browser's smoothing does the rest. Every trade drops a ripple; a panic sends a red shockwave
// and the surface goes choppy until the fee settles. It sleeps when it is off screen or the tab is
// hidden, and with reduced motion it draws one still frame.
import { reduced } from './ui.mjs';

const DEEP_TOP = [16, 44, 66], DEEP_BOT = [5, 13, 21];
const HI = [150, 196, 230]; // light off the calm blue
const RED = [229, 72, 77];

export function createWater(canvas, opts = {}) {
  const ctx = canvas.getContext('2d', { alpha: false });
  let cols = 0, rows = 0, a, b, img, px;
  let heat = 0, heatTo = 0, chop = 0, chopTo = 0, t = 0, raf = 0, running = false, visible = true;
  const still = reduced();
  const density = opts.density || 6; // css px per cell

  function size() {
    const r = canvas.getBoundingClientRect();
    const w = Math.max(1, r.width), h = Math.max(1, r.height);
    const c = Math.round(Math.max(80, Math.min(300, w / density)));
    const rr = Math.round(Math.max(40, Math.min(260, (c * h) / w)));
    if (c === cols && rr === rows) return;
    cols = c; rows = rr;
    canvas.width = cols; canvas.height = rows;
    a = new Float32Array(cols * rows); b = new Float32Array(cols * rows);
    img = ctx.createImageData(cols, rows); px = img.data;
    for (let i = 3; i < px.length; i += 4) px[i] = 255;
    draw();
  }

  function step() {
    const damp = 0.985 - chop * 0.006;
    for (let y = 1; y < rows - 1; y++) {
      const o = y * cols;
      for (let x = 1; x < cols - 1; x++) {
        const i = o + x;
        let v = (a[i - 1] + a[i + 1] + a[i - cols] + a[i + cols]) * 0.5 - b[i];
        v *= damp;
        b[i] = v > 40 ? 40 : v < -40 ? -40 : v;
      }
    }
    const s = a; a = b; b = s;
  }

  function draw() {
    if (!img) return;
    const tt = t * 0.001;
    const hr = heat;
    for (let y = 0; y < rows; y++) {
      const k = y / (rows - 1);
      const br = DEEP_TOP[0] + (DEEP_BOT[0] - DEEP_TOP[0]) * k;
      const bg = DEEP_TOP[1] + (DEEP_BOT[1] - DEEP_TOP[1]) * k;
      const bb = DEEP_TOP[2] + (DEEP_BOT[2] - DEEP_TOP[2]) * k;
      const o = y * cols;
      for (let x = 0; x < cols; x++) {
        const i = o + x;
        // slopes over two cells: smoother, and blind to the one-cell checkerboard the ripple rule can leave
        const l = x > 1 ? a[i - 2] : a[i], r = x < cols - 2 ? a[i + 2] : a[i];
        const u = y > 1 ? a[i - 2 * cols] : a[i], d = y < rows - 2 ? a[i + 2 * cols] : a[i];
        // a slow swell so calm water still breathes
        const swell = Math.sin(x * 0.11 + tt * 0.8 + Math.sin(y * 0.07 + tt * 0.35) * 2.2) * 0.7 + Math.sin(y * 0.17 - tt * 0.6 + x * 0.03) * 0.5 + Math.sin((x + y) * 0.05 + tt * 0.25) * 0.4;
        const dx = (r - l) * 0.5, dy = (d - u) * 0.5;
        const slope = dx * 0.9 + dy * 1.1 + swell * (0.9 + chop * 1.1);
        const lit = slope > 0 ? slope * 0.11 : slope * 0.05;
        const glint = Math.max(0, Math.min(1, lit)) * (1 - hr * 0.55);
        const j = i * 4;
        let R = br + glint * (HI[0] - br) + lit * 30;
        let G = bg + glint * (HI[1] - bg) + lit * 30;
        let B = bb + glint * (HI[2] - bb) + lit * 34;
        if (hr > 0.01) {
          const edge = Math.min(1, (Math.abs(dx) + Math.abs(dy)) * 0.45);
          const m = Math.min(0.75, hr * (0.12 + edge * 0.75));
          R += (RED[0] - R) * m; G += (RED[1] - G) * m * 0.92; B += (RED[2] - B) * m * 0.92;
        }
        px[j] = R; px[j + 1] = G; px[j + 2] = B;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function frame(now) {
    raf = 0;
    if (!running) return;
    t = now;
    heat += (heatTo - heat) * 0.04;
    chop += (chopTo - chop) * 0.03;
    heatTo *= 0.996; chopTo *= 0.998;
    if (chop > 0.05 && Math.random() < chop * 0.4) drop(Math.random(), Math.random(), 2 + chop * 5, 2.6 + chop * 1.5);
    step();
    draw();
    raf = requestAnimationFrame(frame);
  }
  function play() {
    running = visible && !document.hidden && !still;
    if (running && !raf) raf = requestAnimationFrame(frame);
  }

  function drop(fx, fy, strength = 6, radius = 2.2) {
    if (!a) return;
    const cx = Math.round(fx * (cols - 1)), cy = Math.round(fy * (rows - 1));
    const R = Math.ceil(radius);
    for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
      const d = Math.hypot(x, y);
      if (d > radius) continue;
      const X = cx + x, Y = cy + y;
      if (X < 1 || Y < 1 || X >= cols - 1 || Y >= rows - 1) continue;
      a[Y * cols + X] += strength * (Math.cos((d / radius) * Math.PI) + 1) * 0.5;
    }
  }

  size();
  const ro = new ResizeObserver(() => size());
  ro.observe(canvas);
  if ('IntersectionObserver' in window) new IntersectionObserver((es) => { visible = es[0].isIntersecting; play(); }).observe(canvas);
  document.addEventListener('visibilitychange', play);
  play();

  return {
    // a trade: the bigger it is, the bigger the ring
    ripple(fx, fy, size01 = 0.3) { if (still) return; drop(fx, fy, 5 + size01 * 16, 2.6 + size01 * 4); },
    // a panic: one hard ring, the water turns red and stays choppy for a while
    shock(fx = 0.5, fy = 0.5, power = 1) {
      heatTo = Math.min(1, heatTo + 0.6 * power); chopTo = Math.min(1, chopTo + 0.7 * power);
      if (still) { heat = heatTo; draw(); return; }
      drop(fx, fy, 30 * power, 5 + 4 * power);
    },
    // the mood between events, from the fee right now (0 calm .. 1 full panic)
    mood(h) { heatTo = Math.max(heatTo * 0.98, h); chopTo = Math.max(chopTo * 0.99, h * 0.8); if (still) { heat = h; chop = h * 0.8; draw(); } },
  };
}
