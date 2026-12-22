// No text spills out of its card. Every page, at every width we design for (plus 125% and 150% zoom
// at 1280), loaded in headless Chrome against the local demo server: each visible line of text must
// sit inside the padding box of the nearest panel around it (a rounded box with a border, a
// background or a blur), and no page may be wider than the window.
//
// Plain Node 22 (its own WebSocket) talking to Chrome's DevTools protocol: no packages. Chrome is
// found at CHROME_PATH or the usual install places. Run: node tests/calm-overflow.mjs
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4300 + Math.floor(Math.random() * 400);
const BASE = `http://127.0.0.1:${PORT}`;
// /arena?mock: the bounty panel, the board and a result filled in, so their layout is measured too
const PAGES = ['/', '/how', '/arena', '/arena?mock', '/lock-calculator', '/stake?mock', '/trade', '/replay', '/sandwich', '/bag', '/quantum', '/proof', '/404.html'];
// width in css px, the device pixel ratio (zoom), a phone or not
const SIZES = [
  { w: 1440 }, { w: 1400 }, { w: 1280 }, { w: 1024 },
  { w: 1024, dpr: 1.25, label: '1280 at 125%' }, { w: 853, dpr: 1.5, label: '1280 at 150%' },
  { w: 768 }, { w: 390, phone: true }, { w: 360, phone: true },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function chromePath() {
  const c = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  return c.find((p) => p && existsSync(p));
}

// one DevTools connection; sessions per tab
function cdp(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const wait = new Map(), events = [];
  ws.onmessage = (m) => {
    const j = JSON.parse(m.data);
    if (j.id && wait.has(j.id)) { const { ok, no } = wait.get(j.id); wait.delete(j.id); j.error ? no(new Error(j.error.message)) : ok(j.result); }
    else if (j.method) for (const e of events) e(j);
  };
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => { const i = ++id; wait.set(i, { ok, no }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
  return { ready: new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; }), send, on: (f) => events.push(f), close: () => ws.close() };
}

// runs in the page: every overflow it can find, as short lines, and how many lines of text it measured
function audit() {
  const out = [];
  let n = 0;
  const name = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${[...e.classList].slice(0, 2).map((c) => `.${c}`).join('')}`;
  // laid out and not hidden; opacity doesn't count (a reveal waiting to fade in still takes its place)
  const shown = (e) => e.checkVisibility?.({ visibilityProperty: true }) ?? true;
  // put off-screen on purpose (a skip link): a positioned box whose text is wholly outside the window
  const parked = (e, b) => (b.right <= 0 || b.left >= document.documentElement.clientWidth) && Boolean(e.closest('*')) && [...function* () { for (let a = e; a && a !== document.body; a = a.parentElement) yield a; }()].some((a) => /absolute|fixed/.test(getComputedStyle(a).position));
  const panelOf = new Map();
  const isPanel = (e) => {
    if (panelOf.has(e)) return panelOf.get(e);
    const s = getComputedStyle(e);
    const r = parseFloat(s.borderTopLeftRadius) > 0 || parseFloat(s.borderTopRightRadius) > 0;
    const bg = s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.backgroundColor !== 'transparent';
    const v = r && s.display !== 'inline' && (bg || s.backgroundImage !== 'none' || parseFloat(s.borderTopWidth) > 0 || parseFloat(s.borderLeftWidth) > 0 || (s.backdropFilter && s.backdropFilter !== 'none'));
    panelOf.set(e, v);
    return v;
  };
  // text that is meant to scroll or be cut: a scroller, an ellipsis, decoration hidden from readers
  const exempt = (e, stop) => {
    for (let a = e; a && a !== stop; a = a.parentElement) {
      if (a.getAttribute('aria-hidden') === 'true') return true;
      const s = getComputedStyle(a);
      if (s.textOverflow === 'ellipsis' || /(auto|scroll)/.test(s.overflowX)) return true;
      // read by screen readers only (clipped to nothing)
      if (s.clip !== 'auto' && s.clip !== '' || s.clipPath !== 'none') return true;
    }
    return false;
  };
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let t = tw.nextNode(); t; t = tw.nextNode()) {
    if (!t.data.trim()) continue;
    const el = t.parentElement;
    if (!el || !shown(el) || el.closest('script,style,noscript,template,dialog:not([open]),[hidden]')) continue;
    // past the window's edge: cut off whatever box it is in (the page clips sideways scrolling)
    if (!exempt(el, document.body) && getComputedStyle(el).position !== 'fixed') {
      const rw = document.createRange(); rw.selectNodeContents(t);
      for (const b of rw.getClientRects()) {
        if (!b.width || parked(el, b)) continue;
        const over = Math.max(b.right - document.documentElement.clientWidth, -b.left);
        if (over > 1.5) { const k = `window | ${name(el)}`; if (!seen.has(k)) { seen.add(k); out.push(`${name(el.parentElement)} > ${name(el)} "${t.data.trim().slice(0, 40)}" is ${Math.round(over)}px past the window's edge`); } break; }
      }
    }
    let p = el;
    while (p && p !== document.body && !isPanel(p)) p = p.parentElement;
    if (!p || p === document.body || exempt(el, p)) continue;
    const ps = getComputedStyle(p), pr = p.getBoundingClientRect();
    if (!pr.width) continue;
    const L = pr.left + parseFloat(ps.borderLeftWidth), R = pr.right - parseFloat(ps.borderRightWidth);
    const rg = document.createRange(); rg.selectNodeContents(t);
    for (const b of rg.getClientRects()) {
      if (!b.width) continue;
      n++;
      const over = Math.max(b.right - R, L - b.left);
      if (over > 1.5) {
        const k = `${name(p)} | ${name(el)}`;
        if (!seen.has(k)) { seen.add(k); out.push(`${k} "${t.data.trim().slice(0, 40)}" is ${Math.round(over)}px outside`); }
        break;
      }
    }
  }
  // a panel that grows past its column (a grid or flex item stretched by its content) drags its text
  // with it: every panel in the page's flow must sit inside its parent's content box
  for (const p of panelOf.keys()) {
    if (!panelOf.get(p) || !shown(p)) continue;
    const s = getComputedStyle(p);
    if (s.position === 'absolute' || s.position === 'fixed' || p.closest('[aria-hidden="true"]')) continue;
    let q = p.parentElement;
    while (q && getComputedStyle(q).display === 'contents') q = q.parentElement;
    if (!q || q === document.documentElement) continue;
    const qs = getComputedStyle(q);
    if (/(auto|scroll)/.test(qs.overflowX) || exempt(q, document.body)) continue;
    const r = p.getBoundingClientRect(), qr = q.getBoundingClientRect();
    if (!r.width || !qr.width) continue;
    const L = qr.left + parseFloat(qs.borderLeftWidth) + parseFloat(qs.paddingLeft), R = qr.right - parseFloat(qs.borderRightWidth) - parseFloat(qs.paddingRight);
    const over = Math.max(r.right - R, L - r.left);
    if (over > 1.5) { const k = `${name(q)} | ${name(p)}`; if (!seen.has(k)) { seen.add(k); out.push(`${k} (a panel) is ${Math.round(over)}px outside its column`); } }
  }
  const sw = document.documentElement.scrollWidth;
  if (sw > innerWidth + 1) out.push(`the page is ${sw - innerWidth}px wider than the window`);
  return { out, n };
}
// /sandwich: its headline is one long line sized to its column, so it is tried with the longest it can say; and the phone
// menu's list of pages, on the page whose own link is the longest. Short lines of what does not fit
function fits() {
  const out = [], big = document.getElementById('sw-big'), box = document.getElementById('rp-res');
  box.classList.remove('sw-down'); // no trades here: the headline is hidden with that
  for (const text of ['0.0397 sol', '0.00404 sol', 'under 0.001 sol', '19,461.78 sol', '975,455.18 sol']) {
    big.textContent = text; big.style.setProperty('--n', String(text.length)); // as sandwich-page.mjs sets it
    const r = document.createRange(); r.selectNodeContents(big);
    const over = r.getBoundingClientRect().right - big.parentElement.getBoundingClientRect().right;
    if (!r.getBoundingClientRect().width || over > 0.5) out.push(`the headline "${text}" is ${Math.round(over)}px past its column`);
  }
  if (innerWidth < 500) {
    document.getElementById('menu').showModal();
    const at = [...document.querySelectorAll('.mn-all a')].map((a) => a.getBoundingClientRect());
    at.forEach((a, i) => { const b = at[i + 1]; if (b && Math.abs(a.top - b.top) < 5 && b.left - a.right < 10) out.push(`two names in the menu are ${(b.left - a.right).toFixed(1)}px apart`); });
    document.getElementById('menu').close();
  }
  return out;
}
// /bag: the longest numbers it can say, in every place that shows one
function bagFits() {
  const out = [], box = document.getElementById('rp-res'), put = (id, t) => { document.getElementById(id).textContent = t; };
  const past = (el, name) => { const r = document.createRange(); r.selectNodeContents(el); const a = r.getBoundingClientRect(), b = box.getBoundingClientRect(); if (!a.width || a.right > b.right - 4 || a.left < b.left) out.push(`${name} "${el.textContent}" is ${Math.round(a.right - b.right)}px past its card`); };
  for (const text of ['0.9673 sol', '0.00000001 sol', '18,446,744.1 sol', '123,456,789 sol']) {
    const big = document.getElementById('bg-big'); big.textContent = text; big.style.setProperty('--n', String(Math.max(7, text.length))); past(big, 'the headline'); // as bag-page.mjs sets it
    for (const li of document.querySelectorAll('#bg-rows li b')) { li.textContent = `\u2212${text}`; past(li, 'a layer\'s amount'); }
    for (const tr of document.querySelectorAll('#bg-fees tr')) for (const range of [false, true]) { // a pool's name, its fee and its pay keep clear of each other
      const [th, fee, , td] = tr.children; tr.classList.toggle('range', range); th.textContent = 'calm, after those trades'; fee.textContent = range ? '0.809% to 0.988%' : '0.0653%'; td.textContent = range ? `${text.replace(' sol', '')} to ${text}` : text; past(td, 'a pool\'s pay');
      const at = [th, fee, td].map((x) => { const r = document.createRange(); r.selectNodeContents(x); return r.getBoundingClientRect(); });
      at.forEach((a, i) => at.slice(i + 1).forEach((b) => { if (a.right > b.left + 0.5 && b.right > a.left + 0.5 && a.bottom > b.top + 3 && b.bottom > a.top + 3) out.push(`"${td.textContent}" runs into the pool's name or fee`); }));
    }
  }
  put('bg-unit', 'WWWWWWWWWWWWWWWW\u2026'); put('bg-now', '18.45t WWWWWWWWWWWWWWWW\u2026'); put('bg-kept', '18.45t WWWWWWWWWWWWWWWW\u2026'); past(document.getElementById('bg-kept'), 'the biggest bag');
  if (document.documentElement.scrollWidth > innerWidth) out.push('long numbers make the page wider than the window');
  return out;
}
// the detector itself: the kind of bug that shipped (a nowrap heading grown past its card) and a line too
// long for its card, planted in #liquidity
const PLANT = `(() => {
  const b = document.querySelector('#lp-steps li b');
  b.style.setProperty('white-space', 'nowrap', 'important'); b.style.setProperty('font-size', '3.5rem', 'important');
  const p = document.createElement('p'); p.textContent = 'planted' + 'x'.repeat(300); p.style.whiteSpace = 'nowrap';
  document.getElementById('lp-calc').append(p);
})()`;

async function main() {
  const exe = chromePath();
  if (!exe) { console.log('calm overflow: no chrome found; set CHROME_PATH'); process.exit(1); }
  const server = spawn(process.execPath, ['tools/calm-serve.mjs', String(PORT)], { cwd: ROOT, env: { ...process.env, CALM_DEMO: 'true' }, stdio: 'ignore' });
  const prof = mkdtempSync(join(tmpdir(), 'calm-overflow-'));
  const chrome = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, '--no-first-run', '--no-default-browser-check', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
  const stop = () => { try { chrome.kill(); } catch {} try { server.kill(); } catch {} };
  process.on('exit', stop);
  let fails = 0;
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + '/')).ok) break; } catch {} await sleep(150); }
    let port = null;
    for (let i = 0; i < 100 && !port; i++) { try { port = readFileSync(join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { await sleep(100); } }
    const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const c = cdp(webSocketDebuggerUrl);
    await c.ready;
    const loaded = new Map();
    c.on((m) => { if (m.method === 'Page.loadEventFired') loaded.get(m.sessionId)?.(); });
    const tab = async () => {
      const { targetId } = await c.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await c.send('Target.attachToTarget', { targetId, flatten: true });
      const s = (m, p) => c.send(m, p, sessionId);
      await s('Page.enable'); await s('Runtime.enable');
      await s('Page.addScriptToEvaluateOnNewDocument', { source: "try { localStorage.setItem('calm.toured', '1'); } catch {}" });
      return { s, sessionId, close: () => c.send('Target.closeTarget', { targetId }) };
    };
    const run = async (t, path, sz, view, plant = false) => {
      await t.s('Emulation.setDeviceMetricsOverride', { width: sz.w, height: sz.phone ? 812 : 900, deviceScaleFactor: sz.dpr || 1, mobile: Boolean(sz.phone) });
      await t.s('Emulation.setTouchEmulationEnabled', { enabled: Boolean(sz.phone) });
      const done = new Promise((ok) => loaded.set(t.sessionId, ok));
      await t.s('Page.navigate', { url: BASE + path });
      await Promise.race([done, sleep(30000)]);
      const ev = (expr) => t.s('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (view) await ev(`document.documentElement.dataset.view = ${JSON.stringify(view)}`);
      // walk the page so every lazy section draws and every reveal plays, then let it settle
      await ev(`(async () => { for (let y = 0; y < document.body.scrollHeight; y += innerHeight * 0.8) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 140)); } scrollTo(0, 0); await new Promise((r) => setTimeout(r, 1500)); })()`);
      const r = await ev(`(${audit})()`);
      const v = r.result.value || { out: [`could not audit: ${JSON.stringify(r.exceptionDetails?.text || r.result)}`], n: 0 };
      if (!v.n && !v.out.length) v.out.push('no text was measured');
      if (path === '/sandwich') { const f = await ev(`(${fits})()`); v.out.push(...(f.result.value || [`could not measure the headline: ${JSON.stringify(f.exceptionDetails?.exception?.description || f.result)}`])); }
      if (path === '/bag') { const f = await ev(`(${bagFits})()`); v.out.push(...(f.result.value || [`could not measure the bag: ${JSON.stringify(f.exceptionDetails?.exception?.description || f.result)}`])); }
      if (plant) { await ev(PLANT); const p = (await ev(`(${audit})()`)).result.value?.out || []; v.planted = [p.some((l) => /li\.glass \| b "get \$calm"/.test(l)), p.some((l) => /#lp-calc/.test(l) && /planted/.test(l))]; v.plantOut = p; }
      return v;
    };
    const jobs = [];
    for (const path of PAGES) for (const view of path === '/' || path === '/trade' ? ['simple', 'pro'] : [null]) jobs.push({ path, view });
    const tabs = await Promise.all(jobs.map(() => tab()));
    for (const sz of process.env.CALM_OVERFLOW_PLANT_ONLY ? [] : SIZES) {
      const res = await Promise.all(jobs.map((j, i) => run(tabs[i], j.path, sz, j.view)));
      let lines = 0;
      res.forEach(({ out: list, n }, i) => {
        lines += n;
        const at = `${jobs[i].path}${jobs[i].view ? ` (${jobs[i].view})` : ''} at ${sz.label || `${sz.w}px`}`;
        if (!list.length) return;
        fails += list.length;
        for (const l of list) console.log(`  FAIL ${at}: ${l}`);
      });
      console.log(`  ok   ${sz.label || `${sz.w}px`}: ${lines} lines of text measured`);
    }
    // the detector must catch what it is for: a re-run with a heading grown past its tile and an overlong line
    const pl = await run(tabs[0], '/', { w: 1400 }, 'simple', true);
    const okPlant = pl.planted?.every(Boolean);
    console.log(`  ${okPlant ? 'ok  ' : 'FAIL'} the detector catches a planted heading past its tile and a line past its card`);
    if (!okPlant) { fails++; console.log(`       it found: ${JSON.stringify(pl.plantOut || pl.out)}`); }
    await Promise.all(tabs.map((t) => t.close()));
    c.close();
  } finally {
    stop();
    await sleep(300);
    try { rmSync(prof, { recursive: true, force: true }); } catch {}
  }
  console.log(fails ? `calm overflow: ${fails} overflow(s)` : 'calm overflow: no text outside its card at any width');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
