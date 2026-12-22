// /trade: the full terminal. The live market (market.mjs: candles, volume, the fee band, stats and
// the activity feed) beside the swap, which quotes what every trade receives here against PumpSwap.
// Demo mode drives it from the seeded simulation; live, from the pool on chain.
import { $, ago, config, demoLabel, onView, reveals } from './ui.mjs';
import { createSim } from './sim.mjs';
import { createReplay, loadReplay } from './replay.mjs';
import { trade } from './trade.mjs';
import { market } from './market.mjs';
import { fillCompare } from './fill-compare.mjs';
import { gapStrip } from './gap.mjs';
import { viewToggle, pointerFx, copyButtons } from './fx.mjs';
import { applySite } from './site.mjs';
import { caCopy } from './launch.mjs';
import { menus, holdHash, swapDock } from './chrome.mjs';
import { paintNowFee } from './feenow.mjs';

menus();
swapDock();
holdHash();
caCopy();

/* global __CALM_DEPLOYMENT__ */
const DEP = __CALM_DEPLOYMENT__;
const SUPPLY = Number(DEP.supplyA || '1000000000000000') / 10 ** Number(DEP.decimalsA ?? 6);

applySite();
viewToggle();
const { demo } = await config();
// the fee strip and calm's own price keep their places while the pool is read; a demo has neither
if (demo) for (const e of document.querySelectorAll('[data-nowfee], [data-cpx]')) e.hidden = true;
demoLabel(demo, 'demo data: the chart, the feed and the stats on this page are a demo run through the pool\u2019s real fee math. nothing here is live, and the swap sends nothing.');

let toastT = 0;
function toast(t) {
  const b = $('toast');
  b.textContent = t; b.hidden = false; b.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => { b.classList.remove('on'); setTimeout(() => (b.hidden = true), 300); }, 3600);
}

// the shadow fee: $calm's PumpSwap trades through calm's rule. it reads its own tape, so it never waits for the pool
let srcOk;
const srcReady = new Promise((r) => (srcOk = r));
{
  const load = () => import('./shadow-panel.mjs').then((m) => m.shadowPanel($('shadow'), { live: srcReady, toast })).catch(() => { $('sh-state').textContent = 'the replay did not load. reload the page to try again.'; });
  if (/^#shadow/.test(location.hash)) load(); else onView($('shadow'), load, '300px 0px');
}
const hooks = new Set();
pointerFx(); copyButtons(); reveals();
const onTrade = (t) => { for (const f of hooks) f(t); };
let src;
if (demo) {
  try { src = createReplay(await loadReplay(), { onTrade }); } catch { src = createSim({ onTrade }); }
  if (src.replay) demoLabel(true, `demo data: ${src.replay.label.toLowerCase()} the chart, the feed and the stats here come from that replay. nothing here is live, and the swap sends nothing.`);
}
else {
  // the pool read retries with a visible note, as on the home page; the menu and links work meanwhile
  const { createLive } = await import('./live.mjs');
  let note = null;
  for (;;) {
    try { src = await createLive(DEP, { onTrade }); break; } catch {
      if (!note) { note = document.createElement('p'); note.className = 'note tp-note'; note.setAttribute('role', 'status'); note.textContent = 'reading the pool… retrying'; ($('mkt') || document.querySelector('main'))?.before(note); }
      await new Promise((r) => setTimeout(r, 10_000));
    }
  }
  note?.remove();
}
document.documentElement.dataset.ready = '1';
srcOk(demo ? null : src);
const mk = market(src, { root: $('mkt'), supply: SUPPLY, demo, rows: 40 });
hooks.add((t) => mk.trade(t));
src.backfilled?.then(() => mk.refresh());
const cards = trade(src, DEP, { demo, toast });
fillCompare(src, { demo, graduated: DEP.graduated === true });
const gap = gapStrip(src, { graduated: !demo && DEP.graduated === true });

let lastSlow = 0;
setInterval(() => {
  src.advance(Date.now());
  const now = Date.now();
  if (now - lastSlow > 3000) { lastSlow = now; mk.stats(); cards.requote(); gap.paint(); }
  const f = src.feesNow();
  mk.fee(f);
  if (!demo) paintNowFee(f, src.rule, document, src.health);
  document.documentElement.dataset.mood = f.sell >= 10_000 ? 'panic' : 'calm';
}, demo ? 500 : 1000);
setInterval(() => { for (const tm of document.querySelectorAll('time[data-t]')) tm.textContent = ago(Number(tm.dataset.t)); }, 1000);
