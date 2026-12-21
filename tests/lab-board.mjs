// The Fee Lab board: chain fees, its bounds, the bred column, its page and plate, and the loop job's reads.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildBoard, boardHtml, boardSvg, boardText, plateName, summary, hoursNote, passOver, BOARD_SIZE } from '../site-src/lab-board.mjs';
import { readPool, topPools, scorePool, priceRange } from '../loop/lib/lab-board.mjs';
import { whirlpoolFee, clmmConfigFee, clmmConfigOf, dlmmFee, pumpEventFee, b58, raydiumV4Fee } from '../loop/lib/pool-fees.mjs';
import { defaultFee, shareFields } from '../site-src/fee-lab-core.mjs';
import { parseShare } from '../site-src/fee-lab-core.mjs';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

// --- fees from chain: each decode on a synthetic account, with its consistency check
{
  const v4 = Buffer.alloc(752); for (const [o, v] of [[144, 25n], [152, 10000n], [176, 25n], [184, 10000n]]) v4.writeBigUInt64LE(v, o);
  ok(JSON.stringify(raydiumV4Fee(v4)) === '{"ppm":2500,"dynamic":false}', 'Raydium AMM v4: swap fee 25/10000 is 0.25%');
  v4.writeBigUInt64LE(30n, 176);
  ok(raydiumV4Fee(v4) === null && raydiumV4Fee(Buffer.alloc(100)) === null, 'a v4 account whose swap and trade fees disagree, or of another size, is not read');
  ok(defaultFee({ dex: 'orca', feePpm: 500 }) === 500 && defaultFee({ dex: 'orca' }) === null && defaultFee({ dex: 'pumpswap', feePct: 0.25 }) === null, 'the Lab\'s fee is the chain fee or nothing: no venue default, no GeckoTerminal figure');
  const old = parseShare('1.2500.6223.5501.36.1797650000.SIGSIGSIGSIGSIG_'), neu = parseShare(`${shareFields({ gen: 1, fee: 3000, eNet: 1, fNet: 2, hours: 36, t: 1797650000, chain: true })}.SIGSIGSIGSIGSIG_`);
  ok(old && !old.chain && old.fields === '1.2500.6223.5501.36.1797650000' && neu?.chain && neu.fields.endsWith('.c'), 'old share links parse as before, unmarked; new ones carry .c, inside the signed fields');
  const w = Buffer.alloc(300); w.writeUInt16LE(4, 41); w.writeUInt16LE(4, 43); w.writeUInt16LE(400, 45);
  ok(JSON.stringify(whirlpoolFee(w)) === '{"ppm":400,"dynamic":false}', 'Whirlpool fee_rate in ppm');
  w.writeUInt16LE(1030, 43);
  ok(whirlpoolFee(w).dynamic === true, 'a Whirlpool whose fee-tier seed differs from its tick spacing has an adaptive fee');
  w.writeUInt16LE(0, 45);
  ok(whirlpoolFee(w) === null, 'a zero fee is not read as a fee');
  const pool = Buffer.alloc(100); Buffer.alloc(32, 7).copy(pool, 9);
  ok(clmmConfigOf(pool).equals(Buffer.alloc(32, 7)), 'Raydium CLMM pool: its config address at offset 9');
  const cfg = Buffer.alloc(117); cfg.writeUInt32LE(120000, 43); cfg.writeUInt32LE(2500, 47); cfg.writeUInt16LE(60, 51);
  ok(clmmConfigFee(cfg).ppm === 2500, 'Raydium CLMM trade_fee_rate');
  const lb = Buffer.alloc(200); lb.writeUInt16LE(10000, 8); lb[34] = 0; lb.writeUInt16LE(4, 73); lb.writeUInt16LE(4, 80);
  ok(JSON.stringify(dlmmFee(lb)) === '{"ppm":400,"dynamic":true}', 'DLMM base fee: base_factor x bin_step (1e-8), marked dynamic');
  lb.writeUInt16LE(5, 73);
  ok(dlmmFee(lb) === null, 'a DLMM account whose bin-step seed disagrees is not read');
  const key = Buffer.alloc(32, 9), e = Buffer.alloc(441);
  key.copy(e, 112); e.writeBigUInt64LE(25n, 64); e.writeBigUInt64LE(5n, 80); e.writeBigUInt64LE(5n, 336);
  ok(pumpEventFee(e, key).ppm === 3500, 'PumpSwap: LP + protocol + creator basis points from a swap event');
  ok(pumpEventFee(e, Buffer.alloc(32, 1)) === null, 'a PumpSwap event for another pool is not used');
  ok(b58('2g').equals(Buffer.from([0x61])) && b58('1').equals(Buffer.from([0])), 'base58 decode');
}

// --- candidates, results and the board
const A = (i) => `Pool${String(i).padStart(2, '0')}xxxxxxxxxxxxxxxxxxxxxxxxxxxxx`.slice(0, 44);
const cands = [], results = new Map();
for (let i = 0; i < 26; i++) {
  const dex = i === 2 ? 'manifest' : i % 3 ? 'pumpswap' : 'orca';
  cands.push({ address: A(i), name: i === 4 ? '梁杰财 / SOL' : `T${i} / SOL`, dex, vol24: 1e6 - i * 1e4, tvl: i === 3 ? 900 : i === 7 ? 3e9 : 5e5 });
  if (i === 5) { results.set(A(i), { skip: 'history: 12 hours of trading' }); continue; }
  if (i === 8) { results.set(A(i), { skip: 'fee: no recent swap event to read the fee from' }); continue; }
  const e = 1000 + i * 37, f = 900 + (i % 4) * 150, bn = 500 + (i % 5) * 100, bf = 600;
  results.set(A(i), { row: { q: A(i), name: cands[i].name, dex, fee: i === 6 ? 400 : 3000, feeDynamic: i === 9, gen: 1, eNet: e, fNet: f, diff: e - f, hours: i % 2 ? 24 : 48, t: 1766140000, r: `1.3000.${e}.${f}.24.1766140000.AAAAAAAAAAAAAAAA`, vol24: 1, bred: { net: bn, flat: bf, diff: bn - bf, hours: 6, kept: i % 5 === 0 } } });
}
const b = buildBoard(cands, results, { at: 1766141000 });
ok(b.total === BOARD_SIZE, `20 rows (${b.total})`);
ok(b.rows.every((r, i) => i === 0 || b.rows[i - 1].diff >= r.diff), 'sorted by the difference');
ok(b.wins === b.rows.filter((r) => r.eNet > r.fNet).length && b.rows.some((r) => r.diff < 0), 'wins counted; losses kept');
ok(b.bredWins === b.rows.filter((r) => r.bred.net > r.bred.flat).length && b.bredWins > 0, 'bred wins counted on held-out nets');
ok(summary(b) === `Gen I beat the flat fee on ${b.wins} of 20; a rule bred for each pool beat it on ${b.bredWins} of 20, on held-out trades`, summary(b));
ok(!b.rows.some((r) => [A(2), A(3), A(5), A(7), A(8)].includes(r.q)), 'an unreadable venue, thin or broken liquidity, short history and an unread fee are passed over');
ok(passOver({ tvl: 5e5, vol24: 1e6, dex: 'meteora-damm-v2' }).startsWith('venue') && passOver({ tvl: 5e5, vol24: 1e6, dex: 'orca' }) === '', 'only pool types whose fee can be read from chain');
ok(passOver({ tvl: 1e5, vol24: 3.4e6, dex: 'meteora' }) === 'turnover: trades 34x its liquidity a day', 'a pool trading over 10x its liquidity a day is past the full-range replay');
ok(hoursNote([{ hours: 24 }, { hours: 72 }, { hours: 48 }]) === "each pool's last 24 to 72 hours", 'mixed replay lengths are stated, not rounded');

// the page section: escaped names, signed links, dynamic fees, the bred column, passed-over pools
const evil = new Map(results); evil.set(A(1), { row: { ...results.get(A(1)).row, name: '<img src=x>' } });
const h = boardHtml(buildBoard(cands, evil, { at: 1766141000 }));
ok(!h.includes('<img src=x>') && h.includes('&lt;img src=x&gt;'), 'pool names are escaped');
ok(h.includes("Simulated on each pool's last 24 to 48 hours of real trades, not a forecast"), 'the disclaimer states the replay lengths');
ok(h.includes('2025-12-19 10:43 UTC') && h.includes('fee read from chain'), 'the run time; fees from chain');
ok(h.includes('dynamic fee: base shown') && !h.includes('assumed'), 'a dynamic fee is labelled; no assumed fees');
ok(h.includes('kept Gen I') && h.includes('Bred for it'), 'the bred column, and where the gate kept Gen I');
ok(h.includes(`href="/lab/${A(1)}?r=`) && h.includes('&amp;p=board"'), 'each row links to its signed result');
ok((h.match(/<tr class/g) || []).length === 20, 'twenty rows in the table');
ok(/1 with under \$25,000 of liquidity/.test(h) && /1 with under 24 hours of trading: T5 \/ SOL/.test(h) && /1 whose fee could not be read from chain: T8 \/ SOL/.test(h), 'passed-over pools grouped by reason');
ok(boardHtml(null).includes('first board run'), 'before the first run: a note, no table');

// the plate: both lines, five rows, names in other scripts by address
const svg = boardSvg(b);
ok(svg.includes(`beat the flat fee on ${b.wins} of 20 pools.`) && svg.includes(`beat it on ${b.bredWins} of 20, held out.`) && (svg.match(/font-size="28"/g) || []).length === 5, 'plate: both lines and five rows');
ok(plateName({ name: '梁杰财 / SOL', q: A(4) }) === 'Pool…xxxx / SOL', 'a name the plate\'s fonts lack shows the pool address');
ok(boardText(b).desc.includes('not a forecast') && boardText(b).desc.includes('read from chain'), 'preview text');
ok(boardText(b).title === `A rule bred for each pool beat its own fee on ${b.bredWins} of 20 · Fee Lab board` && boardText(b).desc.startsWith(`Gen I beat the flat fee on ${b.wins} of 20`), `title leads with the bred result, Gen I's count in the description: ${boardText(b).title}`);
ok(boardText({ ...b, bredWins: undefined }).title === `Gen I beat the flat fee on ${b.wins} of 20 · Fee Lab board`, 'with no bred results, the title is Gen I\'s');

// --- one pool scored: its bounds, then the row (a stand-in simulator and breeder)
{
  const candles = []; for (let t = 0; t < 1440; t++) candles.push([1766000000 + t * 60, 1, 1.01, 0.99, 1, 5]);
  const data = { pool: { address: A(0), name: 'T0 / SOL', dex: 'orca', tvlUsd: 1e6, quoteUsd: 100, feePct: null, baseSymbol: 'T0', quoteSymbol: 'SOL' }, candles, trades: [{ t: 1, usd: 100, side: 'buy' }], fetchedAt: 1766086400 };
  const gen = { gen: 1, spm: 150, genome: '00' };
  const breed = async () => ({ net: 1234, flat: 1000, hours: 6, kept: false });
  const run = (_x, _m, _s, _spm, hexes) => hexes.map((_, i) => ({ pools: [{ score: i ? 10 : 12, windows: [i ? 10 : 12] }] }));
  const opts = { x: null, gen, breed, run, signFn: () => 'SIGSIGSIGSIGSIG_' };
  ok(priceRange(candles, 24) < 1.03, 'price range over the replayed candles');
  const s = await scorePool({ address: A(0), vol24: 5, tvl: 1e6 }, data, { ppm: 400, dynamic: true, source: 'x' }, opts);
  ok(s.row && s.row.eNet === 1200 && s.row.fNet === 1000 && s.row.diff === 200 && s.row.fee === 400 && s.row.feeDynamic && s.row.hours === 24, `a row at the chain fee (${JSON.stringify(s.row || s)})`);
  ok(s.row && s.row.bred.diff === 234 && parseShare(s.row.r)?.fee === 400, 'the bred column and a share link carrying the chain fee');
  const spike = candles.map((c, i) => (i === 1000 ? [c[0], 1, 30, 0.5, 1, 5] : c));
  ok(/^range/.test((await scorePool({ address: A(0) }, { ...data, candles: spike }, { ppm: 400 }, opts)).skip), 'a 10x price range is passed over');
  ok(/^history/.test((await scorePool({ address: A(0) }, { ...data, candles: candles.slice(-720) }, { ppm: 400 }, opts)).skip), 'under 24 hours of trading is passed over');
  const wild = await scorePool({ address: A(0) }, data, { ppm: 400 }, { ...opts, breed: async () => ({ net: 90000, flat: 1, kept: false }) });
  ok(/^range/.test(wild.skip), 'a net beyond $500 a day is passed over');
  const wick = await scorePool({ address: A(0) }, data, { ppm: 400 }, { ...opts, run: (_x, _m, _s, _spm, hexes) => hexes.map((_, i) => ({ pools: [{ score: 12, windows: i ? [10, 10, 10, 10] : [2, 2, 2, 1210] }] })) });
  ok(/^range/.test(wick.skip), 'one 6-hour window beyond $500 a day (a wick) is passed over, though the average is not');
  const bredWick = await scorePool({ address: A(0) }, data, { ppm: 400 }, { ...opts, breed: async () => ({ net: 300, flat: 100, kept: false, windows: [300, 51000] }) });
  ok(/^range/.test(bredWick.skip), 'the same bound on the bred rule\'s held-out windows');
}

// --- the loop job's read: the site first; busy, failed or too stale → the same read locally; 404 → no pool
{
  const good = { pool: { address: 'q' }, candles: [[1]], fetchedAt: Math.floor(Date.now() / 1000) };
  let locals = 0;
  const local = async () => { locals++; return { data: { pool: { address: 'q' }, candles: [[2]] } }; };
  const site = await readPool('q', { fetchImpl: async () => new Response(JSON.stringify(good)), local });
  ok(site.via === 'site' && locals === 0, 'a good answer from the site is used as is');
  const busy = await readPool('q', { fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'busy' } }), { status: 503 }), local });
  ok(busy.via === 'local' && busy.data.candles[0][0] === 2, 'a busy site: the same read runs locally');
  const old = await readPool('q', { fetchImpl: async () => new Response(JSON.stringify({ ...good, stale: true, fetchedAt: 1577836800 })), local });
  ok(old.via === 'local', 'an old stale read: read again locally');
  const down = await readPool('q', { fetchImpl: async () => { throw new Error('network'); }, local });
  ok(down.via === 'local', 'the site unreachable: read locally');
  const nf = await readPool('q', { fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'no pool found' } }), { status: 404 }), local });
  ok(nf.error === 'no pool found' && locals === 3, 'a 404 is final');
  let tries = 0;
  const limited = await readPool('q', { fetchImpl: async () => new Response('{}', { status: 503 }), local: async () => (++tries === 1 ? { error: 'rate limited upstream' } : { data: { pool: {} } }), sleep: async () => {} });
  ok(tries === 2 && limited.data, 'a rate-limited local read waits and tries once more');
  const tp = await topPools(async (u) => ({ data: [{ attributes: { address: u.includes('page=1') ? 'a' : 'b', name: 'A / SOL', volume_usd: { h24: u.includes('page=1') ? '5' : '9' }, reserve_in_usd: '50000', pool_created_at: '2026-01-01T00:00:00Z' }, relationships: { dex: { data: { id: 'pumpswap' } } } }] }));
  ok(tp.length === 2 && tp[0].address === 'b' && tp[0].tvl === 50000 && tp[0].createdAt > 0, 'top pools: the pages, most traded first, with liquidity and age');
}

// --- the server function, as bundled (site/api/og-lab.js, mainnet builds): the page and the plate
const bundle = join(ROOT, 'site', 'api', 'og-lab.js');
if (existsSync(bundle)) {
  const { default: handler } = await import(pathToFileURL(bundle).href);
  const tpl = readFileSync(join(ROOT, 'site-src', 'lab-board.html'), 'utf8');
  const fake = async (u) => (String(u).endsWith('/data/lab-board.json') ? new Response(JSON.stringify(b)) : String(u).endsWith('/lab-board.html') ? new Response(tpl) : new Response('', { status: 404 }));
  const res = () => { const o = { h: {}, code: 0, body: null }; o.setHeader = (k, v) => { o.h[k] = v; }; o.status = (c) => { o.code = c; return o; }; o.send = (x) => { o.body = x; return o; }; o.end = () => o; return o; };
  const page = res();
  await handler({ method: 'GET', query: { q: 'board', page: '1' } }, page, fake);
  ok(page.code === 200 && page.body.includes('<table class="fl-table lb-table">') && !page.body.includes('<!--BOARD-->'), 'the page has the table rendered in');
  ok(page.body.includes(`/api/og/lab/board?t=${b.at}`) && page.body.includes('· Fee Lab board</title>'), 'the page previews the day\'s plate and summary');
  const img = res();
  await handler({ method: 'GET', query: { q: 'board', t: String(b.at) } }, img, fake);
  ok(img.code === 200 && img.h['content-type'] === 'image/png' && img.body.subarray(1, 4).toString() === 'PNG', 'the plate is a PNG');
  ok(/immutable/.test(img.h['cache-control']), 'the day\'s plate is cached long');
} else console.log('(site/api/og-lab.js not built: page and plate checks skipped)');

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
