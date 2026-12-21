// /trade: the full terminal. The live market (market.mjs: candles, volume, the fee band, stats and
// the activity feed) beside the swap, which quotes every trade here against pump.fun's fees.
// Demo mode drives it from the seeded simulation; live, from the pool on chain.
import { $, ago, config, demoLabel, reveals } from './ui.mjs';
import { createSim } from './sim.mjs';
import { createReplay, loadReplay } from './replay.mjs';
import { trade } from './trade.mjs';
import { market } from './market.mjs';
import { viewToggle, pointerFx, copyButtons } from './fx.mjs';
import { applySite } from './site.mjs';
import { caCopy } from './launch.mjs';
import { paintNowFee } from './feenow.mjs';

caCopy();

/* global __CALM_DEPLOYMENT__ */
const DEP = __CALM_DEPLOYMENT__;
const SUPPLY = Number(DEP.supplyA || '1000000000000000') / 10 ** Number(DEP.decimalsA ?? 6);

applySite();
viewToggle();
const { demo } = await config();
demoLabel(demo, 'demo data: the chart, the feed and the stats on this page are a demo run through the pool\u2019s real fee math. nothing here is live, and the swap sends nothing.');

let toastT = 0;
function toast(t) {
  const b = $('toast');
  b.textContent = t; b.hidden = false; b.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => { b.classList.remove('on'); setTimeout(() => (b.hidden = true), 300); }, 3600);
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
const mk = market(src, { root: $('mkt'), supply: SUPPLY, demo, rows: 40 });
hooks.add((t) => mk.trade(t));
src.backfilled?.then(() => mk.refresh());
const cards = trade(src, DEP, { demo, toast });

let lastSlow = 0;
setInterval(() => {
  src.advance(Date.now());
  const now = Date.now();
  if (now - lastSlow > 3000) { lastSlow = now; mk.stats(); cards.requote(); }
  const f = src.feesNow();
  mk.fee(f);
  if (!demo) paintNowFee(f, src.rule);
  document.documentElement.dataset.mood = f.sell >= 10_000 ? 'panic' : 'calm';
}, demo ? 500 : 1000);
setInterval(() => { for (const tm of document.querySelectorAll('time[data-t]')) tm.textContent = ago(Number(tm.dataset.t)); }, 1000);
