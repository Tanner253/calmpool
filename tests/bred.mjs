// "Bred for this pool": the pool test, the request function, the result's block, plate and share
// page, and the loop's queue (collect, pending, the daily cap, one pool end to end with stand-ins).
import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { breedCheck, current, bredHtml, bredText, bredSvg, chartSvg, dmOf, DAILY, galleryOf, galleryHtml, galleryText } from '../site-src/bred.mjs';
import handler, { resetLimits, LOG_TAG } from '../site-src/breed-api.mjs';
import { parseLogs, pending, bredToday, breedOne, hashOf, writeIndex, publishBoard } from '../loop/lib/breed-queue.mjs';
import * as G from '../engine/genome.mjs';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

const Q = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', Q2 = 'Fe7bpDYCs74GqiCUF14HwgUMToPKV1d9mDYVX5BTohFr';
const NOW = Date.parse('2026-12-19T12:00:00Z');
const candles = []; for (let t = 0; t < 1440; t++) candles.push([Math.floor(NOW / 1000) - 86400 + t * 60, 1, 1.01, 0.99, 1, 5]);
const data = (p = {}, more = {}) => ({ pool: { address: Q, name: 'T0 / SOL', dex: 'orca', tvlUsd: 1e6, vol24Usd: 2e6, quoteUsd: 100, feePct: null, baseSymbol: 'T0', quoteSymbol: 'SOL', createdAt: '2026-01-01T00:00:00Z', ...p }, candles, trades: [{ t: 1, usd: 100, side: 'buy' }], fetchedAt: Math.floor(NOW / 1000), ...more });

// --- the pool test: the board's bounds, in words
ok(breedCheck(data(), NOW) === '', `a deep, old, steady orca pool passes (${breedCheck(data(), NOW)})`);
ok(/\$25,000/.test(breedCheck(data({ tvlUsd: 9000 }), NOW)), 'under $25k of liquidity: named, with the figure');
ok(/34x its liquidity/.test(breedCheck(data({ tvlUsd: 1e5, vol24Usd: 3.4e6 }), NOW)), 'over 10x turnover a day');
ok(/can't be read from chain/.test(breedCheck(data({ dex: 'meteora-damm-v2' }), NOW)), 'a pool type whose fee is not read from chain');
ok(/under a day old/.test(breedCheck(data({ createdAt: new Date(NOW - 3600_000).toISOString() }), NOW)), 'a pool under a day old');
ok(/hours of trading/.test(breedCheck({ ...data(), candles: candles.slice(-720) }, NOW)), 'under 24 hours of history to replay');
ok(/10x/.test(breedCheck({ ...data(), candles: candles.map((c, i) => (i === 1000 ? [c[0], 1, 30, 0.5, 1, 5] : c)) }, NOW)), 'a price range over 10x');
ok(/no pool/.test(breedCheck({}, NOW)), 'no pool at all');

// --- a result's freshness
const at = Math.floor(NOW / 1000);
ok(current({ at }, NOW) && !current({ at: at - 8 * 86400 }, NOW), 'a result stands for a week');
ok(current({ at, skip: 'x' }, NOW) && !current({ at: at - 2 * 86400, skip: 'x' }, NOW), 'a pass-over is retried after a day');

// --- the block, the chart, the plate, the words
const genome = G.hexOf(G.flat(400));
const rec = { v: 1, q: Q, name: '<b>T0</b> / SOL', dex: 'orca', fee: 400, feeDynamic: true, at, gen: 1, hours: 48, eNet: 1200, fNet: 1000,
  bred: { net: 2350, flat: 1500, hours: 12, kept: false, genome, hash: hashOf(genome), describe: 'Fee 0.04% flat.', chart: { rule: [100, 200, -50, 300, 2000, 2700, 1800, 2900], flat: [90, 150, 40, 200, 1400, 1600, 1500, 1500], held: 2 } } };
const html = bredHtml(rec);
ok(!html.includes('<b>T0') && bredHtml({ v: 1, q: Q, name: '<b>T0</b>', at, skip: 'x' }).includes('&lt;b&gt;T0&lt;/b&gt;'), 'the pool name is escaped wherever it is shown');
ok(html.includes('Simulated on real trades, not a forecast') && html.includes('Want this as a live Eidos pool? DM @eidospf'), 'the disclaimer and the DM button');
ok(html.includes(`sha256 ${rec.bred.hash.slice(0, 16)}`) && html.includes('dynamic fee: base shown'), 'the genome hash and the dynamic-fee label');
ok(/earlier 36 hours/.test(html) && /last 12 hours/.test(html), 'the training and held-out lengths, from the windows');
ok(/\$8\.50 more than its flat 0\.04% fee/.test(bredText(rec).head), `the headline: held-out net against its own fee (${bredText(rec).head})`);
const svg = chartSvg(rec.bred);
ok((svg.match(/<rect /g) || []).length === 1 + 2 * 8 && svg.includes('held out'), 'the chart: two bars a window and the held-out band');
ok(!chartSvg(rec.bred, { labels: false }).includes('<text') && html.includes('k-held'), 'on the page the chart\'s words are in the caption, readable on a phone');
ok(bredHtml({ ...rec, bred: { ...rec.bred, kept: true, net: 1200 } }).includes('The gate kept Gen I'), 'the gate keeping Gen I is said');
ok(/flat 0\.04% fee did better/.test(bredText({ ...rec, bred: { ...rec.bred, net: 1000 } }).head), 'a loss is said plainly');
ok(bredHtml({ v: 1, q: Q, name: 'T0 / SOL', at, skip: 'its fee could not be read' }).includes('passed it over: its fee could not be read'), 'a pass-over says why');
const plate = bredSvg(rec);
ok(plate.startsWith('<svg') && plate.includes('BRED FOR THIS POOL') && plate.includes('not a forecast') && plate.includes('<svg x='), 'the plate: label, disclaimer and the window chart');
ok(decodeURIComponent(dmOf(rec)).includes(`/lab/${Q}?b=1`), 'the DM carries the result link');

// --- the request function, with stand-in market data and fee reads
{
  const res = () => { const o = { h: {} }; o.setHeader = (k, v) => { o.h[k] = v; }; o.status = (c) => { o.code = c; return o; }; o.json = (x) => { o.body = x; return o; }; o.end = () => o; return o; };
  const site = (market, bred = null) => async (u) => String(u).includes('/api/fee-lab') ? new Response(JSON.stringify(market), { status: market.pool ? 200 : 404 }) : bred ? new Response(JSON.stringify(bred)) : new Response('', { status: 404 });
  const logs = [], log = (l) => logs.push(l);
  const fee = async () => ({ ppm: 500, dynamic: false });
  const call = async (opts = {}, f = site(data()), ip = '1.1.1.1') => { const r = res(); await handler({ method: 'POST', query: { q: Q }, headers: { 'x-forwarded-for': ip } }, r, f, { fee, now: NOW, log, ...opts }); return r; };
  resetLimits();
  const r1 = await call();
  ok(r1.code === 202 && r1.body.state === 'queued' && r1.body.fee === 500 && r1.h['cache-control'] === 'no-store', `queued (${r1.code} ${JSON.stringify(r1.body)})`);
  ok(logs.length === 1 && logs[0] === `${LOG_TAG} {"q":"${Q}"}`, 'one log line, the pool address and nothing else');
  ok(new RegExp(`up to ${DAILY} pools a day`).test(r1.body.message), 'the reply says the daily cap');
  const low = await call({}, site(data({ tvlUsd: 9000 })), '2.2.2.2');
  ok(low.code === 422 && /\$25,000/.test(low.body.error.message) && logs.length === 1, 'a pool that fails: the reason at once, nothing queued');
  const nofee = await call({ fee: async () => ({ error: 'not an orca pool' }) }, site(data()), '3.3.3.3');
  ok(nofee.code === 422 && /fee couldn't be read from chain/.test(nofee.body.error.message), 'a fee that cannot be read: refused, named');
  const done = await call({}, site(data(), { q: Q, at: at - 3600, bred: {} }), '4.4.4.4');
  ok(done.code === 200 && done.body.state === 'done', 'bred this week: answered done, not queued again');
  const none = await call({}, site({ error: { message: 'GeckoTerminal has no pool for that address.' } }), '5.5.5.5');
  ok(none.code === 422 && /no pool/.test(none.body.error.message), 'no pool: 422 with the reason');
  resetLimits();
  let last;
  for (let i = 0; i < 5; i++) last = await call({}, site(data()), '6.6.6.6');
  ok(last.code === 429 && last.h['retry-after'], 'a visitor is limited per hour');
  const get = res(); await handler({ method: 'GET', query: { q: Q }, headers: {} }, get, site(data()));
  ok(get.code === 405, 'POST only');
  const bad = res(); await handler({ method: 'POST', query: { q: 'nope' }, headers: {} }, bad, site(data()));
  ok(bad.code === 400, 'not an address');
}

// --- the loop's queue: the log lines, what waits, the daily cap, one pool end to end
{
  const lines = [
    JSON.stringify({ id: 'a', timestamp: NOW - 5000, message: `${LOG_TAG} {"q":"${Q}"}` }),
    JSON.stringify({ id: 'b', timestamp: NOW - 9000, message: `${LOG_TAG} {"q":"${Q2}"}` }),
    JSON.stringify({ id: 'c', timestamp: NOW, message: `${LOG_TAG} {"q":"not an address"}` }),
    JSON.stringify({ id: 'd', timestamp: NOW, message: 'eidos-v1 {"e":"pv"}' }),
    'not json',
  ].join('\n');
  const got = parseLogs(lines);
  ok(got.length === 2 && got[0].q === Q && got[1].q === Q2, 'only well-formed requests with a real address');
  ok(parseLogs(lines, new Set(['a', 'b'])).length === 0, 'lines already collected are not added twice');

  const dir = mkdtempSync(join(tmpdir(), 'eidos-bred-'));
  const file = join(dir, 'q.jsonl'), out = join(dir, 'bred');
  mkdirSync(out);
  writeFileSync(file, got.map((x) => JSON.stringify(x)).join('\n') + '\n' + JSON.stringify({ id: 'e', t: NOW - 1000, q: Q }) + '\n');
  let p = pending({ file, dir: out, now: NOW });
  ok(p.length === 2 && p[0].q === Q2 && p[1].q === Q, 'first come first served, each pool once');
  writeFileSync(join(out, `${Q2}.json`), JSON.stringify({ q: Q2, at: Math.floor((NOW - 3600_000) / 1000), bred: {} }));
  p = pending({ file, dir: out, now: NOW });
  ok(p.length === 1 && p[0].q === Q, 'a pool with a current result is not bred again');
  ok(bredToday({ dir: out, now: NOW }) === 1, 'bred today counted');
  writeFileSync(join(out, `${Q2}.json`), JSON.stringify({ q: Q2, at: Math.floor((NOW - 3600_000) / 1000), skip: 'x' }));
  ok(bredToday({ dir: out, now: NOW }) === 0, 'a pass-over does not count against the cap');

  const gen = { gen: 1, spm: 150, genome };
  const read = async () => ({ data: data() });
  const score = async (c, d, f, o) => ({ row: { fee: f.ppm, feeDynamic: false, gen: o.gen.gen, hours: 48, eNet: 1200, fNet: 1000, r: 'x.sig', t: d.fetchedAt, bred: { net: 2350, flat: 1500, hours: 12, kept: false, genome, chart: rec.bred.chart } } });
  const r = await breedOne(Q, { gen, read, score, fee: async () => ({ ppm: 400 }), dir: out, now: NOW });
  const saved = JSON.parse(readFileSync(join(out, `${Q}.json`), 'utf8'));
  ok(r && saved.q === Q && saved.bred.net === 2350 && saved.bred.hash === hashOf(genome) && /fee/i.test(saved.bred.describe) && saved.bred.chart.held === 2, 'one pool end to end: its record, with hash, rule and chart');
  ok(!('ip' in saved) && Object.keys(saved).every((k) => ['v', 'q', 'name', 'at', 'from', 'dex', 'fee', 'feeDynamic', 'gen', 'hours', 'eNet', 'fNet', 'r', 't', 'bred'].includes(k)) && saved.from === 'request', 'nothing but the pool and its result is kept');
  const skipped = await breedOne(Q2, { gen, read: async () => ({ data: data({ address: Q2, tvlUsd: 100 }) }), score, fee: async () => ({ ppm: 400 }), dir: out, now: NOW });
  ok(skipped.skip && /\$25,000/.test(skipped.skip), 'the loop checks again: a pool that fails now is passed over, with why');
  const range = await breedOne(Q2, { gen, read, score: async () => ({ skip: 'range: a 6-hour window beyond $500 a day' }), fee: async () => ({ ppm: 400 }), dir: out, now: NOW });
  ok(/price spike/.test(range.skip), 'the board\'s bound, in words');
  const busy = await breedOne(Q2, { gen, read: async () => ({ error: 'rate limited upstream' }), score, dir: out, now: NOW });
  ok(busy === null, 'a busy read is tried again later, not passed over');
  rmSync(dir, { recursive: true, force: true });
}

// --- /lab/bred: the gallery of every pool bred on request
{
  const g = (q, name, at, net, flat, more = {}) => ({ v: 1, q, name, at, dex: 'orca', fee: 3000, feeDynamic: false, bred: { net, flat, hours: 6, kept: false }, ...more });
  const recs = [g(Q, 'OLD / SOL', 100, 500, 400), g(Q2, 'NEW / SOL', 300, 200, 350, { dex: 'meteora', feeDynamic: true }), { v: 1, q: 'HktfL7iwGKT5QHjywQkcDnZXScoh811k7akrMZJkCcEF', name: 'SKIP', at: 400, skip: 'under $25,000' }, null];
  const idx = galleryOf(recs, NOW);
  ok(idx.items.length === 2 && idx.items[0].name === 'NEW / SOL' && idx.items[1].name === 'OLD / SOL', 'the gallery: bred pools only, newest first');
  const h = galleryHtml(idx);
  ok(h.includes(`href="/lab/${Q2}?b=1"`) && h.includes(`href="/lab/${Q}?b=1"`) && /class="loss"[\s\S]*class="win"/.test(h), 'each row links to its result; a loss and a win are both listed');
  ok(h.includes('beat its own fee on 1 of 2') && h.includes('2 requested, 0 from the daily board') && h.includes('href="/lab">Breed one for your pool') && h.includes('dynamic fee: base shown') && h.includes('Meteora'), 'the count, the ask link, the chain fee and the venue');
  ok(/−\$1\.50/.test(h) && /\+\$1\.00/.test(h) && h.includes('<time datetime="1970-01-01">'), 'held out vs flat in dollars, and the date');
  ok(galleryHtml({ items: [] }).includes('Breed one for your pool') && /1 of 2/.test(galleryText(idx).desc), 'an empty gallery says so; the description counts');
  const xss = galleryHtml(galleryOf([g(Q, '<img src=x>', 1, 1, 0)], NOW));
  ok(!xss.includes('<img src=x>'), 'a pool name is escaped');
  const dir = mkdtempSync(join(tmpdir(), 'eidos-gal-')), sub = join(dir, 'bred');
  mkdirSync(sub);
  for (const r of recs.slice(0, 3)) writeFileSync(join(sub, `${r.q}.json`), JSON.stringify(r));
  const w = writeIndex(sub, join(dir, 'bred-index.json'), NOW);
  ok(w.items.length === 2 && JSON.parse(readFileSync(join(dir, 'bred-index.json'), 'utf8')).items[0].q === Q2, 'the loop writes the index from the records on disk');
  rmSync(dir, { recursive: true, force: true });
}

// --- the daily board's bred results, published to their pools and listed in the gallery
{
  const dir = mkdtempSync(join(tmpdir(), 'eidos-bb-')), sub = join(dir, 'bred');
  mkdirSync(sub);
  const Q3 = 'HktfL7iwGKT5QHjywQkcDnZXScoh811k7akrMZJkCcEF', at = Math.floor(NOW / 1000);
  const genome = G.hexOf(G.flat(3000));
  const row = (q, name, net, flat) => ({ q, name, dex: 'orca', fee: 500, feeDynamic: false, gen: 1, eNet: 10, fNet: 9, hours: 48, t: at - 60, r: 'x', bred: { net, flat, hours: 12, kept: false, genome, diff: net - flat, chart: null } });
  const board = { at, rows: [row(Q, 'B1 / SOL', 300, 200), row(Q2, 'B2 / SOL', 100, 400), row(Q3, 'B3 / SOL', 50, 60), { q: 'bad', bred: { genome } }] };
  writeFileSync(join(sub, `${Q2}.json`), JSON.stringify({ v: 1, q: Q2, name: 'REQ / SOL', at: at + 60, from: 'request', bred: { net: 1, flat: 2, hours: 6 } }));
  writeFileSync(join(sub, `${Q3}.json`), JSON.stringify({ v: 1, q: Q3, name: 'OLDREQ / SOL', at: at - 86400, from: 'request', bred: { net: 1, flat: 2, hours: 6 } }));
  const n = publishBoard(board, sub);
  const r1 = JSON.parse(readFileSync(join(sub, `${Q}.json`), 'utf8')), r2 = JSON.parse(readFileSync(join(sub, `${Q2}.json`), 'utf8')), r3 = JSON.parse(readFileSync(join(sub, `${Q3}.json`), 'utf8'));
  ok(n === 2 && r1.from === 'board' && r1.bred.net === 300 && r1.bred.hash === hashOf(genome) && /fee/i.test(r1.bred.describe) && r1.at === at, `each board row becomes its pool's bred record (${n} written)`);
  ok(r2.name === 'REQ / SOL' && r3.name === 'B3 / SOL', 'a newer requested result stays; an older one gives way to the board');
  ok(publishBoard(board, sub) === 0, 'the same board again writes nothing');
  ok(bredToday({ dir: sub, now: NOW }) === 1, 'board results do not count against the 10 requests a day (only today\'s requested one does)');
  const h = bredHtml(r1);
  ok(h.includes('earlier 36 hours') && !h.includes('<svg') && /\$3\.00/.test(h), 'a board result without a chart still draws its block');
  const idx = writeIndex(sub, join(dir, 'bred-index.json'), NOW);
  const gh = galleryHtml(idx);
  ok(idx.items.length === 3 && idx.items[0].from === 'request' && gh.includes('1 requested, 2 from the daily board') && gh.includes('<small>from the daily board</small>') && gh.includes('<small>requested</small>'), 'the gallery lists both, labelled');
  ok(/class="win"/.test(gh) && /class="loss"/.test(gh), 'board wins and losses alike');
  rmSync(dir, { recursive: true, force: true });
}

// --- the share page and plate, through the bundled function (a production build)
const bundle = join(ROOT, 'site', 'api', 'og-lab.js');
if (existsSync(bundle)) {
  const { default: og, bredPageOf } = await import(pathToFileURL(bundle).href);
  const lab = '<html><head><title>Fee Lab · Eidos</title>\n<meta name="description" content="x">\n<meta property="og:title" content="x">\n<meta property="og:description" content="x">\n<meta property="og:url" content="x">\n<meta property="og:image" content="x">\n</head><body></body></html>';
  const page = bredPageOf(lab, rec);
  ok(page.includes(`/api/og/lab/${Q}?b=${at}`) && page.includes(`/lab/${Q}?b=1`) && page.includes('bred for this pool'), 'the share page: its own plate and link');
  const fetchImpl = async (u) => (String(u).includes(`/data/bred/${Q}.json`) ? new Response(JSON.stringify(rec)) : String(u).endsWith('/lab.html') ? new Response(lab) : new Response('', { status: 404 }));
  const o = { h: {} }; o.setHeader = (k, v) => { o.h[k] = v; }; o.status = (c) => { o.code = c; return o; }; o.send = (x) => { o.body = x; return o; }; o.end = () => o;
  await og({ method: 'GET', query: { q: Q, b: String(at) } }, o, fetchImpl);
  ok(o.code === 200 && o.h['content-type'] === 'image/png' && o.body.length > 10000 && /immutable/.test(o.h['cache-control']), `the plate renders (${o.code} ${o.body?.length})`);
  const o2 = { h: {} }; o2.setHeader = (k, v) => { o2.h[k] = v; }; o2.status = (c) => { o2.code = c; return o2; }; o2.send = (x) => { o2.body = x; return o2; }; o2.end = () => o2;
  await og({ method: 'GET', query: { q: Q, b: '1', page: '1' } }, o2, fetchImpl);
  ok(o2.code === 200 && String(o2.body).includes('og:image') && String(o2.body).includes(`?b=${at}`), 'the page answers with the bred preview');
  const tpl = readFileSync(join(ROOT, 'site-src', 'lab-bred.html'), 'utf8');
  const idx = { v: 1, at: 1, items: [{ q: Q, name: 'G / SOL', dex: 'orca', fee: 3000, feeDynamic: false, net: 500, flat: 400, hours: 6, kept: false, at }] };
  const gf = async (u) => (String(u).endsWith('/data/bred-index.json') ? new Response(JSON.stringify(idx)) : String(u).endsWith('/lab-bred.html') ? new Response(tpl) : new Response('', { status: 404 }));
  const o3 = { h: {} }; o3.setHeader = (k, v) => { o3.h[k] = v; }; o3.status = (c) => { o3.code = c; return o3; }; o3.send = (x) => { o3.body = x; return o3; }; o3.end = () => o3;
  await og({ method: 'GET', query: { q: 'bred', page: '1' } }, o3, gf);
  ok(o3.code === 200 && String(o3.body).includes('G / SOL') && !String(o3.body).includes('<!--GALLERY-->') && String(o3.body).includes('beat its own fee on 1 of 1'), `/lab/bred: the gallery rendered into its page (${o3.code})`);
} else console.log('(skipped the bundled share page: run tools/site-build.mjs)');

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
