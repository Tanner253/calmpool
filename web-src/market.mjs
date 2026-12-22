// the live market: the trading view veterans expect (candles with volume, 1m to 1h, market cap or
// price on the axis, a crosshair with an ohlc readout), plus the one thing no other chart has: a fee
// band under the candles, the pool's fee over time, flat and blue when calm, red where the panic is.
// Header stats and an activity feed stream with it. Charts by TradingView's lightweight-charts
// (Apache-2.0, bundled from npm), with its attribution logo kept on.
import { createChart, createSeriesMarkers, CandlestickSeries, HistogramSeries, AreaSeries, LineSeries, LineType, CrosshairMode } from 'lightweight-charts';
import { el, num, pct, sol, ago, heatOf, tween, reduced, exUrl } from './ui.mjs';
import { PANIC_PPM } from './sim.mjs';
import { PUMP_URL } from './launch.mjs';
import { pumpLive } from './pump-live.mjs';
import { changeOf, pctOf, ageOf } from './best-fill.mjs';
import { poolAge, tradesState, TRADES_SAY, WAIT_S } from './health.mjs';

const CALM = [110, 155, 192], PANIC = [229, 72, 77];
const CHASE = [243, 226, 190]; // a sand tint: buying a fast rise pays more too, but it is not a panic
const mixc = (t, a = 1) => { const c = CALM.map((v, i) => Math.round(v + (PANIC[i] - v) * t)); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; };
const TZ = new Date().getTimezoneOffset() * 60; // the chart's clock is utc: shift it to the visitor's
const compact = (v) => {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}m`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(a >= 1e5 ? 0 : 1)}k`;
  if (a >= 1) return v.toFixed(a >= 100 ? 0 : 2);
  if (a === 0) return '0';
  const z = Math.floor(-Math.log10(a));
  return z >= 4 ? `0.0${String.fromCharCode(0x2080 + z)}${Math.round(a * 10 ** (z + 3))}` : a.toPrecision(3);
};
export const short = (w) => { if (!w) return '·'; if (w.startsWith('demo')) return `demo…${w.slice(4)}`; return w.length > 12 ? `${w.slice(0, 4)}…${w.slice(-4)}` : `${w.slice(0, 4)}…${w.slice(-3)}`; };
/* global __CALM_DEPLOYMENT__ */
const TEAM = typeof __CALM_DEPLOYMENT__ !== 'undefined' ? __CALM_DEPLOYMENT__.teamWallet || null : null;
// the demo's sol price, for the dollar figures (live mode takes it from the api)
export const DEMO_SOL_USD = 185;
// a wallet's identicon: a 5x5 mirrored pattern in a colour of its own, from a hash of the address
const ICONS = new Map();
export function identicon(w) {
  if (!w) return '';
  if (ICONS.has(w)) return ICONS.get(w);
  let h = 2166136261;
  for (const c of w) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  const hue = h % 360;
  let r = '';
  for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) {
    h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
    if (h & 1) { r += `<rect x="${x}" y="${y}" width="1" height="1"/>`; if (x < 2) r += `<rect x="${4 - x}" y="${y}" width="1" height="1"/>`; }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-.5 -.5 6 6"><rect x="-.5" y="-.5" width="6" height="6" rx="1.4" fill="hsl(${hue} 35% 18%)"/><g fill="hsl(${hue} 70% 68%)">${r}</g></svg>`;
  const url = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  ICONS.set(w, url);
  return url;
}

export function market(src, { root, supply, demo, rows = 24, zoom = true }) {
  const q = (s) => root.querySelector(s);
  const qa = (s) => root.querySelectorAll(s);
  const usdRate = () => src.solUsd?.() ?? (demo ? DEMO_SOL_USD : null);
  // a replay prices another coin: its panel names that coin, not $calm
  if (demo && src.replay) {
    const sym = `$${src.replay.coin.symbol.toLowerCase()}`, id = root.querySelector('.mk-id');
    const b = id?.querySelector('b'); if (b) b.textContent = sym;
    const pill = id?.querySelector('.pill.demo'); if (pill) pill.textContent = 'replay';
    for (const c of document.querySelectorAll('.feed-cols .c-tok')) c.textContent = sym.slice(1);
    for (const d of root.querySelectorAll('[data-k="price"], [data-k="mc"]')) { const tipEl = d.parentElement; if (tipEl?.dataset.tip) tipEl.dataset.tip = d.dataset.k === 'price' ? `what one ${sym} cost at this point in the replay.` : `the replay's price times ${sym}'s full supply.`; }
  }
  let tf = 300, unit = usdRate() ? 'usd' : 'sol', series = [], feeOf = new Map(), lastBar = null;
  const mult = () => (unit === 'usd' ? supply * (usdRate() || 0) : unit === 'sol' ? supply : 1);
  const axisFmt = (v) => (unit === 'usd' ? `$${compact(v)}` : compact(v));
  const money = (vSol, d) => { const r = usdRate(); return r ? `$${compact(vSol * r)}` : `${compact(vSol)} sol`; };
  if (!usdRate()) for (const b of qa('[data-unit="usd"]')) b.hidden = true;
  // live: the rate arrives after the first paint. everything drawn in sol until then is drawn again in dollars
  // (the chart's axis too, unless the visitor picked one), so no column mixes the two
  let userUnit = false;
  if (!demo && !usdRate()) {
    const w = setInterval(() => {
      if (!usdRate()) return;
      clearInterval(w);
      for (const b of qa('[data-unit="usd"]')) b.hidden = false;
      if (!userUnit) q('[data-unit="usd"]')?.click();
      stats(); examples(); fill();
    }, 500);
  }
  for (const b of qa('[data-unit]')) b.setAttribute('aria-pressed', String(b.dataset.unit === unit));

  /* ── the chart ── */
  const box = q('[data-chart]');
  let chart, candles, line, pumpS, pumpMk, volume, band, armed = zoom;
  // the same coin on pump.fun (/api/gt/pump, one point a minute), a faint second line on calm's axis
  let pump = null;
  const deep = !demo ? pumpLive() : null;
  // live: calm's pool opened at a seed price before its first trade (the market API's first pool point).
  // the chart starts there, and while the pool has only a few trades it draws a stepped line from that
  // open across the pool's whole life, instead of candles that would collapse to one flat bar
  const SPARSE = 10;
  let seed = null, userTf = false, tradesWere = demo ? 'ok' : tradesState(src);
  const priced = () => src.trades.filter((t) => t.px);
  const sparse = () => !demo && priced().length < SPARSE;
  const pf = () => ({ type: 'custom', formatter: axisFmt, minMove: unit === 'price' ? 1e-12 : 0.0001 });
  // never a flat axis: the price scale spans at least ±10% around the price, so its labels never repeat
  const wide = (orig) => {
    const r = orig();
    if (!r?.priceRange) return r;
    const { minValue: a, maxValue: b } = r.priceRange, mid = (a + b) / 2, half = Math.max(((b - a) / 2) * 1.15, Math.abs(mid) * 0.1);
    return { ...r, priceRange: { minValue: mid - half, maxValue: mid + half } };
  };
  const interact = (on) => ({
    handleScroll: { mouseWheel: on, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    handleScale: { mouseWheel: on, pinch: true, axisPressedMouseMove: true },
  });
  function make() {
  chart = createChart(box, {
    autoSize: true,
    layout: { background: { color: 'transparent' }, textColor: 'rgba(232,236,238,.62)', fontFamily: 'Inter, system-ui, sans-serif', fontSize: 12, attributionLogo: false, panes: { separatorColor: 'rgba(255,255,255,.06)', separatorHoverColor: 'rgba(255,255,255,.1)', enableResize: false } },
    grid: { vertLines: { color: 'rgba(255,255,255,.035)' }, horzLines: { color: 'rgba(255,255,255,.035)' } },
    crosshair: { mode: CrosshairMode.Normal, vertLine: { color: 'rgba(169,203,230,.4)', labelBackgroundColor: '#17344c' }, horzLine: { color: 'rgba(169,203,230,.4)', labelBackgroundColor: '#17344c' } },
    rightPriceScale: { borderColor: 'rgba(255,255,255,.08)', scaleMargins: { top: 0.08, bottom: 0.06 } },
    timeScale: { borderColor: 'rgba(255,255,255,.08)', timeVisible: true, secondsVisible: false, rightOffset: 4, barSpacing: 8, minBarSpacing: 2 },
    kineticScroll: { touch: true, mouse: false },
    ...interact(armed),
  });
  candles = chart.addSeries(CandlestickSeries, {
    upColor: '#6e9bc0', downColor: '#e5484d', wickUpColor: 'rgba(169,203,230,.85)', wickDownColor: 'rgba(255,123,127,.9)', borderVisible: false,
    priceFormat: pf(),
    priceLineColor: 'rgba(169,203,230,.5)',
    autoscaleInfoProvider: wide,
  });
  pumpS = chart.addSeries(LineSeries, { color: 'rgba(232,236,238,.42)', lineWidth: 1, priceFormat: pf(), title: 'pump.fun', priceLineVisible: false, lastValueVisible: true, crosshairMarkerVisible: false, visible: false, autoscaleInfoProvider: wide });
  pumpMk = createSeriesMarkers(pumpS, []);
  line = chart.addSeries(LineSeries, { color: '#6e9bc0', lineWidth: 2, lineType: LineType.WithSteps, priceFormat: pf(), priceLineColor: 'rgba(169,203,230,.5)', crosshairMarkerVisible: true, visible: false, autoscaleInfoProvider: wide });
  volume = chart.addSeries(HistogramSeries, { priceFormat: { type: 'custom', formatter: () => '', minMove: 1 }, lastValueVisible: false, priceLineVisible: false }, 1);
  volume.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0 }, borderVisible: false, ticksVisible: false });
  // the fee ribbon, in a pane of its own under the volume: one glowing area on a log scale, a thin
  // blue thread while calm, a red flare on a panic. its scale is drawn by hand (0.1%, 1%, 10%)
  band = chart.addSeries(AreaSeries, { lastValueVisible: false, priceLineVisible: false, lineWidth: 2, lineType: 2, crosshairMarkerVisible: false, priceFormat: { type: 'custom', formatter: () => '', minMove: 0.001 } }, 2);
  band.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.04 }, borderVisible: false, ticksVisible: false });
  band.applyOptions({ autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 1 } }) });
  const panes = chart.panes();
  const small = box.clientWidth < 600;
  if (panes[1]) panes[1].setHeight(small ? 32 : 48);
  if (panes[2]) panes[2].setHeight(small ? 120 : 180);
  chart.timeScale().subscribeVisibleLogicalRangeChange(() => requestAnimationFrame(pin));
  chart.subscribeCrosshairMove(onCross);
  }
  make();
  // on the home page the wheel scrolls the page: the chart zooms once clicked, or with ctrl / cmd held
  if (!zoom) {
    const set = (on) => { if (on !== armed) { armed = on; chart.applyOptions(interact(on)); box.classList.toggle('armed', on); } };
    box.addEventListener('pointerdown', () => set(true));
    box.addEventListener('pointerleave', () => set(false));
    box.addEventListener('wheel', (e) => { if ((e.ctrlKey || e.metaKey) && !armed) { set(true); } }, { passive: true });
    addEventListener('keydown', (e) => { if ((e.key === 'Control' || e.key === 'Meta') && box.matches(':hover')) set(true); });
    addEventListener('keyup', (e) => { if (e.key === 'Control' || e.key === 'Meta') set(false); });
    box.append(el('span', 'zoom-hint', 'click the chart to zoom and pan'));
  }
  const fit = () => {};
  // TradingView's attribution, kept on the chart (its own logo injects a style our CSP refuses)
  const attr = el('a', 'tv-attr', 'chart by tradingview');
  attr.href = 'https://www.tradingview.com/'; attr.rel = 'noopener'; attr.target = '_blank';
  box.append(attr);
  function build() {
    const out = [];
    let cur = null, last = null;
    // the trades in time order (the demo's replay can land a few out of order)
    let sorted = true;
    for (let i = 1; i < src.trades.length; i++) if (src.trades[i].t < src.trades[i - 1].t) { sorted = false; break; }
    const list = sorted ? src.trades : [...src.trades].sort((a, b) => a.t - b.t);
    if (seed && !demo) {
      const b = Math.floor(seed.t / 1000 / tf) * tf - TZ, px = seed.px * mult();
      cur = { time: b, open: px, high: px, low: px, close: px, v: 0, buy: 0, fee: 0, chase: false };
      last = px;
    }
    for (const t of list) {
      if (!t.px) continue;
      const b = Math.floor(t.t / 1000 / tf) * tf - TZ;
      const px = t.px * mult();
      if (!cur || cur.time !== b) {
        if (cur) out.push(cur);
        const o = last ?? px;
        cur = { time: b, open: o, high: Math.max(o, px), low: Math.min(o, px), close: px, v: 0, buy: 0, fee: 0, chase: false };
      } else { cur.high = Math.max(cur.high, px); cur.low = Math.min(cur.low, px); cur.close = px; }
      cur.v += t.sol; if (t.dir === 'b2a') cur.buy += t.sol;
      if (t.fee > cur.fee) { cur.fee = t.fee; cur.chase = t.dir === 'b2a'; }
      last = px;
    }
    if (cur) out.push(cur);
    return out;
  }
  const volBar = (c) => ({ time: c.time, value: c.v, color: c.buy >= c.v / 2 ? 'rgba(110,155,192,.38)' : 'rgba(229,72,77,.38)' });
  // the ribbon reacts to small moves too: a square root lifts the first steps off the floor
  // the ribbon: height is the candle's top fee on a log scale (0.1% at the floor, 1% half way, 10%
  // at the top); colour runs calm blue to panic red, or sand when the top fee was a chase buy
  const ribV = (h) => 0.07 + 0.93 * Math.max(0, h) ** 1.7;
  const bandBar = (c) => {
    // a low blue surface while calm, a red surge on a panic: the game's water, as a ribbon
    const h = heatOf(c.fee), v = ribV(h);
    const warm = Math.max(0, Math.min(1, (h - 0.3) / 0.45));
    const col = (a) => (c.chase && h > 0.3 ? `rgba(${CHASE[0]},${CHASE[1]},${CHASE[2]},${a})` : mixc(warm, a));
    return { time: c.time, value: v, lineColor: col(0.75 + h * 0.25), topColor: col(0.32 + warm * 0.5), bottomColor: col(0.06) };
  };
  // the ribbon's scale, in the price-axis gutter beside it, and one callout pinned on the day's
  // biggest panic, linked to the top of the panic board
  const ticks = [[ribV(0), '0.1%'], [ribV(0.5), '1%'], [1, '10%']].map(([v, t]) => { const e = el('span', 'rib-t', t); e.dataset.v = v; return e; });
  const spike = el('a', 'spike');
  spike.href = '#board';
  spike.onclick = () => { const li = document.querySelector('#board li'); if (li) { li.classList.remove('hl'); void li.offsetWidth; li.classList.add('hl'); } };
  box.append(...ticks, spike);
  let spikeT = null;
  function pin() {
    if (!chart) return;
    const ps = chart.panes();
    if (ps.length < 3) return;
    const y0 = ps[0].getHeight() + ps[1].getHeight() + 2;
    for (const e of ticks) { const y = band.priceToCoordinate(Number(e.dataset.v)); e.style.top = `${(y0 + (y ?? 0)).toFixed(0)}px`; }
    if (!spikeT) { spike.hidden = true; return; }
    const b = Math.floor(spikeT.t / 1000 / tf) * tf - TZ;
    const x = chart.timeScale().timeToCoordinate(b);
    const c = series.find((z) => z.time === b);
    const y = c ? band.priceToCoordinate(bandBar(c).value) : null;
    if (x == null || y == null) { spike.hidden = true; return; }
    spike.hidden = false;
    // beside the spike, on whichever side has room, never past the chart's edges
    const w = box.clientWidth - chart.priceScale('right').width(), sw = spike.offsetWidth;
    const left = x > w * 0.55;
    const lx = Math.max(4, Math.min(w - sw - 4, left ? x - sw - 12 : x + 12));
    spike.classList.toggle('left', left);
    spike.classList.toggle('free', Math.abs(lx - (left ? x - sw - 12 : x + 12)) > 2);
    spike.style.left = `${lx.toFixed(0)}px`;
    spike.style.top = `${(y0 + y).toFixed(0)}px`;
  }
  function findSpike() {
    const since = Date.now() - 86_400_000;
    let top = null;
    for (const t of src.trades) if (t.t >= since && t.panic && t.dir === 'a2b' && (!top || t.feeSol > top.feeSol)) top = t;
    spikeT = top;
    if (top) spike.textContent = `panic sell · ${pct(top.fee)} fee · ${sol(top.feeSol, 2)} to the pool`;
  }
  function setAll(keepView) {
    const range = keepView ? chart.timeScale().getVisibleLogicalRange() : null;
    series = build();
    feeOf = new Map(series.map((c) => [c.time, c.fee]));
    const sp = sparse();
    candles.setData(series.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })));
    candles.applyOptions({ visible: !sp });
    line.applyOptions({ visible: sp });
    line.setData(sp ? linePts() : []);
    const pp = pumpPts();
    pumpS.setData(pp);
    pumpS.applyOptions({ visible: pp.length > 0 });
    // the moment the coin left pump.fun's curve for PumpSwap (/api/gt/pump's graduated), on its bar
    const gt = pump?.graduated?.t ? Math.floor(pump.graduated.t / tf) * tf - TZ : null;
    pumpMk.setMarkers(gt != null && pp.some((x) => x.time === gt) ? [{ time: gt, position: 'aboveBar', shape: 'circle', color: 'rgba(243,226,190,.9)', size: 0.6, text: 'graduated' }] : []);
    line.applyOptions({ title: sp && pp.length ? 'calm pool' : '' });
    volume.setData(series.map(volBar));
    band.setData(series.map(bandBar));
    lastBar = series.at(-1);
    findSpike();
    requestAnimationFrame(pin);
    fit();
    if (sp) chart.timeScale().fitContent();
    else if (range) chart.timeScale().setVisibleLogicalRange(range);
    else chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, series.length - (box.clientWidth < 600 ? 46 : 92)), to: series.length + 3 });
    noteUpd();
    readout(sp ? span() : lastBar);
  }
  // the stepped line: one point per bar from the pool's open to now, holding the last trade's price
  function linePts() {
    const tr = priced().sort((a, b) => a.t - b.t);
    const t0 = seed?.t ?? tr[0]?.t;
    if (t0 == null) return [];
    const end = Math.floor(Date.now() / 1000 / tf) * tf;
    let start = Math.floor(t0 / 1000 / tf) * tf;
    if ((end - start) / tf > 5000) start = end - 5000 * tf;
    let v = (seed?.px ?? tr[0].px) * mult(), i = 0;
    const pts = [];
    for (let b = start; b <= end; b += tf) {
      while (i < tr.length && tr[i].t / 1000 < b + tf) { v = tr[i].px * mult(); i++; }
      pts.push({ time: b - TZ, value: v });
    }
    return pts;
  }
  // pump.fun's minutes, folded into the chart's bars (the last price of each), in the chart's unit
  function pumpPts() {
    if (demo || !pump?.points?.length) return [];
    const out = [];
    for (const [t, p] of pump.points) {
      if (!(p > 0)) continue;
      const time = Math.floor(t / tf) * tf - TZ, value = p * mult();
      if (out.length && out.at(-1).time === time) out.at(-1).value = value; else if (!out.length || out.at(-1).time < time) out.push({ time, value });
    }
    return out;
  }
  // the readout over the pool's whole life while it is young: open at the seed, close at the last trade
  function span() {
    if (!series.length) return null;
    return { time: series.at(-1).time, open: series[0].open, high: Math.max(...series.map((c) => c.high)), low: Math.min(...series.map((c) => c.low)), close: series.at(-1).close, v: series.reduce((s, c) => s + c.v, 0) };
  }
  // a young pool says so on the chart, with the coin's busier market one click away
  const note = el('p', 'chart-note');
  note.hidden = true;
  box.append(note);
  function noteUpd() {
    const n = priced().length;
    note.hidden = demo || n >= SPARSE;
    // the note sits over the price pane's top: the lines keep clear of it
    chart.priceScale('right').applyOptions({ scaleMargins: { top: note.hidden ? 0.08 : box.clientWidth < 600 ? 0.34 : 0.22, bottom: 0.06 } });
    if (note.hidden) return;
    const unread = demo ? null : TRADES_SAY[tradesState(src)];
    note.replaceChildren(!n && unread ? `${unread} ` : n ? `${n} trade${n > 1 ? 's' : ''} on calm\u2019s pool so far, drawn from its opening price. ` : 'no trades on calm\u2019s pool yet: the line is its opening price. ');
    if (pump?.points?.length) note.append('the faint line is $calm on ');
    const a = el('a', '', pump?.points?.length ? 'pump.fun \u2197' : 'the coin\u2019s pump.fun market \u2197');
    a.href = PUMP_URL; a.target = '_blank'; a.rel = 'noopener';
    note.append(a);
  }
  // a young pool's default bar fits its whole life on screen (until the visitor picks one)
  function fitTf() {
    if (userTf || !sparse()) return false;
    const t0 = seed?.t ?? priced()[0]?.t;
    if (t0 == null) return false;
    const life = (Date.now() - t0) / 1000;
    const opts = [...qa('[data-tf]')].map((b) => Number(b.dataset.tf)).filter((x) => x >= 60).sort((a, b) => a - b);
    const pick = opts.find((x) => life / x <= 240) ?? opts.at(-1);
    if (!pick || pick === tf) return false;
    tf = pick;
    for (const o of qa('[data-tf]')) o.setAttribute('aria-pressed', String(Number(o.dataset.tf) === tf));
    return true;
  }
  if (!demo) {
    // the chart is drawn again only when the series moved; the header takes every reading
    deep.on(({ body: j }) => {
      if (!j?.points?.length) return;
      const same = pump && pump.points.length === j.points.length && pump.points.at(-1)[1] === j.points.at(-1)[1];
      pump = j;
      const s = j.pool?.supply > 0 ? Number(j.pool.supply) / 1e6 : supply, moved = s !== supply;
      supply = s; // the coin's supply on chain now: burns lower it
      if (!same) setAll(true);
      stats();
      if (moved) queueMicrotask(fill); // the feed's market caps use it too
    });
    fetch('/api/gt/chart').then((r) => (r.ok ? r.json() : null)).then((j) => {
      const p = j?.pool?.[0];
      if (Array.isArray(p) && p[1] > 0) seed = { t: p[0] * 1000, px: p[1] };
      if (fitTf()) remake();
      setAll(false);
    }).catch(() => {});
  }
  function push() {
    if (sparse()) return setAll(false);
    const all = build();
    const c = all.at(-1);
    if (!c) return;
    if (all.length !== series.length && all.length - series.length > 1) return setAll(true);
    series = all;
    feeOf.set(c.time, c.fee);
    try {
      candles.update({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close });
      volume.update(volBar(c));
      band.update(bandBar(c));
    } catch { return setAll(true); }
    lastBar = c;
    if (!hovering) readout(c);
  }

  /* ── the readout: ohlc under the crosshair, or the latest candle ── */
  const ro = q('[data-ohlc]');
  let hovering = false;
  function readout(c) {
    if (!c || !ro) return;
    const up = c.close >= c.open;
    const chg = c.open ? ((c.close - c.open) / c.open) * 100 : 0;
    const f = feeOf.get(c.time) ?? 0;
    const few = sparse(); // a handful of trades: no percentage drawn from them
    ro.replaceChildren(
      ...[['o', c.open], ['h', c.high], ['l', c.low], ['c', c.close]].map(([k, v]) => { const s = el('span', '', `${k} `); s.append(el('b', up ? 'up' : 'down', compact(v))); return s; }),
      few ? '' : el('span', up ? 'up' : 'down', `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`),
      (() => { const s = el('span', '', 'vol '); s.append(el('b', '', money(c.v ?? series.find((x) => x.time === c.time)?.v ?? 0))); return s; })(),
      (() => { const s = el('span', 'fee', 'top fee '); s.append(el('b', f >= PANIC_PPM ? 'down' : 'up', pct(f))); return s; })(),
    );
  }
  function onCross(p) {
    if (sparse()) { hovering = false; readout(span()); return; }
    const d = p.time ? p.seriesData?.get(candles) : null;
    hovering = !!d;
    if (d) readout({ ...d, v: series.find((x) => x.time === p.time)?.v }); else readout(lastBar);
  }

  /* ── controls ── */
  const remake = () => { chart.remove(); make(); box.append(attr, ...ticks, spike, note); };
  new ResizeObserver(() => requestAnimationFrame(pin)).observe(box);
  for (const b of qa('[data-tf]')) b.onclick = () => { userTf = true; tf = Number(b.dataset.tf); for (const o of qa('[data-tf]')) o.setAttribute('aria-pressed', String(o === b)); remake(); setAll(false); };
  for (const b of qa('[data-unit]')) b.onclick = (e) => { if (e.isTrusted) userUnit = true; unit = b.dataset.unit; for (const o of qa('[data-unit]')) o.setAttribute('aria-pressed', String(o === b)); const r = chart.timeScale().getVisibleLogicalRange(); remake(); setAll(false); if (r) chart.timeScale().setVisibleLogicalRange(r); };

  /* ── header stats ── */
  const holdersBase = demo ? 1180 : 0;
  function stats() {
    const s = src.stats();
    // the trades feed was read, or failed, since the last look: the feed and the chart's note say so
    const ts = demo ? 'ok' : tradesState(src);
    if (ts !== tradesWere) { tradesWere = ts; noteUpd(); fill(); }
    const sum = (k, v, fmt) => { if (ts === 'ok') set(k, v, fmt); else { const e = q(`[data-k="${k}"]`); if (e) e.textContent = '·'; } };
    const px = src.priceSolPerCoin();
    const dayAgo = Date.now() - 86_400_000;
    // price, change and market cap come from one market: pumpswap, the coin's deepest, while its reading is
    // fresh; else calm's pool. calm's own price then has a place of its own, with how far off it is
    const ps = deep?.now() ? deep.px : null, main = ps ?? px;
    const day = src.trades.filter((t) => t.t >= dayAgo && t.px);
    const ch = ps ? changeOf(pump.points, ps, Date.now() / 1000, { complete: pump.complete !== false })
      : demo ? { pct: day.length ? ((px - day[0].px) / day[0].px) * 100 : 0, label: '24h change' }
        : changeOf(src.trades.filter((t) => t.px).map((t) => [t.t / 1000, t.px]), px, Date.now() / 1000);
    const set = (k, v, fmt) => { const e = q(`[data-k="${k}"]`); if (e) tween(e, v, fmt, 800); };
    set('price', main, (v) => money(v));
    set('mc', main * supply, (v) => money(v));
    if (!demo) {
      const name = (k, t, tip) => { const dt = q(`[data-k="${k}"]`)?.parentElement?.querySelector('dt'); if (dt && dt.textContent !== t) dt.textContent = t; if (dt) dt.parentElement.dataset.tip = tip; };
      name('price', ps ? 'price on pumpswap' : 'price in calm\u2019s pool', ps ? 'what one calm costs on pumpswap, the coin\u2019s deepest market, before its fee.' : 'what one calm costs in calm\u2019s own pool, before its fee.');
      name('mc', 'market cap', ps ? 'the pumpswap price times the supply on chain now.' : 'calm\u2019s pool price times the supply.');
      name('chg', ch?.label ?? '24h change', ch ? (ps ? 'the pumpswap price now against then.' : 'calm\u2019s pool price now against then.') : 'too few trades to say.');
      const own = q('[data-cpx]');
      if (own) {
        own.hidden = !ps && deep.state !== 'loading'; // its place is kept while pumpswap is read
        if (ps) { set('cpx', px, (v) => money(v)); const old = poolAge(src); q('[data-k="cgap"]').textContent = old >= WAIT_S ? `read ${ageOf(old)} ago` : Math.abs(px / ps - 1) < 0.001 ? 'level' : `${pctOf(px / ps - 1)} ${px > ps ? 'above' : 'below'}`; }
      }
    }
    set('liq', s.tvl, (v) => money(v));
    sum('vol', s.vol, (v) => money(v));
    const me = q('[data-k="med"]');
    if (me) { const fs = []; for (let i = src.trades.length - 1; i >= 0 && src.trades[i].t >= dayAgo; i--) fs.push(src.trades[i].fee); fs.sort((a, b) => a - b); me.textContent = fs.length ? pct(fs[fs.length >> 1]) : '·'; }
    const ce = q('[data-k="chg"]');
    if (ce) { const c = ch?.pct; ce.textContent = ch ? `${c >= 0 ? '+' : ''}${Math.abs(c) >= 100 ? num(c, 0) : c.toFixed(2)}%` : 'too few trades'; ce.className = ch ? (c >= 0 ? 'up' : 'down') : 'few'; }
    // pro: change over several windows (left blank under 10 trades), buys against sells, distinct wallets, the pair's age
    const now = Date.now(), pxAt = (ms) => { const l = src.trades.filter((x) => x.t >= now - ms && x.px); return l.length && (demo || l.length >= SPARSE) ? l[0].px : null; };
    for (const [k, ms] of [['c5m', 300_000], ['c1h', 3_600_000], ['c6h', 21_600_000], ['c24h', 86_400_000]]) {
      const e = q(`[data-k="${k}"]`); if (!e) continue;
      const p0 = pxAt(ms), c = p0 ? ((px - p0) / p0) * 100 : 0;
      e.textContent = p0 ? `${c >= 0 ? '+' : ''}${c.toFixed(2)}%` : '·'; e.className = c >= 0 ? 'up' : 'down';
    }
    const bs = q('[data-k="bs"]'), mk = q('[data-k="makers"]');
    if (bs || mk) {
      let b = 0, sl = 0; const ws = new Set();
      for (let i = src.trades.length - 1; i >= 0 && src.trades[i].t >= dayAgo; i--) { const t = src.trades[i]; if (t.dir === 'b2a') b++; else sl++; if (t.wallet) ws.add(t.wallet); }
      if (bs) bs.textContent = ts === 'ok' ? `${num(b, 0)} / ${num(sl, 0)}` : '·';
      if (mk) mk.textContent = ts === 'ok' ? num(ws.size, 0) : '·';
    }
    const ae = q('[data-k="age"]');
    if (ae) ae.textContent = demo ? 'posted at launch' : (src.createdAt ? ago(src.createdAt) : '·');
    const he = q('[data-k="holders"]');
    if (he) {
      if (demo && src.replay) he.textContent = "·";
      else if (demo) { const w = new Set(); for (const t of src.trades) if (t.dir === 'b2a' && t.wallet) w.add(t.wallet); tween(he, holdersBase + w.size, (v) => num(Math.round(v), 0), 800); }
      else { const h = src.holders?.(); if (h != null) tween(he, h, (v) => num(Math.round(v), 0), 800); else he.textContent = '·'; }
    }
  }
  // the fee now, written from the page's one reading (the same tick as the dock and the hero)
  function fee(f) {
    const fe = q('[data-k="fee"]');
    if (!fe) return;
    const t = `buy ${pct(f.buy)} · sell ${pct(f.sell)}`;
    if (fe.textContent !== t) fe.textContent = t;
    fe.className = f.sell >= PANIC_PPM ? 'down' : f.sell > src.rule.feeMin + 3000 ? 'warm' : 'up';
  }

  /* ── the activity feed ── */
  // why a trade paid what it paid: the floor, chasing a fast chart, buying a fall, selling fast, panic
  const priceAgo = (t, ms) => {
    const a = src.trades; let lo = 0, hi = a.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[m].t < t.t - ms) lo = m + 1; else hi = m; }
    for (let i = lo; i < a.length && a[i].t <= t.t; i++) if (a[i].px) return a[i].px;
    return null;
  };
  // the tag reads the same window the chart shows (three candles back): a buy into a falling chart
  // is a dip, a buy into a fast rise a chase, a sell into a fall that paid 1% or more a panic;
  // everything else goes by what it paid: near the floor, busy, or fast
  function tagOf(t) {
    const buy = t.dir === 'b2a', win = Math.max(300_000, tf * 3000);
    const p0 = t.px && priceAgo(t, win), d = p0 ? t.px / p0 - 1 : 0;
    if (buy && d < -0.005) return 'dip';
    if (buy && d > 0.008 && t.fee > 5000) return 'chase';
    // a sell is a panic only when the price was falling into it; a costly sell on a rising chart is just fast
    if (!buy && t.fee >= PANIC_PPM) return d < 0 ? 'panic' : 'fast';
    return t.fee <= 2000 ? 'calm' : t.fee <= 5000 ? 'busy' : 'fast';
  }
  const teamOf = () => (demo ? null : src.lp?.()?.teamWallet || TEAM);
  const feed = q('[data-feed]');
  const only = q('[data-panics]');
  function row(t, fresh) {
    const buy = t.dir === 'b2a';
    const panic = t.panic && !buy;
    const big = panic && t.sol >= 12;
    const whale = buy && t.sol >= 5;
    const li = el('li', `fr ${buy ? 'buy' : 'sell'}${panic ? ' panic' : ''}${big ? ' big' : ''}${whale ? ' whale' : ''}${fresh ? ' fresh' : ''}`);
    li.style.setProperty('--heat', heatOf(t.fee).toFixed(3));
    // a bar behind the row, as long as the trade is big (on a log scale): small fry and whales read apart
    li.style.setProperty('--sz', Math.min(1, Math.max(0.04, Math.log10(1 + t.sol * 10) / 3)).toFixed(3));
    const r = usdRate();
    const usd = el('span', 'n usd', r ? `$${num(t.sol * r, t.sol * r < 100 ? 2 : 0)}` : `${num(t.sol, t.sol < 1 ? 3 : 2)} sol`);
    const ic = el('img', 'idc'); ic.src = identicon(t.wallet); ic.alt = ''; ic.width = 16; ic.height = 16;
    // live trades link out: the wallet to its account, the time to its transaction
    const link = !demo && t.sig;
    const w = el(link && t.wallet ? 'a' : 'span', 'w'); w.append(ic, el('span', '', short(t.wallet)));
    // the team's own trades say so: in the wallet's place (the address in its title), and in the value column
    // where phones hide the wallet
    if (t.wallet && t.wallet === teamOf()) { ic.after(el('i', 'tm', 'team')); w.lastChild.className = 'vh'; w.title = t.wallet; usd.append(el('i', 'tm ph', 'team')); li.classList.add('team'); }
    if (link && t.wallet) { w.href = exUrl('address', t.wallet); w.target = '_blank'; w.rel = 'noopener'; }
    li.append(
      el('span', 'side', panic ? 'panic' : buy ? 'buy' : 'sell'),
      usd,
      el('span', 'n sol', num(t.sol, t.sol < 1 ? 3 : 2)),
      el('span', 'n tok', compact(t.coins)),
      el('span', 'n mc', t.px ? (r ? `$${compact(t.px * supply * r)}` : compact(t.px * supply)) : '·'),
      (() => { const tg = tagOf(t), s = el('span', `fee ${tg}`); s.append(el('b', '', pct(t.fee)), el('i', `ft ${tg}`, tg)); return s; })(),
      w,
    );
    const tm = el('time', '', ago(t.t)); tm.dataset.t = t.t;
    if (link) { const a = el('a', 'tx'); a.href = exUrl('tx', t.sig); a.target = '_blank'; a.rel = 'noopener'; a.setAttribute('aria-label', 'this trade on the explorer'); a.append(tm); li.append(a); }
    // a replayed trade links to the real one it came from, on mainnet
    else if (demo && t.realSig) { const a = el('a', 'tx'); a.href = `https://solscan.io/tx/${t.realSig}`; a.target = '_blank'; a.rel = 'noopener'; a.setAttribute('aria-label', 'the real trade this replays, on solscan'); a.append(tm); li.append(a); } else li.append(tm);
    if (big && fresh && !reduced()) li.append(el('i', 'ring'));
    return li;
  }
  const more = q('#feed-more');
  let open = false;
  const cap = () => (!open && matchMedia('(max-width: 640px)').matches && document.documentElement.dataset.view !== 'pro' ? 5 : rows);
  if (more) more.onclick = () => { open = true; more.hidden = true; fill(); };
  function fill() {
    if (!feed) return;
    const list = (only?.checked ? src.trades.filter((t) => t.panic && t.dir === 'a2b') : src.trades).slice(-cap()).reverse();
    if (more) more.hidden = open || cap() === rows;
    feed.replaceChildren(...list.map((t) => row(t, false)));
    if (!list.length) feed.append(el('li', 'empty', !demo && tradesState(src) !== 'ok' ? TRADES_SAY[tradesState(src)] : only?.checked ? 'no panics yet. everyone is calm.' : 'no trades yet.'));
  }
  if (only) only.onchange = fill;
  // three from today, above the live rows: the latest fill at the floor, the latest dip buy and the
  // latest panic sell, so the feed opens on all three kinds whatever the last minute did
  const exs = q('[data-feed-ex]');
  function examples() {
    if (!exs) return;
    const since = Date.now() - 86_400_000, floor = src.rule.feeMin;
    let calm = null, dip = null, panic = null;
    for (let i = src.trades.length - 1; i >= 0 && src.trades[i].t >= since && !(calm && dip && panic); i--) {
      const t = src.trades[i], tg = tagOf(t);
      if (!calm && t.fee <= floor + 100) calm = t;
      else if (!dip && tg === 'dip') dip = t;
      else if (!panic && tg === 'panic') panic = t;
    }
    // a young pool's live rows already hold every trade: the examples would only repeat them
    const pick = priced().length < SPARSE ? [] : [calm, dip, panic].filter(Boolean);
    exs.replaceChildren(...pick.map((t) => row(t, false)));
    exs.closest('.feed-ex-w')?.toggleAttribute('hidden', !pick.length);
  }

  setAll(false);
  stats();
  examples();
  fill();
  // on the way in, the chart pans to the day's panic if it's off screen, and its callout pulses once
  if (!zoom) new IntersectionObserver(([e], io) => {
    if (!e.isIntersecting) return;
    io.disconnect();
    if (spikeT) {
      const b = Math.floor(spikeT.t / 1000 / tf) * tf - TZ, i = series.findIndex((c) => c.time === b), r = chart.timeScale().getVisibleLogicalRange();
      if (i >= 0 && r && (i < r.from + 3 || i > r.to - 3)) { const w = r.to - r.from; chart.timeScale().setVisibleLogicalRange({ from: i - w * 0.65, to: i + w * 0.35 }); }
    }
    setTimeout(() => { if (!spike.hidden && !reduced()) { spike.classList.remove('pulse'); void spike.offsetWidth; spike.classList.add('pulse'); } }, 700);
  }, { threshold: 0.5 }).observe(box);
  // off screen the chart and the feed only note that they are behind, and catch up once on the way back in
  let onScreen = true, dirty = false;
  if ('IntersectionObserver' in window) new IntersectionObserver(([e]) => {
    onScreen = e.isIntersecting;
    if (onScreen && dirty) { dirty = false; setAll(true); findSpike(); pin(); fill(); }
  }, { rootMargin: '200px 0px' }).observe(root);
  return {
    tagOf,
    // after a silent backlog: redraw everything once from the full list
    refresh() { setAll(true); findSpike(); pin(); fill(); examples(); stats(); },
    trade(t) {
      if (!onScreen) { dirty = true; return; }
      push();
      if (t.panic && t.dir === 'a2b') { findSpike(); pin(); }
      if (!feed || (only?.checked && !(t.panic && t.dir === 'a2b'))) return;
      feed.querySelector('.empty')?.remove();
      feed.prepend(row(t, !reduced()));
      if (!reduced()) feed.animate([{ transform: 'translateY(-2.3rem)' }, { transform: 'none' }], { duration: 450, easing: 'cubic-bezier(.2, .7, .2, 1)' });
      while (feed.children.length > cap()) feed.lastChild.remove();
    },
    stats,
    fee,
    chart,
  };
}
