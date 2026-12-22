// "check any coin" on the home page, used: one headless Chrome on the built page, with the saved answers in place of the
// API. What only a browser shows: that opening the page and scrolling all of it asks the replay API for nothing, that
// the three cards and the two tools' own pages say the same, that nothing moves when an answer comes, what a slow, a
// refused and a failed read say, and that odd coins and long numbers fit a narrow phone. Offline: tests/checkup.mjs.
//
// Plain Node 22 and Chrome's DevTools protocol, as tests/sandwich-page.mjs. Run: node tests/checkup-page.mjs
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), PORT = 4940 + Math.floor(Math.random() * 200), BASE = `http://127.0.0.1:${PORT}`;
const TAPES = Object.values(JSON.parse(readFileSync(new URL('./fixtures/sandwich-tapes.json', import.meta.url), 'utf8'))).filter((t) => t.mint), [CALM, P27, USFF] = TAPES.map((t) => t.mint);
const GAP = 'So11111111111111111111111111111111111111112', CURVE = 'pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn', EVIL = '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN'; // any three addresses: the stand-in answers for them
const evil = { name: '<img src=x onerror="window.hit=1">\u202e W'.padEnd(400, 'W'), symbol: '"><script>window.hit=1</script>' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0, mode = '';
const ok = (c, m, seen) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}${c ? '' : ` ${JSON.stringify(seen)}`}`); if (c) pass++; else fail++; };
function answer(mint) {
  const t = TAPES.find((x) => x.mint === mint);
  if (mode === 'down') return [503, { state: 'down' }];
  if (mint === EVIL) return [200, { ...TAPES[0], mint, ...evil }];
  if (mint === GAP) return [200, { state: 'gapped', symbol: 'LONGTICKER12', error: 'x' }];
  if (!t) return [200, { state: 'on-curve', ...(mode === 'named' ? { symbol: 'PEPE' } : evil), error: 'x' }];
  return [200, t];
}

async function main() {
  const exe = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && existsSync(p));
  if (!exe) { console.log('check any coin, the page: no chrome found; set CHROME_PATH'); process.exit(1); }
  const server = spawn(process.execPath, ['tools/calm-serve.mjs', String(PORT)], { cwd: ROOT, env: { ...process.env, CALM_DEMO: 'true' }, stdio: 'ignore' });
  const prof = mkdtempSync(join(tmpdir(), 'calm-checkup-'));
  const chrome = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
  const stop = () => { try { chrome.kill(); } catch {} try { server.kill(); } catch {} };
  process.on('exit', stop);
  const limit = setTimeout(() => { console.log('FAIL  check any coin, the page: out of time'); process.exit(1); }, 420_000);
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(`${BASE}/how`)).ok) break; } catch {} await sleep(150); }
    let port = null;
    for (let i = 0; i < 100 && !port; i++) { try { port = readFileSync(join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { await sleep(100); } }
    const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl), wait = new Map(), errors = [], asked = [], files = [];
    await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
    let id = 0;
    const s = (method, params = {}) => new Promise((done) => { wait.set(++id, done); ws.send(JSON.stringify({ id, method, params })); });
    ws.onmessage = async (e) => {
      const m = JSON.parse(e.data);
      if (m.id) { wait.get(m.id)?.(m.result ?? m); wait.delete(m.id); return; }
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.slice(0, 200));
      if (m.method === 'Network.requestWillBeSent') files.push(m.params.request.url);
      if (m.method !== 'Fetch.requestPaused') return;
      const u = new URL(m.params.request.url); asked.push(u.pathname + u.search);
      if (u.pathname.endsWith('-card')) return s('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200 });
      if (mode === 'slow') await sleep(2500);
      const [code, body] = answer(u.searchParams.get('mint'));
      s('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: code, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from(JSON.stringify(body)).toString('base64') });
    };
    await s('Runtime.enable'); await s('Page.enable'); await s('Network.enable'); await s('Emulation.setFocusEmulationEnabled', { enabled: true });
    await s('Fetch.enable', { patterns: [{ urlPattern: '*/api/gt/replay?*' }, { urlPattern: '*/api/gt/replay-card?*' }] });
    const ev = async (x) => { const r = await s('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) errors.push(r.exceptionDetails.exception?.description?.slice(0, 200)); return r.result?.value; };
    const until = async (x, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ev(x)) return true; await sleep(60); } return false; };
    const size = (w, h) => s('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
    const go = async (path, ms = 700) => { await s('Page.navigate', { url: 'about:blank' }); await s('Page.navigate', { url: BASE + path }); await until("document.readyState === 'complete'"); await sleep(ms); };
    const home = async () => { await go('/'); await ev("document.documentElement.style.scrollBehavior = 'auto'; document.getElementById('check').scrollIntoView()"); await sleep(1300); };
    const card = (n) => ev(`Object.fromEntries(['big', 'of', 'line', 'rest'].map((k) => [k, document.querySelector('#ck-${n} [data-k=' + k + ']').textContent]))`);
    const ready = (sym) => until(`document.getElementById('ck-name').textContent === '${sym}' && document.getElementById('check').dataset.on && !document.querySelector('#rp-res.busy')`);
    const chip = (n) => ev(`document.querySelectorAll('#rp-try button')[${n}].click()`), msg = () => ev("document.getElementById('rp-msg').textContent");
    const paste = (text, sel) => ev(`(() => { const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(text)}); document.querySelector('${sel}').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);

    // the busiest page asks for nothing by itself
    for (const [w, h] of [[1280, 800], [390, 844]]) {
      await size(w, h); files.length = 0; await go('/', 1500);
      const tall = await ev("(async () => { document.documentElement.style.scrollBehavior = 'auto'; const H = document.documentElement.scrollHeight; for (let y = 0; y < H; y += innerHeight / 2) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 90)); } scrollTo(0, 0); return H; })()");
      await sleep(900);
      ok(tall > 5000 && !asked.length && files.length > 10 && !files.some((f) => /\/checkup-[A-Z0-9]+\.js|api\/gt\/replay/.test(f)), `${w} wide, opened and scrolled from end to end (${tall} px): no request to the replay API, and the check\u2019s own script not loaded`, [asked, tall]);
    }

    // the way in from the top
    await size(1280, 800); await go('/', 1200);
    const inHero = await ev("(() => { const r = document.querySelector('.h-check').getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; })()");
    await ev("document.querySelector('.h-check').click()"); await sleep(1800);
    const seen = await ev("(() => { const r = document.getElementById('rp-input').getBoundingClientRect(); return [r.top, r.bottom, innerHeight]; })()");
    ok(inHero && seen[0] > 60 && seen[1] < seen[2] && !asked.length, 'the link in the hero is on the first screen and lands on the paste box, and still nothing is asked', seen);

    // the same words as the tools, and nothing moves
    const boxes = () => ev("['.rp-field', '#ck-1', '#ck-2', '#ck-3', '#liquidity'].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return [Math.round(r.top - document.getElementById('check').getBoundingClientRect().top), Math.round(r.height)].join(' '); }).join()"); // from the section's top: what is above it is still loading
    const said = {};
    for (const [w, h] of [[1280, 800], [1024, 768], [900, 700], [390, 844], [360, 740]]) {
      await size(w, h); await home(); const idle = await boxes(); mode = 'slow'; await chip(0); await sleep(1300); const loading = await boxes(), line = await msg(), strip = await ev("document.getElementById('ck-name').textContent"); mode = '';
      ok(/finding|reading/.test(line) && strip === '$calm' && await ev("document.getElementById('rp-go').textContent") === 'reading…', `${w} wide: while it reads it says so, and whose trades`, [line, strip]);
      await ready('$calm'); await sleep(300); const a = await boxes(); said.$calm = [await card(1), await card(2), await card(3)];
      await chip(1); await ready('$P27'); await sleep(200); const b = await boxes(); said.$P27 = [await card(1), await card(2), await card(3)];
      await chip(2); await ready('$USFF'); await sleep(200); const c = await boxes(); said.$USFF = [await card(1), await card(2), await card(3)];
      ok(new Set([idle, loading, a, b, c]).size === 1, `${w} wide: the cards and the page under them stay where they are, from before the first ask to the third coin`, [idle, loading, a, b, c]);
    }
    // a refusal takes the same room, whatever it says, before the first answer and after
    for (const [w, h] of [[1280, 800], [390, 844], [360, 740], [320, 640]]) {
      await size(w, h); await home(); const seen = [await boxes()], no = [];
      const refuse = async (mint, m = '') => { mode = m; await ev(`document.getElementById('rp-input').value = '${mint}'; document.getElementById('rp-form').requestSubmit()`); await until("document.getElementById('rp-msg').dataset.kind === 'no'"); await sleep(120); seen.push(await boxes()); no.push(await msg()); mode = ''; };
      await refuse(CURVE); await refuse(CURVE, 'named'); await refuse(GAP); await chip(0); await ready('$calm'); await sleep(200); seen.push(await boxes());
      await refuse(CURVE); await refuse(CURVE, 'named'); await refuse(GAP);
      ok(new Set(seen).size === 1 && no.every((t) => !/below is/.test(t)) && /^\$PEPE:/.test(no[1]) && /^\$LONGTICKER12:.*try again$/.test(no[2]), `${w} wide: a refusal moves nothing either, before the first answer and after`, [seen, no]);
    }
    // the answer is on screen when it comes, in every window
    for (const [w, h] of [[1366, 650], [1280, 600], [390, 844], [360, 640], [640, 360], [720, 450], [844, 390]]) {
      await size(w, h); await home(); await chip(0); await ready('$calm'); await sleep(900);
      const at = await ev("(() => { const e = (q) => document.querySelector(q).getBoundingClientRect(), bar = document.querySelector('.dock')?.getBoundingClientRect(); return [document.querySelector('header').getBoundingClientRect().bottom, e('#ck-name').top, e('#ck-1 .ck-big').bottom, e('#ck-1 .ck-line').bottom, bar && bar.height && bar.top < innerHeight ? bar.top : innerHeight]; })()");
      ok(at[1] >= Math.min(at[0], 76) - 1 && at[2] > at[1] && at[3] > at[2] && at[3] <= at[4], `${w} x ${h}: the coin\u2019s name, the first number and its sentence are in view`, at);
    }
    asked.length = 0;
    await size(1280, 800); await home(); await chip(1); await ready('$P27'); ok(asked.join() === `/api/gt/replay?mint=${P27}`, 'three answers are one request', asked);
    await chip(1); await sleep(500); ok(asked.length === 1, 'and the same coin again is none', asked);
    for (const [sym, mint] of [['$calm', CALM], ['$P27', P27], ['$USFF', USFF]]) {
      await go(`/replay/${mint}`); await until("document.querySelector('#rp-res:not(.wait):not(.busy)')"); await sleep(1400);
      const r = await ev("['n', 'of', 'verdict', 'rest'].map((k) => document.getElementById('rp-' + k).textContent)");
      await go(`/sandwich/${mint}`); await until("document.querySelector('#rp-res:not(.wait):not(.busy)')"); await sleep(400);
      const w = await ev("['big', 'verdict', 'less'].map((k) => document.getElementById('sw-' + k).textContent)"), [one, two] = said[sym];
      ok([one.big, one.of, one.line, one.rest].join('|') === r.join('|') && [two.big, two.line, two.rest].join('|') === w.join('|'), `${sym}: the cards say what /replay and /sandwich say: ${one.big} ${one.of}, ${two.big}`, [said[sym], r, w]);
    }
    await go(`/sandwich/${CALM}#sw-how`); await until("document.querySelector('#rp-res:not(.wait):not(.busy)')"); await sleep(400);
    ok(await ev("document.getElementById('sw-how').open && Math.abs(document.getElementById('sw-how').getBoundingClientRect().top) < 300") && /0\.02% stays in the pool/.test(await ev("document.getElementById('sw-lp').textContent")), 'the third card\u2019s link opens on how the split is read, for that coin');

    // what is pasted, and where
    await size(1280, 800); await go('/', 900); asked.length = 0;
    await paste(P27, 'body'); await sleep(500); ok(!asked.length, 'a paste at the top of the page is not taken for a check', asked);
    await home(); await paste(`https://pump.fun/coin/${USFF}`, 'body'); await ready('$USFF');
    ok(asked.join() === `/api/gt/replay?mint=${USFF}` && await ev('location.pathname + location.search') === '/', 'one in the section is, a link as well, and the page\u2019s address stays its own', asked);
    await home(); asked.length = 0; await paste('hello there', '#rp-input'); await until("document.getElementById('rp-msg').dataset.kind === 'no'");
    ok(!asked.length && !(await ev("document.getElementById('check').dataset.on")) && (await msg()).length > 20 && await ev("document.getElementById('rp-go').textContent") === 'check', 'no coin in it: it says so in the box\u2019s own words, asks nothing, and the section is as it was', await msg());
    await home(); asked.length = 0; await ev("[2, 0, 1].forEach((n) => document.querySelectorAll('#rp-try button')[n].click())"); await ready('$P27'); await sleep(400);
    ok(asked.join() === `/api/gt/replay?mint=${P27}`, 'three presses before the script is there: the last one counts', asked);
    await ev("window.copied = ''; navigator.clipboard.writeText = async (t) => { window.copied = t; }; document.querySelector('#ck-2 .ck-copy').click()"); await sleep(200);
    ok(await ev('copied') === `${BASE}/sandwich/${P27}` && asked.at(-1) === `/api/gt/replay-card?mint=${P27}&of=sandwich` && await ev("document.querySelector('#ck-1 .ck-go').getAttribute('href')") === `/replay/${P27}`, 'copy link gives the tool\u2019s own share link for the coin, and the links keep the coin', await ev('copied'));

    // typed by hand: nobody is told off halfway, and nothing is asked before the whole address is there
    await home(); asked.length = 0; await ev("document.getElementById('rp-input').focus()"); const told = [];
    for (const [i, c] of [...USFF].entries()) { await s('Input.insertText', { text: c }); await sleep(i > 29 ? 160 : 5); if (i > 29 && i < USFF.length - 1) told.push([await ev("document.getElementById('rp-msg').dataset.kind + document.getElementById('rp-go').textContent"), asked.length].join()); }
    ok(new Set(told).size === 1 && told[0] === 'tipcheck,0' && await ready('$USFF') && asked.length === 1, 'an address typed letter by letter: no word before it is whole, then its answer', [told, asked]);

    // refusals
    await home(); await chip(1); await ready('$P27');
    await ev(`document.getElementById('rp-input').value = '${CURVE}'; document.getElementById('rp-form').requestSubmit()`); await until("document.getElementById('rp-msg').dataset.kind === 'no'");
    ok(/still on pump\.fun\u2019s curve/.test(await msg()) && !/below is/.test(await msg()) && await ev("document.getElementById('ck-name').textContent") === '$P27' && (await card(1)).big === said.$P27[0].big && !(await ev('window.hit')), 'a coin on the curve is refused by name, and the cards say whose they still are', await msg());
    await home(); mode = 'down'; await chip(0); await until("document.getElementById('rp-msg').dataset.kind === 'no'"); const down = await msg(), was = await ev("Boolean(document.getElementById('check').dataset.on || document.getElementById('check').dataset.reading)");
    ok(/the trades could not be read just now/.test(down) && !/below is/.test(down) && !was, 'a reader that is down: said in the box\u2019s words, and the section is as it was', down);
    mode = ''; await ev("document.querySelector('#rp-msg button').click()"); ok(await ready('$calm'), 'and "try again" does');

    // a narrow phone: hostile names, long numbers
    await size(360, 740); await home(); await ev(`document.getElementById('rp-input').value = '${EVIL}'; document.getElementById('rp-form').requestSubmit()`); await until("document.getElementById('check').dataset.on && !document.querySelector('#rp-res.busy')"); await sleep(300);
    const wide = () => ev("(() => { const w = document.documentElement.clientWidth, sec = document.getElementById('check'); return [...(document.documentElement.scrollWidth > w ? ['page'] : []), ...[...sec.querySelectorAll('.ck-res *, .rp-ask *')].filter((e) => !e.closest('svg, .rp-sr, .ck-sea') && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().right > w - 12).map((e) => e.className || e.tagName)]; })()");
    const odd = await wide(); ok(!odd.length && !(await ev('window.hit')) && await ev("!document.querySelector('#check img, #check script')"), 'a name made of markup is text, and one as wide as they come stays in its place', odd);
    const over = [];
    for (const [n, big, of] of [[1, '1,519 to 1,770', 'of 12,000 trades'], [1, '1', 'of 20 trades'], [1, '12,000', 'of 12,000 trades'], [2, '123,456.789 sol', ''], [2, 'less than 0.00001 sol', ''], [3, 'under 0.01%', ''], [3, '100%', '']]) {
      await ev(`(() => { const c = document.querySelector('#ck-${n}'), b = c.querySelector('[data-k=big]'); b.textContent = '${big}'; c.querySelector('[data-k=of]').textContent = '${of}'; b.style.setProperty('--n', String('${big}'.length + '${of}'.length * 0.42)); })()`); await sleep(40);
      const fits = await ev(`(() => { const p = document.querySelector('#ck-${n} .ck-big'); return [p.scrollWidth, p.clientWidth]; })()`); if (fits[0] > fits[1] || (await wide()).length) over.push([big, of, fits]);
    }
    ok(!over.length, 'and numbers of every length fit their card at 360 px', over);
    const past = await ev(`[...document.querySelectorAll('.ck-card')].map((e) => { const r = e.getBoundingClientRect(), p = parseFloat(getComputedStyle(e).paddingRight); return Math.max(...[...e.querySelectorAll('.ck-foot > *, .ck-say, .ck-art')].filter((x) => x.offsetParent).map((x) => x.getBoundingClientRect().right)) - (r.right - p); })`);
    ok(past.length === 3 && past.every((x) => x <= 0.5), 'and nothing in a card reaches into its padding there, the two buttons in its foot included', past);
    ok(!errors.length, 'no script errors', errors);
    ws.close();
  } finally {
    clearTimeout(limit); stop(); await sleep(400);
    try { rmSync(prof, { recursive: true, force: true }); } catch {}
  }
  console.log(`check any coin, the page: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
