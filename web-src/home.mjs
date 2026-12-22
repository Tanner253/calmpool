import { sonar } from './sonar.mjs';
// calm's home page. One source drives every section: the demo market (real memecoin trades through the pool's real fee
// math, replay.mjs) while CALM_DEMO is on, or the pool on chain (live.mjs).
// The page is a body of water: the hero is the pool's surface (every trade lands as a drop, a panic
// lands like a boulder), the site's weather follows the market's mood, and scrolling dives down
// through the game, the mission, the tape, the liquidity and the versions on the seabed.
import { tank } from './tank.mjs';
import { earn } from './earn.mjs';
import { seabed } from './bed.mjs';
import { $, el, svgEl, pct, num, sol, ago, tween, reduced, config, demoLabel, heatOf, linePath, markPath, setMark, reveals, onView, exUrl, slotSec } from './ui.mjs';
// seconds per slot, measured once per load (0.4 until it answers)
let SLOT_S = 0.4;
slotSec().then((s) => { SLOT_S = s; });
import { createSim, PANIC_PPM } from './sim.mjs';
import { createReplay, loadReplay } from './replay.mjs';
import { caCopy } from './launch.mjs';
import { paintNowFee } from './feenow.mjs';
import { poolAge, poolState, whenText, tradesState, TRADES_SAY } from './health.mjs';
import { createSea } from './gl-sea.mjs';
import { trade } from './trade.mjs';
import { fillCompare } from './fill-compare.mjs';
import { renderVersions } from './versions.mjs';
import { falls } from './fall.mjs';
import { heroWeather } from './weather.mjs';
import { deep } from './deep.mjs';
import { proofTiles, pendingVersion, mintFacts } from './proof-tiles.mjs';
import { market, short } from './market.mjs';
import { viewToggle, pointerFx, copyButtons, gauge, tour } from './fx.mjs';
import { applySite, setLpPct } from './site.mjs';
import { mainnetStrip } from './mainnet-strip.mjs';
import { chrome, menus, holdHash, tips } from './chrome.mjs';
import { checkupStart } from './checkup-start.mjs';
import { interp, feeOf } from '../client/math.mjs';

/* global __CALM_DEPLOYMENT__, __CALM_X__ */
const DEP = __CALM_DEPLOYMENT__;
const X_URL = __CALM_X__;
const DEVNET = DEP.cluster === 'devnet';
const SUPPLY = Number(DEP.supplyA || '1000000000000000') / 10 ** Number(DEP.decimalsA ?? 6);
const MOBILE = matchMedia('(max-width: 640px)').matches;

menus();
holdHash();
applySite();
viewToggle();
const { demo, x: CFG_X } = await config();
if (demo) $('mkt')?.querySelector('[data-cpx]')?.setAttribute('hidden', '');
demoLabel(demo, `demo data: the trades, liquidity and versions on this page are a demo run through the pool\u2019s real fee math. nothing here is live except the proof checks, which read the ${DEP.cluster === 'mainnet' ? 'live' : 'devnet test'} program. the swap and deposit cards send nothing.`);

let toastT = 0;
function toast(t) {
  const b = $('toast');
  b.textContent = t; b.hidden = false; b.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => { b.classList.remove('on'); setTimeout(() => (b.hidden = true), 300); }, 3600);
}

/* ── the page's own controls, before any chain read ───────────────── */
// the menu, tooltips, copy buttons, depth gauge, reveals and the buy sheet work even when the chain
// can't be reached: only the numbers wait for the pool
chrome({ dep: DEP, x: X_URL || CFG_X });
caCopy();
tips();
reveals();
pointerFx();
copyButtons();
gauge();
let src = null, cards = null, srcOk;
const srcReady = new Promise((r) => (srcOk = r));
const dlg = $('swap');
async function openSwap() {
  if (dlg.open) return;
  dlg.showModal();
  document.body.classList.add('drawer-open');
  // the amount box only takes focus with a mouse on a live pool: on a phone it would pop the keyboard over the steps
  setTimeout(() => (matchMedia('(pointer: fine)').matches && !demo ? $('amt') : $('swap-h')).focus({ preventScroll: true }), 60);
  await srcReady;
  cards.requote();
}
function closeSwap() { dlg.close(); }
dlg.addEventListener('close', () => document.body.classList.remove('drawer-open'));
dlg.addEventListener('click', (e) => { if (e.target === dlg) closeSwap(); });
$('swap-x').onclick = closeSwap;
// a buy link opens the swap here; without the script, #swap still lands on it
for (const b of document.querySelectorAll('[data-open-swap]')) b.addEventListener('click', (e) => { e.preventDefault(); openSwap(); });
if (location.hash === '#swap') openSwap();
addEventListener('hashchange', () => { if (location.hash === '#swap') openSwap(); });
// the mission: with the pool's own dials when it answers in time, the published ones if not
Promise.race([srcReady, new Promise((r) => setTimeout(r, demo ? 0 : 3000))]).then(() => falls($('why'), { rule: src?.rule }));

/* ── what works before the pool answers: the hero sea, the nav, the dock and the tour ── */
// the mainnet strip reads mainnet on its own: a devnet outage never holds it up, nor it the devnet checks
onView($('proof'), () => mainnetStrip($('mn-strip')), '400px 0px');
// the shadow fee: $calm's own PumpSwap trades through calm's rule (its own read; /trade#shadow has the whole replay)
onView($('shadow-t'), () => import('./shadow-teaser.mjs').then((m) => m.shadowTeaser({ live: srcReady.then(() => (demo ? null : src)) })).catch(() => { $('st-state').textContent = 'the replay did not load.'; }), '400px 0px');
checkupStart();
const water = createSea($('water'), { fx: $('sea-fx'), reflect: () => $('fee-v'), horizonUnder: () => $('fee-v') });
// the sky is bright from the first frame: dark ink at once, and the storm chip holds its place until the rule is read
$('top').classList.add('wx');
$('wx-play').hidden = false; $('wx-play').disabled = true;
new MutationObserver(() => water.text()).observe($('fee-v'), { childList: true, characterData: true, subtree: true });
new MutationObserver(() => setTimeout(() => water.text(), 650)).observe(document.documentElement, { attributes: true, attributeFilter: ['data-mood'] });
// "try to panic" goes straight to the game, its button focused
for (const a of document.querySelectorAll('a[href="#try"]')) a.addEventListener('click', (e) => {
  e.preventDefault();
  if (dlg.open) closeSwap();
  // the game lands in the middle of the screen: the headline, the number, the button and its line
  const a0 = $('try-h').getBoundingClientRect(), a1 = document.querySelector('#try .try-what').getBoundingClientRect(), hd = 64;
  scrollTo({ top: scrollY + (a0.top + a1.bottom) / 2 - (innerHeight + hd) / 2, behavior: reduced() ? 'auto' : 'smooth' });
  history.replaceState(null, '', '#try');
  setTimeout(() => $('panic-btn').focus({ preventScroll: true }), reduced() ? 0 : 750);
});
for (const b of document.querySelectorAll('[data-go]')) b.onclick = () => { const t = document.querySelector(b.dataset.go); t.scrollIntoView({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' }); setTimeout(() => t.focus({ preventScroll: true }), 500); };
// the dock shows once the hero's own buttons are out of view
new IntersectionObserver((es) => $('dock').classList.toggle('on', !es[0].isIntersecting), { rootMargin: '-40% 0px 0px 0px' }).observe(document.querySelector('.hero .ctas'));
const tourer = tour(water);
$('tour-go').onclick = () => tourer.start();

// the game needs the pool's rule: until it answers, a press says so instead of doing nothing
$('panic-btn').addEventListener('pointerdown', () => { if (!src) toast('reading the pool… retrying. the game starts as soon as it answers.'); });

/* ── the source ────────────────────────────────────────────────────── */
const hooks = new Set();
const onTrade = (t) => { for (const f of hooks) f(t); };
if (demo) {
  // the demo replays a real memecoin's trades through calm's rule; the seeded simulation only if that data can't load
  try { src = createReplay(await loadReplay(), { onTrade }); } catch { src = createSim({ onTrade }); }
} else {
  const { createLive } = await import('./live.mjs');
  for (;;) {
    try { src = await createLive(DEP, { onTrade }); break; } catch {
      $('fee-note').textContent = 'reading the pool… retrying'; $('fee-note').hidden = false;
      await new Promise((r) => setTimeout(r, 10_000));
    }
  }
  $('fee-note').hidden = true;
}
srcOk();
document.documentElement.dataset.ready = '1';
const RP = src.replay || null, COIN = RP ? `$${RP.coin.symbol.toLowerCase()}` : '$calm';
if (demo) {
  $('h-live').textContent = RP ? `replay · real ${COIN} trades` : 'demo market · simulated';
  $('tape-live').textContent = RP ? `replay of real ${COIN} trades` : 'demo market';
  $('v-on').textContent = RP ? `real ${COIN} trades` : 'replayed trades';
  $('fee-k').textContent = 'in this demo, a small sell pays';
  if (RP) {
    demoLabel(true, `demo data: ${RP.label.toLowerCase()} the versions tree is a simulated search. nothing here is live except the proof checks, which read the ${DEP.cluster === 'mainnet' ? 'live' : 'devnet test'} program. the swap and deposit cards send nothing.`);
    for (const p of document.querySelectorAll('.stats-demo')) p.textContent = 'replay';
  }
}
if (DEVNET) $('proof-where').textContent = 'against the devnet test program';
$('proof-real').textContent = DEVNET ? 'real · devnet' : 'real · on chain';
// the floor of the rule the pool runs today, everywhere the page quotes "a quiet chart"
{
  const f = pct(feeOf(src.rule, 0, 0, 'a2b')), v = src.version ?? '·';
  $('try-floor').textContent = f;
  $('try-quiet').lastChild.textContent = ` · today's rule (v${v})`;
}

/* ── hero: the surface ─────────────────────────────────────────────── */
const hash01 = (s, k) => { let h = 2166136261; for (const c of `${s}:${k}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return ((h >>> 0) % 10000) / 10000; };
let lastPanic = null, feeNow = null, wxr = null, mk = null;
// the big number is the real fee; one labelled example storm plays beside it, once per visit
wxr = heroWeather({ water, rule: src.rule, hero: $('top') });
wxr.once();
let lastHeat = '', lastCopy = '';
// live, the fee figures come from this pool, not from a replay on a deep one: today's median once
// there are 50 trades to read it from, and before that the rate a small sell pays right now. the hero's
// sentence never repeats that rate: the big number under it is the same reading
function feeCopy(cents) {
  const since = Date.now() - 86_400_000, fs = [];
  for (let i = src.trades.length - 1; i >= 0 && src.trades[i].t >= since; i--) fs.push(src.trades[i].fee);
  let txt;
  if (fs.length >= 50) {
    fs.sort((a, b) => a - b);
    const m = pct(fs[fs.length >> 1]);
    txt = { hero: `half of today's trades paid under ${m}.`, step: `half of today's trades paid under ${m}` };
  } else {
    const k = poolState(src.health) === 'live' ? `right now a small sell pays ${cents}` : `at the last read a small sell paid ${cents}`;
    txt = { hero: 'the pool is young and shallow, so a bigger trade moves the price more and gets a worse price.', step: `${k}; on this young, shallow pool, a bigger trade also moves the price more` };
  }
  const key = JSON.stringify(txt);
  if (key === lastCopy) return;
  lastCopy = key;
  for (const e of document.querySelectorAll('[data-fee-live]')) e.textContent = txt[e.dataset.feeLive] ?? e.textContent;
}
// the game's label at rest: the live reading, or an old one that says so
const REST = ['a sell right now pays', 'a sell at the last read paid'], restK = () => REST[poolState(src.health) === 'live' ? 0 : 1];
function paintFee() {
  const f = src.feesNow();
  feeNow = f;
  // the right-now strip: what a small buy and a small sell pay this moment, live only
  if (!demo) paintNowFee(f, src.rule, document, src.health);
  const heat = heatOf(f.sell, src.rule.feeMin);
  const mood = f.sell >= PANIC_PPM ? 'panic' : f.sell > src.rule.feeMin + 3000 ? 'settling' : 'calm';
  const root = document.documentElement;
  root.dataset.mood = mood;
  // written only when the reading moves: a root variable change restyles the whole page
  if (heat.toFixed(2) !== lastHeat) { lastHeat = heat.toFixed(2); root.style.setProperty('--heat', lastHeat); }
  // one reading feeds every "fee now" on the page: the hero's big number, the dock and the market header
  $('dock-fee').textContent = pct(f.sell);
  if (!demo) {
    const w = whenText(src.health), k = `${w}, a small sell ${w === 'right now' ? 'pays' : 'paid'}`;
    if ($('fee-k').textContent !== k) $('fee-k').textContent = k;
    feeCopy(pct(f.sell));
  }
  // the game's resting number is this same reading, until you hold the button
  if ($('bs-fee')) $('bs-fee').textContent = pct(f.buy);
  if (!$('try-panel').classList.contains('holding') && REST.includes($('try-k').textContent) && $('kept').hidden) { $('try-fee').textContent = pct(f.sell); if ($('try-k').textContent !== restK()) $('try-k').textContent = restK(); }
  $('h-state').textContent = mood === 'panic' ? 'panic' : f.sell <= src.rule.feeMin * 1.4 ? 'quiet' : f.sell < 5000 ? 'busy' : 'choppy';
  mk?.fee(f);
  setMark(heat);
  $('dock-line').setAttribute('d', markPath(heat));
  water.mood(heat);
  // the hero's big number: this reading and nothing else. the example storm has its own labelled chip
  const big = $('fee-v');
  big.classList.remove('wait');
  tween(big, f.sell / 10000, (v) => pct(v * 10000), 900);
  wxr?.now(f.sell);
  // the note: an old reading says how old, a storm says what caused it; otherwise it stays out of the way
  const old = src.health?.stale ? Math.max(1, Math.round(poolAge(src) / 60)) : 0;
  const note = old ? `the pool can't be read right now. this is from ${old} min ago.`
    : mood !== 'panic' ? ''
      : lastPanic && Date.now() - lastPanic.t < 600_000 && lastPanic.supplyPct >= 0.01 ? `someone sold ${lastPanic.supplyPct.toFixed(2)}% of supply. the fee comes back down as it settles.` : 'the pool just moved hard. the fee comes back down as it settles.';
  if ($('fee-note').textContent !== note) $('fee-note').textContent = note;
  $('fee-note').hidden = !note;
  return f;
}
// a sum over trades: nothing until the trades have been read, so a feed that is down never reads as "no trades"
let tradesWere = '';
const sum = (e, v, fmt) => { if (tradesState(src) === 'ok') tween(e, v, fmt, 900); else e.textContent = '·'; };
function paintStats() {
  const s = src.stats(), ts = tradesState(src);
  if (ts !== tradesWere) { tradesWere = ts; paintBoard(true); }
  tween($('s-tvl'), s.tvl, (v) => sol(v), 900);
  sum($('s-vol'), s.vol, (v) => sol(v));
  const least = s.complete === false ? 'at least ' : '';
  sum($('s-fees'), s.fees, (v) => least + sol(v, 1));
  { const t = $('s-fees-t'); if (t) { const base = RP ? `what calm's rule would have charged on the last 24 hours of real ${COIN} trades. the real pool charged a flat ${(RP.real.feePpm / 1e4).toFixed(2)}% on them: ${sol(s.realFees ?? 0, 1)}. a what-if: at calm's fees, many of these trades might not have happened.` : "fees paid in the last 24 hours, read from the pool's own trades. all of it stays in the pool for the people who provide its liquidity."; t.dataset.tip = least ? `${base} busy day: this counts the last 300 trades, so the real total is higher.` : base; } }
  sum($('s-panic'), s.panicFees, (v) => sol(v, 1));
  sum($('s-panic-1'), s.panicFees, (v) => sol(v, 1));
  if (!demo) setLpPct(src.lp?.()?.permanentSharePct);
  // how much can i earn: the last 24h of fees, and one sol's cut of them (the deposit quote's math)
  {
    const least = s.complete === false ? 'at least ' : '', rb = src.pool ? Number(src.pool.rb) / 1e9 : 0;
    if ($('lp-fees24')) $('lp-fees24').textContent = ts === 'ok' ? `${least}${sol(s.fees, 2)}` : '·';
    if ($('lp-per1')) $('lp-per1').textContent = rb > 0 && ts === 'ok' ? `${least}${sol(s.fees / (rb + 1), 4)}` : '·';
    calc?.refresh();
  }
  return s;
}
// trades land as drops: buys blue, sells red, on the open water to the right of the words
const splashes = $('splashes');
function splash(fx, fy, text, cls) {
  if (reduced()) return;
  while (splashes.children.length > 5) splashes.firstChild.remove();
  const s = el('span', `splash ${cls}`, text);
  // never over the fee number or its reflection: a bubble that lands there moves below them
  const hb = splashes.getBoundingClientRect(), nb = $('fee-v').getBoundingClientRect();
  if (hb.width && nb.width) {
    const x0 = (nb.left - hb.left - 90) / hb.width, x1 = (nb.right - hb.left + 90) / hb.width;
    const y0 = (nb.top - hb.top - 20) / hb.height, y1 = (nb.bottom - hb.top + nb.height * 0.9 + 18) / hb.height;
    if (fx > x0 && fx < x1 && fy > y0 && fy < y1) {
      if (y1 + 0.04 < 0.86) fy = y1 + 0.03;
      else fx = Math.min(0.85, x1 + 0.05);
    }
    fx = Math.min(0.88, Math.max(0.12, fx));
  }
  s.style.left = `${(fx * 100).toFixed(2)}%`; s.style.top = `${(fy * 100).toFixed(2)}%`;
  // a label never covers the chips or the buttons: on a hit it is skipped (the ripple still plays)
  {
    // the label rises about two of its heights above the drop as it fades: test that whole path
    const hb2 = splashes.getBoundingClientRect(), x = hb2.left + fx * hb2.width, y = hb2.top + fy * hb2.height, half = text.length * 3.6 + 14;
    for (const sel of ['.h-chips', '.ctas', '.nf-in', '.wx-play']) {
      const r = document.querySelector(sel)?.getBoundingClientRect();
      if (r && r.width && x + half > r.left && x - half < r.right && y > r.top - 4 && y - 62 < r.bottom) return;
    }
  }
  splashes.append(s);
  // a wide bubble stays whole on a narrow screen
  { const W = splashes.clientWidth, h = s.offsetWidth / 2 + 8; if (W > 2 * h) s.style.left = `${Math.min(W - h, Math.max(h, fx * W)).toFixed(1)}px`; }
  setTimeout(() => s.remove(), 2800);
}
// trades fall on the open water: to the right of the words on a desktop, anywhere on a phone
const dropAt = (t) => {
  const h = water.horizon;
  const below = (u) => h + 0.015 + (u ** 1.6) * (MOBILE ? 0.13 : 0.3) ;
  if (MOBILE) {
    // on a phone the bubbles land in the open water between the chips and the buttons
    const hb = splashes.getBoundingClientRect(), c = document.querySelector('.h-chips')?.getBoundingClientRect(), b = document.querySelector('.ctas')?.getBoundingClientRect();
    if (hb.height && c && b) {
      const y0 = Math.max(h + 0.01, (c.bottom - hb.top) / hb.height + 0.03), y1 = (b.top - hb.top) / hb.height - 0.03;
      if (y1 > y0) return [0.12 + hash01(t.id, 1) * 0.76, y0 + hash01(t.id, 2) * (y1 - y0)];
    }
  }
  return MOBILE ? [0.06 + hash01(t.id, 1) * 0.88, below(hash01(t.id, 2))] : [0.5 + hash01(t.id, 1) * 0.46, below(hash01(t.id, 2))];
};
hooks.add((t) => {
  const size = Math.min(1, Math.log10(1 + t.sol) / 2.2);
  const bigSell = t.dir === 'a2b' && t.supplyPct >= 0.1;
  if (bigSell && (!lastPanic || Date.now() - lastPanic.t > 600_000 || t.supplyPct > lastPanic.supplyPct)) lastPanic = t;
  // the hero shows what is happening now: nothing older than a minute makes a wave
  if (t.t < Date.now() - 60_000) return;
  const [fx, fy] = dropAt(t);
  const side = t.dir === 'b2a' ? 'buy' : 'sell';
  // a panic is a sell; a costly buy is a chase or a buy in a fast market, never a quake
  const panicSell = t.dir === 'a2b' && (t.panic || (bigSell && t.supplyPct >= 0.3));
  if (t.dir === 'b2a' && t.panic) {
    const what = mk?.tagOf(t) === 'chase' ? 'chased a pump' : 'buy in a fast market';
    water.drop(fx, fy, 'buy', size, () => splash(fx, fy, `${what} · ${num(t.sol, t.sol < 1 ? 2 : 1)} sol · ${pct(t.fee)}`, 'buy'));
  } else if (panicSell) {
    water.drop(fx, fy, 'panic', 1, () => {
      splash(fx, fy, `panic sell · ${num(t.sol, 1)} sol · paid ${pct(t.fee)}`, 'panic');
      document.body.classList.remove('quake'); void document.body.offsetWidth; if (!reduced()) document.body.classList.add('quake');
    });
  } else {
    water.drop(fx, fy, side, size, () => { if (!MOBILE || t.sol >= 1.5) splash(fx, fy, `${side} ${num(t.sol, t.sol < 1 ? 2 : 1)} sol · ${pct(t.fee)}`, side); });
  }
});
// the surface answers the pointer: move to leave a wake, tap to drop a trade of your own
{
  const hero = $('top'), cvs = $('water');
  let lastStir = 0, touched = false, px = -1, py = -1;
  const rel = (e) => { const r = cvs.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  const hide = () => { if (!touched) { touched = true; $('touch-hint').classList.add('gone'); } };
  hero.addEventListener('pointermove', (e) => {
    const t = performance.now();
    if (t - lastStir < 70) return;
    const [fx, fy] = rel(e);
    const moved = Math.hypot(fx - px, fy - py);
    if (moved < 0.006) return;
    lastStir = t; px = fx; py = fy;
    water.stir(fx, fy, Math.min(1.6, 0.6 + moved * 30) * (e.pointerType === 'touch' ? 1.3 : 1));
    water.calmAt?.(fx, fy);
  }, { passive: true });
  hero.addEventListener('pointerdown', (e) => {
    if (e.target.closest('a,button,input,dl,.feebox h1')) return;
    const [fx, fy] = rel(e);
    water.calmAt?.(fx, fy);
    if (fy < water.horizon) return;
    hide();
    const q = src.quote('b2a', 10n ** 9n);
    water.drop(fx, fy, 'buy', 0.55, () => { if (q) splash(fx, fy, `your drop: a 1 sol buy pays ${pct(q.fee)}`, 'you'); });
  });
  // on a phone the hint is a pill by the buttons, and the water shows it once by itself
  if (MOBILE && !reduced()) setTimeout(() => {
    if (touched || scrollY > 80) return;
    const fx = 0.68, fy = Math.min(0.9, water.horizon + 0.12), q = src.quote('b2a', 10n ** 9n);
    water.stir(fx, fy, 1.6);
    water.drop(fx, fy, 'buy', 0.55, () => { if (q) splash(fx, fy, `a 1 sol buy pays ${pct(q.fee)}`, 'you'); });
  }, 2600);
}

/* ── the swap drawer, always one tap away ──────────────────────────── */
cards = trade(src, DEP, { demo, toast });
fillCompare(src, { demo, graduated: DEP.graduated === true });
// in demo the sheet's step 2 says the coin isn't launched; the live paths show at launch
if (demo) for (const e of document.querySelectorAll('.bs-live')) e.hidden = true;

/* ── try to panic: the game ────────────────────────────────────────── */
const TRY_MIN = 0.02, TRY_MAX = 5; // % of supply
// the game is played on the hero's sea: holding whips up a storm, the fee rises out of the water
const trySea = createSea($('try-water'), { fx: $('try-fx'), reflect: null, reflectAlpha: 0, horizonUnder: () => $('try-fee'), sunX: MOBILE ? 0.94 : 0.86 });
let tryWx = 0, tryWxTo = 0, tryWxRaf = 0;
const tryWeather = (to) => {
  tryWxTo = to;
  if (tryWxRaf) return;
  const go = () => {
    tryWxRaf = 0;
    // up fast while holding; back to calm in about a second on release
    tryWx += (tryWxTo - tryWx) * (tryWxTo > tryWx ? 0.25 : 0.075);
    if (Math.abs(tryWxTo - tryWx) < 0.004) tryWx = tryWxTo;
    trySea.weather({ rain: tryWx, chop: tryWx, tint: tryWx });
    $('try').style.setProperty('--wx', tryWx.toFixed(3));
    { const q = Math.min(1, Math.max(0, (tryWx - 0.38) / 0.24)); $('try').style.setProperty('--ink-k', (q * q * (3 - 2 * q)).toFixed(3)); }
    if (tryWx !== tryWxTo) tryWxRaf = requestAnimationFrame(go);
  };
  tryWxRaf = requestAnimationFrame(go);
};
const tryWater = {
  mood: (h) => { trySea.mood(h); tryWeather(h); },
  ripple: (x, y, a) => trySea.stir(x, Math.max(trySea.horizon + 0.04, y), a * 2.2),
  shock: (x, y) => trySea.drop(x, Math.max(trySea.horizon + 0.06, y), 'panic', 1),
  calm: () => { trySea.calm(); tryWeather(0); },
};
new IntersectionObserver((es) => document.body.classList.toggle('in-game', es[0].isIntersecting), { threshold: 0.35 }).observe($('try'));
const shareOf = (k) => TRY_MIN * (TRY_MAX / TRY_MIN) ** k;
const SELLS = 5;
// quiet: wait one spacing before the first sell too, so a calm seller starts on a quiet chart, not on today's
function runSells(coinsRaw, spacing, quiet = false) {
  let p = src.pool, slot = src.slotNow() + (quiet ? spacing : 0n);
  const out = [];
  const part = coinsRaw / BigInt(SELLS);
  for (let i = 0; i < SELLS; i++) {
    const vol = Math.min(1_000_000, Math.round(decayVol(p.sig, slot)));
    const r = src.quote('a2b', part, p, slot);
    if (!r) break;
    const px = Number(p.rb) / Number(p.ra);
    out.push({ fee: r.fee, feeSol: (Number(r.feeAmt) * px) / 1e9, gotSol: Number(r.out) / 1e9, vol });
    p = r.pool;
    slot += spacing;
  }
  return out;
}
function decayVol(sig, slot) {
  const hl = src.rule.halfLife;
  const n = slot > sig.anchor ? Number((slot - sig.anchor) / BigInt(hl)) : 0;
  return n > 60 ? 0 : sig.vol / 2 ** n;
}
const curve = { W: 520, H: 280, l: 40, r: 12, t: 16, b: 30 };
function drawCurve() {
  const g = src.rule, c = curve;
  const xmax = g.vol[3].x * 1.12;
  const X = (v) => c.l + Math.sqrt(Math.min(v, xmax) / xmax) * (c.W - c.l - c.r);
  const Y = (ppm) => c.t + (1 - ppm / 100_000) * (c.H - c.t - c.b);
  const pts = [];
  for (let i = 0; i <= 160; i++) { const v = (i / 160) ** 2 * xmax; pts.push([X(v), Y(Math.max(g.feeMin, Math.min(g.feeMax, interp(g.vol, Math.round(v)))))]); }
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const s = svgEl('svg', { viewBox: `0 0 ${c.W} ${c.H}`, role: 'img', 'aria-label': 'the fee rule: flat near 0.1% while the market is calm, rising to the 10% cap as selling piles up' });
  for (const k of [0, 2.5, 5, 7.5, 10]) {
    const y = Y(k * 10000);
    s.append(svgEl('line', { x1: c.l, x2: c.W - c.r, y1: y, y2: y, class: 'grid' }));
    const tx = svgEl('text', { x: c.l - 8, y: y + 4, class: 'ax', 'text-anchor': 'end' }); tx.textContent = `${k}%`; s.append(tx);
  }
  const cap = svgEl('text', { x: c.W - c.r, y: Y(100000) - 4, class: 'ax cap', 'text-anchor': 'end' }); cap.textContent = 'proven cap'; s.append(cap);
  const ax = svgEl('text', { x: c.l, y: c.H - 8, class: 'ax' }); ax.textContent = 'calm'; s.append(ax);
  const ax2 = svgEl('text', { x: c.W - c.r, y: c.H - 8, class: 'ax', 'text-anchor': 'end' }); ax2.textContent = 'panic'; s.append(ax2);
  s.append(svgEl('path', { d: `${d} L${c.W - c.r} ${c.H - c.b} L${c.l} ${c.H - c.b} Z`, class: 'carea' }), svgEl('path', { d, class: 'cline' }));
  const dots = [];
  for (let i = 0; i < SELLS; i++) { const dot = svgEl('circle', { r: 6, class: 'cdot', cx: 0, cy: 0 }); dots.push(dot); s.append(dot); }
  $('try-curve').replaceChildren(s);
  return { dots, X, Y };
}
function paintParams() {
  const g = src.rule;
  $('rp-v').textContent = String(src.version);
  const rows = [
    ['fee floor', pct(g.feeMin)], ['fee cap', pct(g.feeMax)],
    ['a panic halves every', `${(g.halfLife * SLOT_S).toFixed(0)} s`],
    ['rebate against the move', `${g.rebate}%`],
    ...g.vol.map((p, i) => [`curve point ${i + 1}`, `vol ${num(p.x, 0)} → ${pct(p.y)}`]),
  ];
  $('rule-params').replaceChildren(...rows.map(([k, v]) => { const d = el('div'); d.append(el('dt', '', k), el('dd', '', v)); return d; }));
}
let cv = null, tryLast = null;
function paintTry(k) {
  $('try').style.setProperty('--heat-t', '0');
  const share = shareOf(k);
  const coins = BigInt(Math.floor((share / 100) * SUPPLY)) * 10n ** BigInt(DEP.decimalsA ?? 6);
  const panic = runSells(coins, 2n);
  const calm = runSells(coins, BigInt(src.rule.halfLife * 12), true);
  if (!panic.length) return null;
  $('try-pct').textContent = `${share >= 1 ? share.toFixed(1) : share.toFixed(2)}%`;
  const px = src.priceSolPerCoin();
  $('try-sol').textContent = sol(((share / 100) * SUPPLY) * px);
  const sum = (a, key) => a.reduce((s, x) => s + x[key], 0);
  const pFee = sum(panic, 'feeSol'), cFee = sum(calm, 'feeSol');
  const value = sum(panic, 'gotSol') + pFee;
  $('try-pfee').textContent = sol(pFee, 2);
  $('try-cfee').textContent = sol(cFee, 3);
  // at rest the number is the pool's sell fee right now, the same reading as the dock; holding, it is
  // what the last of your five sells pays
  const top = k > 0.001 ? panic.at(-1).fee : src.feesNow().sell;
  const heat = heatOf(top, src.rule.feeMin);
  $('try-fee').textContent = pct(top);
  $('try-k').textContent = k > 0.001 ? 'your last sell pays' : restK();
  $('try-quiet').classList.toggle('off', k > 0.001);
  $('try-keep').classList.toggle('on', $('try-panel').classList.contains('holding') && top < src.rule.feeMax * 0.98);
  const panel = $('try-panel');
  panel.style.setProperty('--heat', heat.toFixed(3));
  const bars = $('try-bars');
  if (bars.children.length !== SELLS) { bars.replaceChildren(); for (let i = 0; i < SELLS; i++) { const b = el('li'); b.append(el('i'), el('span')); bars.append(b); } }
  panic.forEach((x, i) => {
    const li = bars.children[i];
    li.style.setProperty('--h', Math.max(0.05, 0.05 + heatOf(x.fee, src.rule.feeMin) * 0.95).toFixed(3));
    li.style.setProperty('--heat', heatOf(x.fee, src.rule.feeMin).toFixed(3));
    li.lastChild.textContent = pct(x.fee);
    li.classList.toggle('hot', x.fee >= PANIC_PPM);
  });
  cv ||= drawCurve();
  panic.forEach((x, i) => {
    cv.dots[i].style.transform = `translate(${cv.X(x.vol).toFixed(1)}px, ${cv.Y(x.fee).toFixed(1)}px)`;
    cv.dots[i].style.setProperty('--heat', heatOf(x.fee, src.rule.feeMin).toFixed(3));
  });
  $('try').dataset.mood = top >= PANIC_PPM ? 'panic' : 'calm';
  $('try').style.setProperty('--heat-t', heat.toFixed(3));
  // the average fee rate of the sells, panicked and calm: the calm one can never read under the floor
  const mean = (a) => a.reduce((s, x) => s + x.fee, 0) / a.length;
  tryLast = { share, pFee, cFee, top, heat, avg: mean(panic), cAvg: calm.length ? mean(calm) : src.rule.feeMin };
  return tryLast;
}
{
  const btn = $('panic-btn'), panel = $('try-panel'), slider = $('try-size');
  // a quick tap latches the hold on (for phones that cut long presses short); the next tap, or the
  // full five sells, stops it
  let holding = false, latched = false, t0 = 0, k = 0, raf = 0, lastRip = 0, sx = 0, sy = 0, travel = 0;
  const HOLD_MS = 4200;
  const loop = (t) => {
    raf = 0;
    if (!holding) return;
    // a frame's timestamp can come from just before the press: never a negative (NaN) progress
    k = Math.min(1, Math.max(0, (t - t0) / HOLD_MS) ** 1.15);
    slider.value = String(Math.round(k * 1000));
    const r = paintTry(k);
    if (r) {
      panel.style.setProperty('--shake', reduced() ? '0' : (r.heat * 6).toFixed(2));
      tryWater.mood(r.heat);
      if (t - lastRip > 140 - r.heat * 90) {
        lastRip = t;
        if (r.heat > 0.5 && Math.random() < 0.3) tryWater.shock(0.2 + Math.random() * 0.6, 0.3 + Math.random() * 0.5, r.heat * 0.5);
        else tryWater.ripple(Math.random(), Math.random(), 0.3 + r.heat * 0.6);
      }
    }
    if (latched && k >= 1) { stop(); return; }
    raf = requestAnimationFrame(loop);
  };
  const start = (e) => {
    if (holding) return;
    e?.preventDefault?.();
    holding = true; t0 = performance.now(); k = 0; $('try-panel').classList.remove('done');
    $('kept').hidden = true;
    panel.classList.add('holding');
    btn.setAttribute('aria-pressed', 'true');
    raf = requestAnimationFrame(loop);
  };
  const stop = () => {
    if (!holding) return;
    holding = false; latched = false;
    panel.classList.remove('latched');
    panel.classList.remove('holding');
    panel.style.setProperty('--shake', '0');
    btn.setAttribute('aria-pressed', 'false');
    tryWater.calm?.();
    $('try-keep').classList.remove('on');
    if (k > 0.01 && tryLast) finish(tryLast);
  };
  // a flick that starts on the button is a scroll, not a dump: put everything back without a result
  const reset = () => {
    if (!holding) return;
    holding = false; latched = false;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    panel.classList.remove('latched', 'holding');
    panel.style.setProperty('--shake', '0');
    btn.setAttribute('aria-pressed', 'false');
    $('try-keep').classList.remove('on');
    paintTry(0); tryWater.calm?.();
  };
  const early = () => performance.now() - t0 < 300;
  btn.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') e.preventDefault(); if (latched) { stop(); return; } sx = e.clientX; sy = e.clientY; travel = 0; try { btn.setPointerCapture?.(e.pointerId); } catch {} start(); });
  btn.addEventListener('pointermove', (e) => {
    if (!holding || latched) return;
    travel = Math.max(travel, Math.hypot(e.clientX - sx, e.clientY - sy));
    if (travel > 10 && early()) reset();
  });
  const up = () => { if (!holding || latched) return; if (performance.now() - t0 < 260 && travel < 10) { latched = true; panel.classList.add('latched'); return; } stop(); };
  btn.addEventListener('pointerup', up); btn.addEventListener('lostpointercapture', up);
  // a cancel right away is the browser taking a scroll: reset; later (a system gesture) the run ends and shows what it cost
  btn.addEventListener('pointercancel', () => { if (latched) return; if (early()) reset(); else stop(); });
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  btn.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) start(e); });
  btn.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') stop(); });
  btn.addEventListener('blur', () => { if (!latched) stop(); });
  slider.addEventListener('input', () => { const r = paintTry(Number(slider.value) / 1000); if (r) { tryWater.mood(r.heat); tryWater.ripple(Math.random(), Math.random(), 0.4); } });
  slider.addEventListener('change', () => tryLast && finish(tryLast));
  $('try-again').onclick = () => { $('kept').hidden = true; $('try-panel').classList.remove('done'); paintTry(0); tryWater.calm?.(); btn.focus(); };
}
function shareText(r) {
  return `i tried to panic on calm (simulation): paid ${pct(r.avg)} on the way out. ${sol(r.pFee, 2)} would have stayed in the pool. calm is cheap. panic is expensive. calmpool.fun`;
}
// what a trade was, in a few words: a high-fee buy is a chase only when it bought into a fast rise
function kindOf(t) {
  // a panic sell is a costly sell into a falling price; a costly sell on a rising chart is a fast one
  if (t.dir === 'a2b') return mk?.tagOf(t) === 'panic' ? 'a panic sell' : t.panic ? 'a sell in a fast market' : 'a sell';
  if (mk?.tagOf(t) === 'chase') return 'chased a pump';
  return t.fee > 5000 ? 'a buy in a fast market' : 'a buy';
}
// the result card: a postcard of the player's own storm, the number sitting on the horizon, with
// a calm-blue line for what a calm seller pays. 1200 x 675, text big enough to read on a phone.
const CW = 1200, CH = 675;
function postcard(g, heat, seed) {
  const mixc = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
  const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  const hz = 430;
  const sky = g.createLinearGradient(0, 0, 0, hz);
  sky.addColorStop(0, rgb(mixc([12, 30, 46], [22, 10, 16], heat))); sky.addColorStop(1, rgb(mixc([46, 86, 120], [92, 34, 40], heat)));
  g.fillStyle = sky; g.fillRect(0, 0, CW, hz);
  const sea = g.createLinearGradient(0, hz, 0, CH);
  sea.addColorStop(0, rgb(mixc([30, 62, 88], [70, 24, 30], heat))); sea.addColorStop(1, rgb(mixc([6, 18, 28], [16, 6, 10], heat)));
  g.fillStyle = sea; g.fillRect(0, hz, CW, CH - hz);
  let s = seed >>> 0; const rnd = () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9 >>> 0) / 4294967296);
  // rain, as hard as the panic was
  g.strokeStyle = rgb([220, 230, 240], 0.16 + heat * 0.14); g.lineWidth = 2;
  for (let i = 0; i < Math.round(30 + heat * 110); i++) { const x = rnd() * CW, y = rnd() * hz, l = 18 + rnd() * 30; g.beginPath(); g.moveTo(x, y); g.lineTo(x - l * 0.25, y + l); g.stroke(); }
  // the swell: lines across the sea, choppier with the heat
  for (let k = 0; k < 9; k++) {
    const y0 = hz + 14 + k * k * 3.4, amp = (2 + k * 1.6) * (0.4 + heat * 1.6);
    g.strokeStyle = rgb(mixc([150, 196, 230], [255, 140, 140], heat * 0.7), 0.1 + k * 0.022); g.lineWidth = 1.5 + k * 0.3; g.beginPath();
    for (let x = 0; x <= CW; x += 24) { const y = y0 + Math.sin(x * 0.012 + k * 1.7) * amp + (rnd() - 0.5) * amp * heat; x ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.stroke();
  }
  g.fillStyle = rgb([236, 244, 250], 0.5); g.fillRect(0, hz - 1, CW, 2);
  return hz;
}
function brand(g) {
  g.fillStyle = '#f3f0e8'; g.beginPath(); g.arc(96, 86, 30, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#050d14'; g.lineWidth = 3.5; g.lineCap = 'round'; g.beginPath(); g.moveTo(72, 93); g.lineTo(120, 93); g.stroke();
  g.fillStyle = '#f3f0e8'; g.font = '650 42px Inter, system-ui, sans-serif'; g.textAlign = 'left'; g.fillText('calm', 142, 100);
  if (demo) { g.font = '600 40px Inter, system-ui, sans-serif'; g.fillStyle = '#e3c27a'; g.textAlign = 'right'; g.fillText('demo market', CW - 60, 98); g.textAlign = 'left'; }
}
function drawCard(r) {
  const c = $('share-card'), g = c.getContext('2d');
  c.width = CW; c.height = CH;
  const hz = postcard(g, Math.max(0.15, r.heat), Math.round(r.pFee * 1e6));
  brand(g);
  g.font = '650 50px Inter, system-ui, sans-serif'; g.fillStyle = '#f1f5f8';
  g.fillText('i tried to panic on calm (simulation).', 70, 186);
  g.font = '500 40px Inter, system-ui, sans-serif'; g.fillStyle = 'rgba(232,238,242,.86)';
  g.fillText(`dumped ${r.share >= 1 ? r.share.toFixed(1) : r.share.toFixed(2)}% of supply in 5 sells. the last paid ${pct(r.top)}.`, 70, 240);
  // the number on the horizon
  g.font = '800 168px Inter, system-ui, sans-serif'; g.fillStyle = '#ff6b70';
  g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 24; g.fillText(`paid ${pct(r.avg)}`, 62, hz - 6); g.shadowBlur = 0;
  g.font = '600 38px Inter, system-ui, sans-serif'; g.fillStyle = '#f1f5f8';
  g.fillText(`${sol(r.pFee, 2)} would have gone to the pool's liquidity providers.`, 70, hz + 92);
  g.fillStyle = '#a9cbe6';
  g.fillText(`a calm seller pays ${sol(r.cFee, 3)} for the same bag.`, 70, hz + 146);
  g.font = '500 40px Inter, system-ui, sans-serif'; g.fillStyle = 'rgba(200,214,224,.85)';
  g.fillText('calm is cheap. panic is expensive.  calmpool.fun', 70, CH - 32);
}
// share: the card itself where the device can share files (phones), a prefilled post on x elsewhere
async function shareCard(canvas, text, name) {
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  const file = blob && new File([blob], name, { type: 'image/png' });
  if (file && matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], text }); return; } catch (e) { if (e?.name === 'AbortError') return; }
  }
  if (COARSE) toast('press and hold the card to save it, then add it to your post.');
  open(`https://x.com/intent/post?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}
// on a phone the card is also an <img>, which every in-app browser lets you press and hold to save
const COARSE = matchMedia('(pointer: coarse)').matches;
function mirrorCard() {
  if (!COARSE) return;
  const cv = $('share-card');
  let fig = $('share-img');
  if (!fig) {
    fig = el('figure', 'share-img'); fig.id = 'share-img';
    const img = el('img'); img.alt = cv.getAttribute('aria-label') || 'your result card';
    fig.append(img, el('figcaption', '', 'press and hold the card to save it'));
    cv.after(fig);
  }
  fig.querySelector('img').src = cv.toDataURL('image/png');
  cv.classList.add('mirrored');
}
function saveCard(canvas, name) { canvas.toBlob((b) => { const a = el('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }); }
function finish(r) {
  $('kept-sol').textContent = sol(r.pFee, 2);
  { const c = (ppm) => `${Math.max(1, Math.round(ppm / 100))}¢`;
    $('kept-usd').textContent = `per $100 of this dump: $${(r.avg / 1e4).toFixed(2)} in fees. sold slowly on a quiet chart: ${c(r.cAvg)}.`; }
  $('kept').hidden = false;
  // one announcement of the result, not of every tick of the fee on the way
  $('try-sr').textContent = `your panic paid ${sol(r.pFee, 2)} to the pool, ${pct(r.avg)} on average. a calm seller pays ${sol(r.cFee, 3)} for the same bag.`;
  // the result frame: the button steps back, the number stays in view with the card under it
  $('try-panel').classList.add('done');
  setTimeout(() => scrollTo({ top: scrollY + $('try-k').getBoundingClientRect().top - 80, behavior: reduced() ? 'auto' : 'smooth' }), 350);
  { const done = () => { drawCard(r); mirrorCard(); }; document.fonts?.ready.then(done) ?? done(); }
  $('share-copy').onclick = () => shareCard($('share-card'), shareText(r), 'calm-panic.png');
  $('share-dl').onclick = () => saveCard($('share-card'), 'calm-panic.png');
}
onView($('try'), () => { paintTry(0); paintParams(); }, '200px');

/* ── the live market and the panic board ─────────────────────────── */
const dive = deep($('deep'), { hero: $('top') });
// the skip chip goes once the game's top edge is on screen
{ const sk = document.querySelector('.f-skip'); if (sk) new IntersectionObserver(([e]) => sk.classList.toggle('gone', e.isIntersecting || e.boundingClientRect.top < 0), { threshold: 0 }).observe($('try')); }
hooks.add((t) => { if (t.feeSol > 0) dive.fee(t.feeSol, t.panic && t.dir === 'a2b', t.feeSol >= 0.02 ? `+${num(t.feeSol, t.feeSol < 0.1 ? 3 : 2)} sol to the pool` : ''); });
mk = market(src, { root: $('mkt'), supply: SUPPLY, demo, rows: 14, zoom: false });
hooks.add((t) => mk.trade(t));
// a receipt for one panic on the board: a small card to save or copy
let rcId = null;
function receipt(li, t) {
  const open = li.querySelector('.rcpt');
  if (open) { open.remove(); rcId = null; return; }
  rcId = t.id;
  for (const o of document.querySelectorAll('#board .rcpt')) o.remove();
  const box = el('div', 'rcpt');
  const c = el('canvas'); c.width = CW; c.height = CH; c.setAttribute('role', 'img');
  const line = `paid ${pct(t.fee)}. ${sol(t.feeSol, 2)} to the pool.`;
  c.setAttribute('aria-label', `${demo ? (RP ? `replay receipt, a real ${COIN} trade through calm's fee rule: ` : 'demo receipt, simulated trade: ') : 'receipt: '}${line}`);
  const draw = () => {
    const g = c.getContext('2d');
    const hz = postcard(g, Math.min(1, heatOf(t.fee, src.rule.feeMin)), Math.round(t.t / 1000));
    brand(g);
    g.font = '600 40px Inter, system-ui, sans-serif'; g.fillStyle = demo ? '#e3c27a' : 'rgba(232,238,242,.9)';
    g.fillText(demo ? (RP ? `replay · a real ${COIN} trade, calm's fee` : 'demo receipt · simulated trade') : 'receipt', 70, 186);
    g.font = '500 40px Inter, system-ui, sans-serif'; g.fillStyle = 'rgba(232,238,242,.86)';
    g.fillText(`${kindOf(t)}, ${ago(t.t)} ago · ${short(t.wallet)}${!demo && t.sig ? ` · tx ${t.sig.slice(0, 6)}…` : ''}`.replace(' now ago', ' just now'), 70, 240);
    g.font = '800 156px Inter, system-ui, sans-serif'; g.fillStyle = '#ff6b70';
    g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 24; g.fillText(`paid ${pct(t.fee)}.`, 62, hz - 6); g.shadowBlur = 0;
    g.font = '600 44px Inter, system-ui, sans-serif'; g.fillStyle = '#f1f5f8'; g.fillText(`${sol(t.feeSol, 2)} to the pool's liquidity providers.`, 70, hz + 96);
    g.font = '600 38px Inter, system-ui, sans-serif'; g.fillStyle = '#a9cbe6'; g.fillText(`a calm trade the same size pays about ${pct(src.rule.feeMin)}.`, 70, hz + 150);
    g.font = '500 40px Inter, system-ui, sans-serif'; g.fillStyle = 'rgba(200,214,224,.85)'; g.fillText('calm is cheap. panic is expensive.  calmpool.fun', 70, CH - 32);
  };
  document.fonts?.ready.then(draw) ?? draw();
  const row = el('div', 'rcpt-a');
  const cp = el('button', 'btn primary sm', 'share'); cp.type = 'button';
  cp.onclick = () => shareCard(c, `${demo ? (RP ? `a real ${COIN} trade replayed through calm's fee rule: ` : 'a simulated trade on the calm demo market: ') : ''}${line} calm is cheap. panic is expensive. calmpool.fun${!demo && t.sig ? ` ${exUrl('tx', t.sig)}` : ''}`, 'calm-receipt.png');
  const dl = el('button', 'btn glass sm', 'save card'); dl.type = 'button';
  dl.onclick = () => saveCard(c, 'calm-receipt.png');
  row.append(cp, dl);
  box.append(c, row);
  li.append(box);
}
let boardKey = '';
function paintBoard(force = false) {
  const since = Date.now() - 86_400_000;
  const day = src.trades.filter((t) => t.t >= since);
  // the day's biggest fees: the top four sells and the top buy, by what they paid the pool
  const by = (a, b) => b.feeSol - a.feeSol;
  const top = [...day.filter((t) => t.dir === 'a2b').sort(by).slice(0, 4), ...day.filter((t) => t.dir === 'b2a').sort(by).slice(0, 1)].sort(by);
  const ol = $('board');
  // repaint only when the top five change (the ages tick on their own)
  const key = top.map((t) => t.id).join();
  if (key === boardKey && !force) return paintCounts(top);
  boardKey = key;
  ol.replaceChildren();
  if (!top.length) { ol.append(el('li', 'empty', TRADES_SAY[tradesState(src)] ?? 'no trades today.')); }
  const max = top[0]?.feeSol || 1;
  for (const t of top) {
    const li = el('li');
    li.style.setProperty('--w', (t.feeSol / max).toFixed(3));
    const k = kindOf(t), verb = t.dir === 'a2b' ? (k === 'a panic sell' ? 'dumped' : 'sold') : k === 'a buy' ? 'bought' : `${k}: bought`;
    const what = el('div', 'what', `${verb} ${t.supplyPct >= 0.1 ? t.supplyPct.toFixed(2) : t.supplyPct.toFixed(3)}% of all ${COIN} `);
    const tm = el('time', '', ago(t.t)); tm.dataset.t = t.t;
    const sm = el('small'); sm.append(tm, ' ago');
    if (!demo && t.sig) { const a = el('a', '', ' · tx'); a.href = exUrl('tx', t.sig); a.target = '_blank'; a.rel = 'noopener'; sm.append(a); }
    else if (demo && t.realSig) { const a = el('a', '', ' · the real trade ↗'); a.href = `https://solscan.io/tx/${t.realSig}`; a.target = '_blank'; a.rel = 'noopener'; sm.append(a); }
    what.append(sm);
    const paid = el('div', 'paid');
    paid.append('paid a ', el('b', '', pct(t.fee)), ` fee · ${sol(t.feeSol, 2)} went to the pool`);
    // who and how big, and a receipt to share
    const who = el('div', 'who');
    const wc = el('code', '', short(t.wallet));
    if (!demo && t.sig && t.wallet) { const a = el('a'); a.href = exUrl('address', t.wallet); a.target = '_blank'; a.rel = 'noopener'; a.append(wc); who.append(a); } else who.append(wc);
    who.append(el('span', '', `${t.dir === 'b2a' ? 'spent' : 'sold for'} ${sol(t.sol, t.sol >= 100 ? 0 : 1)}`));
    const sh = el('button', 'chip rc-b', 'share');
    sh.type = 'button';
    sh.setAttribute('aria-label', `share a receipt: paid ${pct(t.fee)}, ${sol(t.feeSol, 2)} to the pool`);
    sh.onclick = () => receipt(li, t);
    who.append(sh);
    li.append(what, paid, who);
    ol.append(li);
    if (t.id === rcId) receipt(li, t);
  }
  paintCounts(top);
}
function paintCounts(top) {
  const s = src.stats();
  sum($('c-panics'), s.panics, (v) => String(Math.round(v)));
  sum($('c-big'), top.length ? top[0].feeSol : 0, (v) => sol(v, 2));
  sum($('c-paid'), s.panicFees, (v) => sol(v, 1));
}
hooks.add((t) => { if (t.feeSol > 0) paintBoard(); });
setInterval(() => { for (const tm of document.querySelectorAll('time[data-t]')) tm.textContent = ago(Number(tm.dataset.t)); }, 1000);

/* ── liquidity ─────────────────────────────────────────────────────── */
function paintDepth() {
  const p = src.pool;
  const rb = Number(p.rb) / 1e9;
  const W = 560, H = 200, l = 8, r = 8, t = 16, b = 26;
  const ks = []; for (let i = -40; i <= 40; i++) ks.push(Math.exp((i / 40) * Math.log(2)));
  const depth = (k) => (k < 1 ? rb * (1 - Math.sqrt(k)) : rb * (Math.sqrt(k) - 1));
  const ymax = depth(2) * 1.05;
  const X = (k) => l + ((Math.log(k) / Math.log(2) + 1) / 2) * (W - l - r);
  const Y = (v) => t + (1 - v / ymax) * (H - t - b);
  const side = (arr) => arr.map((k, i) => `${i ? 'L' : 'M'}${X(k).toFixed(1)} ${Y(depth(k)).toFixed(1)}`).join(' ');
  const lo = ks.filter((k) => k <= 1), hi = ks.filter((k) => k >= 1);
  const s = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `depth: about ${Math.round(depth(0.98))} sol of selling moves the price down 2%` });
  s.append(
    svgEl('path', { d: `${side(lo)} L${X(1)} ${Y(0)} L${X(lo[0])} ${Y(0)} Z`, class: 'dl' }),
    svgEl('path', { d: side(lo), class: 'dl-l' }),
    svgEl('path', { d: `${side(hi)} L${X(hi.at(-1))} ${Y(0)} L${X(1)} ${Y(0)} Z`, class: 'dh' }),
    svgEl('path', { d: side(hi), class: 'dh-l' }),
    svgEl('line', { x1: X(1), x2: X(1), y1: t - 6, y2: H - b, class: 'mid' }),
  );
  for (const [k, txt, a] of [[0.5, '−50%', 'start'], [1, 'price now', 'middle'], [2, '+100%', 'end']]) { const tx = svgEl('text', { x: X(k), y: H - 8, class: 'ax', 'text-anchor': a }); tx.textContent = txt; s.append(tx); }
  $('depth').replaceChildren(s);
  $('d-2').textContent = sol(depth(0.98));
  $('d-10').textContent = sol(depth(0.9));
}
function paintEarn() {
  // what lps earned over the last day, added up: the calm fees underneath, panic money on top
  const now = Date.now(), t0 = now - 86_400_000, N = 96, step = 86_400_000 / N;
  const calmC = new Float64Array(N + 1), allC = new Float64Array(N + 1);
  for (const t of src.trades) {
    if (t.t < t0) continue;
    const k = Math.min(N, Math.ceil((t.t - t0) / step));
    allC[k] += t.feeSol; if (!(t.panic && t.dir === 'a2b')) calmC[k] += t.feeSol;
  }
  for (let i = 1; i <= N; i++) { calmC[i] += calmC[i - 1]; allC[i] += allC[i - 1]; }
  const W = 560, H = 220, l = 4, r = 4, t = 14, b = 26;
  const max = Math.max(0.001, allC[N]) * 1.08;
  const X = (i) => l + (i / N) * (W - l - r), Y = (v) => t + (1 - v / max) * (H - t - b);
  const line = (a) => Array.from(a, (v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ');
  const back = (a) => Array.from(a, (v, i) => [X(i), Y(v)]).reverse().map(([x, y]) => `L${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const s = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `liquidity providers earned ${num(allC[N], 2)} sol in fees over the last 24 hours, ${num(allC[N] - calmC[N], 2)} of it from panics` });
  for (let k = 0; k <= 3; k++) s.append(svgEl('line', { x1: l, x2: W - r, y1: t + (k * (H - t - b)) / 3, y2: t + (k * (H - t - b)) / 3, class: 'grid' }));
  s.append(
    svgEl('path', { d: `${line(calmC)} L${X(N)} ${Y(0)} L${X(0)} ${Y(0)} Z`, class: 'ec' }),
    svgEl('path', { d: `${line(allC)} ${back(calmC)} Z`, class: 'ep' }),
    svgEl('path', { d: line(allC), class: 'ep-l', pathLength: 1 }),
    svgEl('path', { d: line(calmC), class: 'ec-l' }),
  );
  const lab = svgEl('text', { x: W - r, y: Y(allC[N]) - 8, class: 'ax hi', 'text-anchor': 'end' }); lab.textContent = sol(allC[N], 1); s.append(lab);
  for (const [x, txt, a] of [[l, '24h ago', 'start'], [W - r, 'now', 'end']]) { const tx = svgEl('text', { x, y: H - 8, class: 'ax', 'text-anchor': a }); tx.textContent = txt; s.append(tx); }
  $('earn').replaceChildren(s);
  const st = src.stats(), least = st.complete === false ? 'at least ' : '';
  if (poolYoung()) { $('l-apr').textContent = 'too early'; $('l-apr-k').textContent = 'shows after 7 days of trading'; }
  else {
    // the 7-day average when the API reaches a week, else the last 24h; the label says which
    const wk = st.apr7 != null;
    sum($('l-apr'), wk ? st.apr7 : st.apr, (v) => `${v.toFixed(1)}%`);
    $('l-apr-k').textContent = wk ? '7-day average' : 'last 24h';
  }
  tween($('l-tvl'), st.tvl, (v) => sol(v), 900);
  sum($('l-vol'), st.vol, (v) => sol(v, 1));
  $('l-avg').textContent = st.vol > 0 ? `${((st.fees / st.vol) * 100).toFixed(2)}%` : '·';
  $('l-share').textContent = tradesState(src) !== 'ok' ? '·' : st.fees ? `${Math.round((st.panicFees / st.fees) * 100)}%` : '0%';
}

/* ── wiring ────────────────────────────────────────────────────────── */
// the yearly rate waits for 7 days of trading: a young pool's fees over its small depth read as an absurd rate.
// age from the stats' first trade when the api gives it, else the pool's own creation time
function poolYoung() {
  if (demo) return false;
  const st = src.stats();
  if (typeof st.sevenDays === 'boolean') return !st.sevenDays;
  const t = st.firstTradeTs ?? Date.parse(DEP.createdAt || '');
  return !(Number.isFinite(t) && Date.now() - t >= 7 * 86_400_000);
}
for (const a of document.querySelectorAll('[data-acct]')) { const id = DEP[a.dataset.acct]; if (id) a.href = exUrl('address', id); else a.remove(); }
// the earnings calculator (made when #liquidity comes into view); paintStats refreshes it
let calc = null;
paintFee(); paintStats(); paintBoard();
// live: the backlog arrives silently; once it is in, the board, chart, feed and stats draw from it
src.backfilled?.then(() => { paintBoard(true); paintStats(); mk?.refresh(); });
let tk = null;
onView($('liquidity'), () => {
  paintDepth(); paintEarn(); bubbles();
  calc = earn({ src, demo, decA: Number(DEP.decimalsA ?? 6), onChange: () => tk?.poke() });
  // your slice in the tank: the amount typed in the add card, else the calculator's
  const typed = () => { const v = parseFloat($('dep-share')?.textContent || ''); return $('dep-amt')?.value.trim() && Number.isFinite(v) ? v / 100 : null; };
  tk = tank($('tank-cv'), { src, demo, young: poolYoung, share: () => typed() ?? calc.share() });
  $('dep-amt')?.addEventListener('input', () => setTimeout(() => tk?.poke(), 30));
}, '300px');
onView($('versions'), () => renderVersions(src, { demo }), '400px');
const sn = sonar($('sonar'));
// a version waiting in public shows above the dock, counting down
{
  const bar = $('dock-ver');
  let pv = null, tick = 0;
  const paint = () => {
    if (!pv) { bar.hidden = true; return; }
    const s = Math.max(0, Math.round((pv.at - Date.now()) / 1000));
    if (s <= 0) { pv = null; bar.hidden = true; setTimeout(look, 15_000); return; }
    // the switch is a slot, not a time: the slot is exact, the minutes an estimate from the measured clock
    const m = s < 90 ? 'under 2 min' : `about ${Math.round(s / 60)} min`;
    bar.textContent = `${pv.devnet ? 'devnet ' : ''}v${pv.n} switches on at slot ${pv.eta.toLocaleString('en')}, ${m} · quiet ${pct(pv.quietNow)} → ${pct(pv.quietNext)} · cap ${(pv.cap / 1e4).toFixed(0)}%`;
    bar.hidden = false;
  };
  const look = () => pendingVersion().then((v) => { pv = v; paint(); if (pv && !tick) tick = setInterval(paint, 1000); }).catch(() => {});
  setTimeout(look, 4000);
  setInterval(look, 60_000);
}
onView($('proof-tiles'), () => proofTiles($('proof-tiles'), { onLock: (i, ok) => sn.lock(i, ok, $('proof-tiles').children[i]?.querySelector('.pt-m')?.innerText) }));
if (reduced()) for (const d of document.querySelectorAll('svg.dia')) d.pauseAnimations?.();
onView($('bed'), () => seabed($('bed-cv'), { versions: src.version || 1, from: () => document.querySelector('#bed .bed-steps') }), '400px');

// lp earnings rise as bubbles: more fees, more bubbles
function bubbles() {
  const box = $('bubbles');
  if (box.children.length || reduced()) return;
  const n = Math.max(6, Math.min(22, Math.round(src.stats().fees / 2)));
  for (let i = 0; i < n; i++) {
    const b = el('i');
    b.style.setProperty('--x', `${(hash01(i, 'x') * 100).toFixed(1)}%`);
    b.style.setProperty('--s', `${(4 + hash01(i, 's') * 10).toFixed(1)}px`);
    b.style.setProperty('--d', `${(-hash01(i, 'd') * 9).toFixed(2)}s`);
    b.style.setProperty('--t', `${(6 + hash01(i, 't') * 6).toFixed(2)}s`);
    box.append(b);
  }
}

// the clock: the demo steps its market forward; the live source pushes trades as it finds them
let lastSlow = 0;
function tick() {
  src.advance(Date.now());
  paintFee();
  const now = Date.now();
  if (now - lastSlow > 3000) {
    lastSlow = now;
    paintStats();
    mk.stats();
    cards.requote();
    if ($('liquidity').dataset.seen) { paintDepth(); paintEarn(); tk?.refresh(); }
  }
}
for (const id of ['liquidity', 'try']) onView($(id), () => ($(id).dataset.seen = '1'), '300px');
setInterval(tick, demo ? 500 : 1000);

// the ca: the coin once it exists; the devnet test coin until then (marked as such)
mintFacts();
$('dev-prog').textContent = DEP.programId || '';
for (const a of document.querySelectorAll('[data-prog-link]')) { if (DEP.programId) { a.href = `https://explorer.solana.com/address/${DEP.programId}${DEP.cluster === 'mainnet' ? '' : '?cluster=devnet'}`; a.textContent = `the program, on the ${DEP.cluster === 'mainnet' ? '' : 'devnet '}explorer ↗`; } else a.hidden = true; }
$('dev-pool').textContent = DEP.pool || '';

