// A shared fee replay's preview, and a shared sandwich check's, offline: the card drawn on the server for every kind of result and every kind of name;
// /replay/<coin>, the page with that coin's preview lines (injection, bad addresses, old links); and the picture's
// function (built as it ships): where it reads and nowhere else, when it answers with the general picture, what it
// keeps, how long it waits.
import { build } from 'esbuild';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { drawCard, cardDate, CARD } from '../web-src/coin-card.mjs';
import { sayReplay, coinName, coinIn, shareUrl, sandwichUrl, bagUrl } from '../web-src/coin-words.mjs';
import { replayCoin, EXAMPLES, isAddress } from '../web-src/coin-replay.mjs';
import { readTrades } from '../web-src/coin-reader.mjs';
import { layout, pace } from '../web-src/shadow-river.mjs';
import { SHIPPED } from '../web-src/shadow.mjs';
import { decode, fromHex } from '../client/math.mjs';
import { Raster } from '../web-src/raster.mjs';
import { COINS, real, upstreamOf } from './coin-chain.mjs';
import { linkPicture } from '../tools/replay-og.mjs';
import { drawSandwichCard, SIZE } from '../web-src/sandwich-card.mjs';
import { readPool } from '../web-src/sandwich.mjs';
import { askOf, sayAttack, attackOn, checkBuy, sayCheck, adviceFor, ASK } from '../web-src/sandwich-words.mjs';
import { pumpVenue, calmVenue } from '../web-src/sandwich.mjs';
import { createHash } from 'node:crypto';
import { askOf as bagOf, readBagCoin, sayBag } from '../web-src/bag-words.mjs';
import { sellBag, coinsWorth } from '../web-src/bag.mjs';
import { drawBagCard, standsOf } from '../web-src/bag-card.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), read = (p) => readFileSync(join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}`); if (c) pass++; else fail++; };
const CALM = COINS.calm.mint, V4 = decode(fromHex(SHIPPED[4])), HTML = read('web/replay.html'), SANDWICH = read('web/sandwich.html'), BAG = read('web/bag.html');
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
let made = 0; const newMint = () => { for (;;) { const m = CALM.slice(0, 36) + [...'0000'].map((_, i) => B58[Math.floor(++made / 7 ** i + i * 11) % 58]).join('') + 'pump'; if (isAddress(m)) return m; } };

// ---- the functions, built as tools/calm-api-build.mjs builds them
const OUT = (n) => join(ROOT, 'data', 'cache', `${n}-${process.pid}.mjs`), CARD_JS = OUT('replay-card'), PAGE_JS = OUT('replay-page');
mkdirSync(dirname(CARD_JS), { recursive: true });
const node = { bundle: true, format: 'esm', platform: 'node', target: ['node20'], minify: true, logLevel: 'warning', banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } };
await build({ ...node, entryPoints: [join(ROOT, 'web-src', 'replay-card.mjs')], outfile: CARD_JS, define: { __CALM_REPLAY__: JSON.stringify({ mint: CALM }) } });
await build({ ...node, entryPoints: [join(ROOT, 'web-src', 'replay-page.mjs')], outfile: PAGE_JS, define: { __CALM_REPLAY_HTML__: JSON.stringify(HTML), __CALM_SANDWICH_HTML__: JSON.stringify(SANDWICH), __CALM_BAG_HTML__: JSON.stringify(BAG) } });
process.on('exit', () => { for (const f of [CARD_JS, PAGE_JS]) rmSync(f, { force: true }); });
let copy = 0; const fresh = async (f) => (await import(`${pathToFileURL(f).href}?${++copy}`)).default; // a new instance each time
const { cardOf } = await import(pathToFileURL(CARD_JS).href);
let ips = 0; // each request from a caller of its own, unless it says
const ask = async (h, url, { method = 'GET', headers = {}, ip = `10.1.${(++ips >> 8) & 255}.${ips & 255}` } = {}) => {
  const res = { headers: {}, statusCode: 200, setHeader(k, v) { this.headers[k.toLowerCase()] = String(v); }, end(b) { this.body = b; this.done = true; } };
  await h({ method, url, headers: { 'x-forwarded-for': ip, ...headers } }, res);
  return res;
};
const inflated = (b) => { const d = []; for (let o = 8; o < b.length; o += 12 + b.readUInt32BE(o)) if (b.toString('latin1', o + 4, o + 8) === 'IDAT') d.push(b.subarray(o + 8, o + 8 + b.readUInt32BE(o))); return inflateSync(Buffer.concat(d)); };
const sizeOf = (b) => (b?.subarray(1, 4).toString() === 'PNG' ? `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}` : 'none');

// ---- real coins, as the API gives them
const bodies = [];
for (const name of Object.keys(COINS)) {
  const c = real(name), t = await readTrades({ page: async (o) => upstreamOf(c.txs, [], true)(o), mint: c.mint, pool: c.pool, rule: V4 });
  if (t.state === 'ok') bodies.push({ ...t, mint: c.mint, symbol: name, name: `${name} coin`, rule: { v: 4, hex: SHIPPED[4] }, at: Math.floor(Date.now() / 1000) });
}
const drawnOf = (body) => { const r = replayCoin(body); return r && { r, s: sayReplay(r, body) }; };
const good = bodies.filter((b) => drawnOf(b)?.s), BODY = good.find((b) => b.mint === CALM) || good[0];
ok(good.length >= 2, `${good.length} real coins to draw`);

// ---- the card
{
  /** The card, and the box of every text on it, as really set. */
  const paint = (say, L, mint = CALM) => {
    const c = new Raster(CARD.width, CARD.height), out = [], w = new Proxy(c, { get: (o, k) => (k === 'fillText' ? (v, x, y) => { const n = o.measureText(v).width, size = Number(/([\d.]+)px/.exec(o.font)[1]), x0 = o.textAlign === 'right' ? x - n : x; out.push({ v, x0, x1: x0 + n, y0: y - size * 0.73, y1: y }); o.fillText(v, x, y); } : typeof o[k] === 'function' ? o[k].bind(o) : o[k]), set: (o, k, v) => { o[k] = v; return true; } });
    drawCard(w, { say, L, date: '22 dec 2026 utc', mint });
    return { c, out, has: (v) => out.some((t) => t.v === v) };
  };
  const clear = ({ out }) => out.every((a) => a.x0 >= 40 && a.x1 <= CARD.width - 40 && a.y0 >= 42 && a.y1 <= 620) && out.every((a, i) => out.every((b, j) => j <= i || a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0));
  const px = (c, x, y) => [...c.px.slice((y * CARD.width + x) * 3, (y * CARD.width + x) * 3 + 3)];
  for (const b of good) {
    const { r, s } = drawnOf(b), p = paint(s, layout(r.done, r.rule, pace(r.done)), b.mint);
    ok(clear(p) && p.has(s.big) && p.has(s.of) && p.has(`${s.verdict}.`) && p.has(s.calm) && p.has(s.pump), `${b.symbol}: "${s.big} ${s.of} ${s.verdict}", with room round every word in the real font`);
  }
  const { r, s } = drawnOf(BODY), L = layout(r.done, r.rule, pace(r.done)), base = { ...s, hot: false, ranged: false, low: false, times: '', rates: '', paid: true, pump: '1.25%', pumpPpm: 12_500 };
  const states = {
    lower: base, higher: { ...base, hot: true, verdict: 'would have paid a higher fee', calm: '4.2%', calmPpm: 42_000, calmLow: 42_000 },
    ranged: { ...base, ranged: true, big: '1,519 to 1,770', of: 'of 2,000 trades', calm: '0.0976 to 0.0989%', calmLow: 900, calmPpm: 989 },
    quiet: { ...base, low: true, times: '19x', still: true, calm: '0.0653%', calmPpm: 653, calmLow: 653, top: '0.0653%', topPpm: 653 },
    'every rate': { ...base, rates: '0.05 to 0.75%', pump: '0.05 to 0.75%', paid: false }, 'long numbers': { ...base, big: '10,519 to 11,770', of: 'of 12,000 trades', hot: true, verdict: 'would have paid a higher fee', window: '12,000 trades over 142.5 days', top: '0.0653%' },
  };
  const all = Object.fromEntries(Object.entries(states).map(([k, v]) => [k, paint(v, L)]));
  for (const [k, p] of Object.entries(all)) ok(clear(p), `${k}: nothing touches, nothing leaves the card`);
  ok(px(all.higher.c, 760, 197)[0] > 200 && px(all.lower.c, 760, 197)[2] > 190 && px(all.lower.c, 1000, 287).every((v, i) => Math.abs(v - [243, 226, 190][i]) < 2), 'the bars are in their colours: red when calm\u2019s rule asks for more');
  ok(!all.lower.has('19x') && !all['every rate'].out.some((t) => /^pumpswap 0/.test(t.v)), 'the ratio only where the rule stayed below, no line for a fee that was not one fee');
  // the ratio stands between the two lines only where nothing runs through it: a rule that stays below pumpswap's and still moves
  const flat = { width: 1200, col: new Float32Array(1201).fill(653) }, spiky = { width: 1200, col: Float32Array.from({ length: 1201 }, (_, x) => (x % 90 < 6 ? 9_880 : 653)) }, late = { width: 1200, col: Float32Array.from({ length: 1201 }, (_, x) => (x > 800 ? 9_880 : 653)) };
  const full = { width: 1200, col: new Float32Array(1201).fill(9_880) }, over = 'pumpswap\u2019s median over calm\u2019s', ratio = (say, l) => { const q = paint(say, l); return q.has(say.times) && q.has(over) && clear(q); };
  const none1 = (say, l) => { const q = paint(say, l); return !q.has(say.times) && !q.has(over) && clear(q); };
  ok(ratio(states.quiet, flat) && ratio(states.quiet, late) && none1(states.quiet, spiky) && none1({ ...states.quiet, times: '1.3x', calm: '0.988%', calmPpm: 9_880, calmLow: 9_880 }, full), 'the ratio is left out where the water would run through it, or the two lines are too close for it');
  // real trades in a deeper pool, where the rule stays low and still moves
  const deeper = (b, k) => { const F = b.tape.fields, at = [F.indexOf('quote'), F.indexOf('base')]; return { ...b, tape: { ...b.tape, rows: b.tape.rows.map((x) => x.map((v, i) => (at.includes(i) ? Math.round(v * k) : v))) }, warm: { ...b.warm, rows: b.warm.rows.map(([x, e, a]) => [x, e, Math.floor(a / k)]) } }; };
  let deep = 0, hit = 0;
  for (const b of good) for (const k of [2, 4, 8, 20, 200]) {
    const d = drawnOf(deeper(b, k)); if (!d?.s?.low) continue;
    Object.assign(d.s, { times: '4.6x', rates: '' }); // these tapes are short, so their medians are ranges and give no ratio of their own
    const l = layout(d.r.done, d.r.rule, pace(d.r.done)), q = paint(d.s, l), t = q.out.filter((x) => x.v === d.s.times || x.v === over), wet = (x0, x1, y1) => { const top = Math.max(...l.col.slice(Math.floor((x0 / 1200) * l.width), Math.ceil((x1 / 1200) * l.width) + 1)); return 392 + 174 * (1 - Math.log(Math.max(450, top) / 450) / Math.log((d.s.pumpPpm * 1.6) / 450)) < y1; };
    deep++; if (t.some((x) => wet(x.x0, x.x1, x.y1))) hit++;
  }
  ok(deep >= 3 && hit === 0, `${deep} real rivers that stay below pumpswap's fee: no water behind the words`);
  // a name from the chain
  const NAMES = { cjk: ['狗狗币', '狗'], emoji: ['🐸 frog 🐸', '🐸'], rtl: ['مرحبا', 'שלום'], bidi: ['\u202egpj.exe', 'a\u202eb'], markup: ['<img src=x onerror=alert(1)>', '"><script>'], wide: ['W'.repeat(400), '@'.repeat(90)], stacked: ['z\u0351\u036b\u0343\u036a\u0302\u036b\u033d\u034f', 'Z\u0351\u036b\u0343'], junk: ['\ufffd\ufffd', '\ud83d'], blank: ['\u200b\u2060', '   '], odd: [{ a: 1 }, 7] };
  for (const [k, [name, symbol]] of Object.entries(NAMES)) { const png = cardOf({ ...BODY, name, symbol }); ok(sizeOf(png) === '1200x675', `a name of ${k} still gives a card`); }
  const same = (a, b) => Buffer.compare(cardOf({ ...BODY, ...a }), cardOf({ ...BODY, ...b })) === 0, none = { name: null, symbol: null };
  ok(same({ name: '狗狗币', symbol: '🐸' }, none) && same({ name: '狗狗币' }, { name: null }) && !same({}, none), 'a name the font cannot write is left out whole, and the address stands in its place');
  const long = { ...base, ...coinName({ symbol: 'W'.repeat(60), name: `<img src=x onerror=1> ${'W'.repeat(90)}`, mint: CALM }) }, p = paint(long, L), q = paint({ ...base, ...coinName({ mint: CALM }) }, L);
  ok(clear(p) && p.out.filter((t) => t.v === '5jC1…pump').length === 1 && q.out.filter((t) => t.v === '5jC1…pump').length === 1, 'a name as wide as they come is cut, and the coin\u2019s own address is on every card once');
  ok([null, {}, [], 'x', { state: 'quiet' }, { state: 'ok' }, { ...BODY, mint: 'x' }, { ...BODY, tape: null }, { ...BODY, rule: { v: 4, hex: 'zz' } }, { ...BODY, tape: { ...BODY.tape, rows: BODY.tape.rows.slice(0, 5) } }].every((b) => cardOf(b) === null), 'no result, no card: a refusal, half an answer or too few trades');
  // the picture for a coin with no card: no coin's numbers, and the file is what the drawing gives
  const plain = [], c0 = Raster.prototype.fillText; Raster.prototype.fillText = function (v, x, y) { plain.push(v); return c0.call(this, v, x, y); };
  let link; try { link = linkPicture(); } finally { Raster.prototype.fillText = c0; }
  ok(plain.length >= 6 && !plain.some((v) => /\d|\$|median/.test(v)) && plain.includes('a what-if, not income'), `the picture for a coin without a card has no number on it: ${plain.join(' / ')}`);
  ok(Buffer.compare(inflated(link.png()), inflated(readFileSync(join(ROOT, 'web', 'assets', 'replay-link-og.png')))) === 0, 'and web/assets/replay-link-og.png is that picture (node tools/replay-og.mjs)');
  ok(cardDate(Date.UTC(2026, 11, 22, 23, 59) / 1000) === '22 dec 2026 utc', 'the day on the card is written as the page writes it');
  let best = Infinity, size = 0; for (let i = 0; i < 5; i++) { const t0 = performance.now(); size = cardOf(BODY).length; best = Math.min(best, performance.now() - t0); }
  ok(best < 700 && size < 600_000, `a card takes ${best.toFixed(0)} ms from trades to png, ${(size / 1024).toFixed(0)} kB`);
}

// ---- the sandwich check's card: three real coins as the live API gave them on 21 Dec 2026
const TAPES = JSON.parse(read('tests/fixtures/sandwich-tapes.json')), SAND = ['calm', 'p27', 'usff'].map((k) => TAPES[k]);
{
  // sharing code with the replay's card has not moved a pixel of it: what these three gave before there was a second one
  const WAS = { calm: 'c82f79b8bd3f81146b016275c01db1c3995869351bed91f3e35ec1a0f80cf5ba', p27: 'f0c080e3d39cb3975977fa139fd38bcf98b870e5629eb5e50831b009d3ded386', usff: '4f21ce8f44b1251f12c55dff9e8fdee3cf2f5838bf38a066cb6283f287f2afd1' };
  ok(Object.entries(WAS).every(([k, h]) => createHash('sha256').update(inflated(cardOf(TAPES[k]))).digest('hex') === h), 'the replay card of three saved coins is the one it was, to the pixel');
  const paint = (ask, mint = CALM) => {
    const c = new Raster(SIZE.width, SIZE.height), out = [], w = new Proxy(c, { get: (o, k) => (k === 'fillText' ? (v, x, y) => { const n = o.measureText(v).width, size = Number(/([\d.]+)px/.exec(o.font)[1]), x0 = o.textAlign === 'right' ? x - n : x; out.push({ v, x0, x1: x0 + n, y0: y - size * 0.73, y1: y }); o.fillText(v, x, y); } : typeof o[k] === 'function' ? o[k].bind(o) : o[k]), set: (o, k, v) => { o[k] = v; return true; } });
    drawSandwichCard(w, { ...ask, date: '22 dec 2026 utc', mint });
    return { c, out, has: (v) => out.some((t) => t.v === v) };
  };
  // nor has the bag check moved a pixel of this one
  const THEN = { calm: '6e7850dbc838aece7c0e67a5fccef33634dcff919a1e07f1267b3904fb0efd19', p27: 'a511220a222075e072a6a11bf3a026b565cd5450de5590d0eebf7d1a67e2321f', usff: '7d19d14f79474911f61b5fa3d8d3f7358a66a70a5220d98b9e151438c9490d9c' };
  ok(Object.entries(THEN).every(([k, h]) => { const c = paint(askOf(readPool(TAPES[k]), TAPES[k]), TAPES[k].mint).c, png = inflated(cardOf(TAPES[k], 'sandwich')); return createHash('sha256').update(c.px).digest('hex') === h && Buffer.compare(png, inflated(c.png())) === 0; }), 'the sandwich card of three saved coins is the one it was, to the pixel');
  const BUN = [650, 906, 100, 540], cut = (v) => v.endsWith('…');
  const clear = ({ out }) => out.every((a) => a.x0 >= 40 && a.x1 <= SIZE.width - 40 && a.y0 >= 42 && a.y1 <= SIZE.height - 40 && (a.x1 <= BUN[0] || a.x0 >= BUN[1] || a.y1 <= BUN[2] || a.y0 >= BUN[3])) && out.every((a, i) => out.every((b, j) => j <= i || a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0));
  // X lays the page's title over the bottom left: nothing but the site's own address may be under it
  const covered = ({ out }) => out.filter((a) => a.x0 < 420 && a.y1 > SIZE.height - 90).map((a) => a.v).join();
  for (const b of SAND) {
    const view = readPool(b), ask = askOf(view, b), p = paint(ask, b.mint), { s } = ask, hit = s.kind === 'hit';
    ok(clear(p) && p.has(s.big) && p.has(hit ? 'from a 1 sol buy at a 10% limit.' : 'a 1 sol buy at a 10% limit') && p.has(hit ? 'is the most a bot could take' : 'is not worth attacking.') && covered(p) === 'calmpool.fun/sandwich' && !p.out.some((t) => cut(t.v)), `${s.label}: "${s.big}", its buy and its limit, with room round every word`);
    // the same numbers as the page's own check of that buy
    const venues = { pump: pumpVenue(view.rates), calm: calmVenue(view.rule), pool: view.pool }, full = sayCheck(checkBuy(venues, ASK.buy, ASK.limit), { body: b, view, advice: adviceFor(venues.pump, view.pool, ASK.buy), drift: [] });
    ok(['big', 'verdict', 'less', 'kind', 'caption'].every((k) => full[k] === s[k]) && full.three.join() === s.three.join(), `${s.label}: what /sandwich says of 1 sol at 10%`);
  }
  // odd buys, limits and names: numbers of every length still leave room
  const view = readPool(TAPES.calm), at = (buy, limit, more = {}) => { const a = attackOn({ pump: pumpVenue(view.rates), pool: view.pool }, buy, limit); return a && { a, s: { ...sayAttack(a, { body: { ...TAPES.calm, ...more }, view }), ...more.say } }; };
  const odd = [at(1n, 1000), at(123_456_789n, 77), at(1_234_567_890_123n, 5000), at(999_999_999_999n, 4999), at(ASK.buy, 0), at(ASK.buy, 1000, { say: { big: '123,456.789 sol' } }), at(ASK.buy, 1000, { say: { big: 'less than 0.00001 sol' } }), at(ASK.buy, 1000, { symbol: 'W'.repeat(60), name: `<img src=x onerror=1> ${'W'.repeat(90)}` }), at(ASK.buy, 1000, { symbol: 'W'.repeat(60), name: null }), at(ASK.buy, 1000, { symbol: null, name: null })];
  ok(odd.filter(Boolean).length >= 9 && odd.filter(Boolean).every((x) => { const p = paint(x); return clear(p) && covered(p) === 'calmpool.fun/sandwich'; }), 'a buy of one unit, one of 1,234 sol, long numbers, the widest names: nothing touches, nothing leaves the card');
  const png = cardOf(TAPES.calm, 'sandwich'), same = (a, b) => Buffer.compare(cardOf({ ...TAPES.calm, ...a }, 'sandwich'), cardOf({ ...TAPES.calm, ...b }, 'sandwich')) === 0;
  ok(sizeOf(png) === '1200x630' && png.length < 600_000 && Buffer.compare(png, cardOf(TAPES.calm)) !== 0, `it is a 1200 x 630 png, ${(png.length / 1024).toFixed(0)} kB`);
  ok(same({ name: '狗狗币', symbol: '🐸' }, { name: null, symbol: null }) && !same({}, { name: null, symbol: null }) && sizeOf(cardOf({ ...TAPES.calm, name: '"><script>', symbol: '\u202egpj' }, 'sandwich')) === '1200x630', 'a name the font cannot write is left out here too');
  ok([null, {}, 'x', { state: 'quiet' }, { state: 'ok' }, { ...TAPES.calm, mint: 'x' }, { ...TAPES.calm, tape: null }, { ...TAPES.calm, rule: { v: 4, hex: 'zz' } }].every((b) => cardOf(b, 'sandwich') === null), 'no answer, no card');
}

// ---- the bag check's card, of the same three coins
{
  const paint = (ask, mint = CALM) => {
    const c = new Raster(SIZE.width, SIZE.height), out = [], w = new Proxy(c, { get: (o, k) => (k === 'fillText' ? (v, x, y) => { const n = o.measureText(v).width, size = Number(/([\d.]+)px/.exec(o.font)[1]), x0 = o.textAlign === 'right' ? x - n : x; if (o.fillStyle !== 'rgba(4,18,30,.5)') out.push({ v, x0, x1: x0 + n, y0: y - size * 0.73, y1: y }); o.fillText(v, x, y); } : typeof o[k] === 'function' ? o[k].bind(o) : o[k]), set: (o, k, v) => { o[k] = v; return true; } });
    drawBagCard(w, ask ? { ...ask, date: '22 dec 2026 utc', mint } : undefined);
    return { c, out, bags: boxes(ask ? 1 + ask.more.length : 1), has: (v) => out.some((t) => t.v === v) };
  };
  // the words round the bags stay off them, and the bags off each other; only a share and its two words stand on one
  const boxes = (n) => standsOf(n).map(({ cx, y, h }) => [cx - h / 2, cx + h / 2, y - h * 0.215, y + h]), ON = /^((under )?[\d.]+%|you get|at most)$/;
  const clear = ({ out, bags }) => out.every((a) => a.x0 >= 40 && a.x1 <= SIZE.width - 40 && a.y0 >= 42 && a.y1 <= SIZE.height - 40 && (ON.test(a.v) ? bags.some(([x0, x1, y0, y1]) => a.x0 > x0 && a.x1 < x1 && a.y0 > y0 && a.y1 < y1) : bags.every(([x0, x1, y0, y1]) => a.x1 <= x0 || a.x0 >= x1 || a.y1 <= y0 || a.y0 >= y1))) && out.every((a, i) => out.every((b, j) => j <= i || a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0));
  const covered = ({ out }) => out.filter((a) => a.x0 < 420 && a.y1 > SIZE.height - 90).map((a) => a.v).join();
  for (const b of SAND) {
    const view = readPool(b), ask = bagOf(view, b), p = paint(ask, b.mint), { s } = ask;
    ok(clear(p) && p.has(s.paid) && p.has('is what the pool would pay') && p.has('for a bag the screen shows at 1 sol.') && p.has(s.full) && p.has('you get') && p.has('1 sol bag') && ask.more.length === 2 && ask.more.every((m) => p.has(m.paid) && p.has(`${m.screen} bag`) && p.has(m.full) && m.limit === '') && covered(p) === 'calmpool.fun/bag' && !p.out.some((t) => t.v.endsWith('\u2026')), `${s.label}: "${s.paid}" for 1 sol on the screen, with room round every word`);
  }
  const view = readPool(TAPES.calm), at = (coins, more = {}, says = {}) => { const body = { ...TAPES.calm, ...more }, coin = readBagCoin(body, view), s = { ...sayBag(sellBag(view.pool, view.rates, coins), coin), ...says }; return { ...bagOf(view, body), s, more: [s, s] }; }, big = (sol) => coinsWorth(view.pool, BigInt(sol) * 1_000_000_000n);
  const odd = [at(1n), at(big(1), {}, { paid: '18,446,744.1 sol' }), at(big(1_000_000)), at(big(1), { symbol: 'W'.repeat(60), name: `<img src=x onerror=1> ${'W'.repeat(90)}` }), at(big(1), { symbol: null, name: null })];
  ok(odd.every((x) => { const p = paint(x); return clear(p) && covered(p) === 'calmpool.fun/bag'; }), 'a bag of one unit, one a million sol wide, long numbers, the widest names: nothing touches, nothing leaves the card');
  // one size, a clear gap between them, and well inside the card; and a bag its pool would refuse is not said to be paid
  ok([1, 2, 3].every((n) => { const b = boxes(n); return new Set(standsOf(n).map((x) => `${x.y} ${x.h}`)).size === 1 && b.every(([x0, x1, y0, y1], i) => x0 > 582 && x1 < 1136 && y0 > 110 && y1 < 520 && (!i || x0 - b[i - 1][1] >= 20)); }), 'one, two or three bags of one size, with room between them');
  for (const [v, says, you] of [['47910000000', 'is about the most the pool could pay', 'at most'], ['17581680123', 'is what the pool would pay', 'you get']]) { const b = { ...TAPES.calm, virtualQuote: v, supply: '919613084826546' }, ask = bagOf(readPool(b), b), p = paint(ask); ok(clear(p) && p.has(says) && p.has(you) && p.has(ask.s.paid) && (you === 'you get' ? p.has('50 sol bag') && p.has('24.161 sol') && !p.has('100 sol bag') : ask.more.length === 0), `with ${v} lamports of the pool virtual: "${ask.s.paid} ${says}"`, p.out.map((t) => t.v)); }
  const g = paint(null); ok(g.out.length === 8 && g.out.every((t) => t.y1 > 560 || t.y0 < 80 || t.x1 < 690) && !g.out.some((t) => /\d|\$/.test(t.v)) && covered(g) === 'calmpool.fun/bag', `and no number and no coin on it: ${g.out.map((t) => t.v).join(' / ')}`);
  const png = cardOf(TAPES.calm, 'bag'), same = (a, b) => Buffer.compare(cardOf({ ...TAPES.calm, ...a }, 'bag'), cardOf({ ...TAPES.calm, ...b }, 'bag')) === 0;
  ok(sizeOf(png) === '1200x630' && png.length < 600_000 && Buffer.compare(png, paint(bagOf(view, TAPES.calm)).c.png()) === 0, `it is a 1200 x 630 png, ${(png.length / 1024).toFixed(0)} kB`);
  ok(same({ name: '狗狗币', symbol: '🐸' }, { name: null, symbol: null }) && !same({}, { name: null, symbol: null }) && sizeOf(cardOf({ ...TAPES.calm, name: '"><script>', symbol: '\u202egpj' }, 'bag')) === '1200x630', 'a name the font cannot write is left out here too');
  ok([null, {}, 'x', { state: 'quiet' }, { state: 'ok' }, { ...TAPES.calm, mint: 'x' }, { ...TAPES.calm, tape: null }, { ...TAPES.calm, rule: { v: 4, hex: 'zz' } }].every((b) => cardOf(b, 'bag') === null), 'no answer, no card');
}

// ---- nothing but the site is ever asked
const calls = [], timeout0 = AbortSignal.timeout; let answer = () => { throw new Error('asked for something'); }, waits = [];
globalThis.fetch = async (url, o = {}) => { calls.push({ url: String(url), headers: o.headers || {} }); return answer(String(url), o); };
AbortSignal.timeout = (ms) => { waits.push(ms); return timeout0.call(AbortSignal, 80); };
setInterval(() => {}, 1000); // a timeout alone does not keep node running
const json = (b, o = {}) => new Response(typeof b === 'string' ? b : JSON.stringify(b), { status: o.status || 200, headers: { 'content-type': 'application/json; charset=utf-8', ...o.headers } });
const ENV = ['CALM_CARD_KEY', 'CALM_REPLAY_RPC_URL', 'CALM_INDEX_RPC_URL', 'CALM_RPC_URL', 'CALM_CARD_ORIGIN', 'CALM_SITE_ORIGIN', 'VERCEL_ENV', 'VERCEL_URL', 'VERCEL_AUTOMATION_BYPASS_SECRET'], env = (o = {}) => { for (const k of ENV) delete process.env[k]; Object.assign(process.env, o); calls.length = 0; waits = []; };
env();

// ---- /replay/<coin>
{
  const h = await fresh(PAGE_JS), r = await ask(h, `/api/gt/replay-page?mint=${CALM}`), t = r.body;
  const meta = (p, x = t) => [...x.matchAll(new RegExp(`<meta (?:property|name)="${p}" content="([^"]*)">`, 'g'))].map((m) => m[1]).join('|');
  ok(r.statusCode === 200 && r.headers['content-type'] === 'text/html; charset=utf-8' && /s-maxage=\d{4,}/.test(r.headers['cache-control']) && /max-age=0/.test(r.headers['cache-control']), 'a coin\u2019s page is html, kept at the edge until the next deploy');
  ok(meta('og:image') === `https://calmpool.fun/api/gt/replay-card?mint=${CALM}` && meta('twitter:image') === meta('og:image') && meta('og:url') === `https://calmpool.fun/replay/${CALM}` && new URL(meta('og:image')).host === new URL(meta('og:image', HTML)).host && meta('twitter:card') === 'summary_large_image', 'its preview is that coin\u2019s card, on the host the page already names');
  ok(meta('og:title') === 'fee replay: 5jC1…pump on calm\'s fee rule' && meta('twitter:title') === meta('og:title') && !/undefined|\0|\x01/.test(t), 'its title names the coin by its short address');
  ok(meta('og:image:alt') === 'calm\'s fee replay: a coin\'s pumpswap trades put through calm\'s fee rule, drawn as a river', 'the picture\u2019s words are true of the card and of the picture that stands in for it');
  const lines = HTML.split('\n'), now = t.split('\n'), diff = lines.flatMap((l, i) => (l === now[i] ? [] : [l]));
  ok(now.length === lines.length && diff.length === 6 && diff.every((l) => /^<meta (property|name)="(og:(image|image:alt|url|title)|twitter:(image|title))"/.test(l)), 'every other byte is web/replay.html\u2019s');
  ok((await ask(h, `/replay/${CALM}`)).body === t && (await ask(h, `/replay/${CALM}?utm_source=x&fbclid=%3Cscript%3E`)).body === t && (await ask(h, `/api/gt/replay-page?mint=${CALM}&fbclid=1`)).body === t, 'the same page whichever way the rewrite hands the address over, and whatever else is on the link');
  const evil = ['', 'x', `${CALM}x`, CALM.slice(0, 30), `${CALM}"><script>alert(1)</script>`, `${CALM}%22%3E%3Cscript%3E`, `%3Cscript%3Ealert(1)%3C/script%3E`, '%00', '%', '%E0%A4%A', '..%2f..%2fetc%2fpasswd', `${CALM}%0d%0aset-cookie:a=b`, 'https://evil.example/', '//evil.example', `\u202e${CALM}`, '0OIl'.repeat(11), '1'.repeat(44), 'x'.repeat(9000), `${CALM},${CALM}`, 'constructor', '__proto__'];
  const rs = []; for (const e of evil) for (const u of [`/replay/${e}`, `/api/gt/replay-page?mint=${e}`]) rs.push(await ask(h, u));
  ok(rs.every((x) => x.statusCode === 307 && ['/replay?coin=', `/replay/${CALM}`].includes(x.headers.location) && !x.body), `${rs.length} bad addresses and injections: all sent to /replay, and nothing of them but a checked address`);
  const to = async (e) => (await ask(h, `/replay/${e}`)).headers.location, link = encodeURIComponent(`https://pump.fun/coin/${CALM}`);
  ok((await Promise.all([`${CALM}.`, `${CALM})`, `${CALM},`, `%35${CALM.slice(1)}`, link, encodeURIComponent(link), `${CALM}%0a`].map(to))).every((l) => l === `/replay/${CALM}`), 'a link with something round its address goes to that coin');
  ok((await Promise.all(['nope', CALM.toLowerCase(), `${CALM}x`, `${CALM},${EXAMPLES[0][1]}`].map(to))).every((l) => l === '/replay?coin=') && coinIn(new URL('https://x/replay?coin=')) === '', 'one with no coin in it, or two, goes where the page says so');
  const other = newMint(), two = await ask(h, `/api/gt/replay-page?mint=${CALM}&mint=${other}`), path = await ask(h, `/replay/${CALM}?mint=${other}`);
  ok(two.headers.location === '/replay?coin=' && path.body === t && (await ask(h, '/api/gt/replay-page')).statusCode === 307, 'two coins on one link are no coin; the path is what counts');
  const seen = new Set(); for (let i = 0; i < 300; i++) { const m = newMint(), b = (await ask(h, `/replay/${m}`)).body; if (b.split(m).length === 4 && !b.replaceAll(m, '').includes('\0')) seen.add(m); }
  ok(seen.size >= 250, 'the address goes in as it is, in the three places it belongs');
  const head = await ask(h, `/replay/${CALM}`, { method: 'HEAD' }), post = await ask(h, `/replay/${CALM}`, { method: 'POST' });
  ok(head.statusCode === 200 && head.body === undefined && post.statusCode === 405, 'HEAD gets the headers, anything but a read is refused');
  ok(calls.length === 0 && !/fetch\(/.test(read('web-src/replay-page.mjs')), 'and none of it read anything');
  const { preparePage } = await import(pathToFileURL(PAGE_JS).href).then((m) => (m.preparePage ? m : { preparePage: null }));
  const refuses = (x) => { try { preparePage(x); return false; } catch { return true; } };
  ok(preparePage && refuses('') && refuses(HTML.replace(/<meta property="og:url"[^>]*>/, '')) && refuses(HTML.replace('</head>', '<meta property="og:url" content="x"></head>')), 'a page whose preview lines are missing or doubled stops the function from loading, so a build that broke them shows');
}

// ---- /sandwich/<coin>
{
  const h = await fresh(PAGE_JS), r = await ask(h, `/api/gt/replay-page?mint=${CALM}&of=sandwich`), t = r.body;
  const meta = (p, x = t) => [...x.matchAll(new RegExp(`<meta (?:property|name)="${p}" content="([^"]*)">`, 'g'))].map((m) => m[1]).join('|');
  ok(r.statusCode === 200 && meta('og:image') === `https://calmpool.fun/api/gt/replay-card?mint=${CALM}&amp;of=sandwich` && meta('twitter:image') === meta('og:image') && meta('og:url') === `https://calmpool.fun/sandwich/${CALM}` && meta('og:title') === 'sandwich check: 5jC1…pump on pumpswap' && meta('twitter:title') === meta('og:title') && meta('og:image:height') === '630', 'a shared check\u2019s preview is that coin\u2019s own card, under its own address and title');
  const lines = SANDWICH.split('\n'), now = t.split('\n'), diff = lines.flatMap((l, i) => (l === now[i] ? [] : [l]));
  ok(now.length === lines.length && diff.length === 7 && diff.every((l) => /^<meta (property|name)="(og:(image|image:alt|image:height|url|title)|twitter:(image|title))"/.test(l)) && !/undefined|\0|\x01/.test(t), 'every other byte is web/sandwich.html\u2019s');
  ok((await ask(h, `/sandwich/${CALM}`)).body === t && (await ask(h, `/sandwich/${CALM}?buy=0.1&limit=3&x=%3Cscript%3E`)).body === t && (await ask(h, `/api/gt/replay-page?mint=${CALM}&of=sandwich&buy=5`)).body === t, 'the same page whatever buy and limit are on the link: they are the page\u2019s own business');
  const evil = ['', 'x', `${CALM}x`, `${CALM}"><script>alert(1)</script>`, `${CALM}%22%3E%3Cscript%3E`, '%00', '%', '..%2f..%2fetc%2fpasswd', `${CALM}%0d%0aset-cookie:a=b`, '//evil.example', `\u202e${CALM}`, 'x'.repeat(9000), '__proto__'], rs = [];
  for (const e of evil) for (const u of [`/sandwich/${e}`, `/api/gt/replay-page?mint=${e}&of=sandwich`]) if (u !== '/sandwich/') rs.push(await ask(h, u));
  ok(rs.every((x) => x.statusCode === 307 && ['/sandwich?coin=', `/sandwich/${CALM}`].includes(x.headers.location) && !x.body), `${rs.length} bad addresses: all sent to /sandwich, and nothing of them but a checked address`);
  const to = async (q) => (await ask(h, `/sandwich/${CALM}.${q}`)).headers.location;
  ok(await to('?buy=0.1&limit=3') === `/sandwich/${CALM}?buy=0.1&limit=3` && await to('?buy=%0d%0ax&limit=1e9') === `/sandwich/${CALM}` && await to('?limit=5&next=//evil.example') === `/sandwich/${CALM}?limit=5`, 'a link with something round its address keeps its buy and limit when they are plain numbers');
  ok((await ask(h, `/replay/${CALM}`)).body.includes('fee replay: 5jC1') && calls.length === 0, 'the replay\u2019s links are not changed by it, and none of it read anything');
  const v = JSON.parse(read('web/vercel.json')).rewrites.find((x) => x.source === '/sandwich/:mint'), at = (u) => coinIn(new URL(u, 'https://x'));
  ok(v?.destination === '/api/gt/replay-page?mint=:mint&of=sandwich' && sandwichUrl('https://calmpool.fun', CALM) === `https://calmpool.fun/sandwich/${CALM}` && sandwichUrl('', CALM, { buy: '0.1', limit: '3' }) === `/sandwich/${CALM}?buy=0.1&limit=3` && at(`/sandwich/${CALM}?buy=1`) === CALM && at(`/sandwich/${CALM}/`) === CALM && at(`/sandwich?coin=${CALM}&buy=2`) === CALM && at('/sandwich') === null, 'vercel.json sends /sandwich/<coin> to it, and the page finds its coin in the new address and in the old one');
  ok(![...SANDWICH.matchAll(/\s(?:href|src)="([^"]*)"/g)].some((m) => !/^(\/|#|https:\/\/)/.test(m[1])) && !/url\((?!["']?(\/|data:|#|%23))/.test(read('web/assets/sandwich.css')), 'nothing on it is linked relative to its address');
}

// ---- /bag/<coin>
{
  const h = await fresh(PAGE_JS), r = await ask(h, `/api/gt/replay-page?mint=${CALM}&of=bag`), t = r.body;
  const meta = (p, x = t) => [...x.matchAll(new RegExp(`<meta (?:property|name)="${p}" content="([^"]*)">`, 'g'))].map((m) => m[1]).join('|');
  ok(r.statusCode === 200 && meta('og:image') === `https://calmpool.fun/api/gt/replay-card?mint=${CALM}&amp;of=bag` && meta('twitter:image') === meta('og:image') && meta('og:url') === `https://calmpool.fun/bag/${CALM}` && meta('og:title') === 'bag check: 5jC1…pump on pumpswap' && meta('twitter:title') === meta('og:title') && meta('og:image:height') === '630', 'a shared bag check\u2019s preview is that coin\u2019s own card, under its own address and title');
  const lines = BAG.split('\n'), now = t.split('\n'), diff = lines.flatMap((l, i) => (l === now[i] ? [] : [l]));
  ok(now.length === lines.length && diff.length === 6 && diff.every((l) => /^<meta (property|name)="(og:(image|image:alt|url|title)|twitter:(image|title))"/.test(l)) && !/undefined|\0|\x01/.test(t), 'every other byte is web/bag.html\u2019s');
  ok((await ask(h, `/bag/${CALM}`)).body === t && (await ask(h, `/bag/${CALM}?bag=5&x=%3Cscript%3E`)).body === t, 'the same page whatever else is on the link');
  const evil = ['', 'x', `${CALM}x`, `${CALM}"><script>alert(1)</script>`, `${CALM}%22%3E%3Cscript%3E`, '%00', '%', '..%2f..%2fetc%2fpasswd', `${CALM}%0d%0aset-cookie:a=b`, '//evil.example', `\u202e${CALM}`, 'x'.repeat(9000), '__proto__'], rs = [];
  for (const e of evil) for (const u of [`/bag/${e}`, `/api/gt/replay-page?mint=${e}&of=bag`]) if (u !== '/bag/') rs.push(await ask(h, u));
  ok(rs.every((x) => x.statusCode === 307 && ['/bag?coin=', `/bag/${CALM}`].includes(x.headers.location) && !x.body), `${rs.length} bad addresses: all sent to /bag, and nothing of them but a checked address`);
  ok((await ask(h, `/bag/${CALM}.?bag=7&buy=1`)).headers.location.startsWith(`/bag/${CALM}`) && calls.length === 0, 'and none of it read anything');
  const v = JSON.parse(read('web/vercel.json')).rewrites.find((x) => x.source === '/bag/:mint'), at = (u) => coinIn(new URL(u, 'https://x'));
  ok(v?.destination === '/api/gt/replay-page?mint=:mint&of=bag' && at(bagUrl('', CALM, '5')) === CALM && at(`/bag/${CALM}/`) === CALM && at(`/bag?coin=${CALM}`) === CALM && at('/bag') === null, 'vercel.json sends /bag/<coin> to it, and the page finds its coin in the address');
  ok(![...BAG.matchAll(/\s(?:href|src)="([^"]*)"/g)].some((m) => !/^(\/|#|https:\/\/)/.test(m[1])) && !/url\(/.test(read('web/assets/bag.css')), 'nothing on it is linked relative to its address');
}

// ---- the address on the site
{
  const v = JSON.parse(read('web/vercel.json')), rw = v.rewrites.find((x) => x.source === '/replay/:mint');
  ok(rw?.destination === '/api/gt/replay-page?mint=:mint' && v.headers.some((x) => x.source === '/(.*)' && x.headers.some((k) => k.key === 'Content-Security-Policy' && /default-src 'self'/.test(k.value))), 'vercel.json sends /replay/<coin> to it, under the site\u2019s own content policy');
  const at = (u) => coinIn(new URL(u, 'https://x'));
  ok(shareUrl('https://calmpool.fun', CALM) === `https://calmpool.fun/replay/${CALM}` && at(shareUrl('', CALM)) === CALM && at(`/replay/${CALM}/`) === CALM && at(`/replay?coin=${CALM}`) === CALM && at(`/replay/${CALM}?coin=x`) === CALM && at('/replay') === null && at('/replay/') === null && at('/replay?coin=') === '', 'the page finds its coin in the new address and in the old one');
  const src = read('web-src/coin-page.mjs'), box = read('web-src/coin-box.mjs'); // the box is shared with /sandwich, the address is not
  ok(!/\?coin=/.test(src + box) && /link: \(mint\) => shareUrl\('', mint\)/.test(src) && /coinIn\(location\)/.test(box) && /pushState\(null, '', link\(mint\)\)/.test(box), 'copy link and the address bar use the new one');
  ok(![...HTML.matchAll(/\s(?:href|src)="([^"]*)"/g)].some((m) => !/^(\/|#|https:\/\/)/.test(m[1])) && !/url\((?!["']?(\/|data:|#|%23))/.test(read('web/assets/replay.css') + read('web/assets/calm.css') + read('web/assets/shadow.css')), 'nothing on the page is linked relative to its address, so the deeper path changes nothing');
}

// ---- the picture
const URL_ = (m) => `/api/gt/replay-card?mint=${m}`, general = (r) => r.statusCode === 307 && r.headers.location === '/assets/replay-link-og.png' && !r.body;
const secOf = (r) => Number(/s-maxage=(\d+)/.exec(r.headers['cache-control'])?.[1] ?? 0);
const fits = (u) => ({ ...BODY, mint: new URL(u).searchParams.get('mint'), at: Math.floor(Date.now() / 1000) });
{
  env(); answer = (u) => json(fits(u));
  const h = await fresh(CARD_JS), m = newMint(), r = await ask(h, URL_(m));
  ok(r.statusCode === 200 && r.headers['content-type'] === 'image/png' && sizeOf(r.body) === '1200x675' && Number(r.headers['content-length']) === r.body.length, 'a coin\u2019s card is a 1200 x 675 png');
  ok(calls.length === 1 && calls[0].url === `https://calmpool.fun/api/gt/replay?mint=${m}` && waits.join() === '4500', 'drawn from one read of the site\u2019s own answer, with 4.5 s to come');
  ok(secOf(r) >= 299 && secOf(r) <= 300 && /stale-while-revalidate/.test(r.headers['cache-control']), 'kept at the edge as long as the trades are');
  ok(Buffer.compare((await ask(h, URL_(m))).body, r.body) === 0 && calls.length === 1, 'and by the instance: asked again, nothing is read');
  const house = await ask(h, URL_(EXAMPLES[0][1])), calm = await ask(h, URL_(CALM));
  ok(secOf(house) >= 899 && secOf(calm) >= 899, 'calm and the page\u2019s examples are kept longer, as their trades are');
  const tapeSrc = read('web-src/coin-tape.mjs'), cardSrc = read('web-src/replay-card.mjs');
  ok(/TTL = \{ ok: 300,/.test(tapeSrc) && /HOUSE_TTL = 900/.test(tapeSrc) && /TTL = 300, HOUSE_TTL = 900/.test(cardSrc), 'the two files agree on how long that is');
  answer = (u) => json({ ...fits(u), at: Math.floor(Date.now() / 1000) - 200 });
  const older = await ask(h, URL_(newMint())); answer = (u) => json({ ...fits(u), stale: true }); const stale = await ask(h, URL_(newMint()));
  ok(secOf(older) <= 101 && secOf(older) >= 60 && secOf(stale) === 30, 'trades already part way through their time, or marked old, are kept for less');
}
{
  // where it reads: fixed by the deployment, whatever a request says
  const from = async (e, headers = {}) => { env(e); answer = (u) => json(fits(u)); const r = await ask(await fresh(CARD_JS), URL_(newMint()), { headers }); return { r, at: calls.map((c) => new URL(c.url).origin).join(), h: calls[0]?.headers || {} }; };
  const spoof = { host: 'evil.example', 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'http', forwarded: 'host=evil.example', referer: 'https://evil.example/', origin: 'https://evil.example', 'x-vercel-deployment-url': 'evil.example' };
  ok((await from({}, spoof)).at === 'https://calmpool.fun' && (await from({ CALM_SITE_ORIGIN: 'https://www.calmpool.fun/' }, spoof)).at === 'https://www.calmpool.fun', 'no header moves it');
  const pre = await from({ VERCEL_ENV: 'preview', VERCEL_URL: 'calm-abc123.vercel.app', CALM_SITE_ORIGIN: 'https://calmpool.fun', VERCEL_AUTOMATION_BYPASS_SECRET: 's3cret' }, spoof);
  ok(pre.at === 'https://calm-abc123.vercel.app' && pre.h['x-vercel-protection-bypass'] === 's3cret', 'a preview deployment reads itself');
  const prod = await from({ VERCEL_ENV: 'production', VERCEL_URL: 'calm-abc123.vercel.app', VERCEL_AUTOMATION_BYPASS_SECRET: 's3cret' });
  ok(prod.at === 'https://calmpool.fun' && !('x-vercel-protection-bypass' in prod.h), 'production reads the site, and sends no secret');
  // whom the picture is for goes along, signed: the reader's part is in tests/coin-tape.mjs
  const RPC = 'https://rpc.example/?api-key=TOPSECRET', sig = await from({ CALM_RPC_URL: RPC }, { 'x-forwarded-for': '198.51.100.7, 10.0.0.1', 'x-calm-card': 'forged' }), wild = await from({ CALM_CARD_KEY: 'k' }, { 'x-forwarded-for': 'a b\r\nx: y' });
  ok(/^[0-9a-f]{64} 198\.51\.100\.7$/.test(sig.h['x-calm-card']) && !/TOPSECRET|rpc\.example/.test(JSON.stringify(sig.h)) && / unknown$/.test(wild.h['x-calm-card']) && !('x-calm-card' in pre.h), 'the read says whom it is for, signed, with nothing of the key in it; without a key it says nothing');
  const odd = await from({ VERCEL_ENV: 'preview', VERCEL_URL: 'evil.example/x?' }), bad = await from({ CALM_CARD_ORIGIN: 'https://a@evil.example' });
  ok(odd.at === '' && general(odd.r) && bad.at === '' && general(bad.r), 'an address of its own that makes no sense is not guessed at: the general picture');
}
{
  // the site answers on www. too: one step there, and only there
  env(); const seen = []; let to = (u) => u.replace('//calmpool', '//www.calmpool');
  answer = (u) => { seen.push(u); return u.startsWith('https://calmpool.fun') ? new Response('', { status: 308, headers: { location: to(u) } }) : json(fits(u)); };
  const h = await fresh(CARD_JS), a = await ask(h, URL_(newMint())), b = await ask(h, URL_(newMint()));
  ok(a.statusCode === 200 && b.statusCode === 200 && seen.map((u) => new URL(u).host).join() === 'calmpool.fun,www.calmpool.fun,www.calmpool.fun', 'the site\u2019s own redirect to www. is followed once and remembered');
  for (const [what, f] of Object.entries({ 'another host': () => 'https://evil.example/api/gt/replay?mint=x', 'a look-alike host': (u) => u.replace('//', '//www.evil.'), 'plain http': (u) => u.replace('https://calmpool', 'http://www.calmpool'), 'another path': () => 'https://www.calmpool.fun/other', nowhere: () => '', nonsense: () => 'http://[' })) {
    to = f; seen.length = 0; const r = await ask(await fresh(CARD_JS), URL_(newMint()));
    ok(general(r) && seen.length === 1, `a redirect to ${what} is not followed`);
  }
}
{
  // no result: the general picture, briefly, never an error
  const cases = { 'not a coin': [{ state: 'not-token' }, 60], 'a pool\u2019s address': [{ state: 'not-token', coin: CALM }, 60], 'on the curve': [{ state: 'on-curve' }, 60], 'too few trades': [{ state: 'quiet' }, 60], 'a broken tape': [{ state: 'gapped' }, 60], 'a busy reader': [{ state: 'busy', retryAfter: 5 }, 0, 503], 'a reader that is down': [{ state: 'down' }, 0, 503], 'another coin\u2019s trades': [{ ...BODY, mint: newMint() }, 60], 'trades that make no sense': [(u) => ({ ...fits(u), tape: { fields: ['x'], rows: [[1]] } }), 60], 'an empty answer': [{}, 0], 'null': ['null', 0], 'half an answer': ['{"state":"ok"', 0] };
  env();
  for (const [what, [b, sec, status = 200]] of Object.entries(cases)) { answer = (u) => json(typeof b === 'function' ? b(u) : b, { status }); const r = await ask(await fresh(CARD_JS), URL_(newMint())); ok(general(r) && secOf(r) === sec && (sec > 0 || r.headers['cache-control'] === 'no-store'), `${what}: the general picture, ${sec ? `for ${sec} s` : 'not kept, so it cannot replace a good card at the edge'}`); }
  const other = { 'a page instead of json': () => new Response('<html>', { headers: { 'content-type': 'text/html' } }), 'no connection': () => { throw new TypeError('fetch failed https://calmpool.fun'); }, 'an answer without end': () => new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1 << 20).fill(32)); } }), { headers: { 'content-type': 'application/json' } }), 'no answer in time': (_, o) => new Promise((_, no) => o.signal.addEventListener('abort', () => no(o.signal.reason))), 'one that stops half way': (_, o) => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(9)); o.signal.addEventListener('abort', () => c.error(o.signal.reason)); } }), { headers: { 'content-type': 'application/json' } }) };
  const said = [], log0 = console.log; let n = 0;
  for (const [what, f] of Object.entries(other)) { answer = f; const h = await fresh(CARD_JS), m = newMint(); console.log = (...a) => said.push(a.join(' ')); let r; try { r = await ask(h, URL_(m)); } finally { console.log = log0; } if (general(r) && r.headers['cache-control'] === 'no-store') n++; else ok(false, what); }
  ok(n === 5, `${Object.keys(other).join(', ')}: the general picture, not kept`);
  ok(said.length === 3 && said.every((s) => /^calm-card-error \w+$/.test(s)), 'and the log has the kind of error only, never an address');
}
{
  // the request itself
  env(); answer = (u) => json(fits(u));
  const h = await fresh(CARD_JS), bad = ['/api/gt/replay-card', '/api/gt/replay-card?mint=', URL_('x'), URL_(`${CALM}<script>`), URL_('https://evil.example/'), URL_(`${CALM}/../../x`), '//', URL_('1'.repeat(44))], rs = [];
  for (const u of bad) rs.push(await ask(h, u));
  ok(rs.every(general) && calls.length === 0, 'no address in it: the general picture, and nothing is read');
  const odd = [`${URL_(CALM)}&x=1`, `/api/gt/replay-card?x=1&mint=${CALM}`, `${URL_(CALM)}&mint=${newMint()}`, `/api/gt/replay-card?mint=%35${CALM.slice(1)}`], os = []; for (const u of odd) os.push(await ask(h, u));
  ok(os.every((r) => r.statusCode === 308 && r.headers.location === URL_(CALM) && secOf(r) > 0) && calls.length === 0, 'extra parameters and escapes are sent to the one address that is kept, without a read');
  const cross = await ask(h, URL_(newMint()), { headers: { 'sec-fetch-site': 'cross-site' } });
  ok(general(cross) && cross.headers['cache-control'] === 'no-store' && calls.length === 0, 'another site\u2019s page cannot spend a read through it, and what it gets is not kept for others');
  ok((await ask(h, URL_(newMint()), { headers: { 'sec-fetch-site': 'same-origin' } })).statusCode === 200 && (await ask(h, URL_(CALM), { method: 'POST' })).statusCode === 405, 'the page itself can ask, and only to read');
  const head = await ask(h, URL_(CALM), { method: 'HEAD' }); ok(head.statusCode === 200 && head.body === undefined && Number(head.headers['content-length']) > 1000, 'HEAD gets the headers');
}
{
  // many at once, and what an instance holds
  env(); let open; const gate = new Promise((r) => { open = r; }); answer = async (u) => { await gate; return json(fits(u)); };
  const h = await fresh(CARD_JS), one = newMint(), five = Array.from({ length: 5 }, () => ask(h, URL_(one))), rest = Array.from({ length: 8 }, () => ask(h, URL_(newMint())));
  await new Promise((r) => setTimeout(r, 5)); open();
  const a = await Promise.all(five), b = await Promise.all(rest);
  ok(a.every((r) => r.statusCode === 200) && calls.filter((c) => c.url.includes(one)).length === 1, 'five asking for one coin share one read and one drawing');
  ok(calls.length === 6 && b.filter((r) => r.statusCode === 200).length === 5 && b.filter((r) => general(r) && r.headers['cache-control'] === 'no-store').length === 3, 'six coins are read at a time; the rest get the general picture, not kept');
  // one caller has part of the room, and a card that is held needs none of it
  let open2; const gate2 = new Promise((x) => { open2 = x; }); answer = (u) => json(fits(u));
  const held = newMint(); await ask(h, URL_(held)); answer = async (u) => { await gate2; return json(fits(u)); };
  const many = Array.from({ length: 6 }, () => ask(h, URL_(newMint()), { ip: '6.6.6.6' })), others = Array.from({ length: 2 }, () => ask(h, URL_(newMint())));
  await new Promise((x) => setTimeout(x, 5)); calls.length = 0;
  const still = await ask(h, URL_(held)); ok(still.statusCode === 200 && secOf(still) > 200 && calls.length === 0, 'with six reads open, a card already drawn is still given');
  const now1 = Date.now; Date.now = () => now1() + 400_000; const oldOne = await ask(h, URL_(held)); Date.now = now1; ok(oldOne.statusCode === 200 && secOf(oldOne) === 30 && calls.length === 0, 'and so is one past its time, for a little');
  open2(); const m6 = await Promise.all(many), o2 = await Promise.all(others);
  ok(m6.filter((x) => x.statusCode === 200).length === 4 && o2.every((x) => x.statusCode === 200), 'one caller has four of the six at most');
  answer = () => json({ state: 'not-token' }); calls.length = 0; for (let i = 0; i < 30; i++) await ask(h, URL_(newMint()), { ip: '2001:db8:1:2::9' });
  ok(calls.length === 20 && (await ask(h, URL_(newMint()))).statusCode === 307 && calls.length === 21, 'and twenty cards a minute that are not held here; another caller is not held back');
  answer = (u) => json(fits(u)); for (let i = 0; i < 12; i++) await ask(h, URL_(newMint()));
  calls.length = 0; await ask(h, URL_(one)); ok(calls.length === 1, 'the cards an instance holds are few: the oldest goes');
  // a coin drawn before, and a reader that is busy now
  const now0 = Date.now, first = await ask(h, URL_(one)); let add = 0; Date.now = () => now0() + add;
  add = 400_000; answer = () => json({ state: 'busy' }, { status: 503 }); const kept = await ask(h, URL_(one));
  answer = () => { throw new TypeError('down'); }; const down = await ask(h, URL_(one)), log0 = console.log;
  ok(Buffer.compare(kept.body, first.body) === 0 && secOf(kept) === 30 && Buffer.compare(down.body, first.body) === 0, 'while the reader is busy or down the last card stands, with its own day on it');
  answer = () => json({ state: 'gapped' }); const gone = await ask(h, URL_(one)); add = 4_000_000; answer = () => json({ state: 'busy' }, { status: 503 }); const late = await ask(h, URL_(one));
  ok(general(gone) && general(late), 'but not when the coin itself has no result now, nor after an hour'); Date.now = now0; console.log = log0;
}
{
  // the sandwich check's picture: the same function, the same rules
  env(); answer = (u) => json({ ...TAPES.calm, mint: new URL(u).searchParams.get('mint'), at: Math.floor(Date.now() / 1000) });
  const h = await fresh(CARD_JS), m = newMint(), S = (x) => `${URL_(x)}&of=sandwich`, r = await ask(h, S(m)), bare = (x) => x.statusCode === 307 && x.headers.location === '/assets/sandwich-og.png' && !x.body;
  ok(r.statusCode === 200 && sizeOf(r.body) === '1200x630' && secOf(r) >= 299 && calls.length === 1 && calls[0].url === `https://calmpool.fun/api/gt/replay?mint=${m}`, 'a coin\u2019s check is a card too, from the same one read, kept as long');
  ok(Buffer.compare((await ask(h, S(m))).body, r.body) === 0 && calls.length === 1, 'asked again, nothing is read');
  const rep = await ask(h, URL_(m)); ok(sizeOf(rep.body) === '1200x675' && sizeOf((await ask(h, S(m))).body) === '1200x630', 'a coin\u2019s two cards are not taken for each other');
  const n0 = calls.length, odd = [`${S(CALM)}&x=1`, `/api/gt/replay-card?of=sandwich&mint=${CALM}`, `${S(CALM)}&of=x`], os = []; for (const u of odd) os.push(await ask(h, u));
  const no = await ask(h, `${URL_(CALM)}&of=nope`), proto = await ask(h, `${URL_(CALM)}&of=__proto__`);
  ok(os.every((x) => x.statusCode === 308 && x.headers.location === S(CALM)) && [no, proto].every((x) => x.statusCode === 308 && x.headers.location === URL_(CALM)) && calls.length === n0, 'one address each: any other spelling is sent there without a read');
  ok(bare(await ask(h, S('x'))) && bare(await ask(h, S(newMint()), { headers: { 'sec-fetch-site': 'cross-site' } })) && calls.length === n0, 'no coin, or another site\u2019s page: the check\u2019s general picture');
  answer = () => json({ state: 'quiet' }); const q = await ask(h, S(newMint())); answer = () => json({ state: 'busy' }, { status: 503 }); const busy = await ask(h, S(newMint()));
  ok(bare(q) && secOf(q) === 60 && bare(busy) && busy.headers['cache-control'] === 'no-store', 'a coin with no answer gives the general picture, a busy reader one that is not kept');
  const five = newMint(); answer = async (u) => json({ ...TAPES.calm, mint: new URL(u).searchParams.get('mint'), at: Math.floor(Date.now() / 1000) }); calls.length = 0; await Promise.all(Array.from({ length: 5 }, () => ask(h, S(five))));
  ok(calls.length === 1, 'five asking at once share one read');
  // and the bag check's: a third kind, from the same answer
  answer = (u) => json({ ...TAPES.calm, mint: new URL(u).searchParams.get('mint'), at: Math.floor(Date.now() / 1000) }); calls.length = 0;
  const G = (x) => `${URL_(x)}&of=bag`, b = newMint(), one = await ask(h, G(b)), again = await ask(h, G(b)), plain = (x) => x.statusCode === 307 && x.headers.location === '/assets/bag-og.png' && !x.body;
  ok(one.statusCode === 200 && sizeOf(one.body) === '1200x630' && calls.length === 1 && calls[0].url === `https://calmpool.fun/api/gt/replay?mint=${b}` && Buffer.compare(again.body, one.body) === 0 && Buffer.compare((await ask(h, S(b))).body, one.body) !== 0, 'a bag check\u2019s card is drawn from the same one read, and is not taken for the sandwich');
  const n1 = calls.length; ok((await ask(h, `${G(CALM)}&bag=5`)).headers.location === G(CALM) && plain(await ask(h, G('x'))) && calls.length === n1, 'its address is one, and no coin gives its general picture');
  answer = () => json({ state: 'quiet' }); const qb = await ask(h, G(newMint())); answer = () => json({ state: 'busy' }, { status: 503 }); const bb = await ask(h, G(newMint()));
  ok(plain(qb) && secOf(qb) === 60 && plain(bb) && bb.headers['cache-control'] === 'no-store', 'a coin with no answer gives the general picture, a busy reader one that is not kept');
}
{
  const src = read('web-src/replay-card.mjs'), hosts = [...new Set([...readFileSync(CARD_JS, 'utf8').matchAll(/https?:\/\/([\w.-]+)/g)].map((m) => m[1]))];
  ok((src.match(/fetch\(/g) || []).length === 1 && !/req\.headers\.host|forwarded/i.test(src) && !/web3|RPC/.test(src), 'one place in it reads anything, and it knows no upstream');
  // github.com: a link to a standard in quantum-core.mjs, whose key check the page's paste box uses; never fetched
  ok(hosts.every((x) => ['calmpool.fun', 'github.com', 'x'].includes(x)), `the built function names no other host (${hosts.join(', ')})`);
  const kb = (f) => statSync(f).size / 1024; ok(kb(CARD_JS) < 300 && kb(PAGE_JS) < 100, `small: the picture's function is ${kb(CARD_JS).toFixed(0)} kB, the page's ${kb(PAGE_JS).toFixed(0)} kB`);
}
console.log(`fee replay previews: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
