// GET /api/gt/replay (web-src/coin-tape.mjs), bundled as it ships and run offline against a mainnet in memory
// (tests/coin-chain.mjs): every state and its words, the coin's name cleaned, calm's live rule from its own pool;
// and what keeps the metered upstream safe: nothing asked for a bad address, the cheap read first, one shared deep
// read, budgets per visitor and per instance, refusals remembered, one spelling per lookup, a cap on calls and time,
// a rest when the upstream says slow down, an old answer before none, and no address or key in anything said.
import { build } from 'esbuild';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import { PublicKey } from '@solana/web3.js';
import { AMM_PDA } from '../client/pumpswap.mjs';
import { PDA } from '../client/pumpcurve.mjs';
import { decodePool } from '../client/state.mjs';
import { ammTrades } from '../site-src/venue-legs.mjs';
import { replayCoin, isAddress, EXAMPLES } from '../web-src/coin-replay.mjs';
import { SHIPPED } from '../web-src/shadow.mjs';
import { COINS, real, upstreamOf, madeUp, seeded } from './coin-chain.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'pool-devnet.json'), 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}`); if (c) pass++; else fail++; };
const rnd = seeded(7);
const key = (n) => new PublicKey(Uint8Array.from({ length: 32 }, (_, i) => (i < 4 ? [9, n >> 16, n >> 8, n][i] & 255 : (n * 13 + i * 29) & 255))).toBase58();

// ---- the function, built as tools/calm-api-build.mjs builds it
const OUT = join(ROOT, 'data', 'cache', `coin-tape-${process.pid}.mjs`), CALM_POOL = JSON.parse(readFileSync(join(ROOT, 'web', 'data', 'deployment.mainnet.json'), 'utf8')).pool, URL_ = 'https://secret-host.example/?key=TOPSECRET';
mkdirSync(dirname(OUT), { recursive: true });
await build({ entryPoints: [join(ROOT, 'web-src', 'coin-tape.mjs')], outfile: OUT, bundle: true, format: 'esm', platform: 'node', target: ['node20'], logLevel: 'warning', banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" }, define: { __CALM_REPLAY__: JSON.stringify({ pool: CALM_POOL, mint: COINS.calm.mint }), __CALM_DEFAULT_CLUSTER__: '"mainnet"' } });
for (const k of ['CALM_CLUSTER', 'CALM_REPLAY_RPC_URL', 'CALM_INDEX_RPC_URL', 'CALM_RPC_URL']) delete process.env[k];
process.env.CALM_RPC_URL = URL_;
let copy = 0;
const fresh = async () => (await import(`${pathToFileURL(OUT).href}?${++copy}`)).default; // a new instance each time

// ---- a mainnet in memory
const now0 = Date.now, clock = { add: 0 }; Date.now = () => now0() + clock.add;
const said = []; const log0 = console.log; console.log = (...a) => { const s = a.join(' '); if (/^calm-/.test(s)) said.push(s); else log0(...a); };
const net = { calls: [], urls: new Set(), chain: new Map(), accounts: new Map(), status: null, error: null, genesis: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', delay: 0, holdDeep: null, ms: [] };
const TOKEN22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', AMM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA', PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', META = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s', WSOL = 'So11111111111111111111111111111111111111112';
const raw = (owner, buf) => ({ owner, lamports: 1, data: [Buffer.from(buf).toString('base64'), 'base64'] });
const mintAcct = ({ name, symbol, decimals = 6, v22 = true } = {}) => ({ owner: v22 ? TOKEN22 : TOKEN, data: { program: 'x', parsed: { type: 'mint', info: { decimals, supply: '1000000000000000', ...(v22 ? { extensions: [{ extension: 'tokenMetadata', state: { name, symbol } }] } : {}) } } } });
const poolAcct = (base, quote = WSOL) => { const b = Buffer.alloc(300); b.set([241, 154, 109, 4, 17, 177, 109, 188]); b.set(new PublicKey(base).toBytes(), 8 + 3 + 32); b.set(new PublicKey(quote).toBytes(), 8 + 3 + 64); b.set(new PublicKey(vaultOf(base)).toBytes(), 8 + 3 + 160); return raw(AMM, b); };
const vaultOf = (mint) => { const b = new PublicKey(mint).toBytes(); b[0] ^= 1; b[31] ^= 90; return new PublicKey(b).toBase58(); }; // made up: any address will do
const curveAcct = (complete) => { const b = Buffer.alloc(200); b.set([23, 183, 248, 55, 96, 216, 172, 96]); b[48] = complete ? 1 : 0; return raw(PUMP, b); };
const metaKey = (mint) => PublicKey.findProgramAddressSync([Buffer.from('metadata'), new PublicKey(META).toBuffer(), new PublicKey(mint).toBuffer()], new PublicKey(META))[0].toBase58();
const metaAcct = (mint, name, symbol) => { const s = (t, n) => { const b = Buffer.alloc(4 + n); b.writeUInt32LE(n); b.write(t, 4); return b; }; return raw(META, Buffer.concat([Buffer.from([4]), Buffer.alloc(32), new PublicKey(mint).toBuffer(), s(name, 32), s(symbol, 10), s('uri', 200)])); };
const poolOf = (mint) => AMM_PDA.canonicalPool(new PublicKey(mint)).toBase58(), curveOf = (mint) => PDA.curve(new PublicKey(mint)).toBase58();
/** Put a coin on the chain; txs: its pool's, oldest first. */
const coin = (mint, { txs = null, quote, curve = null, meta = null, older = false, ...m } = {}) => {
  net.accounts.set(mint, mintAcct({ name: 'A Coin', symbol: 'coin', ...m }));
  if (txs) { net.accounts.set(poolOf(mint), poolAcct(mint, quote)); net.chain.set(poolOf(mint), { txs, older }); net.chain.set(vaultOf(mint), { txs, older: false, vault: true }); }
  if (curve !== null) net.accounts.set(curveOf(mint), curveAcct(curve));
  if (meta) net.accounts.set(metaKey(mint), metaAcct(mint, ...meta));
  return mint;
};
const LIVE5 = (() => { const d = Buffer.from(FIX.data, 'base64'); d.writeUInt32LE(4, 12); d.set(Buffer.from(SHIPPED[3], 'hex'), 256); return d; })(); // a later version than this build's, for the rule read
net.accounts.set(CALM_POOL, raw('CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw', LIVE5));
const timeout0 = AbortSignal.timeout; AbortSignal.timeout = (ms) => { net.ms.push(ms); return timeout0.call(AbortSignal, net.fast ? 60 : ms); };
globalThis.fetch = async (url, init) => {
  const { method, params } = JSON.parse(init.body);
  net.calls.push({ method, params }); net.urls.add(String(url));
  if (net.delay) await new Promise((r) => setTimeout(r, net.delay));
  const st = typeof net.status === 'function' ? net.status(method) : net.status;
  if (st === 'hang') return new Promise((_, no) => init.signal.addEventListener('abort', () => no(new Error('aborted'))));
  if (st) return { ok: false, status: st, json: async () => ({}) };
  const r = (result) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) });
  if (net.error) return { ok: true, status: 200, json: async () => ({ error: { code: net.error, message: `no ${URL_}` } }) };
  if (method === 'getGenesisHash') return r(net.genesis);
  if (method === 'getMultipleAccounts' && net.accountsAre !== undefined) return r(net.accountsAre);
  if (method === 'getMultipleAccounts') return r({ context: { slot: 1 }, value: params[0].map((a) => net.accounts.get(a) ?? null) });
  if (method === 'getTransactionsForAddress') {
    const o = params[1], f = o.filters, c = net.chain.get(params[0]);
    if (net.holdDeep) await net.holdDeep;
    if (o.commitment !== 'finalized' || f.status !== 'succeeded' || o.transactionDetails !== 'full' || o.limit > 1000 || (c.vault ? f.tokenTransfer || !f.slot : !f.tokenTransfer.mint)) throw new Error('a read the upstream would not answer');
    if (net.failWarm && f.slot) return { ok: false, status: 500, json: async () => ({}) };
    return r(upstreamOf(c.txs, [], c.older)({ slot: f.slot, amount: f.tokenTransfer?.amount?.gte, limit: o.limit, vault: c.vault }));
  }
  throw new Error(`unexpected ${method}`);
};
let ips = 0;
const ask = async (h, mint, { ip = `10.${(++ips >> 8) & 255}.${ips & 255}.1`, url = `/api/gt/replay?mint=${mint}`, method = 'GET', headers = {} } = {}) => {
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.c = c; return this; }, json(b) { this.b = JSON.parse(JSON.stringify(b)); return this; } };
  await h({ method, url, headers: { 'x-forwarded-for': ip, ...headers } }, res);
  return res;
};
const count = (m) => net.calls.filter((c) => c.method === m).length, deep = () => count('getTransactionsForAddress'), reset = () => { net.calls = []; };
const steady = (mint, n = 60) => madeUp({ mint, pool: poolOf(mint), n, next: (k) => ({ gap: 50, sell: k % 2 === 1, share: 0.0005 + rnd() * 0.004 }) }).txs;
let mints = 0; const newCoin = (o = {}) => { const m = key(++mints); return coin(m, { txs: steady(m, 24), ...o }); };

const CALM = COINS.calm.mint;
coin(CALM, { name: 'calm pool', symbol: '$calm', txs: real('calm').txs, older: true });

// ---- a coin with trades
{
  const h = await fresh(), r = await ask(h, CALM), b = r.b;
  ok(r.c === 200 && b.state === 'ok' && b.mint === CALM && b.pool === COINS.calm.pool && b.name === 'calm pool' && b.symbol === 'calm' && b.decimals === 6, 'calm itself: found, on its canonical pool');
  ok(b.tape.rows.length === 90 && b.trades === 90 && b.complete === true && b.gaps === 0 && b.counted > 40 && b.span === b.to - b.from && Math.abs(b.at - Date.now() / 1000) < 5, `90 real trades, linked one to the next, ${b.counted} of them counted`);
  const F = JSON.parse(JSON.stringify(readFileSync(join(ROOT, 'web-src', 'gt-api.mjs'), 'utf8'))).match(/const TAPE_FIELDS = (\[[^\]]+\])/)[1].replaceAll("'", '"');
  ok(JSON.stringify(b.tape.fields.slice(0, 11)) === JSON.stringify(JSON.parse(F)) && b.tape.fields[11] === 'hop', 'the tape has /api/gt/pump\'s fields, and hop');
  const [first] = COINS.calm.txs, leg = ammTrades(real('calm').txs[0], COINS.calm.pool)[0], row = b.tape.rows[0];
  ok(row[0] === first[2] && row[1] === first[0] && row[2] === first[1] && row[3] === first[3] && row[4] === (leg.buy ? 0 : 1) && row[5] === Number(leg.sol) && row[8] === Number(leg.quote) && row[10] === leg.bps, 'a row is the trade as the chain has it');
  ok(b.rule.v === 5 && b.rule.hex === SHIPPED[3] && decodePool(LIVE5).generation === 4 && b.rule.anchor === Number(decodePool(LIVE5).pool.sig.anchor) && b.rule.anchor > 0, 'the rule is the one calm\'s pool runs now, not the build\'s, with the slot its clock counts from');
  const end = ammTrades(real('calm').txs.at(-1), COINS.calm.pool).at(-1);
  ok(end.virtualQuote > 0n && b.virtualQuote === String(end.virtualQuote) && b.supply === String(end.supply) && BigInt(b.supply) > 9n * 10n ** 14n, 'how much of the pool is virtual, and how many coins exist, are the newest trade\'s own, at no extra read');
  ok(!('vault' in b) && !JSON.stringify(Object.keys(b)).includes('ours'), 'and only what the page needs is sent');
  const x = replayCoin(b);
  ok(x && x.v === 5 && x.sum.n === b.counted && x.sum.enough, 'the page\'s replay counts the same trades the reader did');
  ok(count('getGenesisHash') === 1 && count('getMultipleAccounts') === 1 && net.calls.findIndex((c) => c.method === 'getMultipleAccounts') < net.calls.findIndex((c) => c.method === 'getTransactionsForAddress') && net.calls.length <= 8, `one cheap read, then the deep ones: ${net.calls.length} calls`);
  ok(/^public, max-age=60, s-maxage=900, stale-while-revalidate=\d+/.test(r.headers['cache-control']) && !('access-control-allow-origin' in r.headers), 'cached at the edge; not open to other sites\' pages');
  reset(); const again = await ask(h, CALM);
  ok(again.b.at === b.at && net.calls.length === 0, 'asked again: from memory, no call');
  clock.add += 800_000; await ask(h, CALM); ok(net.calls.length === 0, 'the coins the page opens on or offers are kept a quarter of an hour');
  clock.add += 101_000; await ask(h, CALM);
  ok(deep() > 0 && count('getGenesisHash') === 0, 'then read again');
  const m = newCoin(), one = await ask(h, m); reset(); clock.add += 299_000; await ask(h, m); const held = net.calls.length; clock.add += 2000; await ask(h, m);
  ok(/s-maxage=300/.test(one.headers['cache-control']) && held === 0 && deep() > 0, 'any other coin, five minutes');
  // the build's own rule when the pool did not read
  const saved = net.accounts.get(CALM_POOL); net.accounts.set(CALM_POOL, null);
  ok((await ask(await fresh(), CALM)).b.rule.hex === SHIPPED[4], 'calm\'s pool unread: the last rule this build knows');
  net.accounts.set(CALM_POOL, saved);
}
{
  const h = await fresh(), m = newCoin({ decimals: 9, v22: false, meta: ['Old\0\0\0', '$OLD\0\0'] }), r = await ask(h, m);
  ok(r.b.state === 'ok' && r.b.decimals === 9 && r.b.name === 'Old' && r.b.symbol === 'OLD', 'an older coin: its name from its metadata account, its own decimals');
  const evil = newCoin({ name: `\u202e<img src=x onerror=alert(1)>\u0000${'z'.repeat(5000)}`, symbol: '\u200b\u2066A\nB\u0301\u0301\u0301\u0301\u0301C'.padEnd(900, '!') }), e = (await ask(h, evil)).b;
  ok(e.name.startsWith('<img src=x') && [...e.name].length === 40 && [...e.symbol].length <= 16 && !/[\p{C}\p{Default_Ignorable_Code_Point}]/u.test(e.name + e.symbol), 'a hostile name is cut and stripped, and stays text');
  const none = newCoin({ name: '\u0000\u200b', symbol: null });
  ok((await ask(h, none)).b.name === null, 'a name with nothing in it is null');
}

// ---- every refusal
{
  const h = await fresh(); reset();
  for (const bad of ['', 'x', '0'.repeat(44), CALM.slice(4), `${CALM}1`, 'null', encodeURIComponent(`${CALM}<script>`), '%00'.repeat(20), 'a'.repeat(3000), encodeURIComponent(`https://pump.fun/coin/${CALM}`)]) { const r = await ask(h, bad); if (r.c !== 400 || r.b.state !== 'bad-address' || r.headers['cache-control'] !== 'no-store') ok(false, `bad address ${bad.slice(0, 20)}: ${r.c}`); }
  ok(net.calls.length === 0 && (await ask(h, '', { url: '/api/gt/replay' })).c === 400, 'not an address: 400, and nothing is asked upstream');
  ok((await ask(h, CALM, { method: 'POST' })).c === 405 && (await ask(h, CALM, { method: 'HEAD' })).c === 405 && net.calls.length === 0, 'GET only');
  const say = {};
  const see = async (mint, want, more = () => true, code = 200) => { reset(); const r = await ask(h, mint), n = net.calls.length; say[want] = r.b.error; const good = r.c === code && r.b.state === want && typeof r.b.error === 'string' && r.b.error === r.b.error.toLowerCase() && !r.b.tape && !r.b.rule && more(r.b); ok(good, `${want}: "${r.b.error}"${good ? '' : ` ${r.c} ${JSON.stringify(r.b)}`}`); return n; };
  ok(await see(key(9001), 'not-token') === 2 && deep() === 0, 'and only the cheap read was made');
  net.accounts.set(key(9002), { owner: TOKEN, data: { parsed: { type: 'account', info: {} } } });
  await see(key(9002), 'not-token');
  await see(CALM_POOL, 'not-token'); // an account of calm's own program
  const pooled = newCoin();
  await see(poolOf(pooled), 'not-token', (b) => b.coin === pooled && /pool/.test(b.error));
  await see(newCoin({ txs: null, curve: false, symbol: 'NEW' }), 'on-curve', (b) => b.symbol === 'NEW' && b.pool === null); ok(deep() === 0, 'no deep read for a coin on the curve');
  await see(newCoin({ txs: null, curve: true }), 'no-pool'); await see(newCoin({ txs: null }), 'no-pool');
  await see(newCoin({ quote: key(77) }), 'no-pool'); ok(deep() === 0, 'nor for one with no pool against sol');
  await see(newCoin({ txs: [] }), 'quiet', (b) => b.trades === 0);
  { const m = key(++mints); coin(m, { txs: steady(m, 12) }); await see(m, 'quiet', (b) => b.trades === 12); }
  { const m = key(++mints); coin(m, { txs: steady(m, 60).filter((_, i) => i !== 50) }); await see(m, 'gapped', (b) => b.gaps === 1); ok(said.some((s) => s.includes('"gaps":1') && s.includes(poolOf(m))), 'a gap is logged with its pool'); }
  { const s = real('SOLC'); coin(s.mint, { txs: s.txs, older: true }); await see(s.mint, 'too-busy', (b) => b.trades === 30); }
  ok(new Set(Object.values(say)).size === Object.keys(say).length && Object.keys(say).length === 6, 'each has its own words');
  reset(); for (const m of [key(9001), key(9002)]) await ask(h, m);
  ok(net.calls.length === 0, 'refusals are remembered');
}

// ---- one spelling per lookup
{
  const h = await fresh(); reset();
  const odd = [`?mint=${CALM}&x=1`, `?x=1&mint=${CALM}`, `?mint=${CALM}&mint=${CALM}`, `?mint=${CALM}&`, `?mint=%35${CALM.slice(1)}`, `?mint=${CALM}&utm_source=x`];
  const rs = []; for (const q of odd) rs.push(await ask(h, CALM, { url: `/api/gt/replay${q}` }));
  ok(rs.every((r) => r.c === 308 && r.headers.location === `/api/gt/replay?mint=${CALM}` && /s-maxage/.test(r.headers['cache-control'])) && net.calls.length === 0, 'extra parameters and escapes are sent to the one cached address, with no read');
  ok(rs.every((r) => isAddress(new URL(r.headers.location, 'http://x').searchParams.get('mint'))), 'and it is this route\'s own');
}

// ---- shared reads and budgets
{
  const h = await fresh(), m = newCoin(); reset(); net.delay = 15;
  const rs = await Promise.all(Array.from({ length: 40 }, () => ask(h, m)));
  net.delay = 0;
  ok(rs.every((r) => r.b.state === 'ok') && count('getMultipleAccounts') === 1 && deep() <= 2, `40 people at once, one lookup: ${net.calls.length} calls`);
}
{
  const h = await fresh(), one = '203.0.113.9'; reset();
  const rs = []; for (let k = 0; k < 9; k++) rs.push(await ask(h, newCoin(), { ip: one }));
  const no = rs.filter((r) => r.c === 429);
  ok(rs.slice(0, 6).every((r) => r.b.state === 'ok') && no.length === 3 && no.every((r) => r.b.state === 'busy' && Number(r.headers['retry-after']) > 50 && r.b.retryAfter > 50 && r.b.retryAfter <= 60 && r.headers['cache-control'] === 'no-store' && /a lot of coins/.test(r.b.error)), 'one visitor gets six deep reads a minute, then a 429 with retry-after');
  ok((await ask(h, newCoin())).b.state === 'ok', 'another visitor is not held back');
  reset(); ok((await ask(h, newCoin(), { ip: one })).c === 429 && deep() === 0, 'a visitor over budget sets off no deep read');
  clock.add += 61_000; ok((await ask(h, newCoin(), { ip: one })).b.state === 'ok', 'a minute later they may again');
  // junk addresses run out of cheap reads too, and a /64 is one visitor
  const j = []; reset(); for (let k = 0; k < 30; k++) j.push(await ask(h, key(20_000 + k), { ip: `2001:db8:1:2:${k.toString(16)}::1` }));
  ok(j.filter((r) => r.b.state === 'not-token').length === 20 && j.filter((r) => r.c === 429).length === 10 && net.calls.length === 20, 'junk addresses: 20 cheap reads a minute per visitor (an IPv6 /64 is one)');
}
{
  const h = await fresh(); let go; net.holdDeep = new Promise((r) => { go = r; }); reset();
  const a = ask(h, newCoin()), b = ask(h, newCoin()); await new Promise((r) => setTimeout(r, 40));
  const c = await ask(h, newCoin()); ok(c.c === 503 && c.b.state === 'busy' && Number(c.headers['retry-after']) <= 10 && deep() === 2, 'two deep reads at a time per instance; the next is told to wait');
  go(); net.holdDeep = null; ok((await a).b.state === 'ok' && (await b).b.state === 'ok', 'and the two finish');
}
{
  const h = await fresh(); reset(); const got = {};
  for (let k = 0; k < 40; k++) { const r = await ask(h, newCoin()); got[r.b.state] = (got[r.b.state] || 0) + 1; }
  ok(got.ok === 10 && got.busy === 30, 'a flood from many addresses: 10 deep reads a minute per instance, whoever asks');
  const before = deep(); for (let k = 0; k < 400; k++) await ask(h, key(30_000 + k));
  ok(deep() === before && count('getMultipleAccounts') <= 30, `and at most 30 cheap ones (${count('getMultipleAccounts')})`);
}
// ---- a shared link's picture (replay-card.mjs, built as it ships) reads through this function
{
  const CARD = join(ROOT, 'data', 'cache', `coin-tape-card-${process.pid}.mjs`), up = globalThis.fetch;
  await build({ entryPoints: [join(ROOT, 'web-src', 'replay-card.mjs')], outfile: CARD, bundle: true, format: 'esm', platform: 'node', target: ['node20'], logLevel: 'warning', define: { __CALM_REPLAY__: JSON.stringify({ mint: CALM }) } });
  process.on('exit', () => rmSync(CARD, { force: true }));
  delete process.env.CALM_SITE_ORIGIN; delete process.env.CALM_CARD_ORIGIN; delete process.env.VERCEL_ENV;
  let tape, last; // every picture's read leaves from one address, as a function's does
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://calmpool.fun/')) return up(url, init);
    const u = new URL(url), r = last = await ask(tape, '', { ip: '192.0.2.1', url: u.pathname + u.search, headers: init.headers });
    return new Response(JSON.stringify(r.b), { status: r.c, headers: { 'content-type': 'application/json' } });
  };
  const both = async () => { tape = await fresh(); reset(); return (await import(`${pathToFileURL(CARD).href}?${++copy}`)).default; };
  const card = async (h, mint, ip) => { const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.b = b; } }; await h({ method: 'GET', url: `/api/gt/replay-card?mint=${mint}`, headers: { 'x-forwarded-for': ip } }, res); return res.statusCode; };
  const cards = async (h, n, ip) => { const x = []; for (let k = 0; k < n; k++) x.push(await card(h, newCoin(), typeof ip === 'function' ? ip(k) : ip)); return x.filter((c) => c === 200).length; };

  let h = await both();
  ok(await cards(h, 8, '6.6.6.6') === 4 && last.c === 429 && await card(h, newCoin(), '7.7.7.7') === 200, 'one caller gets four pictures a minute; the next person\'s is still drawn');
  h = await both(); for (let k = 0; k < 20; k++) await card(h, key(40_000 + k), '6.6.6.6');
  ok(count('getMultipleAccounts') === 12 && await card(h, newCoin(), '7.7.7.7') === 200, 'and twelve looks: junk addresses do not take the others\' either');
  h = await both(); let drawn = 0; for (let k = 0; k < 30; k++) { drawn += await cards(h, 1, '6.6.6.6'); clock.add += 61_000; }
  ok(drawn === 12 && await card(h, newCoin(), '7.7.7.7') === 200, 'twelve an hour');
  // one person, by the page and by pictures: one budget. Another visitor still gets in
  h = await both(); for (let k = 0; k < 8; k++) { await ask(tape, newCoin(), { ip: '6.6.6.6' }); await card(h, newCoin(), '6.6.6.6'); }
  ok(deep() <= 12 && said.filter((s) => /"state":"ok"/.test(s)).length > 0 && (await ask(tape, newCoin(), { ip: '7.7.7.7' })).b.state === 'ok', 'pictures give nobody a second budget: six deep reads a minute, both ways together');
  h = await both(); const six = await cards(h, 12, (k) => `8.8.8.${k}`);
  ok(six === 6 && (await ask(tape, newCoin())).b.state === 'ok', 'a rush of links takes six of the ten reads a minute; the page keeps the rest');
  h = await both(); let hour = 0, shown = 0; for (let k = 0; k < 40; k++) { hour += await cards(h, 1, `8.8.9.${k}`); clock.add += 61_000; } for (let k = 0; k < 3; k++) shown += (await ask(tape, newCoin())).b.state === 'ok';
  ok(hour === 30 && shown === 3, 'and thirty of the sixty an hour');
  // several links crawled at one moment
  h = await both(); net.delay = 60; const at = await Promise.all([1, 2, 3, 4].map((k) => card(h, newCoin(), `8.8.8.${k}`))), one = await Promise.all([1, 2, 3].map(() => card(h, newCoin(), '9.9.9.9'))); net.delay = 0;
  ok(at.every((c) => c === 200) && one.filter((c) => c === 200).length >= 2, 'four links crawled at the same moment, idle site: four pictures, two read at a time');
  // who may say so
  h = await both(); await card(h, newCoin(), '6.6.6.6'); const own = newCoin(); let head; const f0 = globalThis.fetch; globalThis.fetch = (u, i) => { if (i?.headers?.['x-calm-card']) head = i.headers['x-calm-card']; return f0(u, i); }; await card(h, own, '5.5.5.5'); globalThis.fetch = f0;
  const forged = []; for (let k = 0; k < 8; k++) forged.push((await ask(tape, newCoin(), { ip: '4.4.4.4', headers: { 'x-calm-card': [head, head.replace(/ .*/, ` 1.1.1.${k}`), `${'0'.repeat(64)} 1.1.1.${k}`, 'x', ''][k % 5] } })).c);
  ok(/^[0-9a-f]{64} 5\.5\.5\.5$/.test(head) && forged.filter((c) => c === 200).length === 6, 'a header copied from another coin, changed or made up is not believed: that visitor stays one visitor');
  process.env.CALM_CARD_KEY = 'a'; const h2 = await both(), k1 = await card(h2, newCoin(), '6.6.6.6'); delete process.env.CALM_CARD_KEY;
  ok(k1 === 200 && !said.some((s) => /5\.5\.5\.5|6\.6\.6\.6/.test(s)), 'a key of its own works too, and no visitor\'s address is logged');
  globalThis.fetch = up;
}
{
  const h = await fresh(), first = newCoin(); await ask(h, first);
  for (let k = 0; k < 41; k++) { if (k % 9 === 0) clock.add += 1000 * 61; await ask(h, newCoin()); }
  net.status = 500; clock.add += 0; const r = await ask(h, first); net.status = null;
  ok(r.b.state === 'down', 'memory is bounded: the oldest of 42 coins was let go');
}

{
  // an hour's budget used up: the refusal says how long that lasts, and calm and the examples still answer
  const h = await fresh(); reset(); let got = 0, at = null, t0 = clock.add;
  const small = (m) => coin(m, { txs: steady(m, 24) });
  for (let k = 0; k < 90 && !at; k++) { if (k && k % 9 === 0) clock.add += 61_000; const r = await ask(h, small(key(50_000 + k))); if (r.b.state === 'ok') got++; else at = r; }
  const left = Math.ceil((3_600_000 - (clock.add - t0)) / 1000), min = Math.ceil(at.b.retryAfter / 60);
  ok(got === 60 && at.c === 503 && at.b.state === 'busy' && Math.abs(at.b.retryAfter - left) < 30 && Number(at.headers['retry-after']) === at.b.retryAfter && at.b.error.includes(`this hour. try again in ${min} minutes`), `60 deep reads an hour per instance, then "${at.b.error}"`);
  for (const [, m] of EXAMPLES) coin(m, { txs: steady(m, 24) });
  const house = await Promise.all([CALM, ...EXAMPLES.map(([, m]) => m)].map((m) => ask(h, m)));
  ok(house.every((r) => r.b.state === 'ok'), 'calm and the coins the page offers have a budget of their own');
  clock.add += left * 1000 + 1000; ok((await ask(h, small(key(60_001)))).b.state === 'ok', 'when the time it gave is up, it reads again');
  // and that budget has an end too, whether the reads work or not
  net.status = 500; reset(); for (let k = 0; k < 200; k++) await ask(h, EXAMPLES[0][1]); const n = net.calls.length; net.status = null;
  ok(n <= 40, `a failing upstream is asked about them ${n} times in a minute, not 200`);
}
{
  const h = await fresh(), one = '203.0.113.77'; let go; net.holdDeep = new Promise((r) => { go = r; }); reset();
  const a = ask(h, newCoin(), { ip: one }); await new Promise((r) => setTimeout(r, 40));
  const b = await ask(h, newCoin(), { ip: one }), c = ask(h, newCoin()); await new Promise((r) => setTimeout(r, 40));
  ok(b.c === 429 && b.b.state === 'busy' && b.b.retryAfter <= 5 && /still being read/.test(b.b.error) && deep() === 2, 'one visitor holds one deep read at a time, so the other place stays free');
  go(); net.holdDeep = null; ok((await a).b.state === 'ok' && (await c).b.state === 'ok' && (await ask(h, newCoin(), { ip: one })).b.state === 'ok', 'and may ask again once it is done');
}
{
  const h = await fresh(), m = newCoin(); reset();
  const no = await ask(h, m, { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'image' } });
  ok(no.c === 403 && no.headers['cache-control'] === 'no-store' && net.calls.length === 0, 'an image or script on another site cannot spend the budgets');
  ok((await Promise.all(['same-origin', 'same-site', 'none'].map((v) => ask(h, m, { headers: { 'sec-fetch-site': v } })))).every((r) => r.b.state === 'ok'), 'calm\'s own page, and an address typed in, are answered');
}
{
  // SOL sent to a coin's pool by anyone: one read of the vault, and the replay stands
  const h = await fresh(), m = key(++mints); coin(m, { txs: madeUp({ mint: m, pool: poolOf(m), n: 80, next: (k) => (k === 70 ? { gap: 2, gift: 1 } : { gap: 50, sell: k % 2 === 1, share: 0.0005 + rnd() * 0.004 }) }).txs }); reset();
  const r = await ask(h, m), v = net.calls.filter((c) => c.params[0] === vaultOf(m));
  ok(r.b.state === 'ok' && r.b.gaps === 0 && r.b.explained === 1 && r.b.counted === 79 && v.length === 1 && v[0].params[1].filters.slot.gte > 0 && !v[0].params[1].filters.tokenTransfer, 'a lamport sent to a pool\'s vault does not switch its replay off');
}

{
  // a day has an end too, and the switch turns strangers' deep reads off, not calm's
  const h = await fresh(); let got = 0, at = null, t0 = clock.add;
  for (let k = 0; k < 420 && !at; k++) { if (k && k % 9 === 0) clock.add += 600_000; const m = key(70_000 + k); coin(m, { txs: steady(m, 24) }); const r = await ask(h, m); if (r.b.state === 'ok') got++; else at = r; }
  const left = Math.ceil((86_400_000 - (clock.add - t0)) / 1000);
  ok(got === 300 && at.c === 503 && Math.abs(at.b.retryAfter - left) < 30 && at.b.error.includes(`today. try again in ${Math.ceil(at.b.retryAfter / 3600)} hours`), `300 a day per instance, then "${at.b.error}"`);
  process.env.CALM_REPLAY_HOURLY = '0'; const off = await fresh(); reset();
  const no = await ask(off, newCoin()), before = deep(), yes = await ask(off, CALM); delete process.env.CALM_REPLAY_HOURLY;
  ok(no.c === 503 && no.headers['cache-control'] === 'no-store' && before === 0 && yes.b.state === 'ok', 'CALM_REPLAY_HOURLY=0 turns new coins off; calm still answers');
}

// ---- the upstream in trouble
{
  // one failed page is not a fact about the coin: the older answer, or none kept
  const h = await fresh(), m = key(++mints), txs = madeUp({ mint: m, pool: poolOf(m), n: 1700, next: () => ({ gap: 1, sell: rnd() < 0.5, share: 0.0005 + rnd() * 0.004 }) }).txs; coin(m, { txs });
  const g = await ask(h, m), whole = deep(); clock.add += 310_000; net.failWarm = true;
  const r = await ask(h, m), n = await ask(await fresh(), m); net.failWarm = false;
  ok(g.b.state === 'ok' && g.b.counted > 900 && whole > 1 && r.b.state === 'ok' && r.b.counted > 0 && (n.b.state === 'ok' || (n.c === 503 && n.headers['cache-control'] === 'no-store')), 'the second read failing never turns a healthy coin into a kept refusal');
  // a visitor's own limit is not passed on to everyone
  const who = '203.0.113.99', k = newCoin(); await ask(h, k); clock.add += 310_000; for (let j = 0; j < 6; j++) await ask(h, newCoin(), { ip: who });
  const own = await ask(h, k, { ip: who });
  ok(own.b.stale === true && own.headers['cache-control'] === 'no-store', 'an older answer given because one visitor is over their own limit is for them alone');
}
{
  const h = await fresh(), m = newCoin(), bad = [];
  for (const v of [{ value: [] }, { value: [1, 'x', [], {}, {}] }, { value: [null, null] }, { value: 'x' }, {}, null]) { net.accountsAre = v; bad.push(await ask(h, m)); }
  net.accountsAre = undefined;
  ok(bad.every((r) => r.c === 503 && r.b.state === 'down' && r.headers['cache-control'] === 'no-store') && (await ask(h, m)).b.state === 'ok', 'a short or broken answer is not "no coin at this address", and is not kept');
}
{
  const h = await fresh(), m = newCoin(), g = (await ask(h, m)).b; clock.add += 310_000; net.status = 503; reset();
  const r = await ask(h, m);
  ok(r.c === 200 && r.b.stale === true && r.b.staleSec >= 130 && r.b.at === g.at && r.b.tape.rows.length === g.tape.rows.length && /s-maxage=15/.test(r.headers['cache-control']), 'upstream down: the last good answer, marked with its age');
  const n = await ask(h, newCoin()); ok(n.c === 503 && n.b.state === 'down' && n.headers['cache-control'] === 'no-store' && Number(n.headers['retry-after']) > 0, 'none to give: 503, never remembered');
  net.status = null; ok((await ask(h, m)).b.stale === undefined, 'back up: a new read');
  clock.add += 3_700_000; net.status = 503; ok((await ask(h, m)).b.state === 'down', 'an answer over an hour old is not passed off'); net.status = null;
}
{
  const h = await fresh(), m = newCoin(); net.status = (q) => (q === 'getTransactionsForAddress' ? 429 : null); reset();
  const r = await ask(h, m); ok(r.c === 503 && r.b.state === 'busy' && deep() === 1, 'told to slow down: busy, and no second try');
  net.status = null; reset(); const s = await ask(h, newCoin()); ok(s.b.state === 'busy' && Number(s.headers['retry-after']) <= 30 && net.calls.length === 0, 'then it leaves the upstream to the rest of the site for a while');
  clock.add += 31_000; ok((await ask(h, m)).b.state === 'ok', 'and comes back');
}
{
  const h = await fresh(), m = newCoin(); net.ms = []; net.fast = true; net.status = (q) => (q === 'getTransactionsForAddress' ? 'hang' : null);
  const awake = setInterval(() => {}, 1000); // a timeout signal alone does not keep node up
  const r = await ask(h, m); clearInterval(awake); net.fast = false; net.status = null;
  ok(r.c === 503 && r.b.state === 'down' && net.ms.length > 0 && Math.max(...net.ms) <= 8500, 'a read that hangs is dropped inside 8.5 s');
}
{
  const h = await fresh(); net.genesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'; const r = await ask(h, newCoin()); net.genesis = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
  ok(r.c === 503 && deep() >= 0 && r.b.state === 'down', 'another network\'s answers are not used');
  ok((await ask(h, newCoin())).b.state === 'ok', 'and it is asked again next time');
  net.error = -32601; const e = await ask(h, newCoin()); net.error = null; ok(e.b.state === 'down' && !JSON.stringify(e.b).includes('secret'), 'an upstream without this read: down, and none of its words');
}
{
  const m = newCoin(); net.urls.clear(); await ask(await fresh(), m); ok([...net.urls].join() === URL_, 'by default it reads the site\'s upstream');
  process.env.CALM_REPLAY_RPC_URL = 'https://own.example/'; net.urls.clear(); await ask(await fresh(), m); delete process.env.CALM_REPLAY_RPC_URL;
  ok([...net.urls].join() === 'https://own.example/', 'CALM_REPLAY_RPC_URL gives it one of its own');
  process.env.CALM_CLUSTER = 'devnet'; reset(); const d = await ask(await fresh(), m); delete process.env.CALM_CLUSTER; ok(d.c === 503 && net.calls.length === 0, 'on a devnet site it answers nothing');
}
{
  // a mistyped upstream address: fetch's own error quotes it, key and all
  const real0 = globalThis.fetch, n = said.length;
  for (const u of ['secret-host.example/?key=TOPSECRET', 'https:// bad host/?key=TOPSECRET']) { process.env.CALM_REPLAY_RPC_URL = u; globalThis.fetch = async () => { throw new TypeError(`Failed to parse URL from ${u}`); }; const r = await ask(await fresh(), newCoin()); if (r.b.state !== 'down' || JSON.stringify(r.b).includes('SECRET')) ok(false, 'the answer to a mistyped address'); }
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token \'<\', "<html>key=TOPSECRET" is not valid JSON'); } }); await ask(await fresh(), newCoin());
  globalThis.fetch = real0; delete process.env.CALM_REPLAY_RPC_URL;
  const errs = said.slice(n).filter((x) => /error/.test(x)); ok(errs.length === 3 && errs.every((x) => /^calm-replay-error (TypeError|SyntaxError)$/.test(x)), 'an error from elsewhere is logged by its kind only');
}
ok(said.length > 0 && !said.some((s) => /secret|TOPSECRET|https?:|203\.0\.113|10\.0\./i.test(s)), `${said.length} log lines: no upstream address, no key, no visitor`);

console.log = log0; Date.now = now0;
rmSync(OUT, { force: true });
console.log(`coin-tape: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
