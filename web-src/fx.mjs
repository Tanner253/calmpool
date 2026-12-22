// the small things that make the page feel alive and easy: the simple/pro switch (remembered),
// magnetic buttons, cards that catch the light under the pointer, copy buttons with feedback, the
// depth gauge down the side, and the "new here?" tour.
import { $, reduced } from './ui.mjs';

/* ── simple / pro ── */
export function viewToggle() {
  const root = document.documentElement;
  const set = (v) => {
    root.dataset.view = v;
    for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === v));
    try { localStorage.setItem('calm.view', v); } catch {}
  };
  let v = 'simple';
  try { v = localStorage.getItem('calm.view') || 'simple'; } catch {}
  set(v === 'pro' ? 'pro' : 'simple');
  for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => set(b.dataset.view);
}

/* ── pointer light and magnetic buttons ── */
export function pointerFx() {
  if (reduced() || !matchMedia('(hover: hover)').matches) return;
  let mag = null;
  addEventListener('pointermove', (e) => {
    const g = e.target.closest?.('.glass');
    if (g) { const r = g.getBoundingClientRect(); g.style.setProperty('--mx', `${e.clientX - r.left}px`); g.style.setProperty('--my', `${e.clientY - r.top}px`); }
    const m = e.target.closest?.('.mag');
    if (mag && mag !== m) { mag.style.transform = ''; mag = null; }
    if (m) {
      const r = m.getBoundingClientRect();
      const dx = (e.clientX - (r.left + r.width / 2)) / r.width, dy = (e.clientY - (r.top + r.height / 2)) / r.height;
      m.style.transform = `translate(${(dx * 8).toFixed(1)}px, ${(dy * 6).toFixed(1)}px)`;
      mag = m;
    }
  }, { passive: true });
}

/* ── copy buttons ── */
export function copyButtons() {
  for (const b of document.querySelectorAll('[data-copy]')) {
    b.addEventListener('click', async () => {
      const t = $(b.dataset.copy)?.textContent?.trim();
      if (!t) return;
      try { await navigator.clipboard.writeText(t); b.textContent = 'copied ✓'; b.classList.add('ok'); } catch { b.textContent = 'press ctrl+c'; }
      setTimeout(() => { b.textContent = 'copy'; b.classList.remove('ok'); }, 1600);
    });
  }
}

/* ── the depth gauge: how far below the surface you are ── */
export function gauge() {
  const g = $('gauge'), list = $('g-list'), m = $('g-m');
  if (!g) return;
  const secs = [...document.querySelectorAll('[data-depth]')];
  list.replaceChildren(...secs.map((s) => {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = `#${s.id}`; a.textContent = s.dataset.depth;
    li.append(a); return li;
  }));
  g.hidden = false;
  const max = () => document.documentElement.scrollHeight - innerHeight;
  let busy = false, lastK = '', overTree = false;
  // the rail steps aside over the versions web, whose left edge it would cover
  { const ts = document.querySelector('.tree-stage'); if (ts) new IntersectionObserver(([e]) => { overTree = e.isIntersecting; paint(); }, { rootMargin: '-25% 0px' }).observe(ts); }
  const abyss = document.querySelector('.abyss'), shade = document.querySelector('.shade');
  const paint = () => {
    busy = false;
    const y = scrollY, hero = $('top').offsetHeight;
    const k = Math.max(0, Math.min(1, y / Math.max(1, max())));
    // the dark of depth goes straight onto two fixed layers, never through a root variable
    if (k.toFixed(3) !== lastK) {
      lastK = k.toFixed(3);
      if (abyss) abyss.style.opacity = String(Math.max(0, k * 1.1 - 0.1));
      if (shade) shade.style.opacity = String(k * 0.55);
    }
    const gOn = y > hero - innerHeight * 0.4 && !overTree;
    g.classList.toggle('on', gOn);
    // faded out, its links are out of the tab order too
    if (g.inert === gOn) g.inert = !gOn;
    m.textContent = `${Math.round(k * 240)} m`;
    const dm = $('dock-m'); if (dm) dm.textContent = y > hero - innerHeight * 0.4 ? `↓ ${m.textContent} deep` : '';
    // the dock steps aside over the chart (it would cover the candles) and over the seabed finale
    const over = (e) => { if (!e) return false; const r = e.getBoundingClientRect(); return r.top < innerHeight * 0.8 && r.bottom > innerHeight * 0.35; };
    document.body.classList.toggle('dock-away', over(document.querySelector('.mk-chart')) || over($('bed')));
    let cur = 0;
    secs.forEach((s, i) => { if (s.getBoundingClientRect().top < innerHeight * 0.45) cur = i; });
    [...list.children].forEach((li, i) => li.classList.toggle('on', i === cur));
    const now = $('g-now'); if (now && now.textContent !== secs[cur]?.dataset.depth) now.textContent = secs[cur]?.dataset.depth || '';
  };
  addEventListener('scroll', () => { if (!busy) { busy = true; requestAnimationFrame(paint); } }, { passive: true });
  paint();
}

/* ── the tour ── */
const STEPS = [
  { sel: '#water', t: 'this is the pool.', p: 'a shared pot of two coins, calm and sol. anyone can trade against it. the water is the pool: every drop is a trade. tap it to make one.' },
  { sel: '.feebox', t: 'this is the fee.', p: 'the big number is what a small sell pays right now. on a quiet chart that is under 0.1%, in a panic up to 10%. play the example storm to watch it climb.' },
  { sel: '#stats, .stats-line', t: 'the fee stays in the pool.', p: 'it goes to the people who put coins in the pot, the liquidity providers. a panic sell pays them the most per trade.' },
  { sel: '#panic-btn', t: 'now try to panic.', p: 'hold the button and watch what a panic dump would cost you. nothing is sent.' },
  { sel: '#liquidity .e-head', t: 'you can earn it too.', p: 'add sol and $calm to the pool and you get a share of every fee. it carries price risk: read "what can go wrong" first.' },
  { sel: '#dock, .top-r [data-open-swap]', t: 'ready? buy here.', p: 'the swap is always one tap away. switch to pro at the top for price impact, slippage, the fee rule\u2019s parameters and the contract addresses.' },
];
export function tour(water) {
  const box = $('tour'), spot = $('tour-spot'), card = $('tour-card');
  if (!box) return { start() {} };
  let i = 0, on = false;
  const place = () => {
    if (!on) return;
    const s = STEPS[i], t = [...document.querySelectorAll(s.sel)].find((e) => e.getClientRects().length && getComputedStyle(e).display !== 'none') || document.querySelector(s.sel);
    const r = t.getBoundingClientRect();
    const pad = 10;
    const vis = { l: Math.max(6, r.left - pad), t: Math.max(6, r.top - pad), r: Math.min(innerWidth - 6, r.right + pad), b: Math.min(innerHeight - 6, r.bottom + pad) };
    Object.assign(spot.style, { left: `${vis.l}px`, top: `${vis.t}px`, width: `${vis.r - vis.l}px`, height: `${vis.b - vis.t}px` });
    const cw = card.offsetWidth, ch = card.offsetHeight;
    let x, y;
    if (innerWidth < 640) { x = 12; y = vis.b + 14 + ch < innerHeight ? vis.b + 14 : Math.max(12, vis.t - ch - 14); if (y < 12 || y + ch > innerHeight) y = innerHeight - ch - 12; }
    else {
      x = Math.min(innerWidth - cw - 16, Math.max(16, vis.l));
      y = vis.b + 16 + ch < innerHeight ? vis.b + 16 : vis.t - ch - 16;
      if (y < 16) { y = Math.min(innerHeight - ch - 16, Math.max(16, vis.t)); x = vis.r + 16 + cw < innerWidth ? vis.r + 16 : Math.max(16, vis.l - cw - 16); }
    }
    Object.assign(card.style, { left: `${x}px`, top: `${y}px` });
  };
  const show = () => {
    const s = STEPS[i];
    // the buy step points at the dock: show it even where scrolling hasn't brought it in yet
    document.body.classList.toggle('touring-buy', s.sel.startsWith('#dock'));
    if (s.sel.startsWith('#dock')) $('dock')?.classList.add('on');
    const t = [...document.querySelectorAll(s.sel)].find((e) => e.getClientRects().length && getComputedStyle(e).display !== 'none') || document.querySelector(s.sel);
    $('tour-n').textContent = `${i + 1} of ${STEPS.length}`;
    // the floor quoted is the rule the pool runs today, as the game shows it
    const floor = document.getElementById('try-floor')?.textContent;
    $('tour-t').textContent = s.t; $('tour-p').textContent = floor && /%$/.test(floor) ? s.p.replace('under 0.1%', floor) : s.p;
    $('tour-next').textContent = i === STEPS.length - 1 ? 'done' : 'next';
    const r = t.getBoundingClientRect();
    if (r.top < 70 || r.bottom > innerHeight - 20) t.scrollIntoView({ block: r.height > innerHeight * 0.7 ? 'start' : 'center', behavior: reduced() ? 'auto' : 'smooth' });
    if (s.sel === '#water' && water) setTimeout(() => water.drop?.(0.72, Math.min(0.95, (water.horizon ?? 0.5) + 0.12), 'buy', 0.8), 300);
    setTimeout(place, reduced() ? 0 : 450); place();
    $('tour-next').focus({ preventScroll: true });
  };
  const end = () => { on = false; box.hidden = true; document.body.classList.remove('touring-buy'); try { localStorage.setItem('calm.toured', '1'); } catch {} };
  $('tour-next').onclick = () => { if (i < STEPS.length - 1) { i++; show(); } else end(); };
  $('tour-skip').onclick = end;
  // the panic step: once the button was held, the card steps aside for the result, then goes on
  $('panic-btn')?.addEventListener('pointerup', () => {
    if (!on || STEPS[i].sel !== '#panic-btn') return;
    box.hidden = true;
    setTimeout(() => { if (on && box.hidden) { i++; box.hidden = false; show(); } }, 4500);
  });
  addEventListener('keydown', (e) => { if (on && e.key === 'Escape') end(); });
  addEventListener('resize', place); addEventListener('scroll', place, { passive: true });
  return { start() { i = 0; on = true; box.hidden = false; show(); } };
}
