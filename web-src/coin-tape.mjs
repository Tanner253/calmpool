// The fee replay's tape for any pump.fun coin (built to web/api/gt/replay.js, a Vercel function of its own):
//
//   GET /api/gt/replay?mint=<address>
//
// state "ok": what web-src/coin-replay.mjs replayCoin() takes
//   { state, mint, name, symbol, decimals, pool, rule: { v, hex, anchor }, tape: { fields, rows }, warm: { fields, rows, open, born },
//     virtualQuote, supply, trades, counted, complete, gaps, explained, from, to, span, at }
//   name, symbol  cleaned, null when there is none; text from the chain all the same: textContent only
//   rule          calm's live rule, read from its pool in the same call as the coin; anchor: the slot its clock counts
//                 from (left out when the pool did not read)
//   tape          the coin's latest PumpSwap trades, oldest first, /api/gt/pump's fields plus hop (a step in one of
//                 pump's longer routes, charged 0.05%)
//   warm          the older trades that can still be in the rule's memory: [slot, sell 0 or 1, what it added]
//   virtualQuote  the part of the pool's priced reserve that is no real SOL (lamports), and supply, the coins that exist
//                 (units): strings, from the newest trade's own event, so they cost no read. null when it does not say
//   complete      no trade is missing between from and to. gaps, explained: web-src/coin-reader.mjs
// Any other state comes with error (one line to show) and, once the coin is known, its name, symbol and pool:
//   about the coin (200)  not-token (coin: the mint, when a coin's pool was pasted), on-curve, no-pool, quiet, gapped, too-busy
//   about the request     bad-address (400), elsewhere (403), busy (429 or 503, with retry-after), down (503)
//
// The upstream is metered and the rest of the site lives on it, so this route is the one that gives way:
//   - nothing is asked for an address that is not one; then one cheap read (is it a coin, is there a pool) before
//     any deep one; at most 1 + 5 calls a lookup (plus the genesis check, once per instance), inside 8.5 s
//   - one deep read per coin at a time, shared by everyone asking; one at a time per visitor and two per instance;
//     budgets per visitor and per instance (minute, hour and day), and a refusal says how long it lasts; when the upstream says slow down,
//     no lookups at all for a while. calm and the page's own examples have a budget apart, so a rush on either side
//     leaves the other alone
//   - a shared link's picture (replay-card.mjs, known by card-key.mjs) is counted for the visitor or crawler it is drawn
//     for, never for the function that asks, and has a share of the same budgets: the rest stays the page's
//   - a request a browser marks as another site's is refused before any read
//   - answers and refusals are kept in memory (bounded) and at Vercel's edge; any other spelling of the same
//     lookup (extra parameters, escapes) is sent to the one address that is cached, without a read
// CALM_REPLAY_RPC_URL gives it an upstream of its own; without it, the market API's. CALM_REPLAY_HOURLY and
// CALM_REPLAY_DAILY: deep reads per instance (60 an hour, 300 a day); 0 turns them off, but for calm and the examples.
/* global __CALM_REPLAY__, __CALM_DEFAULT_CLUSTER__ */
import { PublicKey } from '@solana/web3.js';
import { AMM_PDA, AMM_PROGRAM_ID, WSOL_MINT } from '../client/pumpswap.mjs';
import { decodeAmmPool } from '../client/pumpswapmath.mjs';
import { PDA } from '../client/pumpcurve.mjs';
import { decodeCurve } from '../client/pumpmath.mjs';
import { decodePool, base58 } from '../client/state.mjs';
import { decode, fromHex } from '../client/math.mjs';
import { SHIPPED } from './shadow.mjs';
import { cleanText, isAddress, EXAMPLES, CALM_ANCHOR } from './coin-replay.mjs';
import { readTrades } from './coin-reader.mjs';
import { visitor, cardVisitor } from './card-key.mjs';

const CLUSTER = process.env.CALM_CLUSTER === 'mainnet' || process.env.CALM_CLUSTER === 'devnet' ? process.env.CALM_CLUSTER : __CALM_DEFAULT_CLUSTER__;
const CALM_POOL = __CALM_REPLAY__.pool; // the mainnet pool, whose rule is the one replayed
const HOUSE = new Set([__CALM_REPLAY__.mint, ...EXAMPLES.map(([, mint]) => mint)]); // the coins the page itself opens on or offers
const GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const METADATA = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');
const TOKEN_PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];

/* ── limits ── */
const BUDGET_MS = 8_500, MORE_MS = 6_000; // no read runs past the first; no new one starts after the second
const MIN = 60_000, HOUR = 3_600_000, DAY = 24 * HOUR;
const LOOKS = { ip: [20, MIN], all: [30, MIN], house: [30, MIN], cardIp: [12, MIN], card: [20, MIN] }; // cheap reads
const cap = (k, d) => { const t = (process.env[k] || '').trim(), n = Number(t); return t && n >= 0 ? Math.floor(n) : d; };
const HOURLY = cap('CALM_REPLAY_HOURLY', 60), DAILY = cap('CALM_REPLAY_DAILY', 300);
// a page costs the upstream's plan about a hundred times a plain call: these keep the worst day an instance can have small
const DEEP = { ip: [[6, MIN], [20, HOUR]], all: [[10, MIN], [HOURLY, HOUR], [DAILY, DAY]], house: [[6, MIN], [15, HOUR], [300, DAY]],
  // the previews' part of the above: at most half of an hour's and a day's, and no one caller can have all of it
  cardIp: [[4, MIN], [12, HOUR]], card: [[6, MIN], [Math.ceil(HOURLY / 2), HOUR], [Math.ceil(DAILY / 2), DAY]] };
const AT_ONCE = 2, REST_MS = 30_000;
const TURN_MS = 2_500; // a picture gets one try, so it waits this long for its turn; the page is told to ask again
const KEEP = 40, KEEP_NO = 500, STALE_MS = HOUR; // answers and refusals held per instance; how old a stand-in may be
// seconds an answer is fresh, here and at the edge
const TTL = { ok: 300, 'not-token': 120, 'no-pool': 120, 'on-curve': 60, quiet: 120, gapped: 60, 'too-busy': 300 }, HOUSE_TTL = 900;

/* ── the words ── */
const SAY = {
  'bad-address': 'that is not a coin address. paste the coin\'s mint address or its pump.fun link.',
  'not-token': 'there is no coin at this address.',
  pool: 'that is a coin\'s pool, not the coin.',
  'on-curve': 'this coin is still on pump.fun\'s curve. it can be replayed once it trades on pumpswap.',
  'no-pool': 'this coin has no pumpswap pool against sol.',
  quiet: 'fewer than 20 trades to replay. try again once it has traded more.',
  gapped: 'its trades did not link up one to the next, so there is no replay to stand behind. try again in a minute.',
  'too-busy': 'too many trades landed too close together to read back far enough. try again later.',
  busy: 'the reader is busy. try again in a few seconds.',
  often: 'that is a lot of coins at once. wait a minute, then try again.',
  one: 'your last coin is still being read. try again in a few seconds.',
  elsewhere: 'this answers calm\'s own page.',
  down: 'the chain did not answer. try again in a minute.',
};

/** What to say when nothing can be read for sec seconds. mine: it is the visitor's own budget that is used up. */
const wait = (sec, mine) => (sec > 5400 ? `the reader has looked up a lot of coins today. try again in ${Math.ceil(sec / 3600)} hours.` : sec > 90 ? `${mine ? 'you have' : 'the reader has'} looked up a lot of coins this hour. try again in ${Math.ceil(sec / 60)} minutes.`
  : mine ? SAY.often : sec > 10 ? 'the reader is busy. wait a minute, then try again.' : SAY.busy);

/* ── the upstream ── */
// only words written here reach the log: an error from elsewhere may quote the address asked, with its key
const own = (text, more) => Object.assign(new Error(text), { ours: true }, more);
const upstream = () => ['CALM_REPLAY_RPC_URL', 'CALM_INDEX_RPC_URL', 'CALM_RPC_URL'].map((k) => (process.env[k] || '').trim()).find(Boolean) || 'https://api.mainnet-beta.solana.com';
let restUntil = 0, checked = null;
async function rpc(method, params, until) {
  console.log(`calm-upstream ${method}`); // the method only: never the URL or the params
  const r = await fetch(upstream(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(Math.max(1, until - Date.now())) });
  const j = r.ok ? await r.json() : null;
  if (r.status === 429 || j?.error?.code === -32429) { restUntil = Date.now() + REST_MS; throw own(`upstream ${method}: 429`, { slow: true }); }
  if (!r.ok) throw own(`upstream ${method}: http ${r.status}`);
  if (!j || typeof j !== 'object') throw own(`upstream ${method}: no answer`);
  if (j.error) throw own(`upstream ${method}: ${Number(j.error.code)}`);
  return j.result;
}
// remembered only once the upstream gave a genesis hash; any other answer is asked again next time
const genesisOk = (until) => { checked ??= rpc('getGenesisHash', [], until).then((g) => g === GENESIS || (checked = null, false), (e) => { checked = null; throw e; }); return checked; };

/* ── what the address is: one call ── */
const bytes = (a) => (Array.isArray(a?.data) ? Buffer.from(a.data[0], 'base64') : null);
// Metaplex metadata: key u8, update authority, mint, then name and symbol as length-prefixed strings
function metaplex(b, mint) {
  if (!b || b.length < 73 || b[0] !== 4 || base58(b.subarray(33, 65)) !== mint) return {};
  let o = 65;
  const str = () => { const n = o + 4 <= b.length ? b.readUInt32LE(o) : 0; const s = b.subarray(o + 4, Math.min(b.length, o + 4 + Math.min(n, 400))).toString('utf8'); o += 4 + n; return s; };
  return { name: str(), symbol: str() };
}
async function lookUp(mint, until) {
  const key = new PublicKey(mint), pool = AMM_PDA.canonicalPool(key).toBase58();
  const metadata = PublicKey.findProgramAddressSync([Buffer.from('metadata'), METADATA.toBuffer(), key.toBuffer()], METADATA)[0].toBase58();
  const [ok, r] = await Promise.all([genesisOk(until), rpc('getMultipleAccounts', [[mint, pool, PDA.curve(key).toBase58(), metadata, CALM_POOL], { encoding: 'jsonParsed', commitment: 'confirmed' }], until)]);
  if (!ok) throw own('upstream is not Solana mainnet');
  // five accounts, each there or null: a shorter answer must not pass for "no coin here"
  if (!Array.isArray(r?.value) || r.value.length !== 5 || r.value.some((a) => a !== null && typeof a?.owner !== 'string')) throw own('upstream gave no accounts');
  const [m, p, c, md, calm] = r.value;
  const info = TOKEN_PROGRAMS.includes(m?.owner) && m.data?.parsed?.type === 'mint' ? m.data.parsed.info : null;
  if (!info) {
    // the pool's address is what most charts show: say which coin it belongs to
    let coin = null;
    if (m?.owner === AMM_PROGRAM_ID.toBase58()) try { const base = new PublicKey(decodeAmmPool(bytes(m)).baseMint); if (AMM_PDA.canonicalPool(base).toBase58() === mint) coin = base.toBase58(); } catch { /* not a pool either */ }
    return { state: 'not-token', error: coin ? SAY.pool : SAY['not-token'], ...(coin ? { coin } : {}) };
  }
  const named = (info.extensions || []).find((e) => e.extension === 'tokenMetadata')?.state || metaplex(md?.owner === METADATA.toBase58() ? bytes(md) : null, mint);
  const coin = { name: cleanText(named.name, 40), symbol: cleanText(named.symbol, 16)?.replace(/^\$+(?=.)/, '') ?? null, decimals: info.decimals, pool };
  let open = false, onCurve = false, vault = null;
  try { const q = p?.owner === AMM_PROGRAM_ID.toBase58() ? decodeAmmPool(bytes(p)) : null; open = Boolean(q) && base58(q.baseMint) === mint && base58(q.quoteMint) === WSOL_MINT.toBase58(); if (open) vault = base58(q.quoteVault); } catch { /* not a pool */ }
  if (!open) {
    try { onCurve = Boolean(c?.data) && !decodeCurve(bytes(c)).complete; } catch { /* no curve */ }
    return { state: onCurve ? 'on-curve' : 'no-pool', ...coin, pool: null };
  }
  // calm's live rule; the last one this build knows if its pool did not read
  const top = Math.max(...Object.keys(SHIPPED).map(Number));
  let rule = { v: top, hex: SHIPPED[top] };
  try { const d = decodePool(bytes(calm)); if (decode(fromHex(d.genomeHex))) rule = { v: d.generation + 1, hex: d.genomeHex, anchor: Number(d.pool.sig.anchor) }; } catch { /* the build's */ }
  return { state: null, ...coin, rule, vault };
}

/* ── the deep read ── */
async function readCoin(mint, facts, until) {
  const { state: _, vault, ...coin } = facts, t0 = Date.now();
  const page = async ({ limit, slot, amount, vault: all }) => rpc('getTransactionsForAddress', [all ? vault : coin.pool, {
    transactionDetails: 'full', sortOrder: 'desc', limit, encoding: 'json', maxSupportedTransactionVersion: 1,
    commitment: 'finalized', // the filter by coin moved is offered on finalized only
    filters: { status: 'succeeded', ...(slot ? { slot } : {}), ...(all ? {} : { tokenTransfer: { mint, ...(amount ? { amount: { gte: amount } } : {}) } }) },
  }], until);
  const { pages, ...r } = await readTrades({ page, mint, pool: coin.pool, rule: decode(fromHex(coin.rule.hex)), anchor: coin.rule.anchor ?? CALM_ANCHOR, more: () => Date.now() < until - (BUDGET_MS - MORE_MS) });
  console.log(`calm-replay ${JSON.stringify({ state: r.state, pages, ms: Date.now() - t0, trades: r.trades, counted: r.counted ?? 0, explained: r.explained, gaps: r.gaps, ...(r.gaps ? { pool: coin.pool } : {}) })}`);
  if (r.state === 'ok') return { ...coin, ...r };
  const { rule: __, ...shown } = coin;
  return { ...shown, ...r };
}

/* ── memory and budgets, per instance ── */
const lru = (max) => {
  const m = new Map();
  return { get: (k) => { const v = m.get(k); if (v) { m.delete(k); m.set(k, v); } return v; }, set: (k, v) => { m.delete(k); if (m.size >= max) m.delete(m.keys().next().value); m.set(k, v); }, delete: (k) => m.delete(k) };
};
const good = lru(KEEP), refused = lru(KEEP_NO), looking = new Map(), reading = new Map();
const holding = new Set(); // the deep reads still running, but for the house's: by visitor, a picture's by its coin
const ttlOf = (b) => (b.state === 'ok' && HOUSE.has(b.mint) ? HOUSE_TTL : TTL[b.state]);
const age = (e) => Date.now() - e.at;
const fresh = (e) => (e && age(e) < ttlOf(e.body) * 1000 ? e : null);
const keep = (mint, r) => {
  const body = { state: r.state, ...(SAY[r.state] && !r.error ? { error: SAY[r.state] } : {}), mint, ...r, at: Math.floor(Date.now() / 1000) };
  const e = { at: Date.now(), body };
  if (r.state === 'ok') { good.set(mint, e); refused.delete(mint); } else refused.set(mint, e);
  return e;
};
const spent = new Map(); // `${who}:${window}` -> { at, n }
/** Seconds until a budget has something left: 0 when it does now. */
const over = (who, [max, ms]) => { if (max < 1) return Math.ceil(ms / 1000); const h = spent.get(`${who}:${ms}`), rest = h && h.n >= max ? h.at + ms - Date.now() : 0; return rest > 0 ? Math.ceil(rest / 1000) : 0; };
/** The same for several, as [who, window]: the longest. */
const short = (list) => Math.max(...list.map(([who, w]) => over(who, w)));
/** Take one from every budget, or from none: the seconds to wait when any is used up, else 0. */
function take(list) {
  if (spent.size > 5000) for (const [k, h] of spent) if (Date.now() - h.at > Number(k.slice(k.lastIndexOf(':') + 1))) spent.delete(k);
  const sec = short(list);
  if (sec) return sec;
  for (const [who, w] of list) { const k = `${who}:${w[1]}`, h = spent.get(k); if (h && Date.now() - h.at < w[1]) h.n++; else spent.set(k, { at: Date.now(), n: 1 }); }
  return 0;
}
const share = (map, mint, f) => { let p = map.get(mint); if (!p) { p = f().finally(() => map.delete(mint)); map.set(mint, p); } return p; };
const refuse = (code, state, after, words = SAY[state]) => Object.assign(new Error(state), { code, state, after, words });

async function answer(mint, who, card) {
  const until = Date.now() + BUDGET_MS, house = HOUSE.has(mint), place = card ? `card ${mint}` : who;
  const e = fresh(good.get(mint)) || fresh(refused.get(mint));
  if (e) return e;
  if (!reading.has(mint)) {
    const rest = Math.ceil((restUntil - Date.now()) / 1000);
    if (rest > 0) throw refuse(503, 'busy', rest, wait(rest));
    if (!looking.has(mint) && !house) {
      const own = [[`look ${who}`, LOOKS.ip], ...(card ? [[`card look ${who}`, LOOKS.cardIp]] : [])], sec = short(own);
      if (sec) throw refuse(429, 'busy', sec, wait(sec, true));
      const all = take([...own, ['look', LOOKS.all], ...(card ? [['card look', LOOKS.card]] : [])]);
      if (all) throw refuse(503, 'busy', all, wait(all));
    }
    if (!looking.has(mint) && house) {
      const sec = Math.max(...DEEP.house.map((w) => over('house', w))) || take([['house look', LOOKS.house]]);
      if (sec) throw refuse(503, 'busy', sec, wait(sec));
    }
    const facts = await share(looking, mint, () => lookUp(mint, until));
    if (facts.state) return keep(mint, facts);
    const now = fresh(good.get(mint)) || fresh(refused.get(mint)); // someone else's read ended meanwhile
    if (now) return now;
    if (!reading.has(mint)) {
      if (house) { const sec = take(DEEP.house.map((w) => ['house', w])); if (sec) throw refuse(503, 'busy', sec, wait(sec)); }
      else {
        const own = [...DEEP.ip.map((w) => [`deep ${who}`, w]), ...(card ? DEEP.cardIp.map((w) => [`card ${who}`, w]) : [])], all = [...own, ...DEEP.all.map((w) => ['deep', w]), ...(card ? DEEP.card.map((w) => ['card', w]) : [])];
        const mine = short(own);
        if (mine) throw refuse(429, 'busy', mine, wait(mine, true));
        if (!card && holding.has(who)) throw refuse(429, 'busy', 3, SAY.one);
        // a crawler asks for several links at once, and once only
        for (const end = Date.now() + TURN_MS; card && holding.size >= AT_ONCE && !short(all) && Date.now() < end;) await new Promise((r) => setTimeout(r, 40));
        const come = fresh(good.get(mint)) || fresh(refused.get(mint));
        if (come) return come;
        if (reading.has(mint)) return reading.get(mint);
        if (holding.size >= AT_ONCE) throw refuse(503, 'busy', 5);
        const sec = take(all);
        if (sec) throw refuse(503, 'busy', sec, wait(sec));
        holding.add(place);
      }
      share(reading, mint, () => readCoin(mint, facts, until).then((r) => keep(mint, r)).finally(() => { if (!house) holding.delete(place); }));
    }
  }
  return reading.get(mint);
}

export default async function handler(req, res) {
  const send = (code, body, [maxAge, swr] = []) => {
    res.setHeader('cache-control', maxAge ? `public, max-age=${Math.min(maxAge, 60)}, s-maxage=${maxAge}, stale-while-revalidate=${swr}, stale-if-error=${swr}` : 'no-store');
    return res.status(code).json(body);
  };
  if (req.method !== 'GET') { res.setHeader('allow', 'GET'); return send(405, { error: 'GET only' }); }
  // a browser says when another site's page asks (an <img> there would spend the budgets); anything else may not say
  const site = req.headers['sec-fetch-site'];
  if (site && !['same-origin', 'same-site', 'none'].includes(site)) return send(403, { state: 'elsewhere', error: SAY.elsewhere });
  const u = new URL(req.url, 'http://x'), mint = u.searchParams.get('mint');
  if (!isAddress(mint)) return send(400, { state: 'bad-address', error: SAY['bad-address'] });
  if (u.search !== `?mint=${mint}`) { res.setHeader('location', `/api/gt/replay?mint=${mint}`); return send(308, { state: 'moved' }, [3600, 86400]); }
  try {
    if (CLUSTER !== 'mainnet' || !CALM_POOL) throw own('mainnet only');
    const pic = cardVisitor(req, mint), e = await answer(mint, pic ?? visitor(req), pic !== null), ttl = ttlOf(e.body);
    return send(200, e.body, [ttl, ttl * 2]);
  } catch (e) {
    // the last good answer, a little old and marked so, beats a refusal
    const g = good.get(mint);
    if (g && age(g) < STALE_MS) return send(200, { ...g.body, stale: true, staleSec: Math.round(age(g) / 1000) }, e.code === 429 ? [] : [15, 30]); // one visitor's own limit is not everyone's answer
    const r = e.state ? e : e.slow ? refuse(503, 'busy', REST_MS / 1000, wait(REST_MS / 1000)) : refuse(503, 'down', 30);
    if (r !== e) console.log(`calm-replay-error ${e?.ours ? e.message : /^\w{1,40}$/.test(e?.name) ? e.name : 'Error'}`);
    res.setHeader('retry-after', String(r.after));
    return send(r.code, { state: r.state, error: r.words, retryAfter: r.after });
  }
}
