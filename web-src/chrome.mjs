// the page's launch chrome: the contract address chips, the social links, the menus and where a #link lands.
// The address is the coin's, pinned in launch.mjs (the coin is live on pump.fun; the pool follows).
import { CA } from './launch.mjs';
import { reduced } from './ui.mjs';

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
  const links = { x: x || 'https://x.com/CalmPool', dex: `https://dexscreener.com/solana/${CA}` };
  for (const row of document.querySelectorAll('[data-socials]')) {
    let any = false;
    for (const a of row.querySelectorAll('[data-soc]')) { const u = links[a.dataset.soc]; if (u) { a.href = u; a.hidden = false; any = true; } }
    row.hidden = !any;
  }
  // the "x · at launch" slots in the market and the footer turn into links once a real address is set
  const name = { x: 'x', dex: 'chart' };
  for (const s of document.querySelectorAll('[data-soc-slot]')) {
    const u = links[s.dataset.socSlot];
    if (!u) continue;
    const a = document.createElement('a'); a.className = 'ext'; a.href = u; a.target = '_blank'; a.rel = 'noopener'; a.textContent = `${name[s.dataset.socSlot]} ↗`;
    s.replaceWith(a);
  }
}

// every page calls this first: the phone menu and the header's staking links work before any data is read
export function menus() {
  sheet();
  navGroup();
}

// the phone menu, a modal <dialog>: the browser keeps focus inside, closes it on Escape and makes the page
// behind it inert; the page stops scrolling while it is open, and focus goes back to the button
function sheet() {
  const btn = document.getElementById('menu-b'), menu = document.getElementById('menu');
  if (!btn || !menu) return;
  let t = 0;
  const open = () => {
    if (menu.open) return;
    menu.classList.remove('closing');
    menu.showModal();
    menu.scrollTop = 0;
    btn.setAttribute('aria-expanded', 'true');
    document.documentElement.classList.add('menu-open');
  };
  const shut = () => {
    clearTimeout(t);
    if (menu.open) menu.close();
    menu.classList.remove('closing');
    btn.setAttribute('aria-expanded', 'false');
    document.documentElement.classList.remove('menu-open');
    btn.focus({ preventScroll: true });
  };
  const close = (now) => {
    if (!menu.open) return;
    if (now || reduced()) { shut(); return; }
    if (menu.classList.contains('closing')) return;
    menu.classList.add('closing');
    t = setTimeout(shut, 170);
  };
  menu.addEventListener('close', () => { if (document.documentElement.classList.contains('menu-open')) shut(); });
  menu.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  btn.addEventListener('click', open);
  document.getElementById('menu-x').addEventListener('click', () => close());
  // a tap outside the sheet closes it; a link closes it at once, before its own handler or jump scrolls the page
  menu.addEventListener('click', (e) => { if (e.target === menu) close(); else if (e.target.closest('a')) close(true); }, true);
  // the header shows the links again on a wide screen
  matchMedia('(min-width: 1121px)').addEventListener('change', (e) => { if (e.matches) close(true); });
}

// the header's staking links on a wide screen: hover with a mouse, or the arrow button with a tap or a key
function navGroup() {
  for (const g of document.querySelectorAll('[data-nav-group]')) {
    const b = g.querySelector('.nav-more'), sub = g.querySelector('.nav-sub');
    let t = 0;
    const set = (o) => { clearTimeout(t); sub.hidden = !o; b.setAttribute('aria-expanded', String(o)); };
    b.addEventListener('click', (e) => set(e.detail && matchMedia('(hover: hover)').matches ? true : sub.hidden));
    g.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') set(true); });
    g.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { clearTimeout(t); t = setTimeout(() => { if (!g.matches(':focus-within')) set(false); }, 180); } });
    g.addEventListener('focusout', (e) => { if (!g.contains(e.relatedTarget)) set(false); });
    g.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sub.hidden) { e.stopPropagation(); set(false); b.focus(); } });
    document.addEventListener('pointerdown', (e) => { if (!sub.hidden && !g.contains(e.target)) set(false); });
  }
}

// a link such as /trade#swap lands before the chart and the numbers above the target have their size:
// keep the target in place while the page fills in, until the reader scrolls, taps or types. every id here is
// plain ascii, so the hash is used as it stands: a malformed % in a link must not stop the page's script
export function holdHash(ms = 8000) {
  const el = location.hash.length > 1 && document.getElementById(location.hash.slice(1));
  if (!el || el.tagName === 'DIALOG') return;
  const ro = new ResizeObserver(() => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
  const stop = () => { ro.disconnect(); for (const k of ['wheel', 'touchstart', 'pointerdown', 'keydown']) removeEventListener(k, stop); };
  for (const k of ['wheel', 'touchstart', 'pointerdown', 'keydown']) addEventListener(k, stop, { passive: true });
  ro.observe(document.body);
  setTimeout(stop, ms);
}

// /trade on a phone: a bar at the bottom goes to the swap from anywhere on the page, and steps aside once it shows
export function swapDock() {
  const dock = document.getElementById('swap-dock'), swap = document.getElementById('swap');
  if (!dock || !swap) return;
  new IntersectionObserver(([e]) => {
    dock.classList.toggle('on', !e.isIntersecting);
    dock.inert = e.isIntersecting;
    dock.classList.toggle('up', e.boundingClientRect.top < 0);
  }, { rootMargin: '-70px 0px -120px 0px' }).observe(swap);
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
