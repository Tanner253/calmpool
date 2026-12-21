// the page's launch chrome: the contract address chips, the social links and the phone menu.
// The address is the coin's, pinned in launch.mjs (the coin is live on pump.fun; the pool follows).
import { CA } from './launch.mjs';

export function chrome({ dep, x = '' }) {
  const ca = CA;
  for (const box of document.querySelectorAll('[data-ca]')) {
    const v = box.querySelector('[data-ca-v]'), b = box.querySelector('[data-ca-copy]');
    if (!ca) { box.classList.add('soon'); continue; }
    v.textContent = `${ca.slice(0, 4)}…${ca.slice(-4)}`; v.title = ca;
    b.hidden = false;
    b.onclick = async () => {
      try { await navigator.clipboard.writeText(ca); b.textContent = 'copied ✓'; } catch { b.textContent = 'press ctrl+c'; }
      setTimeout(() => (b.textContent = 'copy'), 1600);
    };
  }
  // dex screener indexes the coin's mint (it doesn't list the calm pool itself until it picks it up)
  const links = { x: x || 'https://x.com/CalmPool', tg: '', dex: `https://dexscreener.com/solana/${CA}` };
  for (const row of document.querySelectorAll('[data-socials]')) {
    let any = false;
    for (const a of row.querySelectorAll('[data-soc]')) { const u = links[a.dataset.soc]; if (u) { a.href = u; a.hidden = false; any = true; } }
    row.hidden = !any;
  }
  // the "x · at launch" slots in the market and the footer turn into links once a real address is set
  const name = { x: 'x', tg: 'telegram', dex: 'chart' };
  for (const s of document.querySelectorAll('[data-soc-slot]')) {
    const u = links[s.dataset.socSlot];
    if (!u) continue;
    const a = document.createElement('a'); a.className = 'ext'; a.href = u; a.target = '_blank'; a.rel = 'noopener'; a.textContent = `${name[s.dataset.socSlot]} ↗`;
    s.replaceWith(a);
  }
  // the phone menu: the seven section links in a sheet
  const btn = document.getElementById('menu-b'), menu = document.getElementById('menu');
  if (btn && menu) {
    const set = (o) => { menu.hidden = !o; btn.setAttribute('aria-expanded', String(o)); document.body.classList.toggle('menu-open', o); };
    btn.onclick = () => set(menu.hidden);
    menu.addEventListener('click', (e) => { if (e.target.closest('a')) set(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { set(false); btn.focus(); } });
    document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !e.target.closest('#menu, #menu-b')) set(false); });
  }
}

// term tips: hover on a mouse, tap to open on a touch screen (phones cannot hover)
export function tips() {
  const all = () => document.querySelectorAll('[data-tip].tip-open');
  for (const t of document.querySelectorAll('[data-tip]')) if (!t.hasAttribute('tabindex')) t.tabIndex = 0;
  document.addEventListener('click', (e) => {
    const t = e.target.closest?.('[data-tip]');
    for (const o of all()) if (o !== t) o.classList.remove('tip-open');
    if (t && !e.target.closest('a, button, input')) t.classList.toggle('tip-open');
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') for (const o of all()) o.classList.remove('tip-open'); });
}
