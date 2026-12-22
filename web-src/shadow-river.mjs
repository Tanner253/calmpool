// the shadow fee, drawn: a river of real PumpSwap trades. Time runs left to right, the fee runs up a log
// scale. The surface of the water is the fee calm's rule asks for: a trade pushes it up, and it relaxes as the
// rule's memory halves. Every trade is a drop sized by its SOL, falling to the fee it would have paid. The flat
// line is the fee PumpSwap really charged. Quiet stretches are cut short, and marked where they are.
// One canvas, no DOM, nothing drawn while it is off screen or the tab is hidden.
import { reduced } from './ui.mjs';
import { feePct } from './fee-format.mjs';
import { waveLine } from './line.mjs';
import { feeAt } from './shadow.mjs';

const PX_SLOT = 0.1; // a half-life of 127 slots is 13 px
const QUIET = 1400; // slots: a longer gap is drawn this long (about 5 minutes)
const LO = 450, HI = 135_000; // the fee axis, ppm, log
const SPEED = 170; // px a second when playing
const LEAD = -72; // the first trade starts clear of the axis labels
const FALL = 0.5; // seconds a drop takes to land
const BLUE = [120, 172, 214], RED = [240, 88, 92];
const mix = (t, a = 1) => `rgba(${BLUE.map((v, i) => Math.round(v + (RED[i] - v) * t)).join(',')},${a})`;
const heat = (ppm) => Math.max(0, Math.min(1, Math.log(ppm / 6000) / Math.log(10)));
export const feeText = (ppm) => { const v = ppm / 1e4; return v < 1 ? feePct(ppm) : `${Number(v.toFixed(v >= 10 ? 1 : 2))}%`; };
const FONT = 'Inter, system-ui, sans-serif';

/** The scale for a tape of any pace: PX_SLOT unless its trades would sit on top of each other, then wide enough to
 *  tell them apart. least: the px between two trades of one block; quiet: slots, so a shortened gap keeps its width. */
export function pace(done) {
  const slots = done.length > 1 ? done.at(-1).slot - done[0].slot : 0, px = Math.min(3, Math.max(PX_SLOT, (done.length * 6) / Math.max(1, slots)));
  return px > PX_SLOT ? { px, quiet: Math.round((QUIET * PX_SLOT) / px), least: 2.4 } : {};
}
/** Where everything sits along the river, in px: xs[i] a trade, cuts the shortened gaps, line the fee between. */
export function layout(done, rule, { px = PX_SLOT, quiet = QUIET, least = 0.8 } = {}) {
  const xs = [], cuts = [], line = []; // line: [x, ppm]
  let x = 0;
  done.forEach((t, i) => {
    if (i) {
      const p = done[i - 1], gap = t.slot - p.slot, shown = Math.min(gap, quiet);
      const x0 = x, hl = rule.halfLife;
      x += Math.max(shown * px, least);
      const rise = Math.min(3, (x - x0) * 0.5);
      let at = feeAt(rule, p, p.slot);
      line.push([x0 + rise, at]);
      // the memory halves on the rule's own clock: a point at each halving, half way between the steps
      for (let s = Number(p.after.anchor) + hl; s < p.slot + shown; s += hl) {
        if (s <= p.slot) continue;
        const next = feeAt(rule, p, s);
        const hx = x0 + (s - p.slot) * px;
        if (hx > x0 + rise && hx < x - 0.5) line.push([hx, Math.sqrt(at * next)]);
        at = next;
      }
      if (gap > shown) cuts.push({ x: x - 26, sec: t.t - p.t });
    }
    xs.push(x);
    line.push([x, i ? feeAt(rule, done[i - 1], t.slot) : t.fee]);
  });
  const last = done.at(-1);
  if (last) {
    let at = feeAt(rule, last, last.slot);
    line.push([x + 3, at]);
    for (let s = Number(last.after.anchor) + rule.halfLife, k = 0; k < 8; s += rule.halfLife, k++) { if (s <= last.slot) continue; const n = feeAt(rule, last, s); line.push([x + (s - last.slot) * px + 3, Math.sqrt(at * n)]); at = n; }
  }
  // the points to one value a px, monotone between them so it never overshoots a real fee
  const W = Math.ceil(x) + 1, col = new Float32Array(Math.ceil(line.at(-1)?.[0] ?? 0) + 1);
  const P = line.filter((p, i) => !i || p[0] > line[i - 1][0]).map(([a, b]) => [a, Math.log(b)]);
  const n = P.length, d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((P[i + 1][1] - P[i][1]) / (P[i + 1][0] - P[i][0]));
  for (let i = 0; i < n; i++) m.push(i === 0 || i === n - 1 ? 0 : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]));
  for (let i = 0, k = 0; k < col.length; k++) {
    while (i < n - 2 && P[i + 1][0] < k) i++;
    if (n < 2) { col[k] = P[0]?.[1] ?? 0; continue; }
    const h = P[i + 1][0] - P[i][0], u = Math.max(0, Math.min(1, (k - P[i][0]) / h)), u2 = u * u, u3 = u2 * u;
    col[k] = (2 * u3 - 3 * u2 + 1) * P[i][1] + (u3 - 2 * u2 + u) * h * m[i] + (-2 * u3 + 3 * u2) * P[i + 1][1] + (u3 - u2) * h * m[i + 1];
  }
  for (let k = 0; k < col.length; k++) col[k] = Math.exp(col[k]);
  return { xs, cuts, col, width: W, px, quiet };
}
export const radius = (sol) => Math.min(24, 2.2 + 6.4 * Math.sqrt(sol / 1e9));

export function river(cv, { compact = false, onHead = null, onState = null, onPick = null } = {}) {
  const ctx = cv.getContext('2d');
  const wave = waveLine();
  let W = 0, H = 0, dpr = 1, done = [], L = { xs: [], cuts: [], col: new Float32Array(1), width: 0 }, sum = null, pump = 12_500, mixed = false, peak = true, low = false, tick = 300, thin = 1; // thin: smaller drops where trades crowd
  let cam = 0, camTo = 0, head = 0, playing = false, stopAt = Infinity, after = null, sel = -1, hover = -1, seen = -1;
  let raf = 0, lastT = 0, onScreen = false, grad = null, fill = null, ripples = [], stepT = 0, clock = 0;
  const rad = (t) => Math.max(2, radius(t.sol) * thin);
  const pad = () => ({ t: compact ? 14 : 26, b: compact ? 12 : 30, r: compact ? 0 : 0 });
  const y = (ppm) => { const p = pad(); return p.t + (H - p.t - p.b) * (1 - Math.log(Math.max(LO, Math.min(HI, ppm)) / LO) / Math.log(HI / LO)); };
  const feeCol = (x) => L.col[Math.max(0, Math.min(L.col.length - 1, Math.round(x)))];
  const tail = () => Math.min(110, W * 0.16); // open water past the last trade
  const maxCam = () => Math.max(LEAD, L.width + tail() - W);
  const clampCam = (c) => Math.max(LEAD, Math.min(maxCam(), c));

  function size() {
    const r = cv.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const keep = cam + W * 0.6;
    dpr = Math.min(2, devicePixelRatio || 1);
    W = r.width; H = r.height;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    wave.resize(W);
    grad = ctx.createLinearGradient(0, y(100_000), 0, y(600));
    fill = ctx.createLinearGradient(0, y(100_000), 0, H);
    for (const [s, p] of [[0, 100_000], [0.2, 45_000], [0.42, 14_000], [0.55, 8000], [1, 600]]) grad.addColorStop(s, mix(heat(p)));
    fill.addColorStop(0, mix(1, 0.62)); fill.addColorStop(0.34, mix(0.55, 0.36)); fill.addColorStop(0.6, mix(0, 0.26)); fill.addColorStop(1, mix(0, 0.03));
    camTo = cam = clampCam(keep - W * 0.6);
    draw(0);
  }

  // text with a dark halo, so it reads over water and drops alike
  function label(t, x, yy, { align = 'left', color = 'rgba(238,240,238,.92)', size: s = 12, weight = 500 } = {}) {
    ctx.font = `${weight} ${s}px ${FONT}`; ctx.textAlign = align; ctx.textBaseline = 'middle';
    ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(6,16,25,.86)'; ctx.strokeText(t, x, yy);
    ctx.fillStyle = color; ctx.fillText(t, x, yy);
  }
  const wide = (t) => { ctx.font = `500 12px ${FONT}`; return ctx.measureText(t).width; }; // a label's width at its usual size
  function drop(x, yy, r, t, a) {
    const h = heat(t.fee);
    ctx.globalAlpha = a;
    ctx.beginPath(); ctx.arc(x, yy, r + 1.6, 0, 7); ctx.fillStyle = '#081723'; ctx.fill();
    ctx.beginPath(); ctx.arc(x, yy, t.sell ? Math.max(1.4, r - 1) : r, 0, 7);
    if (t.sell) { ctx.fillStyle = mix(h, 0.22); ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = mix(h); ctx.stroke(); }
    else { ctx.fillStyle = mix(h); ctx.fill(); }
    if (r > 6) { ctx.beginPath(); ctx.arc(x - r * 0.3, yy - r * 0.34, r * 0.2, 0, 7); ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.fill(); }
    ctx.globalAlpha = 1;
  }

  function draw(dt) {
    if (!W) return;
    const p = pad(), still = reduced();
    clock += dt;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!done.length) return;
    const swell = still ? () => 0 : (x) => 1.1 * Math.sin((x + cam) * 0.021 + clock * 1.1) + 0.7 * Math.sin((x + cam) * 0.047 - clock * 0.8);
    const lineY = (sx) => y(feeCol(sx + cam)) + wave.y(Math.max(0, Math.min(W, sx))) + swell(sx);
    const x0 = Math.max(0, -cam), x1 = Math.min(W, head - cam); // the water's visible part, up to the playhead
    const i0 = Math.max(0, lower(cam - 30)), i1 = lower(cam + W + 30);

    // the axis: 0.1%, 1%, 10%
    if (!compact) for (const g of [1000, 10_000, 100_000]) { ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.fillRect(0, Math.round(y(g)), W, 1); }
    // the warm-up: water that is only filling the memory
    const warmN = done.findIndex((t) => !t.warm), warmX = warmN < 0 ? L.width : warmN ? (L.xs[warmN - 1] + L.xs[warmN]) / 2 : -1e9;
    // where a drop falls from: the sky; or, on a river far below PumpSwap's line, just above where it lands, so the
    // drops on their way down never draw a climb the fee did not make
    const sky = (ty) => (low ? Math.max(p.t - 14, ty - 40) : p.t - 14);
    // rain: a thin thread from the sky to each drop
    for (let i = i0; i < i1; i++) {
      const x = L.xs[i] - cam;
      if (L.xs[i] > head) break;
      const t = done[i], h = heat(t.fee);
      ctx.fillStyle = mix(h, (t.warm ? 0.05 : 0.1) + 0.1 * h);
      const y0 = low ? sky(y(t.fee)) : p.t - 8;
      ctx.fillRect(x - 0.5, y0, 1, Math.max(0, y(t.fee) - y0));
    }
    // the water: depth, a second line under the surface, and the surface
    if (x1 > x0) {
      const path = (off) => { ctx.beginPath(); for (let x = x0; ; x = Math.min(x1, x + 1.5)) { const yy = lineY(x) + off; if (x === x0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy); if (x >= x1) break; } };
      path(0); ctx.lineTo(x1, H); ctx.lineTo(x0, H); ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
      ctx.lineJoin = 'round'; ctx.strokeStyle = grad;
      path(9); ctx.globalAlpha = 0.16; ctx.lineWidth = 1.5; ctx.stroke();
      path(20); ctx.globalAlpha = 0.09; ctx.stroke();
      path(0); ctx.globalAlpha = 0.2; ctx.lineWidth = 9; ctx.stroke();
      ctx.globalAlpha = 1; ctx.lineWidth = 2.4; ctx.stroke();
    }
    // PumpSwap's fee, flat; or, where it charged more than one rate, a dash at each trade's own
    const py = y(pump);
    if (mixed) for (let i = i0; i < i1 && L.xs[i] <= head; i++) {
      const x = L.xs[i] - cam, yy = y(done[i].bps * 100);
      ctx.fillStyle = 'rgba(6,16,25,.6)'; ctx.fillRect(x - 4, yy - 2, 8, 4);
      ctx.fillStyle = '#f3e2be'; ctx.fillRect(x - 3, yy - 1, 6, 2);
    } else {
      ctx.fillStyle = 'rgba(6,16,25,.55)'; ctx.fillRect(0, py - 2, W, 4);
      ctx.fillStyle = 'rgba(243,226,190,.9)'; ctx.fillRect(0, py - 0.75, W, 1.5);
    }
    // the shortened quiets
    for (const c of L.cuts) {
      const x = c.x - cam;
      if (x < -60 || x > W + 60 || c.x > head) continue;
      ctx.strokeStyle = 'rgba(232,236,238,.28)'; ctx.lineWidth = 1; ctx.setLineDash([2, 5]); ctx.beginPath(); ctx.moveTo(x, p.t); ctx.lineTo(x, H - p.b); ctx.stroke(); ctx.setLineDash([]);
      if (compact || x < 0 || x > W) continue;
      const q = `${c.sec >= 5400 ? `${(c.sec / 3600).toFixed(1)}h` : c.sec >= 90 ? `${Math.round(c.sec / 60)}m` : `${c.sec}s`} quiet`, half = wide(q) / 2 + 6;
      label(q, Math.max(half, Math.min(W - half, x)), H - p.b - 12, { align: 'center', color: 'rgba(232,236,238,.72)' }); // whole at either edge
    }
    // the drops that have landed, and the ones on their way down
    for (let i = i0; i < i1; i++) {
      const t = done[i], x = L.xs[i] - cam, r = rad(t) * (compact ? 0.8 : 1), ty = y(t.fee);
      const wait = (L.xs[i] - head) / SPEED;
      if (wait > 0) {
        if (!playing || still || wait > FALL) break;
        const k = 1 - wait / FALL, y0 = sky(ty), yy = y0 + (ty - y0) * k * k, from = low ? y0 : 0;
        ctx.fillStyle = mix(heat(t.fee), 0.25 * k); ctx.fillRect(x - 0.5, from, 1, yy - from);
        drop(x, yy, r, t, low ? k * k : 0.35 + 0.65 * k);
        continue;
      }
      drop(x, ty, r, t, t.warm ? 0.34 : i === sel || i === hover ? 1 : 0.92);
    }
    ripples = ripples.filter((r) => (r.a += dt) < 0.9);
    for (const r of ripples) { const k = r.a / 0.9; ctx.beginPath(); ctx.ellipse(r.x - cam, r.y, r.r * (1 + 3.2 * k), r.r * (0.5 + 1.1 * k), 0, 0, 7); ctx.lineWidth = 1.4; ctx.strokeStyle = mix(r.h, 0.5 * (1 - k)); ctx.stroke(); }

    if (warmX - cam > 0) {
      ctx.fillStyle = 'rgba(5,13,20,.38)'; ctx.fillRect(0, 0, Math.min(W, warmX - cam), H);
      ctx.fillStyle = 'rgba(232,236,238,.3)'; ctx.fillRect(warmX - cam, p.t, 1, H - p.t - p.b);
      // the longer words when they fit between the axis label and the line, else the shorter, else none
      const right = Math.min(W, warmX - cam) - 10, room = right - (10 + wide(feeText(100_000)) + 14);
      const w2 = compact ? null : ['warming up: fills the rule\u2019s memory, not counted', 'warming up'].find((t) => wide(t) <= room);
      if (w2) label(w2, right, p.t + 6, { align: 'right', color: 'rgba(232,236,238,.8)' });
    }
    // the peak and what set it off
    if (peak && sum && sum.top >= 0 && L.xs[sum.top] <= head) mark(sum, p);
    // the trade in hand
    const k = hover >= 0 ? hover : sel;
    if (k >= 0 && !compact && L.xs[k] <= head) {
      const t = done[k], x = L.xs[k] - cam, r = rad(t), ty = y(t.fee);
      ctx.fillStyle = 'rgba(238,240,238,.34)'; ctx.fillRect(x - 0.5, p.t - 8, 1, H - p.t - p.b + 8);
      ctx.beginPath(); ctx.arc(x, ty, r + 5 + (still ? 0 : Math.sin(clock * 3) * 0.8), 0, 7); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(243,240,232,.95)'; ctx.stroke();
      ctx.beginPath(); ctx.arc(x, mixed ? y(t.bps * 100) : py, 4, 0, 7); ctx.fillStyle = '#f3e2be'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#081723'; ctx.stroke();
    }
    if (playing && !still) { const x = head - cam; const g = ctx.createLinearGradient(x - 60, 0, x, 0); g.addColorStop(0, 'rgba(169,203,230,0)'); g.addColorStop(1, 'rgba(169,203,230,.1)'); ctx.fillStyle = g; ctx.fillRect(x - 60, 0, 60, H); }
    if (!compact) {
      for (const g of [1000, 10_000, 100_000]) label(feeText(g), 10, y(g) + (g === 10_000 ? 11 : -9), { size: 12, color: 'rgba(232,236,238,.78)' });
      ticks(p);
    }
    // its name, on a plate of its own at the right edge, so no water runs through the words
    const nm = mixed ? `pumpswap ${mixed}` : `pumpswap ${feeText(pump)}`;
    ctx.font = `600 12px ${FONT}`;
    const nw = ctx.measureText(nm).width + 16;
    ctx.beginPath(); ctx.roundRect(W - nw - 6, py - 11, nw, 22, 7); ctx.fillStyle = '#122a3b'; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(243,226,190,.55)'; ctx.stroke();
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#f3e2be'; ctx.fillText(nm, W - nw + 2, py + 0.5);
  }
  function mark(s, p) {
    const t = done[s.top], x = L.xs[s.top] - cam, ty = y(t.fee), txt = feeText(t.fee);
    if (x < -80 || x > W + 80) return;
    const g = s.trigger >= 0 ? done[s.trigger] : null, half = compact ? 50 : 118;
    const lx = Math.max(half, Math.min(W - half, x));
    if (g && !compact) {
      const gx = L.xs[s.trigger] - cam, gy = y(g.fee);
      ctx.beginPath(); ctx.moveTo(gx, gy); ctx.quadraticCurveTo(gx, (gy + ty) / 2, x, ty); ctx.setLineDash([3, 4]); ctx.lineWidth = 1.4; ctx.strokeStyle = 'rgba(243,240,232,.7)'; ctx.stroke(); ctx.setLineDash([]);
    }
    label(compact ? `calm ${txt}` : g ? `${txt}, set off by ${aSol(g.sol)} ${g.sell ? 'sell' : 'buy'}` : `the peak: ${txt}`, lx, low ? Math.max(p.t - 14, ty - rad(t) - 16) : p.t - (compact ? 4 : 14), { align: 'center', size: compact ? 12 : 13, weight: 650, color: t.fee > pump ? '#ffb3b5' : '#d5e6f3' });
  }
  function ticks(p) {
    let edge = -1e9;
    const every = tick;
    for (let i = Math.max(1, lower(cam)); i < done.length && L.xs[i] < cam + W; i++) {
      const a = done[i - 1].t, b = done[i].t;
      if (Math.floor(a / every) === Math.floor(b / every)) continue;
      const m = Math.floor(b / every) * every, gap = Math.min(1, (L.quiet / Math.max(1, done[i].slot - done[i - 1].slot)));
      if (gap < 1) continue; // inside a shortened quiet a clock tick would lie about its place
      const x = L.xs[i - 1] + ((L.xs[i] - L.xs[i - 1]) * (m - a)) / Math.max(1, b - a) - cam;
      if (x - edge < 74 || x < 30 || x > W - 34) continue;
      edge = x;
      ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.fillRect(x, H - p.b + 3, 1, 5);
      label(new Date(m * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', ...(every < 60 ? { second: '2-digit' } : {}) }).toLowerCase(), x, H - 10, { align: 'center', color: 'rgba(232,236,238,.72)' });
    }
  }
  // the first trade at or past an x
  function lower(x) { let a = 0, b = L.xs.length; while (a < b) { const m = (a + b) >> 1; if (L.xs[m] < x) a = m + 1; else b = m; } return a; }
  const nearest = (x) => { const i = lower(x); return i <= 0 ? 0 : i >= L.xs.length ? L.xs.length - 1 : x - L.xs[i - 1] < L.xs[i] - x ? i - 1 : i; };

  function land(i) {
    const t = done[i], r = rad(t), sx = L.xs[i] - cam;
    if (!reduced()) {
      wave.hit(sx, 60 + 34 * r, 3);
      ripples.push({ x: L.xs[i], y: y(t.fee), r, h: heat(t.fee), a: 0 });
    }
    onHead?.(i);
  }
  function frame(now) {
    raf = 0;
    if (!onScreen || document.hidden) { lastT = 0; return; }
    const dt = lastT ? Math.min(0.05, (now - lastT) / 1000) : 0.016;
    lastT = now;
    if (playing) {
      if (reduced()) { stepT += dt; if (stepT > 0.6) { stepT = 0; const n = lower(head + 0.01); head = n < L.xs.length ? L.xs[n] : L.width; cam = camTo = clampCam(head - W * 0.62); } }
      else { head = Math.min(L.width, head + SPEED * dt); camTo = clampCam(head - W * 0.66); }
      for (let n = seen + 1; n < L.xs.length && L.xs[n] <= head; n++) { seen = n; land(n); }
      if (head >= stopAt || head >= L.width) finish();
    }
    cam += (camTo - cam) * (reduced() ? 1 : 1 - Math.exp(-dt * (playing ? 9 : 7)));
    if (Math.abs(camTo - cam) < 0.2) cam = camTo;
    wave.step(dt, 2.6, 16);
    draw(dt);
    if (!reduced() || playing) raf = requestAnimationFrame(frame);
  }
  const wake = () => { if (!raf && onScreen && !document.hidden) { lastT = 0; raf = requestAnimationFrame(frame); } };
  function finish() { playing = false; stopAt = Infinity; head = L.width + 1e6; const f = after; after = null; onState?.(false); f?.(); }

  const io = new IntersectionObserver((es) => { onScreen = es.at(-1).isIntersecting; wake(); });
  io.observe(cv);
  document.addEventListener('visibilitychange', wake);
  new ResizeObserver(() => { size(); wake(); }).observe(cv);

  if (!compact) {
    let down = null, moved = false;
    const at = (e) => e.clientX - cv.getBoundingClientRect().left;
    // the drop under the pointer, else the nearest one along the river
    const pick = (e) => { const r = cv.getBoundingClientRect(), px = e.clientX - r.left, yy = e.clientY - r.top; let best = -1, bd = 1e9; for (let i = Math.max(0, lower(px + cam - 40)); i < L.xs.length && L.xs[i] < px + cam + 40; i++) { const d = Math.hypot(L.xs[i] - cam - px, (y(done[i].fee) - yy) * 0.6) - rad(done[i]) * 0.5; if (d < bd) { bd = d; best = i; } } return best >= 0 ? best : nearest(px + cam); };
    cv.addEventListener('pointerdown', (e) => { if (e.button) return; down = { x: at(e), cam }; moved = false; cv.setPointerCapture?.(e.pointerId); });
    cv.addEventListener('pointermove', (e) => {
      if (down) {
        const d = at(e) - down.x;
        if (!moved && Math.abs(d) > 5) { moved = true; api.all(); cv.classList.add('drag'); }
        if (moved) { cam = camTo = clampCam(down.cam - d); wake(); if (reduced()) draw(0); }
      } else if (e.pointerType === 'mouse' && !playing && done.length) { const i = pick(e); if (i !== hover) { hover = i; onPick?.(i, 'hover'); if (reduced()) draw(0); } }
    });
    const up = (e) => { if (!down) return; down = null; cv.classList.remove('drag'); if (!moved && done.length && e.type === 'pointerup') { hover = -1; api.all(); onPick?.(pick(e), 'pick'); } };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', () => { if (hover >= 0) { hover = -1; onPick?.(-1, 'leave'); if (reduced()) draw(0); } });
    cv.addEventListener('wheel', (e) => { const dx = e.shiftKey ? e.deltaY || e.deltaX : Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : 0; if (!dx) return; e.preventDefault(); api.all(); camTo = clampCam(camTo + dx); if (reduced()) { cam = camTo; draw(0); } wake(); }, { passive: false });
  }

  const api = {
    /** New trades or another rule. The view stays where it is; the caller says where to look next. scale: pace()'s, for
     *  a tape of any pace. rates: PumpSwap's, in words, when it charged more than one. calm: no peak worth a label.
     *  below: the fee stayed under PumpSwap's all along: short falls, and the peak named where it is. */
    set(d, rule, s, pumpPpm, { scale = null, rates = false, calm = false, below = false } = {}) {
      const was = L.width; done = d; L = layout(d, rule, scale || {}); sum = s; pump = pumpPpm; thin = scale?.px ? 0.62 : 1; mixed = rates; peak = !calm; low = below;
      // a clock label about every 120 px once the scale is not the usual one
      const dt = d.length > 1 ? d.at(-1).t - d[0].t : 0; tick = scale?.px ? [10, 15, 30, 60, 120].find((v) => (v * L.width) / Math.max(1, dt) >= 120) || 300 : 300;
      hover = -1;
      if (!playing) { head = L.width + 1e6; seen = L.xs.length - 1; }
      cam = camTo = clampCam(was ? cam : L.width);
      if (!W) size();
      draw(0); wake();
    },
    get playing() { return playing; },
    get width() { return L.width; },
    get layout() { return L; },
    xOf: (i) => L.xs[i] ?? 0,
    nearest,
    /** Show trade i, in the middle of the view unless it is already well inside it. */
    select(i, { center = false, jump = false } = {}) {
      sel = i; hover = -1; api.all();
      if (i >= 0) { const x = L.xs[i] - camTo; if (center || x < W * 0.12 || x > W * 0.88) camTo = clampCam(L.xs[i] - W * 0.5); if (jump || reduced()) cam = camTo; }
      if (reduced()) draw(0); wake();
    },
    /** Play from one px to another, then call back. */
    play(from = 0, to = Infinity, then = null) {
      if (!done.length) return;
      sel = -1; hover = -1; ripples = [];
      head = Math.max(0, from); seen = lower(head) - 1; stopAt = to; after = then; stepT = 0;
      playing = true; cam = camTo = clampCam(head - W * 0.66);
      onState?.(true); wake();
    },
    /** Hold the playhead where it is (play(headX) goes on from there); all() lets the whole river show again. */
    pause() { if (!playing) return; playing = false; after = null; stopAt = Infinity; camTo = cam; onState?.(false); },
    all() { api.pause(); if (head <= L.width) { head = L.width + 1e6; onState?.(false); seen = L.xs.length - 1; if (reduced()) draw(0); wake(); } },
    get head() { return head; },
    get landed() { return seen; },
    destroy() { io.disconnect(); cancelAnimationFrame(raf); },
  };
  return api;
}
export const solText = (lamports) => { const v = lamports / 1e9; return `${(v >= 1 ? Number(v.toFixed(2)) : Number(v.toPrecision(3))).toLocaleString('en-US', { maximumFractionDigits: 9 })} sol`; };
/** With its article: "a 2 sol", "an 8.24 sol". */
export const aSol = (lamports) => { const s = solText(lamports); return `${/^(8|1[18](\D|$))/.test(s) ? 'an' : 'a'} ${s}`; };

/** The whole river in one strip: the fee as a small area, for the scrubber. */
export function strip(cv, L, pump) {
  const r = cv.getBoundingClientRect();
  if (!r.width || !L.width) return;
  const dpr = Math.min(2, devicePixelRatio || 1), W = r.width, H = r.height, ctx = cv.getContext('2d');
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const y = (p) => 4 + (H - 8) * (1 - Math.log(Math.max(LO, p) / LO) / Math.log(HI / LO));
  const g = ctx.createLinearGradient(0, y(100_000), 0, H);
  g.addColorStop(0, mix(1, 0.95)); g.addColorStop(0.42, mix(0.4, 0.8)); g.addColorStop(0.6, mix(0, 0.7)); g.addColorStop(1, mix(0, 0.2));
  ctx.beginPath(); ctx.moveTo(0, H);
  for (let x = 0; x <= W; x++) { const a = Math.floor((x / W) * L.width), b = Math.min(L.col.length - 1, Math.floor(((x + 1) / W) * L.width)); let m = 0; for (let k = a; k <= b; k++) if (L.col[k] > m) m = L.col[k]; ctx.lineTo(x, y(m || L.col[Math.min(a, L.col.length - 1)])); }
  ctx.lineTo(W, H); ctx.closePath(); ctx.fillStyle = g; ctx.fill();
  if (pump) { ctx.fillStyle = 'rgba(243,226,190,.7)'; ctx.fillRect(0, y(pump), W, 1); }
}
