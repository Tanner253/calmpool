// Reads one coin's latest PumpSwap trades for the fee replay (web-src/coin-tape.mjs serves it). It makes no
// request itself: page() is handed in, so the tests run it against a chain in memory.
//
//   Read A, the trades shown: the newest PAGE transactions that moved the coin in or out of its canonical pool.
//     Asking for those alone matters: bots name a busy pool in thousands of transactions that trade nothing.
//   Read B, the warm-up: only the older trades big enough to touch the rule's memory. A trade under 1/20,000 of
//     the pool adds exactly 0, so leaving it out changes nothing. It stops as soon as every trade of A has a
//     certain fee (web-src/coin-replay.mjs countFrom), or at the caps below.
//
// Completeness: each trade's event carries the reserves before it, and what it did gives the reserves after it,
// so consecutive trades of A must link to the unit. Where they do not, liquidity added or removed in between
// explains it (the coins those transactions moved are the whole difference, and the rule's memory does not
// care). When the coin side links and only the SOL side rose, someone may have sent SOL to the pool's vault, which
// anyone can do for a lamport; but a buy and a sell that were missed can leave the same trace. So one more read
//   Read V: every transaction that names the vault, from the first such rise to the last. A trade cannot leave the
//     vault out, so none may be listed between the two, and what the others put in must be the whole rise.
// Anything else is a gap: every trade before the last one is dropped, and no warm-up is read. A read that failed is not
// one: the caller hears of it, and may have an older answer.
import { ammTrades, ammCreated } from '../site-src/venue-legs.mjs';
import { TRADE_FIELDS, WARM_FIELDS, addOf, readCoin, countFrom } from './coin-replay.mjs';
import { MIN_TRADES } from './shadow.mjs';

export const PAGE = 1000; // the most one call gives
export const MAX_PAGES = 5;
export const WINDOW = 30; // half-lives of warm-up: settling took up to 23 on the busiest coins tried
const KEEP = 0.6; // read down to 0.6 of the smallest coin amount that counts at the reserve last seen,
const FLOOR = 0.9; // and accept a page only where 0.9 of it is still above the cut: the reserve moves, a buy pays fees

const WSOL = 'So11111111111111111111111111111111111111112';
const held = (list, pool, mint) => (list || []).reduce((s, b) => (b.owner === pool && b.mint === mint ? s + BigInt(b.uiTokenAmount.amount) : s), 0n);
const byChain = (a, b) => a.slot - b.slot || a.i - b.i;

const parsed = (tx, pool) => ammTrades(tx, pool).map((l) => ({ ...l, sell: !l.buy, slot: tx.slot, t: tx.blockTime || l.t, sig: tx.transaction.signatures[0], i: tx.transactionIndex ?? null }));
/** A step in one of pump's longer routes: charged the protocol's 0.05% and nothing else. Other steps pay the full fee. */
export const isHop = (l) => l.rates.lp === 0 && l.rates.creator === 0 && l.bps === 5;

/**
 * page({ slot, amount, limit, vault }) resolves to { data, paginationToken }, newest first; vault: true asks for
 * all that names the pool's SOL vault, whatever it moved. more() says whether there is time for another. anchor:
 * calm's pool's (coin-replay.mjs clocks). Resolves to { state: 'ok', tape, warm, ... } (the body's own fields), or
 * { state: 'quiet' | 'gapped' | 'too-busy' }, each with pages, gaps, explained and trades.
 * virtualQuote, supply: as the newest trade's event gives them, null when it is an older one without: how much of the
 * reserve that sets the price is no real SOL, and how many coins exist.
 */
export async function readTrades({ page, more = () => true, mint, pool, rule, anchor = 0, limit = PAGE, maxPages = MAX_PAGES }) {
  let pages = 0, broke = null; // broke: a read after the first that failed
  const seen = new Set();
  // parsed at once and dropped: a page is some 15 MB of JSON
  const read = async (o) => {
    pages++;
    const r = await page({ limit, ...o });
    if (!Array.isArray(r?.data)) throw Object.assign(new Error('upstream gave no page'), { ours: true });
    const txs = [], last = r.data.at(-1)?.slot; // only the oldest can be the one that opened the pool
    for (const tx of r.data) {
      const sig = tx?.transaction?.signatures?.[0];
      if (!sig || tx.meta?.err || seen.has(sig)) continue;
      seen.add(sig);
      txs.push({ slot: tx.slot, i: tx.transactionIndex ?? 0, sig, moved: held(tx.meta?.postTokenBalances, pool, mint) - held(tx.meta?.preTokenBalances, pool, mint), born: tx.slot === last && ammCreated(tx, pool),
        legs: parsed(tx, pool) });
    }
    return { txs: txs.reverse().sort(byChain), rows: r.data.length, more: Boolean(r.paginationToken) };
  };

  const A = await read({});
  let a = [], prev = null, moved = 0n, between = false, gaps = 0, explained = 0, rises = []; // rises: { at, from, to }, breaks read V may explain
  for (const x of A.txs) {
    if (!x.legs.length) { moved += x.moved; between = true; continue; }
    for (const l of x.legs) {
      if (prev && (l.base !== prev.base2 || l.quote !== prev.quote2)) {
        if (between && l.base - prev.base2 === moved) explained++;
        else if (l.base === prev.base2 && l.quote > prev.quote2 && l.virtualQuote === prev.virtualQuote) { if (l.sig === prev.sig) explained++; else rises.push({ at: a.length, from: prev, to: l }); }
        else { gaps++; a = []; rises = []; }
      }
      a.push(l); prev = l; moved = 0n; between = false;
    }
  }
  if (rises.length) {
    let v = null;
    if (a.length >= MIN_TRADES && more()) {
      pages++;
      try {
        const x = await page({ limit, vault: true, slot: { gte: rises[0].from.slot, lte: rises.at(-1).to.slot } });
        if (Array.isArray(x?.data)) v = x.data.filter((tx) => tx?.transaction?.signatures?.[0] && !tx.meta?.err).map((tx) => {
          const legs = ammTrades(tx, pool), extra = held(tx.meta?.postTokenBalances, pool, WSOL) - held(tx.meta?.preTokenBalances, pool, WSOL) - legs.reduce((s, l) => s + l.quote2 - l.quote, 0n);
          return { slot: tx.slot, i: tx.transactionIndex ?? 0, sig: tx.transaction.signatures[0], trade: legs.length > 0, extra: extra > 0n ? extra : 0n }; // extra: SOL it put in beside its trades
        });
      } catch (e) { broke = e; }
    }
    let cut = 0;
    // both trades must be on the list themselves, in order: then it reaches from one to the other
    const whole = ({ from, to }) => {
      const p = v?.find((x) => x.sig === from.sig), q = v?.find((x) => x.sig === to.sig);
      if (!p || !q || byChain(p, q) >= 0) return false;
      const mid = v.filter((x) => byChain(x, p) > 0 && byChain(x, q) < 0);
      // to the lamport; or less, when the rest came with one of the two trades (whose own extra may hold fees as well)
      const rise = to.quote - from.quote2, sent = mid.reduce((s, x) => s + x.extra, 0n);
      return !mid.some((x) => x.trade) && (sent === rise || (sent < rise && sent + p.extra + q.extra >= rise));
    };
    for (const x of rises) if (whole(x)) explained++; else { gaps++; cut = x.at; }
    a = a.slice(cut);
  }
  const facts = () => ({ pages, gaps, explained, trades: a.length });
  // amounts travel as plain numbers: a pool too big for one is not a coin this page can show
  const big = a.some((l) => [l.sol, l.coin, l.base, l.quote].some((v) => v > BigInt(Number.MAX_SAFE_INTEGER)));
  if (broke && a.length < MIN_TRADES) throw broke;
  if (big || a.length < MIN_TRADES) return { state: gaps || big ? 'gapped' : 'quiet', ...facts() };

  const tape = { fields: TRADE_FIELDS, rows: a.map((l) => [l.t, l.slot, l.i, l.sig, l.sell ? 1 : 0, ...[l.sol, l.coin, l.base, l.quote, l.fee].map(Number), l.bps, isHop(l) ? 1 : 0]) };
  const first = a[0], win = Math.max(0, first.slot - WINDOW * rule.halfLife);
  let b = [], open = first.slot, born = !gaps && A.txs[0]?.born === true; // the pool's own first transaction: the memory really was empty
  const warm = () => ({ fields: WARM_FIELDS, rows: b, open, born });
  const { trades } = readCoin({ tape, warm: warm() });
  const start = () => countFrom({ ...readCoin({ tape: { ...tape, rows: [] }, warm: warm() }), trades }, rule, anchor);
  let from = start(), edge = first.slot, base = Number(first.base), near = base; // the pool's coins: what sets the cut, and right after edge
  const older = (x) => byChain(x, { slot: first.slot, i: first.i ?? 0 }) < 0;
  while (from > 0 && !gaps && !born && open > win && pages < maxPages && more()) {
    const amount = Math.max(1, Math.floor((base * KEEP) / 20_000));
    let B;
    try { B = await read({ slot: { gte: win, lte: edge }, amount }); } catch (e) { broke = e; break; } // what is held already decides what counts
    let txs = B.txs.filter(older);
    // the pool held fewer coins back then than this page's cut allowed for (a trade says so, or liquidity added since
    // then does): keep what is newer, ask again from there
    let low = null, had = near;
    for (let k = txs.length - 1; k >= 0 && !low && amount > 1; k--) {
      const x = txs[k], after = had;
      for (const l of x.legs.toReversed()) { had = Number(l.base); if (Math.floor((had * FLOOR) / 20_000) < amount) { low = { slot: x.slot, base: had, near: had }; break; } }
      if (!x.legs.length && !x.born) { had = Math.max(1, had - Number(x.moved)); if (Math.floor((had * FLOOR) / 20_000) < amount) low = { slot: x.slot, base: had, near: after }; }
    }
    if (low) { for (const x of txs) if (x.slot <= low.slot) seen.delete(x.sig); txs = txs.filter((x) => x.slot > low.slot); }
    b = [...txs.flatMap((x) => x.legs).map((l) => [l.slot, l.sell ? 1 : 0, addOf(l)]).filter((r) => r[2] > 0), ...b];
    if (txs[0]?.born) { born = true; open = txs[0].slot; }
    else if (low) { if (txs.length) open = txs[0].slot; edge = low.slot; base = low.base; near = low.near; }
    else if (!B.more) open = win;
    else {
      if (!txs.length) break; // one slot fuller than a page: no way past it
      open = edge = txs[0].slot;
      base = near = had;
    }
    from = start();
  }
  if (trades.length - from < MIN_TRADES && broke) throw broke;
  if (trades.length - from < MIN_TRADES) return { state: gaps ? 'gapped' : 'too-busy', ...facts() };
  const end = a.at(-1), said = (v) => (v == null ? null : String(v));
  return { state: 'ok', tape, warm: warm(), virtualQuote: said(end.virtualQuote), supply: said(end.supply), ...facts(), counted: trades.length - from, complete: gaps === 0, from: a[0].t, to: a.at(-1).t, span: a.at(-1).t - a[0].t };
}
