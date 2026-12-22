// sandwich check (/sandwich), used: one headless Chrome on the built page, with the saved answers in place of the API.
// What only a browser shows: where the answer sits on the first screen, what a size too small to buy a unit does, that
// the address follows the inputs and Back brings them back, where the focus goes, and what a slow or a failed first read says.
//
// Plain Node 22 and Chrome's DevTools protocol, as tests/calm-overflow.mjs. Run: node tests/sandwich-page.mjs
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), PORT = 4720 + Math.floor(Math.random() * 200), BASE = `http://127.0.0.1:${PORT}`;
const TAPES = Object.values(JSON.parse(readFileSync(new URL('./fixtures/sandwich-tapes.json', import.meta.url), 'utf8'))).filter((t) => t.mint), [CALM, P27, USFF] = TAPES.map((t) => t.mint);
const CURVE = 'pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn'; // any address: the stand-in says it is still on the curve
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0, mode = '';
const ok = (c, m, seen) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}${c ? '' : ` ${JSON.stringify(seen)}`}`); if (c) pass++; else fail++; };

function answer(mint) {
  const t = TAPES.find((x) => x.mint === mint);
  if (mode === 'down') return [503, { state: 'down', error: 'x' }];
  if (!t) return [200, { state: 'on-curve', symbol: 'ABC', error: 'this coin is still on pump.fun\'s curve. it can be replayed once it trades on pumpswap.' }];
  return [200, t];
}

async function main() {
  const exe = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && existsSync(p));
  if (!exe) { console.log('sandwich page: no chrome found; set CHROME_PATH'); process.exit(1); }
  const server = spawn(process.execPath, ['tools/calm-serve.mjs', String(PORT)], { cwd: ROOT, env: { ...process.env, CALM_DEMO: 'true' }, stdio: 'ignore' });
  const prof = mkdtempSync(join(tmpdir(), 'calm-sandwich-'));
  const chrome = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
  const stop = () => { try { chrome.kill(); } catch {} try { server.kill(); } catch {} };
  process.on('exit', stop);
  const limit = setTimeout(() => { console.log('FAIL  sandwich page: out of time'); process.exit(1); }, 240_000);
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(`${BASE}/sandwich`)).ok) break; } catch {} await sleep(150); }
    let port = null;
    for (let i = 0; i < 100 && !port; i++) { try { port = readFileSync(join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { await sleep(100); } }
    const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl), wait = new Map(), errors = [], asked = [];
    await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
    let id = 0;
    const s = (method, params = {}) => new Promise((done) => { wait.set(++id, done); ws.send(JSON.stringify({ id, method, params })); });
    ws.onmessage = async (e) => {
      const m = JSON.parse(e.data);
      if (m.id) { wait.get(m.id)?.(m.result ?? m); wait.delete(m.id); return; }
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.slice(0, 200));
      if (m.method !== 'Fetch.requestPaused') return;
      if (mode === 'slow') await sleep(4000);
      const u = new URL(m.params.request.url); asked.push(u.pathname + u.search);
      if (u.pathname.endsWith('-card')) return s('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200 }); // a shared link's picture is asked for ahead: tests/replay-card.mjs draws it
      const [code, body] = answer(u.searchParams.get('mint'));
      s('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: code, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from(JSON.stringify(body)).toString('base64') });
    };
    await s('Runtime.enable'); await s('Page.enable'); await s('Emulation.setFocusEmulationEnabled', { enabled: true });
    await s('Fetch.enable', { patterns: [{ urlPattern: '*/api/gt/replay?*' }, { urlPattern: '*/api/gt/replay-card?*' }] });
    const ev = async (x) => { const r = await s('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) errors.push(r.exceptionDetails.exception?.description?.slice(0, 200)); return r.result?.value; };
    const until = async (x, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ev(x)) return true; await sleep(60); } return false; };
    const size = (w, h) => s('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
    const go = async (path, ready = true) => { await s('Page.navigate', { url: 'about:blank' }); await s('Page.navigate', { url: BASE + path }); if (ready) { await until("document.querySelector('#rp-res:not(.wait)')"); await sleep(400); } };
    const T = (i) => ev(`document.getElementById('sw-${i}').textContent`), V = (i) => ev(`document.getElementById('sw-${i}').value`), at = () => ev('location.pathname + location.search');
    const type = async (i, v, ms = 450) => { await ev(`(() => { const i = document.getElementById('sw-${i}'); i.focus(); i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`); await sleep(ms); };
    const press = async (i) => { await ev(`document.getElementById('sw-${i}').focus()`); await s('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await s('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); await sleep(700); return ev('document.activeElement.id'); };
    const chip = async (n, sym) => { await ev(`document.querySelectorAll('#rp-try button')[${n}].click()`); await until(`document.getElementById('sw-coin').textContent === '${sym}' && document.getElementById('sw-less').textContent.includes('${sym}')`, 5000); await sleep(200); };

    // the first screen
    for (const [w, h] of [[1440, 900], [1280, 800], [390, 844], [360, 740]]) {
      await size(w, h); await go('/sandwich');
      const [big, fig, slide] = await ev("['sw-big', 'sw-stack', 'sw-range'].map((i) => { const r = document.getElementById(i).getBoundingClientRect(); return [r.top, r.bottom]; })");
      ok(big[1] <= h && fig[0] + 60 <= h, `${w} by ${h}: the number, and the top of the sandwich, without scrolling`, { big, fig });
      if (w < 600) ok(slide[1] - fig[0] < 440, `${w} wide: the slider and the whole drawing fit on the screen together`, { fig, slide });
    }
    await size(1280, 800);

    // too small to buy one unit
    await go('/sandwich?buy=0.000000001');
    const first = await T('big');
    ok(await V('buy') === '1' && /^0\.\d+ sol$/.test(first), 'a link with a speck of sol opens on 1 sol', first);
    await type('buy', '0.000000001');
    ok(/too little/.test(await T('say')) && await T('big') === first && await ev("document.getElementById('sw-buy').getAttribute('aria-invalid')") === 'true', 'typed, it is refused and the numbers stay', await T('say'));
    await ev("document.getElementById('sw-buy').blur()"); await sleep(200);
    ok(await V('buy') === '1', 'and the box goes back to the last size that worked', await V('buy'));
    await type('buy', '0.0000001'); await chip(2, '$USFF');
    ok(/\$USFF/.test(await T('less')) && /0\.3%/.test(await T('fee')) && await V('buy') === '1', 'a size too small only for the next coin: that coin is shown with its own figures', [await T('less'), await V('buy')]);

    // the address
    await go(`/sandwich?coin=${USFF}&buy=500&limit=3`); await type('buy', '0.1', 700);
    ok(await at() === `/sandwich/${USFF}?buy=0.1&limit=3`, 'an old link opens on its coin, buy and limit; the bar shows the new one, and follows the buy', await at());
    await chip(1, '$P27'); const p = await at(); await type('buy', '7', 700); await ev('history.back()'); await sleep(1200);
    ok(p.endsWith(P27) && (await at()).endsWith(`${USFF}?buy=0.1&limit=3`) && await V('buy') === '0.1' && await V('limit') === '3' && /\$USFF/.test(await T('less')), 'and back brings back that coin, buy and limit', [p, await at(), await V('buy')]);

    // what is shared: the coin's own address, with the buy and the limit only when they are not the page's
    const copied = async () => { asked.length = 0; await ev("navigator.clipboard.writeText = async (t) => { window.copied = t; }; document.getElementById('sw-link').click()"); await sleep(300); return ev('window.copied'); };
    await go(`/sandwich/${P27}`); const plain = await copied(), drawn = asked.join();
    ok(plain === `${BASE}/sandwich/${P27}` && drawn === `/api/gt/replay-card?mint=${P27}&of=sandwich` && /\$P27/.test(await T('less')), 'copy link gives the coin\u2019s own address, and its picture is asked for ahead', [plain, drawn]);
    await type('buy', '0.25'); await type('limit', '7.5'); const own = await copied(), path = own.slice(BASE.length);
    await go(path); ok(path === `/sandwich/${P27}?buy=0.25&limit=7.5` && await V('buy') === '0.25' && await V('limit') === '7.5' && await at() === path && /\$P27/.test(await T('less')), 'a buy and a limit of one\u2019s own are in it, and it opens on them', [own, await at(), await V('buy')]);
    const shared = await ev("[...document.querySelectorAll('meta')].filter((m) => /^(og:image|og:url)$/.test(m.getAttribute('property'))).map((m) => m.content).join()");
    ok(shared === `https://calmpool.fun/api/gt/replay-card?mint=${P27}&of=sandwich,https://calmpool.fun/sandwich/${P27}`, 'and its preview is that coin\u2019s', shared);

    // the advice, from the keyboard
    await go(`/sandwich?coin=${CALM}`);
    const one = await press('safe-b'), verdict = await T('verdict'), two = await press('free-b');
    ok(one === 'sw-limit' && two === 'sw-buy' && /not worth attacking/.test(verdict) && /not worth attacking/.test(await T('verdict')), 'each piece of advice moves the focus to the box it changed, and does what it says', [one, two, verdict]);

    // half a number
    await go('/sandwich'); const tip = await T('say'); let scolded = 0;
    for (const v of ['0', '0.', '0.0', '0.05']) { await type('buy', v, 90); if (await T('say') !== tip || await ev("document.getElementById('sw-buy').hasAttribute('aria-invalid')")) scolded++; }
    ok(!scolded, '0.05 typed a key at a time: nothing is called wrong on the way', scolded);
    await type('buy', '0.0', 1800); ok(await T('say') !== tip, 'left at 0.0 for a while, it asks', await T('say'));

    // what cannot be read
    await go(`/sandwich?coin=${CURVE}`); const no = await ev("document.getElementById('rp-msg').textContent");
    ok(/can be checked once it trades/.test(no) && !/replay/.test(no), 'a coin on the curve is refused in this page\'s words', no);
    mode = 'slow'; await go('/sandwich', false); await until("/latest trades/.test(document.getElementById('sw-verdict').textContent)", 5000);
    ok(/latest trades/.test(await T('verdict')) && await ev("getComputedStyle(document.getElementById('sw-main')).opacity") === '1', 'a slow first read says what it is doing, at full strength', await T('verdict'));
    mode = 'down'; await go('/sandwich', false); await until("document.querySelector('#sw-why button')", 5000);
    ok(/no check just now\. the trades could not be read/.test(await T('live')) && /no check/.test(await T('verdict')), 'a failed one is said aloud too', await T('live'));
    mode = ''; await ev("document.querySelector('#sw-why button').click()"); await until("document.querySelector('#rp-res:not(.wait)')"); await sleep(400);
    ok(await T('big') === first, 'and trying again shows the coin', await T('big'));
    ok(!errors.length, 'no script errors', errors);
    ws.close();
  } finally {
    clearTimeout(limit); stop(); await sleep(400);
    try { rmSync(prof, { recursive: true, force: true }); } catch {}
  }
  console.log(`sandwich page: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
