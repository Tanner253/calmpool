// calm's market API (built to web/api/gt/<route>.js, one Vercel function per route). The first four
// follow GeckoTerminal's "Integration API Standards" for non-EVM DEXes (also DEX Screener's adapter
// shape); the rest feed the site's own chart, feed and stats in live mode.
//
//   GET /api/gt/latest-block                      { block }
//   GET /api/gt/asset?id=<mint>                   { asset }     the pool's two mints only
//   GET /api/gt/pair?id=<pool>                    { pair }      this pool only
//   GET /api/gt/events?fromBlock=<n>&toBlock=<n>  { events }    swaps, joins and exits, both ends inclusive
//   GET /api/gt/chart                             { pool, trades, stats, lp, pump, from, to }
//   GET /api/gt/price                             { solUsd, source, at }
//   GET /api/gt/holders                           { holders, accounts, at }
//   GET /api/gt/pool                              { slot, data, slotMs, at }   the pool account (base64), the slot
//                                                 it was read at, the cluster's measured slot length
//   GET /api/gt/pump                              { source, points, trades, from, to, complete }   the coin's price
//                                                 on pump.fun (its curve; its canonical PumpSwap pool once
//                                                 graduated): one point a minute, [time, SOL per coin], the
//                                                 last trade's price that minute, over the last 300 trades;
//                                                 pool: PumpSwap's reserves as its newest trade left them, with
//                                                 that trade's sig, slot and time (null when not known)
//                                                 ?tape=1 adds tape: those PumpSwap trades themselves (TAPE_FIELDS below)
//
// Load: every route is cached at Vercel's edge (s-maxage) and served stale while one request refreshes it
// (stale-while-revalidate), so the upstream sees about one read per route per region per s-maxage however
// many people are on the page. Each answer also stays in the function's memory; when the upstream fails
// or rate-limits, the last good answer is served with `stale: true` and its age, never an error, as long as
// this instance has one. Every upstream call is logged as one `calm-upstream` line (method only).
//
// Blocks are Solana slots, finalized only. Events come from the program's own log lines, each tied to
// the program invocation that wrote it (site-src/pool-events.mjs). Amounts are decimal strings.
//
// CALM_CLUSTER (devnet | mainnet) picks the deployment record and the expected genesis. The upstream
// is CALM_INDEX_RPC_URL, else CALM_RPC_URL, else the cluster's public RPC; its address is never
// returned or logged. Read-only (GET), any origin, a per-IP budget.
/* global __CALM_DEPLOYMENTS__, __CALM_DEFAULT_CLUSTER__ */
import { eventsFromTx, dec, ratio } from '../site-src/pool-events.mjs';
import { curveTick, ammTick, ammTrades } from '../site-src/venue-legs.mjs';
import { base58 } from '../client/state.mjs';

export { eventsFromTx, dec, ratio };
const CLUSTER = process.env.CALM_CLUSTER === 'mainnet' ? 'mainnet' : process.env.CALM_CLUSTER === 'devnet' ? 'devnet' : __CALM_DEFAULT_CLUSTER__;
const DEP = __CALM_DEPLOYMENTS__[CLUSTER] || {};
const PUMP = DEP.pump || null; // { curve, curveAtas, coinSide } once the mainnet record carries it
const GENESIS = { devnet: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG', mainnet: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d' }[CLUSTER];
const PUBLIC = { devnet: 'https://api.devnet.solana.com', mainnet: 'https://api.mainnet-beta.solana.com' }[CLUSTER];
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const PER_MIN = 240;
const MAX_RANGE = 2_000_000; // slots per events call (about 9 days)
const hits = new Map();
let checked = null;

const upstream = () => (process.env.CALM_INDEX_RPC_URL || '').trim() || (process.env.CALM_RPC_URL || '').trim() || PUBLIC;
async function rpc(method, params) {
  console.log(`calm-upstream ${method}`); // the method only: never the URL or the params
  const r = await fetch(upstream(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(20_000) });
  if (r.status === 429 || r.status >= 500) throw new Error(`upstream ${method}: http ${r.status}`);
  const j = await r.json();
  if (j.error) throw new Error(`upstream ${method}: ${j.error.code}`);
  return j.result;
}
// up to 100 full transactions a call, newest first, where the upstream offers it (Helius'
// getTransactionsForAddress); null where it does not, and the caller reads them one by one
let bulkOk = true;
async function recentTxs(address, limit, filters) {
  if (!bulkOk) return null;
  const out = [];
  let paginationToken;
  try {
    while (out.length < limit) {
      const page = Math.min(100, limit - out.length);
      const r = await rpc('getTransactionsForAddress', [address, { transactionDetails: 'full', limit: page, sortOrder: 'desc', encoding: 'json', maxSupportedTransactionVersion: 1, ...(filters ? { filters } : {}), commitment: 'confirmed', ...(paginationToken ? { paginationToken } : {}) }]);
      out.push(...r.data);
      paginationToken = r.paginationToken;
      if (!paginationToken || r.data.length < page) break; // Helius gives a token even on the last, short page
    }
  } catch (e) {
    if (/: -32601|: -32602|: -32600/.test(e.message)) { bulkOk = false; return null; } // not offered here
    throw e;
  }
  return out;
}
async function genesisOk() {
  // remembered only once the upstream gave a genesis hash; any other answer is asked again next time
  if (!checked) checked = rpc('getGenesisHash', []).then((g) => { if (typeof g !== 'string') { checked = null; return false; } return g === GENESIS; }).catch(() => { checked = null; return false; });
  return checked;
}
function budget(ip) {
  const now = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.at > 60_000) hits.delete(k);
  const h = hits.get(ip);
  const cur = h && now - h.at < 60_000 ? h : { at: now, n: 0 };
  cur.n += 1;
  hits.set(ip, cur);
  return cur.n <= PER_MIN;
}

// small caches: a finalized transaction or block never changes
const cache = (max) => { const m = new Map(); return { get: (k) => m.get(k), set: (k, v) => { if (m.size >= max) m.delete(m.keys().next().value); m.set(k, v); return v; } }; };
const txCache = cache(2000), blockCache = cache(500);

const finalizedSlot = () => rpc('getSlot', [{ commitment: 'finalized' }]);
async function blockSigs(slot) {
  return blockCache.get(slot) || blockCache.set(slot, (await rpc('getBlock', [slot, { transactionDetails: 'signatures', rewards: false, commitment: 'finalized', maxSupportedTransactionVersion: 1 }])).signatures);
}
async function getTx(sig) {
  return txCache.get(sig) || txCache.set(sig, await rpc('getTransaction', [sig, { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: 1 }]));
}

async function latestBlock() {
  const slot = await finalizedSlot();
  for (let s = slot; s > slot - 20; s--) {
    const t = await rpc('getBlockTime', [s]).catch(() => null);
    if (t) return { block: { blockNumber: s, blockTimestamp: t } };
  }
  throw new Error('no block time');
}

async function asset(id) {
  if (!id || (id !== DEP.mintA && id !== DEP.mintB)) return null;
  if (id === 'So11111111111111111111111111111111111111112') return { asset: { id, name: 'Wrapped SOL', symbol: 'SOL', decimals: 9 } };
  const a = await rpc('getAccountInfo', [id, { encoding: 'jsonParsed', commitment: 'finalized' }]);
  const info = a?.value?.data?.parsed?.info;
  if (!info) return null;
  const md = (info.extensions || []).find((e) => e.extension === 'tokenMetadata')?.state;
  const sym = id === DEP.mintA ? DEP.symbolA : DEP.symbolB;
  return { asset: { id, name: md?.name || sym, symbol: md?.symbol || sym, decimals: info.decimals, totalSupply: dec(BigInt(info.supply), info.decimals) } };
}

async function pair(id) {
  if (!id || id !== DEP.pool) return null;
  const t = DEP.initTx ? await getTx(DEP.initTx).catch(() => null) : null;
  return {
    pair: {
      id, dexKey: 'calm', asset0Id: DEP.mintA, asset1Id: DEP.mintB,
      ...(t ? { createdAtBlockNumber: t.slot, createdAtBlockTimestamp: t.blockTime, createdAtTxnId: DEP.initTx, creator: t.transaction.message.accountKeys[0] } : {}),
      metadata: { fee: "dynamic: set by the pool's on-chain fee rule, changed only after a public waiting period", program: DEP.programId },
    },
  };
}

async function events(from, to) {
  const fin = await finalizedSlot();
  if (to > fin) throw Object.assign(new Error('toBlock is past the latest block'), { status: 400 });
  const sigs = [];
  let before;
  for (let page = 0; page < 50; page++) {
    const got = await rpc('getSignaturesForAddress', [DEP.pool, { limit: 1000, commitment: 'finalized', ...(before ? { before } : {}) }]);
    for (const s of got) if (s.slot >= from && s.slot <= to && !s.err) sigs.push(s);
    if (got.length < 1000 || got.at(-1).slot < from) break;
    before = got.at(-1).signature;
  }
  sigs.sort((x, y) => x.slot - y.slot);
  const out = [];
  for (const s of sigs) {
    const [tx, inBlock] = await Promise.all([getTx(s.signature), blockSigs(s.slot)]);
    const idx = inBlock.indexOf(s.signature);
    if (!tx || idx < 0) throw new Error('transaction not found in its block');
    for (const e of eventsFromTx(tx, s.signature, idx, DEP)) out.push({ block: { blockNumber: s.slot, blockTimestamp: tx.blockTime }, ...e });
  }
  out.sort((x, y) => x.block.blockNumber - y.block.blockNumber || x.txnIndex - y.txnIndex || x.eventIndex - y.eventIndex);
  return { events: out };
}

// The site's chart, feed and stats: the pool's last 300 transactions (confirmed), oldest first.
//   pool:   [unixTime, priceSolPerCoin] after each event (spot, before fees)
//   trades: swaps, oldest first: { t, sig, side: 'buy'|'sell', coin, sol, feePct, fee, price, maker, reserves }
//           coin and sol are decimal strings; fee is in the input token; feePct is the charged rate in %
//   stats:  over the trades returned in the last 24 h: { trades24h, volumeSol24h (= vol24hSol), feesSol24h,
//           from, complete }. complete=false when 300 transactions did not reach back 24 h (the sums are then
//           lower bounds). A sell's fee is in the coin, counted in SOL at that trade's price.
//           Pool age: firstTradeTs, the pool's first swap (unix s; null before any trade, or while the
//           history is too long to reach, when firstTradeBefore bounds it); sevenDays: true once the first
//           trade is 7 days old. fees7dSol, volume7dSol: the last 7 days' sums when 300 transactions reach
//           back that far, else null (a busy pool's week is beyond this reader; the page then uses 24 h).
//   lp:     the pool's shares, read from chain: { supply (the pool's own count), minted (the share token's
//           supply), teamWallet, teamShares, teamSharePct, burnedSharePct, permanentSharePct }. A burned share
//           leaves the token supply but not the pool's count, so burnedSharePct = (supply − 1,000 locked −
//           minted) ÷ supply, and permanentSharePct = (supply − minted) ÷ supply: the part nobody can ever
//           withdraw (burned plus the 1,000 locked; at launch the team kept its shares, not burned, so only the 1,000). Percentages are
//           floored to 5 decimals. teamShares is every share-token account the team wallet owns (null with
//           no teamWallet).
const chartCache = { at: 0, body: null };
const confirmedTx = (sig) => txCache.get(sig) || rpc('getTransaction', [sig, { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 1 }]).then((t) => (t ? txCache.set(sig, t) : t));
async function chart() {
  if (chartCache.body && Date.now() - chartCache.at < 30_000) return chartCache.body;
  const now = Math.floor(Date.now() / 1000);
  const coinIsA = !PUMP || String(PUMP.coinSide).toUpperCase() !== 'B'; // tools/calm-record.mjs writes 'A'
  // the last 300 transactions: in 3 bulk reads where the upstream offers them, else signatures then each
  const bulk = await recentTxs(DEP.pool, 300);
  if (bulk) for (const t of bulk) txCache.set(t.transaction.signatures[0], t);
  const got = bulk ? bulk.map((t) => ({ signature: t.transaction.signatures[0], blockTime: t.blockTime, slot: t.slot, err: t.meta?.err ?? null }))
    : await rpc('getSignaturesForAddress', [DEP.pool, { limit: 300, commitment: 'confirmed' }]);
  const psigs = got.filter((s) => !s.err).reverse();
  const pool = [], trades = [];
  for (let i = 0; i < psigs.length; i += 8) {
    const txs = await Promise.all(psigs.slice(i, i + 8).map((s) => confirmedTx(s.signature)));
    txs.forEach((tx, k) => {
      const t = tx?.blockTime || psigs[i + k].blockTime;
      for (const e of eventsFromTx(tx, psigs[i + k].signature, 0, DEP, { raw: true })) {
        const r0 = Number(e.reserves.asset0), r1 = Number(e.reserves.asset1);
        if (r0 > 0 && r1 > 0) pool.push([t, coinIsA ? r1 / r0 : r0 / r1]);
        if (e.eventType !== 'swap') continue;
        // asset0 is mint A; "buy" means SOL in, coin out
        const coinIn = coinIsA ? e.asset0In : e.asset1In;
        const side = coinIn ? 'sell' : 'buy';
        const coin = coinIsA ? (e.asset0In || e.asset0Out) : (e.asset1In || e.asset1Out);
        const sol = coinIsA ? (e.asset1In || e.asset1Out) : (e.asset0In || e.asset0Out);
        const fee = e.metadata.fees0In || e.metadata.fees1In;
        trades.push({ t, sig: e.txnId, side, coin, sol, fee, feePct: e.raw.ppm / 10_000, price: Number(sol) / Number(coin), maker: e.maker, reserves: e.reserves });
      }
    });
  }
  const day = now - 86400, recent = trades.filter((x) => x.t >= day);
  const feeSol = (x) => (x.side === 'buy' ? Number(x.fee) : Number(x.fee) * x.price); // a sell's fee is in coin
  const sum = (xs, f) => Number(xs.reduce((s, x) => s + f(x), 0).toFixed(9));
  const oldest = psigs[0]?.blockTime ?? now;
  const whole = got.length < 300; // every transaction the pool ever had is in this read
  const week = now - 7 * 86400, lastWeek = trades.filter((x) => x.t >= week), reachesWeek = whole || oldest <= week;
  const first = await firstTrade(whole ? trades[0]?.t ?? null : undefined, oldest);
  const stats = {
    trades24h: recent.length,
    volumeSol24h: sum(recent, (x) => Number(x.sol)),
    vol24hSol: sum(recent, (x) => Number(x.sol)),
    feesSol24h: sum(recent, feeSol),
    from: oldest,
    complete: whole || oldest <= day,
    firstTradeTs: first.ts,
    firstTradeBefore: first.before,
    sevenDays: (first.ts ?? first.before ?? Infinity) <= week,
    fees7dSol: reachesWeek ? sum(lastWeek, feeSol) : null,
    volume7dSol: reachesWeek ? sum(lastWeek, (x) => Number(x.sol)) : null,
  };
  const lp = await lpFacts().catch(() => null);
  const out = { cluster: CLUSTER, pool, trades, stats, lp, from: pool[0]?.[0] ?? now - 3600, to: now };
  chartCache.at = Date.now();
  chartCache.body = out;
  return out;
}

// The pool's first swap: found once and kept (it never changes). known: the first trade's time from a read
// that holds the whole history (null: no trade yet); undefined: the history is longer, so read it from the
// oldest end, at most 20 pages of signatures; past that, give the oldest time seen as a bound for 10 minutes.
const first = { ts: undefined, before: null, at: 0 };
async function firstTrade(known, oldestSeen) {
  if (first.ts != null) return { ts: first.ts, before: null };
  if (known !== undefined) { if (known != null) first.ts = known; return { ts: known, before: null }; }
  if (first.before != null && Date.now() - first.at < 600_000) return { ts: null, before: first.before };
  let before, page = 0, sigs = [];
  for (; page < 20; page++) {
    const got = await rpc('getSignaturesForAddress', [DEP.pool, { limit: 1000, commitment: 'confirmed', ...(before ? { before } : {}) }]);
    if (!got.length) break;
    sigs = got;
    before = got.at(-1).signature;
    if (got.length < 1000) { page = -1; break; }
  }
  const oldestFirst = sigs.filter((s) => !s.err).reverse();
  if (page !== -1) { first.before = Math.min(oldestSeen, oldestFirst[0]?.blockTime ?? oldestSeen); first.at = Date.now(); return { ts: null, before: first.before }; }
  for (const s of oldestFirst.slice(0, 60)) {
    const tx = await confirmedTx(s.signature);
    if (eventsFromTx(tx, s.signature, 0, DEP, { raw: true }).some((e) => e.eventType === 'swap')) { first.ts = tx?.blockTime ?? s.blockTime; return { ts: first.ts, before: null }; }
  }
  first.before = oldestSeen; first.at = Date.now();
  return { ts: null, before: oldestSeen };
}

// the pool's shares and the team's part of them, from chain (see the chart comment above)
const MIN_LIQ = 1000n;
async function lpFacts() {
  if (!DEP.pool || !DEP.lpMint) return null;
  const [acct, minted, team] = await Promise.all([
    rpc('getAccountInfo', [DEP.pool, { encoding: 'base64', commitment: 'confirmed' }]),
    rpc('getTokenSupply', [DEP.lpMint, { commitment: 'confirmed' }]),
    DEP.teamWallet ? rpc('getTokenAccountsByOwner', [DEP.teamWallet, { mint: DEP.lpMint }, { encoding: 'jsonParsed', commitment: 'confirmed' }]) : null,
  ]);
  const d = Buffer.from(acct.value.data[0], 'base64');
  const supply = d.readBigUInt64LE(232); // the pool's own share count (client/state.mjs decodePool)
  const mintedN = BigInt(minted.value.amount);
  const teamShares = team ? team.value.reduce((s, a) => s + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n) : null;
  const pct = (n) => (supply > 0n ? Number((n * 10_000_000n) / supply) / 100_000 : 0);
  const burned = supply - MIN_LIQ - mintedN;
  return {
    supply: String(supply), minted: String(mintedN), teamWallet: DEP.teamWallet || null,
    teamShares: teamShares == null ? null : String(teamShares), teamSharePct: teamShares == null ? null : pct(teamShares),
    burnedSharePct: burned > 0n ? pct(burned) : 0,
    permanentSharePct: supply > 0n ? pct(supply - mintedN) : 0,
  };
}

// SOL in US dollars (mainnet SOL's price, whatever the cluster): Coinbase's public spot price, else
// Kraken's last trade. Both are public and keyless. Cached 30 s.
const priceCache = { at: 0, body: null };
const SOURCES = [
  ['coinbase', 'https://api.coinbase.com/v2/prices/SOL-USD/spot', (j) => Number(j?.data?.amount)],
  ['kraken', 'https://api.kraken.com/0/public/Ticker?pair=SOLUSD', (j) => Number(Object.values(j?.result || {})[0]?.c?.[0])],
];
async function price() {
  if (priceCache.body && Date.now() - priceCache.at < 30_000) return priceCache.body;
  for (const [source, url, read] of SOURCES) {
    try {
      const v = read(await (await fetch(url, { signal: AbortSignal.timeout(5000) })).json());
      if (v > 0) {
        priceCache.at = Date.now();
        priceCache.body = { solUsd: v, source, at: Math.floor(Date.now() / 1000) };
        return priceCache.body;
      }
    } catch { /* the next source */ }
  }
  if (priceCache.body) return priceCache.body; // the last good price beats none (its `at` shows its age)
  throw new Error('no SOL/USD price');
}

// Holders of the coin (mint A): wallets with a balance above zero, counted once each, leaving out the
// pool's own vaults, the pump.fun curve's accounts and the coin's PumpSwap pool (its vault's owner).
// Cached 5 minutes.
const holdersCache = { at: 0, body: null };
async function holders() {
  if (holdersCache.body && Date.now() - holdersCache.at < 300_000) return holdersCache.body;
  const t22 = DEP.tokenProgramA === TOKEN_2022;
  // token account layout: mint (0..32), owner (32..64), amount (64..72); Token-2022 accounts carry
  // their type at 165 (2 = account), plain ones are exactly 165 bytes
  const filters = [{ memcmp: { offset: 0, bytes: DEP.mintA } }, t22 ? { memcmp: { offset: 165, bytes: '3' } } : { dataSize: 165 }];
  const accs = await rpc('getProgramAccounts', [DEP.tokenProgramA, { encoding: 'base64', commitment: 'confirmed', filters, dataSlice: { offset: 32, length: 40 } }]);
  const skip = new Set([DEP.vaultA, DEP.vaultB, ...(PUMP?.curveAtas || [])]);
  const ammOwner = PUMP?.ammPool || null;
  const owners = new Set();
  let n = 0;
  for (const a of accs) {
    if (skip.has(a.pubkey)) continue;
    const d = Buffer.from(a.account.data[0], 'base64');
    if (d.length < 40 || d.readBigUInt64LE(32) === 0n) continue;
    if (ammOwner && base58(d.subarray(0, 32)) === ammOwner) continue;
    n++;
    owners.add(d.subarray(0, 32).toString('hex'));
  }
  const body = { holders: owners.size, accounts: n, at: Math.floor(Date.now() / 1000) };
  holdersCache.at = Date.now();
  holdersCache.body = body;
  return body;
}

// The pool account as the live page reads it (web-src/live.mjs), every few seconds per visitor: one edge-cached
// answer for everyone, so visitors never reach the RPC themselves. slotMs: the cluster's slot length from
// its recent performance samples, read once every 10 minutes.
const poolCache = { at: 0, body: null }, slotLen = { at: 0, ms: null };
async function poolState() {
  if (poolCache.body && Date.now() - poolCache.at < 2_000) return poolCache.body;
  if (!slotLen.ms || Date.now() - slotLen.at > 600_000) {
    const s = await rpc('getRecentPerformanceSamples', [6]).catch(() => null);
    const n = s?.reduce((a, x) => a + x.numSlots, 0), secs = s?.reduce((a, x) => a + x.samplePeriodSecs, 0);
    if (n > 0 && secs > 0) { slotLen.ms = (secs * 1000) / n; slotLen.at = Date.now(); }
  }
  const a = await rpc('getAccountInfo', [DEP.pool, { encoding: 'base64', commitment: 'confirmed' }]);
  if (!a?.value) throw Object.assign(new Error('pool account not found'), { status: 404 });
  poolCache.at = Date.now();
  poolCache.body = { slot: a.context.slot, data: a.value.data[0], slotMs: slotLen.ms, at: Math.floor(Date.now() / 1000) };
  return poolCache.body;
}

// The coin's price on pump.fun, for the chart beside the calm pool's: one point a minute, the last trade's
// price in SOL per coin (site-src/venue-legs.mjs). Before graduation, the curve's own trades. After it, one
// series over the coin's whole life:
//   1. the bonding curve's minutes, read once at graduation and baked in (tools/calm-pump-history.mjs:
//      a completed curve never trades again);
//   2. the canonical PumpSwap pool's minute closes from graduation on, from GeckoTerminal's public candles
//      (SOL-quoted, a few minutes behind), so the series has no hole however busy the pool is;
//   3. the pool's latest 300 succeeded trades from chain, over those, for the newest minutes.
// graduated: { t, tx } marks the migration. Only succeeded transactions are read (bots spam failed ones):
// bulk reads only, where the upstream offers them, so this route never adds per-transaction load.
/* global __CALM_PUMP_CURVE__ */
const CURVE_HIST = typeof __CALM_PUMP_CURVE__ !== 'undefined' ? __CALM_PUMP_CURVE__ : null;
const pumpCache = { at: 0, body: null }, gtCandleCache = { at: 0, pts: null };
// GeckoTerminal minute candles for a pool, closes from `since` on (pages of 1000 minutes, newest first)
async function gtCloses(pool, since) {
  if (gtCandleCache.pts && Date.now() - gtCandleCache.at < 60_000) return gtCandleCache.pts;
  const out = [];
  let before = null, got = false;
  for (let page = 0; page < 5; page++) {
    const u = `https://api.geckoterminal.com/api/v2/networks/solana/pools/${pool}/ohlcv/minute?aggregate=1&limit=1000&currency=token&token=base${before ? `&before_timestamp=${before}` : ''}`;
    const r = await fetch(u, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) break;
    const j = await r.json();
    // the candles must be the coin's, quoted in SOL
    if (j?.meta?.base?.address !== DEP.mintA || j?.meta?.quote?.address !== DEP.mintB) break;
    const l = j?.data?.attributes?.ohlcv_list || [];
    got = true;
    for (const c of l) if (c[0] >= since && c[4] > 0) out.push([c[0], c[4]]);
    if (l.length < 1000 || l.at(-1)[0] <= since) break;
    before = l.at(-1)[0];
  }
  if (!got) return null; // asked again next time
  gtCandleCache.at = Date.now();
  gtCandleCache.pts = out;
  return out;
}
// whether a transaction that is not a trade moved the coin in PumpSwap's vault (liquidity added or taken out)
const vaultMoved = (tx, pool) => {
  const of = (l) => (l || []).find((b) => b.owner === pool && b.mint === DEP.mintA)?.uiTokenAmount?.amount;
  return of(tx.meta?.preTokenBalances) !== of(tx.meta?.postTokenBalances);
};
// tape: every PumpSwap trade of the same read, oldest first in chain order, one array a trade (web-src/shadow.mjs
// replays it). t unix s; i the transaction's place in its slot (null if not given); sell 0 or 1; sol lamports (what a buy paid in all,
// what a sell drew before fees); coin units; base and quote the reserves it was priced on, before it (quote with
// the pool's virtual reserve); fee lamports charged; bps the rates charged, summed. null while on the curve.
const TAPE_FIELDS = ['t', 'slot', 'i', 'sig', 'sell', 'sol', 'coin', 'base', 'quote', 'fee', 'bps'];
async function pumpSeries() {
  if (pumpCache.body && Date.now() - pumpCache.at < 30_000) return pumpCache.body;
  if (!PUMP) throw Object.assign(new Error('this coin has no pump.fun curve'), { status: 404 });
  const amm = DEP.graduated === true;
  if (amm && !PUMP.ammPool) throw Object.assign(new Error('graduated: the record does not name the PumpSwap pool yet (tools/calm-record.mjs)'), { status: 503 });
  const address = amm ? PUMP.ammPool : PUMP.curve;
  const hist = amm && CURVE_HIST?.curve === PUMP.curve ? CURVE_HIST : null;
  const gradMin = hist?.graduated?.t ? Math.floor(hist.graduated.t / 60) * 60 : null;
  const [txs, closes] = await Promise.all([
    recentTxs(address, 300, { status: 'succeeded' }),
    amm && gradMin ? gtCloses(address, gradMin).catch(() => null) : null,
  ]);
  if (!txs && !closes) throw Object.assign(new Error('this upstream cannot list transactions in bulk'), { status: 503 });
  const byMin = new Map();
  if (hist) for (const [t, p] of hist.points) if (t <= gradMin) byMin.set(t, p);
  if (closes) for (const [t, p] of closes) byMin.set(t, p);
  let trades = 0, pool = null;
  const tape = [];
  for (const tx of [...(txs || [])].reverse()) { // oldest first, so each minute keeps its last trade
    if (tx.meta?.err) continue;
    if (amm) for (const l of ammTrades(tx, address)) tape.push([tx.blockTime || l.t, tx.slot, tx.transactionIndex ?? null, tx.transaction.signatures[0], l.buy ? 0 : 1, ...[l.sol, l.coin, l.base, l.quote, l.fee].map(Number), l.bps]);
    const k = amm ? ammTick(tx, address) : curveTick(tx, DEP.mintA);
    if (!k || !Number.isFinite(k.price)) { if (pool && vaultMoved(tx, address)) pool = null; continue; }
    trades++;
    if (amm) pool = k.virtualQuote == null ? null : { sig: tx.transaction?.signatures?.[0] ?? null, slot: tx.slot ?? null, t: tx.blockTime || k.t, base: String(k.base), quote: String(k.quote), virtualQuote: String(k.virtualQuote), supply: String(k.supply), fees: k.fees };
    byMin.set(Math.floor((tx.blockTime || k.t) / 60) * 60, k.price);
  }
  const points = [...byMin].sort((a, b) => a[0] - b[0]);
  const now = Math.floor(Date.now() / 1000);
  const body = {
    cluster: CLUSTER, source: amm ? 'pumpswap' : 'curve', points, trades, pool, from: points[0]?.[0] ?? now, to: now,
    tape: amm && txs ? { fields: TAPE_FIELDS, rows: tape } : null,
    complete: amm ? Boolean(hist && closes) : (txs?.length ?? 0) < 300,
    graduated: hist ? { t: hist.graduated.t, tx: hist.graduated.tx } : null,
    sources: amm ? { curve: hist ? 'chain, saved at graduation' : null, pumpswap: closes ? 'geckoterminal minute closes, then chain (latest 300 trades)' : 'chain (latest 300 trades)' } : { curve: 'chain' },
  };
  pumpCache.at = Date.now();
  pumpCache.body = body;
  return body;
}

// edge caching per route: [s-maxage, stale-while-revalidate] in seconds
const EDGE = { 'latest-block': [1, 5], asset: [300, 3600], pair: [3600, 86400], events: [3600, 86400], chart: [15, 300], price: [30, 600], holders: [120, 1800], pool: [3, 60], pump: [15, 300] };
// a route's last good answer in this instance, served when the upstream fails, marked stale with its age
const LAST = { chart: chartCache, price: priceCache, holders: holdersCache, pool: poolCache, pump: pumpCache };
export const ROUTES = ['latest-block', 'asset', 'pair', 'events', 'chart', 'price', 'holders', 'pool', 'pump'];
const int = (v) => (/^\d{1,15}$/.test(String(v ?? '')) ? Number(v) : null);

export default async function handler(req, res) {
  res.setHeader('access-control-allow-origin', '*');
  const send = (code, body, maxAge = 0, swr = 0) => {
    res.setHeader('cache-control', maxAge ? `public, max-age=${Math.min(maxAge, 60)}, s-maxage=${maxAge}${swr ? `, stale-while-revalidate=${swr}, stale-if-error=${swr}` : ''}` : 'no-store');
    return res.status(code).json(body);
  };
  // the trades themselves only when asked for (?tape=1): every open page polls this route, one panel draws them
  const trim = (body) => { if (route !== 'pump' || u.searchParams.get('tape') === '1') return body; const { tape: _, ...rest } = body; return rest; };
  const ok = (route, body) => send(200, trim(body), ...EDGE[route]);
  // the upstream failed: this instance's last good answer, marked, cached briefly so the next try comes soon
  const stale = (route) => { const c = LAST[route]; return c?.body ? send(200, trim({ ...c.body, stale: true, staleSec: Math.round((Date.now() - c.at) / 1000) }), 5, 30) : null; };
  if (req.method !== 'GET') return send(405, { error: 'GET only' });
  const u = new URL(req.url, 'http://x');
  const route = u.pathname.split('/').filter(Boolean).at(-1);
  if (!ROUTES.includes(route)) return send(404, { error: 'unknown route', routes: ROUTES });
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (!budget(ip)) { res.setHeader('retry-after', '30'); return send(429, { error: 'Too many requests: wait a minute.' }); }
  try {
    if (route === 'price') { try { return ok('price', await price()); } catch (e) { const r = stale('price'); if (r) return r; throw e; } } // no chain call
    if (!DEP.pool) return send(503, { error: `no ${CLUSTER} deployment yet` });
    if (!(await genesisOk())) { const r = stale(route); if (r) return r; res.setHeader('retry-after', '30'); return send(503, { error: `upstream is not Solana ${CLUSTER}` }); }
    if (route === 'latest-block') return ok('latest-block', await latestBlock());
    if (route === 'asset') { const r = await asset(u.searchParams.get('id')); return r ? ok('asset', r) : send(404, { error: 'unknown asset' }); }
    if (route === 'pair') { const r = await pair(u.searchParams.get('id')); return r ? ok('pair', r) : send(404, { error: 'unknown pair' }); }
    if (route === 'events') {
      const from = int(u.searchParams.get('fromBlock')), to = int(u.searchParams.get('toBlock'));
      if (from == null || to == null || from > to) return send(400, { error: 'fromBlock and toBlock: integers, fromBlock <= toBlock' });
      if (to - from > MAX_RANGE) return send(400, { error: `at most ${MAX_RANGE} blocks per call` });
      return ok('events', await events(from, to)); // finalized blocks only: the answer never changes
    }
    if (route === 'chart' || route === 'holders' || route === 'pool' || route === 'pump') {
      try { return ok(route, await (route === 'chart' ? chart() : route === 'holders' ? holders() : route === 'pump' ? pumpSeries() : poolState())); } catch (e) { if (e.status) throw e; const r = stale(route); if (r) return r; throw e; }
    }
  } catch (e) {
    if (e.status) return send(e.status, { error: e.message });
    console.log(`calm-gt-error ${JSON.stringify({ route, error: String(e?.message || e).replace(/https?:\/\/\S+/g, '<url>').slice(0, 240) })}`);
    res.setHeader('retry-after', '30');
    return send(503, { error: 'upstream did not answer; try again' });
  }
}
