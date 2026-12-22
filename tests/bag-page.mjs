// bag check (/bag), used: one headless Chrome on the built page, with the saved answers in place of the API. What only a
// browser shows: that a bare page asks nothing, where the answer sits, that nothing moves while the bag does, that the amounts
// add up as written, that the visitor's number is in no request, and what every state of the reader says.
//
// Plain Node 22 and Chrome's DevTools protocol, as tests/sandwich-page.mjs. Run: node tests/bag-page.mjs
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), PORT = 4720 + Math.floor(Math.random() * 200), BASE = `http://127.0.0.1:${PORT}`;
const TAPES = Object.values(JSON.parse(readFileSync(new URL('./fixtures/sandwich-tapes.json', import.meta.url), 'utf8'))).filter((t) => t.mint), [CALM, P27, USFF] = TAPES.map((t) => t.mint);
const CURVE = 'pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn'; // any address: the stand-in says it is still on the curve
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0, mode = '', known = false; // known: calm's answer also says how much of its pool is virtual and how many coins exist, as one read today does
const READ = JSON.parse(readFileSync(new URL('./fixtures/calm-amm.json', import.meta.url), 'utf8')).read;
const ok = (c, m, seen) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}${c ? '' : ` ${JSON.stringify(seen)}`}`); if (c) pass++; else fail++; };

function answer(mint) {
  const t = TAPES.find((x) => x.mint === mint);
  if (mode === 'down') return [503, { state: 'down', error: 'the reason, as the reader gives it.' }];
  if (['busy', 'quiet', 'gapped', 'not-token', 'no-pool'].includes(mode)) return [mode === 'busy' ? 503 : 200, { state: mode, error: 'the reason, as the reader gives it.' }];
  if (mode === 'nasty') return [200, { ...t, symbol: '\u202e<img src=x onerror=1>' + 'W'.repeat(80), name: '<script>1</script>' + 'W'.repeat(200) }];
  if (!t) return [200, { state: 'on-curve', symbol: 'ABC', error: 'this coin is still on pump.fun\'s curve. it can be replayed once it trades on pumpswap.' }];
  return [200, known && mint === CALM ? { ...t, virtualQuote: READ.virtualQuote, supply: READ.supply } : t];
}

async function main() {
  const exe = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && existsSync(p));
  if (!exe) { console.log('bag page: no chrome found; set CHROME_PATH'); process.exit(1); }
  const server = spawn(process.execPath, ['tools/calm-serve.mjs', String(PORT)], { cwd: ROOT, env: { ...process.env, CALM_DEMO: 'true' }, stdio: 'ignore' });
  const prof = mkdtempSync(join(tmpdir(), 'calm-bag-'));
  const chrome = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
  const stop = () => { try { chrome.kill(); } catch {} try { server.kill(); } catch {} };
  process.on('exit', stop);
  const limit = setTimeout(() => { console.log('FAIL  bag page: out of time'); process.exit(1); }, 400_000);
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(`${BASE}/bag`)).ok) break; } catch {} await sleep(150); }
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
      if (mode === 'slow') await sleep(3000);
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
    const T = (i) => ev(`document.getElementById('bg-${i}').textContent`), V = (i) => ev(`document.getElementById('bg-${i}').value`), at = () => ev('location.pathname + location.search');
    const type = async (i, v, ms = 450) => { await ev(`(() => { const i = document.getElementById('bg-${i}'); i.focus(); i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`); await sleep(ms); };
    const press = async (i) => { await ev(`document.getElementById('bg-${i}').focus()`); await s('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await s('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); await sleep(700); return ev('document.activeElement.id'); };

    const NOW = "document.getElementById('bg-now').textContent", shown = async () => Object.fromEntries(await ev("['screen', 'big', 'verdict', 'now', 'push', 'kept', 'coin', 'say', 'care', 'live', 'calm-t'].map((i) => [i, document.getElementById('bg-' + i)?.textContent])"));
    const settle = (sym) => until(`document.getElementById('bg-coin').textContent === '${sym}' && !document.querySelector('#rp-res.wait') && !document.querySelector('#rp-res[aria-busy="true"]')`, 6000).then(() => sleep(250));

    // a bare page asks nothing
    await size(1280, 800); await go('/bag'); await sleep(1200); let v = await shown();
    ok(asked.length === 0 && v.coin === 'example pool' && v.big === '9 sol' && /10 sol/.test(v.screen) && await ev("document.getElementById('bg-link').disabled && document.title"), 'a bare /bag looks nothing up: a made-up pool, called one, and nothing to share', [asked, v]);
    await type('coins', '5m'); v = await shown(); ok(v.now === '5m coins' && asked.length === 0, 'it can be played with, still without a read', v);
    await go('/bag?coin=nope'); await sleep(500); ok(asked.length === 0 && (await shown()).coin === 'example pool' && /link/.test(await ev("document.getElementById('rp-msg').textContent")), 'a link with no coin in it says so and reads nothing', [asked, await ev("document.getElementById('rp-msg').textContent")]);

    // the first screen, and nothing moves while the bag does
    for (const [w, h, k] of [[1440, 900, 1], [1280, 800, 1], [1280, 800, 0], [768, 1024, 1], [390, 844, 1], [390, 844, 0], [360, 740, 1], [360, 740, 0]]) {
      known = Boolean(k);
      await size(w, h); await go(`/bag/${CALM}`); await settle('$calm');
      const tops = () => ev("['bg-big', 'bg-sack', 'bg-range', 'bg-coins', 'bg-size', 'bg-push', 'bg-kept', 'bg-fees'].map((i) => Math.round(document.getElementById(i).getBoundingClientRect().top + scrollY))");
      const [big, sack] = await ev("['bg-big', 'bg-sack'].map((i) => { const r = document.getElementById(i).getBoundingClientRect(); return [r.top, r.bottom]; })"), was = await tops(); let moved = [];
      for (const n of ['0.5', '154000000', '500m', '800m', '30b', '18446744073709.551615']) { await type('coins', n, 250); const now = await tops(); if (now.slice(0, 6).join() !== was.slice(0, 6).join()) moved.push([n, now]); if (await ev('document.documentElement.scrollWidth > innerWidth')) moved.push([n, 'wider than the window']); }
      ok(big[1] <= h && sack[0] < h - 40 && !moved.length, `${w} by ${h}${k ? '' : ', the real sol not known'}: the number and the top of the bag without scrolling, and a bag of any size moves nothing`, { big, sack, was, moved });
    }
    known = true;

    // a bag the pool would refuse
    await size(1280, 800); await go(`/bag/${CALM}`); await settle('$calm'); await type('coins', '800m', 700); v = await shown();
    ok(v.big === '29.96 sol' && /about the most it could pay\. it would refuse the whole bag/.test(v.verdict) && /30\.33.sol/.test(v.say) && /no payout to compare/.test(v['calm-t']) && /^at most/.test(await T('full')) && await ev("document.getElementById('bg-fees').parentNode.hidden") && /30\.33.sol of it real/.test(await T('size')), 'a bag that needs more sol than the pool holds: the most it could pay, and that it would refuse', [v, await T('full'), await T('size')]);
    ok(await ev("[...document.querySelectorAll('#bg-sizes .chip')].map((b) => b.textContent).join()") === '0.1,1,10,50', 'and none of the sizes offered is one', await ev("document.getElementById('bg-sizes').textContent"));
    await type('coins', '30b', 300); ok(await T('axis') === 'past the end: 81x the pool\u2019s coins' && /only 920\.9m \$calm exist/.test(await T('say')), 'a bag past the slider\'s end, and past all the coins there are, says both', [await T('axis'), await T('say')]);
    known = false; await go(`/bag/${CALM}`); await settle('$calm'); await type('coins', '154m', 500);
    ok(/if it really holds that much/.test(await T('verdict')) && /may be virtual/.test(await T('say')), 'with the real sol not known, a big bag is only said to bring that at most, in plain sight', [await T('verdict'), await T('say')]);

    // phones: the fee table's words keep clear of each other, and so do the small things
    for (const w of [320, 360, 375, 390]) {
      await size(w, 740); await go(`/bag/${CALM}`); await settle('$calm'); const hits = [];
      for (const n of ['0.5', '770k', '7.7m', '154m', '1b']) { await type('coins', n, 200); hits.push(...(await ev(`(() => { const box = (x) => { const r = document.createRange(); r.selectNodeContents(x); return r.getBoundingClientRect(); }, out = []; for (const tr of document.querySelectorAll('#bg-fees tr')) { const t = [0, 1, 3].map((i) => box(tr.children[i])); t.forEach((a, i) => t.slice(i + 1).forEach((b) => { if (a.right > b.left + 0.5 && b.right > a.left + 0.5 && a.bottom > b.top + 3 && b.bottom > a.top + 3) out.push([${JSON.stringify(n)}, tr.textContent]); })); } return out; })()`))); }
      const small = await ev(`(() => { const b = document.getElementById('bg-kept-b'), r = document.createRange(); r.selectNodeContents(b); const cap = document.querySelector('#bg-fig figcaption'); return [r.getClientRects().length, cap.getBoundingClientRect().height > 10 && /drag the bag/.test(cap.textContent)]; })()`);
      ok(!hits.length && small[0] === 1 && small[1], `${w} wide: no pool's name runs into its amount, the button is one line, and the drawing says that it can be dragged`, [hits, small]);
    }
    await size(1280, 800); await go(`/bag/${P27}`); await settle('$P27');
    ok((await ev("[...document.querySelectorAll('#bg-sizes .chip')].map((b) => { const r = document.createRange(); r.selectNodeContents(b); return (b.getBoundingClientRect().width - r.getBoundingClientRect().width) / 2; })")).every((x) => x >= 6), 'the longest size has room in its button');

    // the three coins, and the sums on the screen
    for (const [mint, sym, paid] of [[CALM, '$calm', '0.9673 sol'], [P27, '$P27', '0.9969 sol'], [USFF, '$USFF', '0.997 sol']]) {
      await go(`/bag/${mint}`); await settle(sym); v = await shown();
      ok(v.big === paid && v.screen === 'the screen says 1 sol' && /^an example bag/.test(v.say), `${sym}: opens on an example bag the screen shows at 1 sol, which pays ${paid}`, v);
      let off = 0; const n = (t) => (/[<]/.test(t) ? NaN : Math.round(Number(t.replace(/[^\d.]/g, '')) * 1e8));
      for (const stop of [5, 200, 400, 600, 800, 1000]) { await ev(`(() => { const r = document.getElementById('bg-range'); r.value = ${stop}; r.dispatchEvent(new Event('input', { bubbles: true })); })()`); await sleep(120); const [a, rows] = await ev("[document.querySelector('#bg-screen b').textContent, [...document.querySelectorAll('#bg-rows b')].map((b) => b.textContent)]"); const sum = rows.map(n).reduce((x, y) => x + y, 0); if (!Number.isNaN(sum) && sum !== n(a)) off++; }
      ok(!off, `${sym}: at six places of the slider the three amounts add up to the screen's number, as written`, off);
    }

    // dragging the bag itself
    await go(`/bag/${CALM}`); await settle('$calm'); const before = await ev(NOW);
    const [x, y] = await ev("(() => { document.getElementById('bg-main').scrollIntoView(); const r = document.getElementById('bg-sack').getBoundingClientRect(); return [r.left + 120, r.top + 200]; })()");
    await s('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); for (let i = 1; i < 6; i++) await s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + i * 20, y, button: 'left', buttons: 1 }); await s('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + 100, y, button: 'left' }); await sleep(300);
    const rides = async (n) => { await type('coins', n, 1400); return ev(`(() => { const f = document.getElementById('bg-full').getBoundingClientRect(), r = [...document.querySelectorAll('#bg-rows b')].map((b) => b.textContent); return [f.top, f.bottom, document.getElementById('bg-full').textContent, document.getElementById('bg-sack').getBoundingClientRect().bottom]; })()`); };
    ok(await ev(NOW) !== before && Number(await V('coins').then((t) => t.replaceAll(',', ''))) > 7_715_580, 'the bag can be dragged bigger', [before, await ev(NOW)]);

    const few = await rides('30b'), lots = await rides('1m'); ok(/^at most/.test(few[2]) && /^you get98/.test(lots[2]) && few[1] < few[3] - 14 && few[0] > lots[0], 'the percent says what it is of, and goes down with the water', [few, lots]);

    // a hand on the old bag when another coin lands does not move the new one
    await go(`/bag/${CALM}`); await settle('$calm'); await ev("document.getElementById('bg-main').scrollIntoView()"); await sleep(200);
    const [hx, hy] = await ev("(() => { const r = document.getElementById('bg-sack').getBoundingClientRect(); return [r.left + 120, r.top + 200]; })()");
    await s('Input.dispatchMouseEvent', { type: 'mousePressed', x: hx, y: hy, button: 'left', clickCount: 1 }); await s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hx + 60, y: hy, button: 'left', buttons: 1 });
    await ev("document.querySelectorAll('#rp-try button')[1].click()"); await settle('$P27'); await s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hx + 140, y: hy, button: 'left', buttons: 1 }); await sleep(300); v = await shown(); await s('Input.dispatchMouseEvent', { type: 'mouseReleased', x: hx + 140, y: hy, button: 'left' });
    ok(v.big === '0.9969 sol' && /^an example bag/.test(v.say), 'a drag still held when another coin lands leaves its example alone', v);

    // the same coin pasted again, as the page suggests for an old price, keeps the bag
    const paste = (t) => ev(`(() => { const i = document.getElementById('rp-input'), d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(t)}); i.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
    await go(`/bag/${CALM}`); await settle('$calm'); await type('coins', '777777'); await ev('document.activeElement.blur()'); await paste(CALM); await sleep(900); v = await shown();
    ok(v.now === '777.8k $calm' && /^your bag/.test(v.say), 'the same coin pasted again keeps the visitor\'s bag', v);
    await paste(P27); await settle('$P27'); ok(/^an example/.test(await T('say')), 'and another one does not take it over', await T('say'));

    // a thumb that scrolls the page over the slider or the bag leaves the bag alone; one that slides sideways moves it
    await size(390, 844); await s('Emulation.setTouchEmulationEnabled', { enabled: true });
    for (const [what, part, dx, dy, moves] of [['up, from the slider', 'range', 10, -200, false], ['up and aslant, on the bag', 'sack', 70, -200, false], ['sideways, on the bag', 'sack', 120, 6, true], ['sideways, on the slider', 'range', 120, 3, true]]) {
      await go(`/bag/${CALM}`); await settle('$calm'); await ev("document.getElementById('bg-sack').scrollIntoView({ block: 'center', behavior: 'instant' })"); await sleep(250);
      const [x0, y0, top] = await ev(`(() => { const r = document.getElementById('bg-${part}').getBoundingClientRect(); return [r.x + r.width * 0.35, r.y + r.height / 2, scrollY]; })()`);
      await s('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] }); for (let i = 1; i <= 12; i++) { await s('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (dx * i) / 12, y: y0 + (dy * i) / 12 }] }); await sleep(16); } await s('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(500);
      v = await shown(); const by = Math.abs(await ev('scrollY') - top), tip = /^an example/.test(v.say), typed = await V('coins');
      ok(moves ? v.now !== '7.716m $calm' && by < 20 && !tip : v.now === '7.716m $calm' && typed === '7,715,580' && by > 60 && tip, `a swipe ${what}: ${moves ? 'the bag moves and the page does not' : 'the page moves and the bag does not'}`, [v.now, typed, by, v.say]);
    }
    await s('Emulation.setTouchEmulationEnabled', { enabled: false }); await size(1280, 800);

    // the biggest bag that keeps 95%
    await go(`/bag/${CALM}`); await settle('$calm'); const at95 = await press('kept-b'); v = await shown();
    ok(at95 === 'bg-coins' && v.now === '14.5m $calm' && await ev("document.getElementById('bg-kept-b').textContent") === 'that is this bag', '"try that bag" does, and the focus goes to the number it changed', [at95, v.now]);

    // sharing: the coin, and the bag only when it is the visitor's own; never to a server
    const copied = async () => { asked.length = 0; await ev("navigator.clipboard.writeText = async (t) => { window.copied = t; }; document.getElementById('bg-link').click()"); await sleep(300); return ev('window.copied'); };
    await go(`/bag/${P27}`); await settle('$P27'); const plain = await copied(), drawn = asked.join();
    ok(plain === `${BASE}/bag/${P27}` && drawn === `/api/gt/replay-card?mint=${P27}&of=bag`, 'copy link: the example is not in it, and the coin\'s picture is asked for ahead', [plain, drawn]);
    await type('coins', '1234.5'); const own = await copied();
    ok(own === `${BASE}/bag/${P27}#bag=1234.5` && !asked.some((u) => /1234/.test(u)) && await at() === `/bag/${P27}` && await ev('location.hash') === '', 'a bag of one\'s own is in the link, after the #, and not in the address bar or in any request', [own, asked, await at()]);
    asked.length = 0; await go(own.slice(BASE.length)); await settle('$P27');
    ok(await V('coins') === '1234.5' && /^your bag/.test(await T('say')) && !asked.some((u) => /1234/.test(u)), 'and the link opens on it', [await V('coins'), await T('say'), asked]);
    const shared = await ev("[...document.querySelectorAll('meta')].filter((m) => /^(og:image|og:url)$/.test(m.getAttribute('property'))).map((m) => m.content).join()");
    ok(shared === `https://calmpool.fun/api/gt/replay-card?mint=${P27}&of=bag,https://calmpool.fun/bag/${P27}`, 'its preview is that coin\'s', shared);
    await type('coins', '99'); ok(await ev('location.hash') === '', 'a new bag takes the old one out of the address', await ev('location.hash'));
    await ev("document.getElementById('bg-coins').blur(); document.querySelectorAll('#rp-try button')[2].click()"); await settle('$USFF');
    ok(await T('big') === '0.997 sol' && /^an example/.test(await T('say')) && await at() === `/bag/${USFF}`, 'another coin starts from its own example', [await T('big'), await at()]);
    ok((await ev("['replay', 'sand'].map((i) => document.getElementById('bg-' + i).getAttribute('href')).join()")) === `/replay/${USFF},/sandwich/${USFF}`, 'and the ways to the other checks keep it');
    await ev('history.back()'); await settle('$P27'); ok(await at() === `/bag/${P27}` && await T('big') === '0.9969 sol', 'back brings back the coin', [await at(), await T('big')]);
    for (const bad of ['#bag=abc', '#bag=0', '#bag=1e9', '#bag=%3Cb%3E', '#bag=99999999999999999999']) { await go(`/bag/${CALM}${bad}`); await settle('$calm'); if (await T('big') !== '0.9673 sol') { ok(false, `a bad bag in a link: ${bad}`, await T('big')); } }

    // typing
    await go(`/bag/${CALM}`); await settle('$calm'); const tip0 = await T('say'); let scolded = 0;
    for (const t of ['0', '0.', '0.0', '0.05']) { await type('coins', t, 90); if (await ev("document.getElementById('bg-coins').hasAttribute('aria-invalid')")) scolded++; }
    ok(!scolded, '0.05 typed a key at a time: nothing is called wrong on the way', [scolded, tip0]);
    const keep = await T('big'); await type('coins', 'abc'); ok(/numbers only/.test(await T('say')) && await T('big') === keep, 'letters are refused and the numbers stay', await T('say'));
    await ev("document.getElementById('bg-coins').blur()"); await sleep(100); ok(await V('coins') === '0.05', 'and the box goes back to the last bag that worked', await V('coins'));
    await type('coins', '0.000001'); v = await shown(); ok(v.big === '0 sol' && /smallest piece/.test(v.verdict), 'one unit pays nothing, and it says why', v);
    await type('coins', '400m'); ok(/if so many exist/.test(await T('say')), 'a bag past the pool\'s own coins says what is not known', await T('say'));
    await ev("document.getElementById('bg-range').focus()"); await sleep(1100); ok(/the pool would pay/.test(await T('live')), 'the answer is said aloud, once it settles', await T('live'));

    // hostile names
    mode = 'nasty'; await go(`/bag/${CALM}`); await until("!document.querySelector('#rp-res.wait')"); await sleep(400); await size(360, 740); await sleep(300);
    ok(await ev("document.documentElement.scrollWidth <= innerWidth && !document.querySelector('main img, main script') && !/\\u202e/.test(document.querySelector('main').textContent)"), 'a hostile name is text, and moves nothing at 360 wide', await T('coin'));
    await size(1280, 800); mode = '';

    // what cannot be read
    await go(`/bag/${CURVE}`, false); await sleep(1200); const no = await ev("document.getElementById('rp-msg').textContent");
    ok(/can be weighed once it trades/.test(no) && !/replay/.test(no) && (await shown()).coin === 'example pool', 'a coin on the curve is refused in this page\'s words, over the made-up pool', no);
    mode = 'slow'; await go(`/bag/${CALM}`, false); await until("/reading the pool/.test(document.getElementById('bg-verdict').textContent)", 5000);
    ok(/reading the pool/.test(await T('verdict')) && await T('coin') === '$calm' || await T('coin') === '5jC1\u2026pump', 'a slow first read says what it is doing', [await T('verdict'), await T('coin')]);
    for (const state of ['down', 'busy', 'quiet', 'gapped', 'not-token', 'no-pool']) { mode = state; await go(`/bag/${CALM}`, false); await sleep(900); const m = await ev("document.getElementById('rp-msg').textContent"); ok(m.length > 20 && !/undefined|replay/.test(m) && (await shown()).coin === 'example pool', `${state}: "${m.trim().slice(0, 90)}"`, [m, await shown()]); }
    // the same from a bare page, where the made-up pool stood: it comes back whole, and is never weighed under the coin's name
    const back = async (why, seen) => { v = await shown(); const c = await ev("document.getElementById('rp-res').className"); ok(v.coin === 'example pool' && v.big === '9 sol' && /10 sol/.test(v.screen) && !/wait|busy/.test(c) && await ev("document.getElementById('rp-res').hasAttribute('data-example')") && await ev("document.getElementById('bg-replay').getAttribute('href')") === '/replay' && (!seen || seen(v)), `${why}: the made-up pool is back, under its own name`, [v, c]); await type('coins', '5m', 300); if (await T('now') !== '5m coins') ok(false, `${why}: and it can be played with`, await T('now')); };
    mode = ''; await go('/bag'); await paste(CURVE); await sleep(900); await back('a paste still on the curve');
    for (const state of ['down', 'quiet', 'gapped', 'not-token', 'no-pool']) { mode = state; await go('/bag'); await ev("document.querySelectorAll('#rp-try button')[1].click()"); await sleep(900); await back(`${state}, from a chip`); }
    mode = 'slow'; await go('/bag'); await ev("document.querySelectorAll('#rp-try button')[1].click()"); await sleep(500);
    await ev("(() => { const r = document.getElementById('bg-range'); r.value = 700; r.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('bg-kept-b').click(); document.querySelector('#bg-sizes .chip').click(); })()"); await sleep(300); v = await shown();
    ok(v.coin === 'G6j9\u2026pump' && !v.big.trim() && !v.screen.trim() && /reading the pool/.test(v.verdict) && await ev("['bg-now', 'bg-push', 'bg-kept', 'bg-full', 'bg-calm-t'].every((i) => getComputedStyle(document.getElementById(i)).visibility === 'hidden')"), 'while a first coin is read, no number of the made-up pool stands under its name, whatever is pressed', v);
    await paste('nonsense'); await sleep(400); await back('something that is no coin, pasted meanwhile'); 
    await go('/bag'); await ev("document.querySelectorAll('#rp-try button')[1].click()"); await sleep(400); await type('coins', '5k', 200); ok(!(await T('big')).trim(), 'a bag typed meanwhile waits', await T('big'));
    await settle('$P27'); await sleep(200); ok(await T('now') === '5k $P27' && /^your bag/.test(await T('say')) && await T('big') === '81.216 sol', 'and is weighed when the coin lands', [await T('now'), await T('big')]);
    mode = ''; await ev('history.back()'); await sleep(500); await paste(CURVE); await sleep(900); await back('back to the bare page, then a paste that is refused');
    mode = '';

    // the ways in
    await go('/bag', false); await sleep(500); for (const [p, id] of [['/replay', 'rp-bag'], ['/sandwich', 'sw-bag']]) { await go(`${p}/${P27}`); await until(`document.getElementById('${id}').getAttribute('href') !== '/bag'`, 5000); const href = await ev(`document.getElementById('${id}').getAttribute('href')`); ok(href === `/bag/${P27}`, `${p} leads here with its coin`, href); }

    // less motion: the same answer, and the drawing stands still
    await s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }); await go(`/bag/${CALM}`); await settle('$calm');
    const look = () => ev("(() => { const c = document.getElementById('bg-sack'); return c.toDataURL().length + c.toDataURL().slice(-400); })()"), p1 = await look(); await sleep(500); ok(await look() === p1 && await T('big') === '0.9673 sol', 'less motion: nothing moves by itself');
    ok(!errors.length, 'no script errors', errors);
    ws.close();
  } finally {
    clearTimeout(limit); stop(); await sleep(400);
    try { rmSync(prof, { recursive: true, force: true }); } catch {}
  }
  console.log(`bag page: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
