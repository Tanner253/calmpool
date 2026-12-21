// /proof's contents: a sticky rail on desktop and a chip bar on phones, the section in view marked,
// a copy-link button on every section heading and a copy button on every "verify it yourself" command.
async function copy(text, b, done = 'copied ✓') {
  const was = b.getAttribute('aria-label') || '';
  try { await navigator.clipboard.writeText(text); b.dataset.state = 'ok'; b.setAttribute('aria-label', done); } catch { b.dataset.state = 'no'; b.setAttribute('aria-label', 'select it and copy'); }
  setTimeout(() => { delete b.dataset.state; b.setAttribute('aria-label', was); }, 1600);
}
const ICON_LINK = 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1';
const ICON_COPY = 'M9 9h10v10H9zM5 15V5h10';
function iconButton(cls, label, d) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = cls; b.setAttribute('aria-label', label); b.title = label;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d);
  svg.append(p); b.append(svg);
  return b;
}

export function proofNav() {
  const toc = document.getElementById('pf-toc');
  if (!toc) return;
  const links = [...toc.querySelectorAll('a[href^="#"]')];
  const secs = links.map((a) => document.getElementById(a.hash.slice(1))).filter(Boolean);

  for (const sec of secs) {
    const h = sec.querySelector('h2');
    if (!h) continue;
    const b = iconButton('pf-link', `copy a link to "${h.textContent.trim()}"`, ICON_LINK);
    b.onclick = () => { history.replaceState(null, '', `#${sec.id}`); copy(`${location.origin}/proof#${sec.id}`, b, 'link copied ✓'); };
    h.append(b);
  }
  for (const c of document.querySelectorAll('.pf-v code.cmd')) {
    const b = iconButton('pf-copy', 'copy the command', ICON_COPY);
    b.onclick = () => copy(c.textContent, b);
    c.after(b);
  }

  // the section in view: the last one whose top has passed a line a third of the way down
  const ol = toc.querySelector('ol');
  let cur = null;
  const mark = () => {
    const line = innerHeight * 0.32;
    let on = secs[0];
    for (const s of secs) if (s.getBoundingClientRect().top <= line) on = s;
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) on = secs[secs.length - 1];
    if (on === cur) return;
    cur = on;
    for (const a of links) {
      const yes = a.hash === `#${on.id}`;
      if (yes) a.setAttribute('aria-current', 'location'); else a.removeAttribute('aria-current');
      // on phones the chip bar scrolls sideways: keep the marked chip in view, without moving the page
      if (yes && ol.scrollWidth > ol.clientWidth + 2) {
        const li = a.parentElement, left = li.offsetLeft - 12, right = li.offsetLeft + li.offsetWidth + 12;
        if (left < ol.scrollLeft || right > ol.scrollLeft + ol.clientWidth) ol.scrollTo({ left: Math.max(0, left), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      }
    }
  };
  let queued = false;
  const onScroll = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; mark(); }); } };
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll);
  mark();
}
