// "why calm exists", the second screen: one pinned scene. When it arrives, a chart climbs, tops out
// and steps down, faster and faster, and off its last candle red candles pour one at a time into
// the waterline, each a crisp splash and a ripple, the pour quickening like a capitulation. Scroll
// on and the pour stops: the line shudders, flattens and turns from red to calm blue ("we wanted to
// change the math."). The mission's lines follow over the calm line. On "panic funds the patient."
// one red candle drops in and the line takes it; on "stay calm. hold the line." the line brightens.
// Reduced motion: no pinning, one still frame of the waterfall, every line shown.
import { reduced } from './ui.mjs';
import { waveLine } from './line.mjs';
import { feePct } from './fee-format.mjs';
import { feeOf } from '../client/math.mjs';

const RED = [229, 72, 77], BLUE = [110, 155, 192], MUTE = [128, 156, 180];
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// a fixed pseudo-random sequence, so the chart is the same every time
const rand = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

// the chart's path, 0 = top of its box, 1 = the lip: five candles up, then down in steps that grow
function path(D) {
  const up = [0.6, 0.5, 0.43, 0.3, 0.2, 0.07];
  const c = [];
  for (let i = 0; i < up.length - 1; i++) c.push({ o: up[i], c: up[i + 1], red: false });
  const top = up.at(-1), steps = [];
  let w = 0;
  for (let j = 0; j < D; j++) { const q = 1.17 ** j * (0.8 + rand(j) * 0.4); steps.push(q); w += q; }
  // each red candle opens a little above the last close (a small relief bounce) and closes a step lower
  let y = top;
  for (let j = 0; j < D; j++) {
    const st = (steps[j] / w) * (1 - top);
    const open = j ? y - st * 0.14 : y;
    y += st;
    c.push({ o: open, c: y, red: true });
  }
  return c.map((k, i) => ({ ...k, hi: Math.min(k.o, k.c) - 0.012 - rand(i + 40) * 0.035, lo: Math.max(k.o, k.c) + 0.01 + rand(i + 80) * 0.03 }));
}
// candles print quickly, the reds faster and faster
function printAt(i) {
  if (i < 5) return 0.15 + i * 0.1;
  let t = 0.65;
  for (let q = 0; q < i - 5; q++) t += 0.075 * 0.9 ** q + 0.012;
  return t;
}
// how much scroll each line gets: the waterfall holds longest
const WEIGHT = [1.5, 1, 1.2, 1, 1, 1.1];

// the three dials of "the fee reads the room": what a calm trade, a panic sell and a dip buy pay
function dialsOf(rule) {
  if (!rule) return [{ v: 0.1, t: 'trade normally' }, { v: 10, t: 'panic sell, at most' }, { v: 1, sell: 1.1, buy: 1, t: 'in a storm, a dip buy pays less' }];
  const top = (rule.vol?.at(-1)?.x || 1300);
  let mid = 0;
  for (let v = 0; v <= top; v += Math.max(1, Math.round(top / 400))) if (feeOf(rule, v, 0, 'a2b') >= 10_000) { mid = v; break; }
  const sell = feeOf(rule, mid, -5000, 'a2b'), buy = feeOf(rule, mid, -5000, 'b2a');
  const p = (x) => x / 1e4;
  return [
    { v: p(feeOf(rule, 0, 0, 'a2b')), t: 'trade normally' },
    { v: p(rule.feeMax), t: 'panic sell, at most' },
    { v: p(buy), sell: p(sell), buy: p(buy), t: 'in a storm, a dip buy pays less' },
  ];
}
const fmtFee = (x) => feePct(x * 1e4);
// 0.1% to 10% on a log scale, as 0..1
const feeK = (x) => Math.max(0, Math.min(1, Math.log10(Math.max(0.1, x) / 0.1) / 2));

export function falls(section, { rule } = {}) {
  const stage = section?.querySelector('.f-stage');
  const cv = section?.querySelector('#fall');
  if (!stage || !cv) return;
  // the beats hide only once this runs: without it they stay readable
  document.documentElement.dataset.falls = '1';
  const ctx = cv.getContext('2d');
  const blocks = [...section.querySelectorAll('.fb')];
  const bar = section.querySelector('#m-prog');
  const blue = section.querySelector('.f-blue');
  const still = reduced();
  const line = waveLine();
  let W = 1, H = 1, dpr = 1, s = 1, narrow = false, raf = 0, inView = false, last = 0, p = 0, cur = -1;
  let chart = [], cw = 10, lineY = 0, armed = false, clock = 0, born = 0;
  let nextAt = 1.7, gap = 0.48, sustain = 0, shake = 0, heat = 0, glow = 0, pokeAt = 0, blueSet = -1, dawnSet = -1, relSet = -1;
  let sinkT = 0, dropsLeft = 0, dropAt = 0, ghosts = [], dbox = null, room = -1, flat = 0, dialVis = 0, lift = 0, layer = 0, q4 = 0, flSet = '';
  const pour = [], sparks = [], flashes = [], sunk = [], lights = [], settled = [];
  // "we built calm…" types itself in, a word at a time, as the line goes from choppy to mirror-flat
  const typed = section.querySelector('.fb-type');
  const words = [];
  if (typed) { const t = typed.textContent.trim().split(/\s+/); typed.textContent = ''; t.forEach((w, i) => { const sp = document.createElement('span'); sp.className = 'tw'; sp.textContent = w; typed.append(sp, i < t.length - 1 ? ' ' : ''); words.push(sp); }); }
  const DIALS = dialsOf(rule).map((d) => ({ ...d, k: 0, on: 0 }));
  const lines = [...section.querySelectorAll('.kl')];
  const total = WEIGHT.reduce((a, b) => a + b, 0);
  const starts = WEIGHT.map((_, i) => WEIGHT.slice(0, i).reduce((a, b) => a + b, 0) / total);
  const flash = document.createElement('canvas');
  flash.width = flash.height = 64;
  { const f = flash.getContext('2d'), g = f.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,175,175,1)'); g.addColorStop(0.45, 'rgba(229,72,77,.45)'); g.addColorStop(1, 'rgba(229,72,77,0)'); f.fillStyle = g; f.fillRect(0, 0, 64, 64); }

  // the line turns calm over the second line's stretch of scroll
  const calmOf = (q) => smooth(starts[1] + 0.01, starts[1] + (starts[2] - starts[1]) * 0.75, q);

  function layout() {
    const r = cv.getBoundingClientRect();
    dpr = Math.min(devicePixelRatio || 1, 1.5);
    W = Math.max(1, r.width); H = Math.max(1, r.height);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    narrow = W < 900;
    s = Math.max(0.6, Math.min(1.3, H / 900));
    line.resize(W);
    lineY = H * (narrow ? 0.5 : 0.66);
    stage.style.setProperty('--fl', `${((lineY / H) * 100).toFixed(2)}%`);
    // the waterfall runs the full height, from the top of the screen down to the line
    const box = narrow
      ? { x0: W * 0.1, x1: W * 0.8, y0: Math.max(80, H * 0.1), y1: lineY - 26 * s }
      : { x0: W * 0.52, x1: Math.min(W * 0.9, W * 0.52 + 720), y0: Math.max(96, H * 0.11), y1: lineY - 34 * s };
    const k = path(narrow ? 13 : 17);
    const dxc = (box.x1 - box.x0) / (k.length - 1);
    cw = Math.max(6, Math.min(18, dxc * 0.62));
    const Y = (v) => box.y0 + v * (box.y1 - box.y0);
    chart = k.map((c, i) => ({ x: box.x0 + i * dxc, o: Y(c.o), c: Y(c.c), hi: Y(c.hi), lo: Y(c.lo), red: c.red, at: printAt(i) }));
    // ghost charts behind it: every other coin's waterfall, the same shape, faint
    ghosts = [[-0.34, 0.55, 0.12, 11], [0.3, 0.7, 0.2, 9], [-0.12, 0.42, 0.05, 15]].map(([dx, sc, dy, D]) => {
      const g = path(D), gw = (box.x1 - box.x0) * sc, gx = box.x0 + (box.x1 - box.x0) * (0.5 + dx) - gw / 2;
      const gy0 = box.y0 + (box.y1 - box.y0) * dy, gy1 = box.y1;
      const gd = gw / (g.length - 1);
      return g.map((c, i) => ({ x: gx + i * gd, o: gy0 + c.o * (gy1 - gy0), c: gy0 + c.c * (gy1 - gy0), w: Math.max(3, gd * 0.55), red: c.red }));
    });
    // the dials sit to the right of the words on a wide screen
    dbox = narrow ? box : { ...box, x0: Math.max(box.x0, Math.min(W * 0.64, 60 + Math.min(820, W * 0.58) + 40)), x1: Math.min(W * 0.94, box.x1 + 60) };
    if (still) drawStill(); else draw();
  }

  function progress() {
    const r = section.getBoundingClientRect();
    const span = r.height - innerHeight;
    return span > 0 ? Math.max(0, Math.min(1, -r.top / span)) : 0;
  }
  // the scene starts when it is mostly on screen, and resets once it is left well behind, above
  function arm() {
    const top = section.getBoundingClientRect().top;
    if (!armed && top < innerHeight * 0.35) { armed = true; born = clock; nextAt = 1.7; gap = 0.48; sustain = 0; }
    else if (armed && top > innerHeight * 0.75) {
      armed = false; cur = -1;
      pour.length = sparks.length = flashes.length = sunk.length = 0;
      line.calm();
      blocks.forEach((b) => b.classList.remove('on', 'past'));
      settled.length = lights.length = 0; layer = 0; lift = 0;
    }
  }
  function setText() {
    let k = -1;
    if (armed) { k = 0; for (let i = 0; i < starts.length; i++) if (p >= starts[i]) k = i; }
    if (k !== cur) {
      const from = cur;
      cur = k;
      blocks.forEach((b, i) => { b.classList.toggle('on', i === k); b.classList.toggle('past', k >= 0 && i < k); b.inert = !still && i !== k; });
      if (k === 1 && from === 0) shake = 0.8;
      if (k >= 1 && sinkT === 0) { sinkT = 0.001; for (const c of pour) { c.vx = 0; c.vy = 0; c.frozen = 0.35; } }
      if (k <= 0) sinkT = 0;
      if (blocks[k]?.dataset.beat === 'panic' && from < k) { dropsLeft = narrow ? 30 : 46; dropAt = 0; }
    }
    if (cur === 4) q4 = Math.max(0, Math.min(1, ((p - starts[4]) / (starts[5] - starts[4])) * 1.25));
    else q4 = cur > 4 ? 1 : 0;
    const nOn = Math.round(q4 * words.length);
    words.forEach((w, i) => w.classList.toggle('on', i < nOn));
    // "the fee reads the room": its three lines light one after another, each with its dial
    let r = -1;
    if (cur === 2) { const q = (p - starts[2]) / (starts[3] - starts[2]); r = Math.min(2, Math.floor(q * 3.3)); }
    if (r !== room) { room = r; lines.forEach((l, i) => { l.classList.toggle('on', i === r); l.classList.toggle('done', r > i); }); }
  }

  function spawn(x, y, h, vx) { pour.push({ x, y, vx, vy: 12 * s, w: cw * 0.92, h }); }
  function dropOne() { const c = { w: cw * (0.4 + rand(clock * 5.3) * 0.4) }; spawn(W * (narrow ? 0.08 + rand(clock * 3.1) * 0.84 : 0.4 + rand(clock * 3.1) * 0.55), hy0() - (160 + rand(clock) * 260) * s, (8 + rand(clock * 2) * 14) * s, 0); pour.at(-1).w = c.w; }
  // the horizon rises a little with each beat after the change
  const hy0 = () => lineY - lift;
  function impact(c, y) {
    const k = c.h / (24 * s);
    line.hit(c.x, 190 * s * k, narrow ? 2 : 3);
    const n = 10 + Math.round(rand(clock * 3.3) * 6);
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (rand(clock * 5 + i) - 0.5) * 1.7;
      const sp = (90 + rand(clock * 9 + i * 1.3) * 190) * s * (0.8 + k * 0.3);
      sparks.push({ x: c.x + (rand(i + clock) - 0.5) * c.w, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.42 + rand(i * 2.7 + clock) * 0.3, t: 0, r: (1.1 + rand(i * 4.1) * 1.1) * Math.max(0.8, s) });
    }
    flashes.push({ x: c.x, t: 0, k });
    sunk.push({ x: c.x, y, w: c.w, h: c.h, t: 0 });
    // after the change, a panic's money turns into blue light, sinking into the pool
    if (calmOf(p) > 0.5) { heat = Math.max(heat, 0.35); for (let i = 0; i < 2; i++) lights.push({ x: c.x + (rand(clock * 7 + i) - 0.5) * c.w * 2, y: y + 6 * s, vy: (40 + rand(clock + i * 3) * 50) * s, r: (5 + rand(clock * 5 + i) * 8) * s, t: 0, rest: (54 + rand(clock * 3 + i) * 34) * s }); }
  }

  function step(dt) {
    clock += dt;
    const calm = calmOf(p);
    const t = clock - born;
    // the pour, only while the waterfall line is up
    if (armed && cur === 0 && chart.length && t > nextAt) {
      const L = chart.at(-1);
      const h = (narrow ? 0.75 : 1) * (22 + rand(clock * 13.7) * 14 + (0.48 - gap) * 30) * s;
      spawn(L.x + cw * 0.2, L.c - h / 2, h, (26 + rand(clock * 7.1) * 34) * s * (narrow ? 0.75 : 1));
      gap = Math.max(0.11, gap * 0.86);
      if (gap <= 0.11) sustain += gap;
      if (sustain > 2.6) { sustain = 0; gap = 0.5; nextAt = t + 0.9; } else nextAt = t + gap;
    } else if (cur !== 0) nextAt = Math.max(nextAt, t + 0.4);
    const g = 2100 * s;
    for (let i = pour.length - 1; i >= 0; i--) {
      const c = pour[i];
      c.vy += g * dt; c.x += c.vx * dt; c.y += c.vy * dt;
      const ly = hy0() + line.y(c.x);
      if (c.y + c.h / 2 >= ly) { impact(c, ly); pour.splice(i, 1); }
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const q = sparks[i];
      q.t += dt; q.vy += 1300 * s * dt; q.x += q.vx * dt; q.y += q.vy * dt;
      if (q.t > q.life || q.y > hy0() + line.y(q.x) + 2) sparks.splice(i, 1);
    }
    for (let i = flashes.length - 1; i >= 0; i--) { flashes[i].t += dt; if (flashes[i].t > 0.45) flashes.splice(i, 1); }
    for (let i = sunk.length - 1; i >= 0; i--) { sunk[i].t += dt; if (sunk[i].t > 0.5) sunk.splice(i, 1); }
    if (shake > 0) { line.shake(70 * s * (shake / 0.8) ** 1.5, clock); shake -= dt; }
    // on the dials' beat the chart finishes sinking fast: one layer at a time, never candles over dials
    if (sinkT > 0) sinkT += dt * (cur >= 2 ? 4 : 1);
    for (const c of pour) if (c.frozen > 0) { c.frozen -= dt; if (c.frozen <= 0) c.vy = 30 * s; }
    if (dropsLeft > 0 && cur >= 3 && clock > dropAt) { dropOne(); dropsLeft--; dropAt = clock + 0.04 + rand(clock) * 0.08; }
    for (let i = lights.length - 1; i >= 0; i--) {
      const q = lights[i]; q.t += dt; q.y += q.vy * dt; q.vy = Math.max(6 * s, q.vy * 0.97);
      // each light comes to rest in the layer under the line; the layer glows brighter with every one
      if (q.y - hy0() >= q.rest) { lights.splice(i, 1); if (settled.length < 160) settled.push({ x: q.x, d: q.rest, r: q.r * 0.8, ph: rand(q.x) * 6.28 }); layer = Math.min(1, layer + 0.03); }
    }
    lift += ((cur >= 2 ? Math.min(3, cur - 1) * 0.025 * H : 0) - lift) * Math.min(1, dt * 1.2);
    for (const d of DIALS) d.k += ((DIALS.indexOf(d) <= room ? 1 : 0) - d.k) * Math.min(1, dt * (room < 0 ? 7 : 3));
    for (const d of DIALS) d.on += ((DIALS.indexOf(d) === room ? 1 : 0) - d.on) * Math.min(1, dt * 4);
    flat += ((blocks[cur]?.dataset.beat === 'hold' ? 1 : cur === 4 ? q4 : 0) - flat) * Math.min(1, dt * 2);
    // choppy at the start of "we built calm…", settling as it types in
    if (cur === 4 && q4 < 0.85 && rand(clock * 17.3) < 0.35) line.hit(rand(clock * 9.1) * W, (1 - q4) * 26 * s, 2);
    dialVis += ((cur === 2 && sinkT > 2.6 ? 1 : 0) - dialVis) * Math.min(1, dt * 6);
    heat = Math.max(0, heat - dt * 0.7);
    const want = blocks[cur]?.dataset.beat === 'hold' ? 1 : 0;
    glow += (want - glow) * Math.min(1, dt * 2.5);
    line.step(dt, 2.2 + calm * 10 + flat * 40, 34 * s);
  }

  function draw() {
    const calm = calmOf(p);
    const col = mix(mix(RED, BLUE, calm), RED, heat * 0.85);
    const hy = hy0();
    const t = clock - born;
    // the words ride with the horizon
    const fl = ((hy / H) * 100).toFixed(1);
    if (fl !== flSet) { flSet = fl; stage.style.setProperty('--fl', `${fl}%`); }
    ctx.clearRect(0, 0, W, H);
    if (blue && Math.abs(calm - blueSet) > 0.004) { blueSet = calm; blue.style.opacity = calm.toFixed(3); }
    // sunrise: over the last part of the final beat the night water and the rule give way to the
    // game's day sky, its sun coming up where the game's sun sits, so the pin releases into daylight
    const dawn = still ? 0 : smooth(starts[5] + (1 - starts[5]) * 0.6, 1, p), night = 1 - dawn;
    if (Math.abs(dawn - dawnSet) > 0.003) { dawnSet = dawn; stage.style.setProperty('--dawn', dawn.toFixed(3)); }
    // the release: how far the pinned stage has scrolled away (0 while pinned, 1 half a screen later)
    const rel = still ? 0 : Math.max(0, Math.min(1, (innerHeight - section.getBoundingClientRect().bottom) / (innerHeight * 0.5)));
    if (Math.abs(rel - relSet) > 0.003) { relSet = rel; stage.style.setProperty('--rel', rel.toFixed(3)); }
    // the line's dips and rises: sky where it dips below its rest, water where it rises above
    const pts = line.points();
    ctx.fillStyle = rgb(mix([72, 15, 21], [20, 48, 70], calm), night);
    ctx.beginPath(); ctx.moveTo(0, hy);
    for (let i = 0; i < pts.n; i++) ctx.lineTo(i * pts.dx, hy + Math.max(0, pts.d[i]));
    ctx.lineTo(W, hy); ctx.closePath(); ctx.fill();
    ctx.fillStyle = rgb(mix([52, 11, 17], [12, 32, 50], calm), night);
    ctx.beginPath(); ctx.moveTo(0, hy);
    for (let i = 0; i < pts.n; i++) ctx.lineTo(i * pts.dx, hy + Math.min(0, pts.d[i]));
    ctx.lineTo(W, hy); ctx.closePath(); ctx.fill();
    // the ghost charts, faint, behind the main one
    const ghostA = still ? 0.16 : armed ? 0.16 * (1 - calm) : 0;
    if (ghostA > 0.005) {
      for (const g of ghosts) for (const c of g) {
        ctx.fillStyle = rgb(c.red ? RED : MUTE, ghostA * (c.red ? 1 : 0.7));
        ctx.fillRect(c.x - c.w / 2, Math.min(c.o, c.c), c.w, Math.max(1.5, Math.abs(c.c - c.o)));
      }
    }
    // the chart: once the math changes it stops, then is pulled under the line
    const sinkY = sinkT > 0.35 ? (sinkT - 0.35) ** 2 * 1100 * s : 0;
    const chartA = still ? 1 : armed ? (sinkT > 0 ? Math.max(0, 1 - (sinkT - 0.35) * 0.45) : 1 - calm * 0.5) : 0;
    if (chartA > 0.01) {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, W, hy + 1); ctx.clip();
      ctx.translate(0, sinkY);
      ctx.globalAlpha = chartA;
      const red = mix(RED, BLUE, calm * 0.6);
      for (const c of chart) {
        const k = still ? 1 : smooth(c.at, c.at + 0.16, t);
        if (k <= 0) continue;
        const cc = c.red ? red : MUTE;
        const bot = c.o + (c.c - c.o) * k;
        ctx.fillStyle = rgb(cc, 0.75 * k);
        const wt = Math.min(c.hi, c.o), wb = c.o + (c.lo - c.o) * k;
        ctx.fillRect(c.x - 0.75, wt, 1.5, Math.max(1, wb - wt));
        ctx.fillStyle = rgb(cc, c.red ? 0.95 : 0.6);
        ctx.fillRect(c.x - cw / 2, Math.min(c.o, bot), cw, Math.max(2, Math.abs(bot - c.o)));
      }
      ctx.globalAlpha = 1;
      ctx.restore();
    }
    // the panic's money, sinking into the pool as blue light and settling in a glowing layer
    if (layer > 0.01 || settled.length) {
      ctx.globalCompositeOperation = 'lighter';
      const ly = hy + 72 * s, lg = ctx.createLinearGradient(0, ly - 40 * s, 0, ly + 50 * s);
      lg.addColorStop(0, 'rgba(110,155,192,0)'); lg.addColorStop(0.5, `rgba(120,180,225,${(0.34 * layer).toFixed(3)})`); lg.addColorStop(1, 'rgba(110,155,192,0)');
      ctx.fillStyle = lg; ctx.fillRect(0, ly - 40 * s, W, 90 * s);
      for (const q of settled) {
        const a = 0.28 + 0.12 * Math.sin(clock * 1.3 + q.ph), y = hy + q.d + Math.sin(clock * 0.7 + q.ph) * 2 * s;
        const g = ctx.createRadialGradient(q.x, y, 0, q.x, y, q.r * 2);
        g.addColorStop(0, `rgba(190,228,250,${a.toFixed(3)})`); g.addColorStop(1, 'rgba(110,155,192,0)');
        ctx.fillStyle = g; ctx.fillRect(q.x - q.r * 2, y - q.r * 2, q.r * 4, q.r * 4);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    if (lights.length) {
      ctx.globalCompositeOperation = 'lighter';
      for (const q of lights) {
        const a = Math.min(1, q.t * 3) * 0.6, r = q.r * (1 + Math.min(1, q.t) * 0.3);
        const g = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, r);
        g.addColorStop(0, `rgba(170,215,245,${a.toFixed(3)})`); g.addColorStop(1, 'rgba(110,155,192,0)');
        ctx.fillStyle = g; ctx.fillRect(q.x - r, q.y - r, r * 2, r * 2);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    // "the fee reads the room": three dials over the water
    if (dbox && dialVis > 0.01) drawDials();
    // the pour
    for (const c of pour) {
      ctx.fillStyle = rgb(RED, 0.6);
      ctx.fillRect(c.x - 0.6, c.y - c.h / 2 - 5 * s, 1.2, c.h + 10 * s);
      ctx.fillStyle = rgb(RED, 0.95);
      ctx.fillRect(c.x - c.w / 2, c.y - c.h / 2, c.w, c.h);
    }
    // candles that just went under, dissolving
    for (const k of sunk) {
      const a = 1 - k.t / 0.5;
      ctx.fillStyle = rgb(RED, 0.45 * a * a);
      ctx.fillRect(k.x - k.w / 2, k.y + k.t * 70 * s, k.w, k.h * (0.4 + a * 0.6) * 0.6);
    }
    // the line: a wide soft glow, then the crisp rule
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const rule = new Path2D();
    rule.moveTo(0, hy + pts.d[0]);
    for (let i = 1; i < pts.n; i++) rule.lineTo(i * pts.dx, hy + pts.d[i]);
    ctx.strokeStyle = rgb(col, (0.16 + glow * 0.14) * night); ctx.lineWidth = (10 + glow * 10) * Math.max(0.8, s); ctx.stroke(rule);
    ctx.strokeStyle = rgb(mix(col, [255, 255, 255], 0.18 + glow * 0.2), night); ctx.lineWidth = 2.2 + glow; ctx.stroke(rule);
    // splashes
    for (const f of flashes) {
      const q = f.t / 0.45, w = (14 + q * 70) * s * (0.8 + f.k * 0.3);
      ctx.globalAlpha = 0.55 * (1 - q);
      ctx.drawImage(flash, f.x - w, hy - w * 0.22, w * 2, w * 0.44);
    }
    ctx.fillStyle = rgb(mix([255, 180, 180], [200, 225, 240], calm * (1 - heat)));
    for (const q of sparks) {
      ctx.globalAlpha = Math.max(0, 1 - q.t / q.life);
      ctx.fillRect(q.x - q.r, q.y - q.r, q.r * 2, q.r * 2);
    }
    ctx.globalAlpha = 1;
  }

  function drawDials() {
    // a phone shows the two plain dials; the storm's sell / dip-buy pair is for wide screens
    const show = narrow ? DIALS.filter((d) => d.sell == null) : DIALS;
    const n = show.length, span = dbox.x1 - dbox.x0;
    // wide: three across, above the line. narrow: stacked, a dial on the left and its words beside it
    const R = narrow ? Math.min(28, (lineY - dbox.y0) / 8.2) : Math.min(64, span / (n * 2.6)) * Math.max(0.85, s);
    const rowH = narrow ? (lineY - 24 - dbox.y0) / n : 0;
    const fsW = Math.round(narrow ? 12.5 : Math.max(11, R * 0.2));
    show.forEach((d, i) => {
      const cx = narrow ? dbox.x0 + R + 4 : dbox.x0 + span * ((i + 0.5) / n);
      const cy = narrow ? dbox.y0 + rowH * (i + 0.5) : hy0() - R * 0.5 - 30 * s;
      const col = i === 1 ? RED : BLUE;
      ctx.globalAlpha = dialVis * (0.3 + d.k * 0.7);
      ctx.lineCap = 'round';
      if (d.sell != null) {
        // the same storm, side by side: what a sell pays, and what a dip buy pays
        const hMax = narrow ? R * 1.5 : R * 1.4, bw = narrow ? R * 0.42 : R * 0.34, base = cy + R * 0.62;
        [[d.sell, RED, 'sell', -1], [d.buy, [143, 211, 232], 'dip buy', 1]].forEach(([v, c, w, sd]) => {
          const h = hMax * (v / Math.max(d.sell, d.buy)) * d.k, x = cx + sd * (narrow ? R * 0.32 : R * 0.5) - bw / 2;
          ctx.fillStyle = 'rgba(169,203,230,.12)'; ctx.fillRect(x, base - hMax, bw, hMax);
          ctx.fillStyle = rgb(c, 0.9); ctx.shadowColor = rgb(c, 0.7); ctx.shadowBlur = 6 + d.on * 10;
          ctx.fillRect(x, base - h, bw, h); ctx.shadowBlur = 0;
          ctx.textAlign = 'center'; ctx.fillStyle = rgb(mix(c, [255, 255, 255], 0.35));
          if (!narrow) { ctx.font = `650 ${Math.round(R * 0.22)}px Inter, system-ui, sans-serif`; ctx.fillText(`${v.toFixed(2)}%`, x + bw / 2, base - hMax - 6); }
          if (!narrow) { ctx.fillStyle = 'rgba(244,247,249,.92)'; ctx.font = `500 ${fsW}px Inter, system-ui, sans-serif`; ctx.fillText(w, x + bw / 2, base + fsW + 4); }
        });
      } else {
        const a0 = Math.PI * 0.85, a1 = Math.PI * 2.15, kk = feeK(d.v) * d.k;
        ctx.strokeStyle = 'rgba(169,203,230,.16)'; ctx.lineWidth = (narrow ? 5 : 7) * Math.max(0.8, s);
        ctx.beginPath(); ctx.arc(cx, cy, R, a0, a1); ctx.stroke();
        ctx.strokeStyle = rgb(col, 0.95); ctx.shadowColor = rgb(col, 0.8); ctx.shadowBlur = 10 + d.on * 18;
        ctx.beginPath(); ctx.arc(cx, cy, R, a0, a0 + (a1 - a0) * Math.max(0.001, kk)); ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.textAlign = 'center';
        ctx.fillStyle = rgb(mix(col, [255, 255, 255], 0.35));
        const ft = fmtFee(d.v); // "0.0653%" is two characters longer than the dial was drawn for
        ctx.font = `650 ${Math.round(R * 0.46 * Math.min(1, 5.4 / ft.length))}px Inter, system-ui, sans-serif`;
        ctx.fillText(ft, cx, cy + R * 0.16);
      }
      // the words: under the dial when wide, beside it when narrow
      ctx.fillStyle = 'rgba(244,247,249,.96)'; ctx.shadowColor = 'rgba(0,8,16,.85)'; ctx.shadowBlur = 6;
      ctx.font = `500 ${fsW}px Inter, system-ui, sans-serif`;
      const words = narrow && d.sell != null ? [`in a storm: sell ${d.sell.toFixed(2)}%`, `dip buy ${d.buy.toFixed(2)}%, a little less`] : d.t.split(', ');
      if (narrow) {
        ctx.textAlign = 'left';
        words.forEach((w, j) => ctx.fillText(w, cx + R + 18, cy - (words.length - 1) * 8 + j * 16 + 4));
      } else {
        ctx.textAlign = 'center';
        if (d.sell != null) ctx.fillText(d.t, cx, cy + R * 0.62 - R * 1.4 - R * 0.22 - 16);
        else words.forEach((w, j) => ctx.fillText(w, cx, cy + R * 0.62 + j * Math.max(13, R * 0.26)));
      }
      ctx.textAlign = 'left'; ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
    });
  }

  // reduced motion: one still frame with the whole story in it, a few candles mid-fall and a splash
  function drawStill() {
    const L = chart.at(-1);
    if (!L) return;
    born = -10; clock = 0; p = 0;
    pour.length = sparks.length = flashes.length = sunk.length = 0;
    line.calm();
    const fall = lineY - L.c;
    for (let i = 0; i < 4; i++) {
      const q = 0.18 + i * 0.22, h = (16 + i * 5) * s;
      pour.push({ x: L.x + cw * 0.2 + q * 26 * s, y: L.c + fall * q * q, vx: 0, vy: 0, w: cw * 0.92, h });
    }
    line.hit(L.x + 40 * s, 240 * s); line.step(0.25, 2.2, 34 * s);
    for (let i = 0; i < 9; i++) { const a = -Math.PI / 2 + (i / 8 - 0.5) * 1.5; sparks.push({ x: L.x + 40 * s + Math.cos(a) * 18 * s, y: lineY + Math.sin(a) * 22 * s, vx: 0, vy: 0, life: 1, t: 0.25, r: 1.6 }); }
    draw();
  }

  function frame(now) {
    raf = 0;
    if (!inView) return;
    const dt = Math.min(0.1, last ? (now - last) / 1000 : 0.016);
    last = now;
    p = progress(); arm(); setText();
    step(dt); draw();
    raf = requestAnimationFrame(frame);
  }

  // a pointer over the scene nudges the line
  stage.addEventListener('pointermove', (e) => {
    if (still) return;
    const now = performance.now();
    if (now - pokeAt < 60) return;
    pokeAt = now;
    const r = cv.getBoundingClientRect();
    line.hit(e.clientX - r.left, 30 * s, 2);
  }, { passive: true });

  if (still) {
    section.classList.add('still');
    blocks.forEach((b) => b.classList.add('on'));
    layout();
    new ResizeObserver(() => layout()).observe(cv);
    return;
  }
  layout();
  new ResizeObserver(() => layout()).observe(cv);
  new IntersectionObserver((es) => {
    inView = es[0].isIntersecting;
    if (inView && !raf) { last = 0; raf = requestAnimationFrame(frame); }
  }, { rootMargin: '60px' }).observe(section);
}
