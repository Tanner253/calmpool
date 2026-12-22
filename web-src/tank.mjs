// the liquidity tank: the pool as a glass tank in cross-section. The water is the pool's liquidity;
// the last day's fees settle on the bottom in layers (blue from calm trades, red from panics), new
// fees fall in as drops while you watch, and a deposit typed into the card raises the water and
// lights "your slice". The apr is etched on the glass.
import { reduced, tinySol } from './ui.mjs';
import { tradesState, TRADES_SAY } from './health.mjs';

const BLUE = [110, 155, 192], HI = [169, 203, 230], RED = [229, 72, 77];
const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

export function tank(canvas, { src, share, demo = false, young = () => false }) {
  const ctx = canvas.getContext('2d');
  const still = reduced();
  let W = 0, H = 0, dpr = 1, on = false, raf = 0, last = 0, clock = 0;
  let strata = [], lastT = 0, slice = 0, sliceTo = 0, rise = 0;
  const drops = [], bubbles = [];

  function size() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(2, devicePixelRatio || 1);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // the last 24 hours of fees in hourly layers, oldest at the bottom
  function layers() {
    const now = Date.now(), t0 = now - 86_400_000, N = 24, step = 86_400_000 / N;
    const calm = new Float64Array(N), panic = new Float64Array(N);
    for (const t of src.trades) {
      if (t.t < t0) continue;
      const k = Math.min(N - 1, Math.floor((t.t - t0) / step));
      (t.panic && t.dir === 'a2b' ? panic : calm)[k] += t.feeSol;
      lastT = Math.max(lastT, t.t);
    }
    strata = Array.from(calm, (c, i) => ({ c, p: panic[i] }));
  }

  // new trades since the last look fall in as drops
  function newDrops() {
    let n = 0;
    for (let i = src.trades.length - 1; i >= 0 && n < 6; i--) {
      const t = src.trades[i];
      if (t.t <= lastT) break;
      drops.push({ x: 0.12 + Math.random() * 0.76, y: -0.04 - n * 0.05, v: 0, r: Math.min(7, 2.4 + Math.sqrt(t.feeSol) * 3), red: !!(t.panic && t.dir === 'a2b') });
      n++;
    }
    if (src.trades.length) lastT = Math.max(lastT, src.trades.at(-1).t);
  }

  function frame(t) {
    raf = on && !still ? requestAnimationFrame(frame) : 0;
    const dt = Math.min(0.05, (t - (last || t)) / 1000); last = t; clock += dt;
    if (Math.floor(clock * 2) !== Math.floor((clock - dt) * 2)) newDrops();
    draw(dt);
  }

  function draw(dt = 0) {
    if (!W) size();
    ctx.clearRect(0, 0, W, H);
    const st = src.stats();
    const pro = document.documentElement.dataset.view === 'pro';
    // the glass fills the width; the readout chips sit under it, inside the canvas, so they never cross its edge
    const wide = false, pad = Math.max(14, W * 0.03);
    const x0 = pad, x1 = wide ? W - 200 : W - pad, y0 = 30, y1 = wide ? H - 16 : H - 74, w = x1 - x0, h = y1 - y0;
    // your slice, as a share of the pool, grows down from the waterline
    sliceTo = Math.max(0, Math.min(0.5, share() || 0));
    slice += (sliceTo - slice) * Math.min(1, dt * 5 || 1);
    // the water fills most of the glass, rising with your slice (it stops at 86%)
    const base = 0.7, level = y1 - h * Math.min(0.86, base * (1 + slice));
    const sliceH = Math.max(slice > 1e-7 ? 9 : 0, (y1 - level) * (slice / (1 + slice)));

    // the water
    const wave = (x) => level + Math.sin(x * 0.018 + clock * 1.4) * 3 + Math.sin(x * 0.041 - clock * 0.9) * 1.6;
    ctx.save();
    ctx.beginPath(); roundRect(x0, y0, w, h, 18); ctx.clip();
    const g = ctx.createLinearGradient(0, level, 0, y1);
    g.addColorStop(0, 'rgba(46,96,136,.55)'); g.addColorStop(0.6, 'rgba(14,40,62,.7)'); g.addColorStop(1, 'rgba(6,18,28,.85)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(x0, y1);
    for (let x = x0; x <= x1; x += 6) ctx.lineTo(x, wave(x));
    ctx.lineTo(x1, y1); ctx.closePath(); ctx.fill();
    if (slice > 1e-7) {
      const sg = ctx.createLinearGradient(0, level, 0, level + sliceH);
      sg.addColorStop(0, 'rgba(205,235,255,.62)'); sg.addColorStop(1, 'rgba(160,210,245,.2)');
      ctx.fillStyle = sg;
      ctx.shadowColor = 'rgba(150,205,245,.9)'; ctx.shadowBlur = 18;
      ctx.beginPath(); ctx.moveTo(x0, level + sliceH);
      for (let x = x0; x <= x1; x += 6) ctx.lineTo(x, wave(x));
      ctx.lineTo(x1, level + sliceH); ctx.closePath(); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(205,235,255,.7)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(x0, level + sliceH); ctx.lineTo(x1, level + sliceH); ctx.stroke();
    }
    // the sediment: a day of fees, an hour per layer. Calm fees settle as uneven blue silt; a panic's
    // fees settle as a red lens, thick in the middle and thin at the ends, somewhere along the layer
    const sq = (v) => Math.sqrt(Math.max(0, v));
    const tot = strata.reduce((s, l) => s + sq(l.c) + sq(l.p), 0) || 1;
    const sedH = h * 0.26;
    let y = y1;
    const rnd = (k) => { const v = Math.sin(k * 12.9898) * 43758.5453; return v - Math.floor(v); };
    const lenses = [];
    strata.forEach((l, i) => {
      const hc = (sq(l.c) / tot) * sedH, hp = (sq(l.p) / tot) * sedH;
      const tone = 0.55 + 0.45 * (i / strata.length);
      if (hc > 0) { band(y, hc + hp * 0.35, rgb(BLUE.map((v) => v * tone), 0.85), i * 2); y -= hc + hp * 0.35; }
      if (hp > 0.4) {
        const lw = w * (0.25 + rnd(i + 1) * 0.35), cx = x0 + lw / 2 + rnd(i + 7) * (w - lw), th = Math.min(18, hp * (w / lw) * 0.9);
        lenses.push({ cx, lw, y, th, a: 0.6 + 0.35 * tone });
      }
    });
    for (const L of lenses) {
      ctx.fillStyle = rgb(RED, L.a);
      ctx.beginPath(); ctx.moveTo(L.cx - L.lw / 2, L.y);
      ctx.quadraticCurveTo(L.cx - L.lw * 0.1, L.y - L.th * 1.5, L.cx + L.lw / 2, L.y);
      ctx.quadraticCurveTo(L.cx + L.lw * 0.05, L.y + L.th * 0.5, L.cx - L.lw / 2, L.y);
      ctx.fill();
    }
    const sedTop = y;
    function band(yb, hh, col, k) {
      const a = Math.min(5, hh * 0.7), edge = (x) => yb - hh + Math.sin(x * 0.021 + k * 1.7) * a * 0.6 + Math.sin(x * 0.057 + k * 4.1) * a * 0.35 + Math.sin(x * 0.13 + k * 2.3) * a * 0.2;
      ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(x0, yb + 0.5);
      for (let x = x0; x <= x1 + 6; x += 5) ctx.lineTo(x, Math.min(yb + 0.5, edge(x)));
      ctx.lineTo(x1, yb + 0.5); ctx.closePath(); ctx.fill();
    }
    // drops falling in
    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i];
      d.v += dt * 1.2; d.y += d.v * dt;
      const dy = y0 + d.y * h, dx = x0 + d.x * w;
      if (dy > sedTop - d.r) { drops.splice(i, 1); continue; }
      const under = dy > level;
      ctx.fillStyle = rgb(d.red ? RED : HI, under ? 0.9 : 0.6);
      ctx.shadowColor = rgb(d.red ? RED : HI, 0.9); ctx.shadowBlur = 10;
      ctx.beginPath(); ctx.arc(dx, dy, d.r, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
    }
    // bubbles rising
    if (!still) {
      if (bubbles.length < 18 && Math.random() < dt * 6) bubbles.push({ x: x0 + Math.random() * w, y: y1 - 8, r: 1 + Math.random() * 2.6, v: 18 + Math.random() * 30 });
      ctx.strokeStyle = 'rgba(200,230,250,.45)'; ctx.lineWidth = 1;
      for (let i = bubbles.length - 1; i >= 0; i--) {
        const b = bubbles[i]; b.y -= b.v * dt; b.x += Math.sin(clock * 3 + i) * 0.3;
        if (b.y < level + 4) { bubbles.splice(i, 1); continue; }
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.restore();

    // the glass
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(169,203,230,.38)';
    ctx.beginPath(); roundRect(x0, y0, w, h, 18); ctx.stroke();
    const gl = ctx.createLinearGradient(x0, 0, x0 + w * 0.18, 0);
    gl.addColorStop(0, 'rgba(255,255,255,.10)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gl; ctx.fillRect(x0 + 6, y0 + 10, w * 0.18, h - 20);
    ctx.strokeStyle = rgb(HI, 0.9); ctx.lineWidth = 2;
    ctx.beginPath(); for (let x = x0 + 2; x <= x1 - 2; x += 6) x === x0 + 2 ? ctx.moveTo(x, wave(x)) : ctx.lineTo(x, wave(x)); ctx.stroke();

    // the big reading, frosted solid on the glass, in the water below the slice. Pro: the yearly rate,
    // recomputed with a typed deposit. Simple: what liquidity providers earned today, in sol.
    const fees = st.fees, pShare = fees ? st.panicFees / fees : 0;
    const wk = st.apr7 != null, apr = (wk ? st.apr7 : st.apr) * (1 - slice);
    const af = Math.round(Math.min(w * (pro ? 0.13 : 0.12), 72));
    // live, a pool younger than 7 days of trading shows no yearly rate: its fees over a small depth read absurdly high
    const early = pro && young();
    const least = st.complete === false ? 'at least ' : '';
    const ts = tradesState(src), unread = ts !== 'ok'; // no figure off trades that were never read
    const solTxt = unread ? '·' : `${least}${tinySol(fees, (f) => `${f >= 100 ? Math.round(f) : f.toFixed(f >= 1 ? 1 : 3)} sol`)}`;
    const big = early ? 'too early' : pro && !unread ? `${apr.toFixed(1)}%` : solTxt;
    // every figure drawn from the simulation says so, in both views
    const cap1 = early ? 'yearly rate shows after 7 days of trading' : pro ? `yearly rate · ${wk ? '7-day average' : 'last 24h'} of fees, before price moves${demo ? ' (demo)' : ''}` : `earned by liquidity providers, last 24h${demo ? ' (demo)' : ''}`;
    const cap2 = unread ? TRADES_SAY[ts] : early ? `until then: ${solTxt} of fees in the last 24h` : pro ? (slice > 1e-7 ? 'with your deposit in the pool' : demo ? 'from replayed trades' : "from the pool's own trades") : `${Math.round(pShare * 100)}% of it came from panics`;
    const ax = x1 - 18, ay = Math.min(sedTop - 46, Math.max(level + sliceH + af + 8, y0 + h * 0.5 + af * 0.3));
    ctx.save();
    ctx.textAlign = 'right';
    ctx.font = `750 ${af}px Inter, system-ui, sans-serif`;
    ctx.shadowColor = 'rgba(4,12,20,.6)'; ctx.shadowBlur = 16;
    ctx.fillStyle = 'rgba(226,240,250,.82)'; ctx.fillText(big, ax, ay);
    ctx.shadowBlur = 0;
    ctx.font = '600 12px Inter, system-ui, sans-serif'; ctx.fillStyle = 'rgba(226,240,250,.86)';
    ctx.fillText(cap1, ax, ay + 18);
    ctx.fillStyle = 'rgba(226,240,250,.66)'; ctx.fillText(cap2, ax, ay + 34);
    ctx.fillStyle = 'rgba(232,236,238,.7)'; ctx.font = '500 12px Inter, system-ui, sans-serif'; ctx.textAlign = 'left';
    // the sediment's label steps aside when the reading's second line would run into it (a short tank)
    { const lab = '24h of fees, settled'; ctx.font = '600 12px Inter, system-ui, sans-serif'; const c2l = ax - ctx.measureText(cap2).width; ctx.font = '500 12px Inter, system-ui, sans-serif';
      if (!(ay + 34 > sedTop - 24 && x0 + 16 + ctx.measureText(lab).width > c2l - 10)) ctx.fillText(lab, x0 + 16, sedTop - 10); }
    ctx.restore();

    // the readouts: solid chips outside the glass, each on a leader line to what it measures
    const tvl = st.tvl >= 100 ? Math.round(st.tvl).toLocaleString('en') : st.tvl.toFixed(1);
    const chips = [{ y: level, t: `the pool: ${tvl} sol`, s: demo ? 'of liquidity (demo)' : 'of liquidity' }];
    if (slice > 1e-7) chips.push({ y: level + sliceH / 2, t: `your slice: ${slice * 100 >= 0.001 ? (slice * 100).toFixed(slice >= 0.01 ? 2 : 3) + '%' : 'under 0.001%'}`, s: unread ? 'of the pool' : `${tinySol(fees * slice, (f) => `${f.toFixed(f >= 1 ? 1 : 3)} sol`)} of 24h fees${demo ? ' (demo)' : ''}`, lit: true });
    ctx.save();
    chips.forEach((c, i) => {
      ctx.font = '650 13px Inter, system-ui, sans-serif';
      const tw = Math.max(ctx.measureText(c.t).width, (ctx.font = '500 11.5px Inter, system-ui, sans-serif', ctx.measureText(c.s).width));
      const cw = tw + 22, ch = 42;
      let cx, cy, lx0, ly0, lx1, ly1;
      if (wide) { cx = Math.min(x1 + 22, W - cw - 2); cy = Math.max(y0, Math.min(H - ch - 4, c.y - ch / 2 + i * 50)); lx0 = x1 - 2; ly0 = c.y; lx1 = cx; ly1 = cy + ch / 2; }
      else { cx = i ? W - pad - cw : pad; cy = y1 + 18; lx0 = cx + 18; ly0 = y1 + 2; lx1 = cx + 18; ly1 = cy; }
      ctx.strokeStyle = c.lit ? 'rgba(205,235,255,.75)' : 'rgba(169,203,230,.5)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(lx0, ly0); ctx.lineTo(lx1, ly1); ctx.stroke();
      ctx.fillStyle = c.lit ? 'rgba(18,48,72,.96)' : 'rgba(6,17,28,.94)';
      ctx.beginPath(); ctx.roundRect(cx, cy, cw, ch, 10); ctx.fill(); ctx.stroke();
      ctx.textAlign = 'left';
      ctx.font = '650 13px Inter, system-ui, sans-serif'; ctx.fillStyle = c.lit ? 'rgb(214,238,252)' : 'rgba(236,240,242,.95)'; ctx.fillText(c.t, cx + 11, cy + 18);
      ctx.font = '500 11.5px Inter, system-ui, sans-serif'; ctx.fillStyle = 'rgba(236,240,242,.72)'; ctx.fillText(c.s, cx + 11, cy + 33);
    });
    ctx.restore();
    rise = level;
  }

  function roundRect(x, y, w, h, r) {
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  layers();
  new ResizeObserver(() => { size(); if (!raf) draw(); }).observe(canvas);
  new IntersectionObserver(([e]) => {
    on = e.isIntersecting;
    if (on && !raf && !still) { last = 0; raf = requestAnimationFrame(frame); }
    if (on && still) draw();
  }, { rootMargin: '100px' }).observe(canvas);
  return {
    refresh() { layers(); if (!raf) draw(); },
    poke() { if (!raf) draw(); },
    get level() { return rise; },
  };
}
