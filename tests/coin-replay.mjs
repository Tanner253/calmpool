// fee replay, the core and the reader (web-src/coin-replay.mjs, coin-reader.mjs), offline: what a visitor pastes and
// what the chain calls a coin; the counting rule against brute force (any memory before the tape, every shipped rule
// and random ones, every clock setting); made-up pools whose whole life is known, read back in small pages; gaps and
// liquidity moves; and real transactions of three coins and calm (tests/fixtures/coin-tapes.json).
import { readFileSync } from 'node:fs';
import { mintOf, isAddress, cleanText, coinText, readCoin, replayCoin, settle, countFrom, clocks, feeRange, addOf, breakEven, onClock, EXAMPLES, CALM_ANCHOR, TRADE_FIELDS, WARM_FIELDS } from '../web-src/coin-replay.mjs';
import { readTrades, isHop, WINDOW } from '../web-src/coin-reader.mjs';
import { SHIPPED, readTape, replay, summarize } from '../web-src/shadow.mjs';
import { ammTrades, ammCreated, b58, unb58 } from '../site-src/venue-legs.mjs';
import { decode, encode, fromHex, toHex, decay, feeOf, valid, SIG_CAP } from '../client/math.mjs';
import { COINS, ODD, real, txOf, upstreamOf, madeUp, seeded } from './coin-chain.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}`); if (c) pass++; else fail++; };
const RULES = Object.values(SHIPPED).map((h) => decode(fromHex(h))), V4 = RULES[3];
const rnd = seeded(20261221), int = (n) => Math.floor(rnd() * (n + 1));
const CALM = '5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump';

// ---- what was pasted
ok([CALM, ` ${CALM}\n`, `https://pump.fun/coin/${CALM}`, `pump.fun/coin/${CALM}`, `https://www.pump.fun/${CALM}`, `HTTPS://PUMP.FUN/coin/${CALM}?tab=chart#x`, `http://pump.fun/coin/${CALM}/`].every((s) => mintOf(s) === CALM), 'an address or a pump.fun coin link gives the mint');
ok(['', null, undefined, 'calm', CALM.slice(3), `${CALM}1`, CALM.replace('5', '0'), 'z'.repeat(44), '1'.repeat(33), `https://pump.fun.evil.com/coin/${CALM}`, `https://evil.com/pump.fun/coin/${CALM}`, `https://pump.fun@evil.com/coin/${CALM}`, `https://pump.fun/profile/x/${CALM}`, `javascript:${CALM}`, `https://pump.fun/coin/${CALM}<b>`, 'https://pump.fun/coin/', 'a'.repeat(5000), {}].every((s) => mintOf(s) === null), 'anything else is not a coin');
ok(isAddress('1'.repeat(32)) && !isAddress('1'.repeat(31)) && Array.from({ length: 300 }, () => Uint8Array.from({ length: 28 + int(8) }, () => int(255))).every((b) => isAddress(b58(b)) === (b.length === 32)), 'an address is base58 of exactly 32 bytes');

// ---- names from the chain
ok(cleanText('  Chad\u0000 \n Cheese\u0007 ') === 'Chad Cheese' && cleanText('\u202eevil\u2066x\u200b\ufeff\u3164') === 'evilx' && cleanText('치즈호랑이') === '치즈호랑이' && cleanText('<b>&"') === '<b>&"', 'names keep their letters and lose control, bidi and invisible characters');
ok(cleanText('a'.repeat(900), 10) === `${'a'.repeat(9)}…` && [...cleanText('😀'.repeat(50), 8)].length === 8 && cleanText(`z${'\u0301'.repeat(80)}`).length === 3, 'names are capped, by whole characters, and accents do not stack');
ok([null, undefined, '', ' \u200b\u2800 ', '\ud800'].every((s) => cleanText(s) === null), 'a name with nothing to show is no name');
ok(coinText(12_345_678_000_000, 6) === '12.3m' && coinText(12_345_678_000_000, 9) === '12.3k' && coinText(5, 0) === '5' && coinText(999_600_000, 6) === '1k' && coinText(1, 9) === '<0.001' && coinText('1500000000', 9) === '1.5', 'a coin amount uses the mint\'s own decimals');

// ---- the decoder it leans on: the same bytes as plain long division
{
  const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const slow = (s) => { let n = 0n; for (const c of s) { const i = A.indexOf(c); if (i < 0) return null; n = n * 58n + BigInt(i); } const o = []; while (n > 0n) { o.unshift(Number(n % 256n)); n /= 256n; } for (const c of s) { if (c !== '1') break; o.unshift(0); } return o; };
  const same = (s) => { const a = slow(s), b = unb58(s); return a === null ? b === null : b !== null && a.length === b.length && a.every((x, i) => x === b[i]); };
  const some = Array.from({ length: 1500 }, (_, k) => '1'.repeat(k % 5) + Array.from({ length: int(k % 9 ? 60 : 640) }, () => A[int(57)]).join(''));
  ok(some.every(same) && ['', '1', '0', 'l', 'ab c', 'é'].every(same) && Object.values(COINS).every((c) => c.txs.every((t) => t[6].every(same))), 'base58 decodes to the same bytes as long division, on random strings and every real event');
}

// ---- the box: no fee the rule can ask falls outside it, whatever the curves do
{
  let out = 0, n = 0;
  const curve = () => { const xs = new Set(); while (xs.size < 4) xs.add(int(rnd() < 0.5 ? 3000 : SIG_CAP)); return [...xs].sort((a, b) => a - b).map((x) => ({ x, y: int(100_000) })); };
  for (let k = 0; k < 12_000; k++) {
    const g = k % 3 ? { rebate: int(100), feeMin: 100 + int(900), feeMax: 100_000 - int(50_000), halfLife: 100, vol: curve(), drift: curve() } : RULES[k % 4];
    if (!valid(g)) continue;
    const wide = rnd() < 0.5 ? 3000 : SIG_CAP, v0 = int(wide), v1 = Math.min(SIG_CAP, v0 + int(wide)), d0 = int(2 * v1) - v1, d1 = Math.min(v1, d0 + int(wide));
    for (const dir of ['a2b', 'b2a']) { const [lo, hi] = feeRange(g, v0, v1, d0, d1, dir); for (let j = 0; j < 6; j++) { const f = feeOf(g, v0 + int(v1 - v0), d0 + int(d1 - d0), dir); n++; if (f < lo || f > hi) out++; } }
  }
  ok(n > 100_000 && out === 0, `${n} fees drawn inside random boxes, shipped and random rules: none outside the range given`);
}

// ---- brute force: a trade that counts has the same fee whatever the memory was before the tape
const MINT = CALM, POOL = COINS.calm.pool;
const busy = (o = {}) => ({ next: () => ({ gap: rnd() < 0.3 ? 0 : 1 + int(o.gap ?? 12), sell: rnd() < 0.5, share: 10 ** (-5 + rnd() * (o.top ?? 3)) }) });
{
  let fees = 0, off = 0, runs = 0, some = 0;
  for (let k = 0; k < 24; k++) {
    const g = RULES[k % 4], { txs } = madeUp({ mint: MINT, pool: POOL, n: 260, born: false, ...busy({ gap: 8 + (k % 5) * 12 }) });
    const rows = txs.flatMap((tx) => ammTrades(tx, POOL).map((l) => [tx.blockTime, tx.slot, tx.transactionIndex, tx.transaction.signatures[0], l.buy ? 0 : 1, ...[l.sol, l.coin, l.base, l.quote, l.fee].map(Number), l.bps, 0]));
    const coin = readCoin({ tape: { fields: TRADE_FIELDS, rows }, warm: { fields: WARM_FIELDS, rows: [], open: rows[0][1], born: false } });
    for (const c of [0, clocks(g.halfLife).at(-1 - int(120))]) {
      const { start, mem } = settle(coin, g, c), at = coin.trades.map((x) => ({ ...x, slot: x.slot + c })), mine = replay(at, g, { sig: mem });
      some += mine.length - start;
      for (let j = 0; j < 14; j++) {
        const vol = [SIG_CAP, int(SIG_CAP), int(30_000), int(2000)][j % 4], drift = j < 2 ? (j ? -vol : vol) : int(2 * vol) - vol, other = replay(at, g, { sig: { vol, drift, anchor: mem.anchor } });
        runs++;
        for (let i = start; i < mine.length; i++) { fees++; if (other[i].fee !== mine[i].fee || other[i].out !== mine[i].out) off++; }
      }
    }
  }
  ok(some > 500 && off === 0, `${runs} random memories before the tape: all ${fees} fees of counted trades unchanged`);
}
// the plain-number memory is the program's: the box closes onto client/math.mjs's own decay
{
  const { txs } = madeUp({ mint: MINT, pool: POOL, n: 300, ...busy() }), rows = txs.flatMap((tx) => ammTrades(tx, POOL).map((l) => ({ slot: tx.slot, sell: !l.buy, add: addOf({ sell: !l.buy, sol: l.sol, coin: l.coin, base: l.base, quote: l.quote }) })));
  let same = true;
  for (const g of RULES) for (const c of clocks(g.halfLife)) {
    const o = rows[0].slot + c;
    let m = { vol: 0, drift: 0, anchor: BigInt(o - (o % g.halfLife)) };
    for (const x of rows) { m = decay(g.halfLife, m, BigInt(x.slot + c)); m = { ...m, vol: Math.min(SIG_CAP, m.vol + x.add), drift: Math.max(-SIG_CAP, Math.min(SIG_CAP, m.drift + (x.sell ? -x.add : x.add))) }; }
    const { mem } = settle({ trades: [], warm: rows, open: rows[0].slot, born: true }, g, c);
    if (mem.vol !== m.vol || mem.drift !== m.drift || mem.anchor !== m.anchor) same = false;
  }
  ok(same, 'the memory kept while settling is client/math.mjs\'s, on every rule and clock setting');
}

// ---- the clock: every setting, by the short way, against the plain replay
{
  ok(RULES.every((g) => { const all = clocks(g.halfLife, 484_151_443); return all.length === Math.min(128, g.halfLife) && new Set(all).size === all.length && all.every((c) => c >= 0 && c < g.halfLife) && (484_151_443 + all[0]) % g.halfLife === 0; }) && clocks(V4.halfLife).length === V4.halfLife, 'every setting of the live rule\'s clock is tried, the pool\'s own first');
  let runs = 0, off = 0, spread = 0;
  for (let k = 0; k < 6; k++) {
    const g = RULES[k % 4], { txs } = madeUp({ mint: MINT, pool: POOL, n: 220, bps: [20, k * 20], ...busy({ gap: 20 }) });
    const rows = txs.flatMap((tx) => ammTrades(tx, POOL).map((l) => [tx.blockTime, tx.slot, tx.transactionIndex, tx.transaction.signatures[0], l.buy ? 0 : 1, ...[l.sol, l.coin, l.base, l.quote, l.fee].map(Number), l.bps, 0]));
    const coin = readCoin({ tape: { fields: TRADE_FIELDS, rows }, warm: { fields: WARM_FIELDS, rows: [], open: rows[0][1], born: true } }), even = coin.trades.map(breakEven), lows = [];
    for (const c of clocks(g.halfLife, CALM_ANCHOR)) {
      const a = onClock(coin, g, c, 30, even), b = summarize(replay(coin.trades.map((x) => ({ ...x, slot: x.slot + c })), g, { sig: settle(coin, g, c).mem }).map((x, i) => ({ ...x, warm: i < 30 })), g);
      runs++; lows.push(a.lower); if (a.lower !== b.lower || a.median !== b.median) off++;
    }
    spread = Math.max(spread, Math.max(...lows) - Math.min(...lows));
  }
  ok(runs > 700 && off === 0 && spread > 5, `${runs} clock settings counted the short way: the same lower count and median as the full replay on each (up to ${spread} trades apart)`);
}

// ---- the reader against pools whose whole life is known: small pages, filtered warm-up, a price that moves
const truth = (made, g, c) => { // every fee from the pool's first trade, by client/math.mjs
  const s0 = made.txs[0].slot + c, fees = new Map();
  let m = { vol: 0, drift: 0, anchor: BigInt(s0 - (s0 % g.halfLife)) };
  for (const x of made.trades) {
    m = decay(g.halfLife, m, BigInt(x.slot + c));
    fees.set(`${x.slot}.${x.i}`, feeOf(g, m.vol, m.drift, x.sell ? 'a2b' : 'b2a'));
    const w = Number((x.amt * 20_000n) / x.res), a = Math.min(20_000, w);
    m = { ...m, vol: Math.min(SIG_CAP, m.vol + a), drift: Math.max(-SIG_CAP, Math.min(SIG_CAP, m.drift + (x.sell ? -a : a))) };
  }
  return fees;
};
{
  let read = 0, wrong = 0, lookups = 0, all = 0, states = {}, most = 0;
  for (let k = 0; k < 24; k++) {
    const g = RULES[k % 4], trend = (k % 3) - 1; // falling, flat and rising prices, so the reserve is not what it was
    const made = madeUp({ mint: MINT, pool: POOL, n: 600, next: (j) => (j % 97 === 96 ? { gap: 1, add: (rnd() - 0.4) * 0.2 } : { gap: rnd() < 0.3 ? 0 : 1 + int(4 + (k % 6) * 10), sell: rnd() < 0.5 + trend * 0.08, share: 10 ** (-6 + rnd() * 4) }) });
    const log = [], r = await readTrades({ page: async (o) => upstreamOf(made.txs, log)(o), mint: MINT, pool: POOL, rule: g, limit: 60 + (k % 4) * 60 });
    states[r.state] = (states[r.state] || 0) + 1;
    most = Math.max(most, log.length);
    lookups++;
    if (r.state !== 'ok') continue;
    if (r.gaps) wrong++;
    if (r.counted === r.trades) all++;
    const coin = readCoin(r), from = countFrom(coin, g);
    for (const c of clocks(g.halfLife).filter((_, i) => i % 41 === k % 41)) {
      const t = truth(made, g, c), { mem } = settle(coin, g, c), done = replay(coin.trades.map((x) => ({ ...x, slot: x.slot + c })), g, { sig: mem });
      for (let i = from; i < done.length; i++) { read++; if (done[i].fee !== t.get(`${coin.trades[i].slot}.${coin.trades[i].i}`)) wrong++; }
    }
  }
  ok(states.ok >= 16 && wrong === 0, `${lookups} made-up coins (${JSON.stringify(states)}): all ${read} fees of counted trades are the pool's true ones, across the clock settings`);
  ok(all > states.ok / 2 && most <= 6, `the warm-up read makes every trade shown count on ${all} of them, in at most ${most} reads`);
}
// the figures given run on calm's own clock: the slot its pool counts from, not slot 0
{
  const anchor = 484_151_443, made = madeUp({ mint: MINT, pool: POOL, n: 300, ...busy({ gap: 30 }) }), r = await readTrades({ page: async (o) => upstreamOf(made.txs)(o), mint: MINT, pool: POOL, rule: V4, anchor });
  const go = (a) => replayCoin({ ...r, rule: { v: 4, hex: SHIPPED[4], ...(a === undefined ? {} : { anchor: a }) } }), own = clocks(V4.halfLife, anchor)[0], t = truth(made, V4, own), z = truth(made, V4, 0), x = go(anchor);
  const same = (y, m) => y.done.every((d) => d.fee === m.get(`${d.slot}.${d.i}`));
  ok(own !== 0 && x.start === 0 && same(x, t) && !same(x, z) && same(go(anchor + 127 * 9), t) && same(go(0), z), 'every fee is the one a pool with calm\'s anchor would have asked');
  ok(same(go(undefined), t) && same(go('x'), t) && same(go(-1), t) && x.done[0].slot === r.tape.rows[0][1], 'a body without the anchor gets calm\'s known one, and the trades keep their real slots');
}
// the warm-up asks for less and less, never past its window, and stops when told
{
  const made = madeUp({ mint: MINT, pool: POOL, n: 1500, next: () => ({ gap: 2, sell: rnd() < 0.5, share: 0.002 + rnd() * 0.004 }) }), go = async (o) => { const log = []; const r = await readTrades({ page: async (q) => upstreamOf(made.txs, log)(q), mint: MINT, pool: POOL, rule: V4, limit: 100, ...o }); return { r, log }; };
  const { r, log } = await go({}), first = r.tape?.rows[0][1] ?? made.txs.at(-100).slot;
  ok(log.length === 5 && log[0].slot === undefined && log[0].amount === 0 && log.slice(1).every((x) => x.slot.gte === first - WINDOW * V4.halfLife && x.slot.lte <= first && x.amount > 1e9 && x.limit === 100), 'the first read takes every trade; the rest only big ones, inside the window; five reads at most');
  const two = await go({ more: () => false });
  ok(two.log.length === 1 && two.r.state === 'too-busy' && two.r.trades === 100 && !two.r.tape, 'out of time: it stops reading, and with too few certain trades it shows none');
  const slow = madeUp({ mint: MINT, pool: POOL, n: 400, next: (j) => ({ gap: 40, sell: j % 3 === 0, share: 0.001 + (j % 7) * 0.0006 }) });
  const failing = (limit, m = made) => readTrades({ page: async (q) => { if (q.slot) throw new Error('second read'); return upstreamOf(m.txs)(q); }, mint: MINT, pool: POOL, rule: V4, limit }).catch((e) => e.message);
  ok(await failing(100) === 'second read' && (await failing(300, slow)).state === 'ok', 'a warm-up read that fails: what counts without it is shown; with too little, the lookup failed, and nothing is said about the coin');
  let threw = false; await readTrades({ page: async () => { throw new Error('x'); }, mint: MINT, pool: POOL, rule: V4 }).catch(() => { threw = true; });
  ok(threw, 'the first read failing is');
}

// ---- gaps
{
  const made = madeUp({ mint: MINT, pool: POOL, n: 400, next: (j) => ({ gap: 40, sell: rnd() < 0.5, share: 0.001 + rnd() * 0.01 }) });
  const go = (txs, limit = 200) => readTrades({ page: async (o) => upstreamOf(txs)(o), mint: MINT, pool: POOL, rule: V4, limit });
  const without = (...at) => made.txs.filter((_, i) => !at.includes(made.txs.length - at.length ? i - made.txs.length : i));
  const a = await go(made.txs), log = [];
  ok(a.state === 'ok' && a.gaps === 0 && a.complete && a.trades === 200 && a.counted === 200, 'a whole tape: no gap, every trade counts');
  const b = await readTrades({ page: async (o) => upstreamOf(without(-100), log)(o), mint: MINT, pool: POOL, rule: V4, limit: 200 });
  ok(b.state === 'ok' && b.gaps === 1 && !b.complete && b.trades === 99 && b.warm.rows.length === 0 && !b.warm.born && b.counted < 99 && log.length === 1, `one trade missing: nothing before it is used, no warm-up is read, and the memory starts unknown (${b.counted} of 99 count)`);
  const t = truth(made, V4, 0), coin = readCoin(b), done = replay(coin.trades, V4, { sig: settle(coin, V4).mem });
  ok(done.slice(countFrom(coin, V4)).every((x) => x.fee === t.get(`${x.slot}.${x.i}`)), 'and what counts after a gap is still exact');
  const c = await go(without(-15)), d = await go(without(-15, -120, -60));
  ok(c.state === 'gapped' && !c.tape && c.gaps === 1 && d.state === 'gapped' && d.gaps === 3, 'a gap too close to the end: no figures');
  const e = await go(made.txs.slice(-12));
  ok(e.state === 'quiet' && e.trades === 12 && !e.tape && (await go([])).state === 'quiet', 'a dozen trades, or none: quiet, no figures');
  // liquidity added in between is not a gap, but only when it explains the whole difference
  const liq = madeUp({ mint: MINT, pool: POOL, n: 120, next: (j) => (j === 60 || j === 61 ? { gap: 1, add: j === 60 ? 0.1 : -0.05 } : { gap: 60, sell: j % 2 === 0, share: 0.004 }) }), f = await go(liq.txs);
  ok(f.state === 'ok' && f.gaps === 0 && f.explained === 1 && f.trades === 118 && f.counted === 118 && f.warm.born, 'liquidity added and taken out explains a break, and a pool read from birth starts with an empty memory');
  ok((await go(liq.txs.filter((_, i) => i !== 61))).gaps === 1, 'half an explanation is a gap');
}

// ---- anyone can send the pool's vault a lamport: that is no gap, but a missed trade still is
{
  for (const ago of [6, 101, 150]) {
    const at = 400 - ago, made = madeUp({ mint: MINT, pool: POOL, n: 400, next: (j) => (j === at ? { gap: 3, gift: 1 } : { gap: 40, sell: j % 2 === 0, share: 0.001 + rnd() * 0.01 }) });
    const go = async (vault, o = {}) => { const log = []; const r = await readTrades({ page: async (q) => (q.vault ? vault(q, log) : upstreamOf(made.txs, log)(q)), mint: MINT, pool: POOL, rule: V4, limit: 200, ...o }); return { r, log }; };
    const { r, log } = await go((q, l) => upstreamOf(made.txs, l)(q)), t = truth(made, V4, 0);
    const done = replay(readCoin(r).trades, V4, { sig: settle(readCoin(r), V4).mem });
    ok(r.state === 'ok' && r.gaps === 0 && r.explained === 1 && r.complete && r.trades === 200 && r.counted === 200 && log.filter((x) => x.vault).length === 1 && log.find((x) => x.vault).rows === 3 && done.every((x) => x.fee === t.get(`${x.slot}.${x.i}`)), `a lamport sent to the vault ${ago} trades ago: one small read shows no trade is missing, and every trade counts`);
    // the same rise with a trade in between that the first read did not have
    const hid = await go((q) => { const d = upstreamOf(made.txs)(q).data; return { data: [d[0], { ...made.txs[at - 40], slot: d[1].slot, transactionIndex: d[1].transactionIndex }, d[2]], paginationToken: null }; });
    ok(hid.r.gaps === 1 && hid.r.explained === 0 && (ago < 20 ? hid.r.state === 'gapped' : hid.r.trades === ago - 1), 'a trade found in between: a gap, as before');
    const cutShort = await go((q) => ({ data: upstreamOf(made.txs)(q).data.slice(0, 2), paginationToken: 'more' })), none = await go(() => { throw new Error('x'); }).catch((e) => e), late = await go(() => ({}), { more: () => false });
    ok([cutShort, late].every((x) => x.r.gaps === 1) && (none.message === 'x' || none.r.gaps === 1), 'a list that does not reach from one trade to the other, or no list, explains nothing');
  }
  const tip = madeUp({ mint: MINT, pool: POOL, n: 120, next: (j) => ({ gap: 60, sell: j % 2 === 0, share: 0.004, tip: j === 60 ? 5 : 0 }) }), many = madeUp({ mint: MINT, pool: POOL, n: 160, next: (j) => (j % 20 === 7 ? { gap: 2, gift: 1 + j } : { gap: 60, sell: j % 2 === 0, share: 0.004 }) });
  const log = [], read = (m, l) => readTrades({ page: async (q) => upstreamOf(m.txs, l)(q), mint: MINT, pool: POOL, rule: V4 }), a = await read(tip, []), b = await read(many, log);
  ok(a.gaps === 0 && a.explained === 1 && a.counted === 120, 'sent inside a trade\'s own transaction: the same');
  ok(b.gaps === 0 && b.explained === 8 && log.filter((x) => x.vault).length === 1, 'eight of them, still one read');
  const less = madeUp({ mint: MINT, pool: POOL, n: 120, next: (j) => ({ gap: 60, sell: j % 2 === 0, share: 0.004, tip: j === 60 ? -5 : 0 }) });
  ok((await read(less, [])).gaps === 1, 'SOL that went missing is a gap');
  // a buy and the sell of the same coins, missed by both reads: the pool's coins are back, its SOL rose by their fees
  let base = 0n;
  const pair = madeUp({ mint: MINT, pool: POOL, n: 162, next: (j, p) => {
    if (j === 100) { base = p.base; return { gap: 3, sell: false, share: 0.06 }; }
    if (j === 101) return { gap: 1, sell: true, coin: base - p.base };
    return { gap: 60, sell: j % 2 === 0, share: 0.004 };
  } });
  const cut = pair.txs.filter((_, i) => i !== 101 && i !== 102), legs = cut.flatMap((t) => ammTrades(t, POOL)), k = 99;
  const links = legs[k].base2 === legs[k + 1].base && legs[k].quote2 < legs[k + 1].quote, missed = await readTrades({ page: async (q) => upstreamOf(cut)(q), mint: MINT, pool: POOL, rule: V4 });
  ok(links && missed.gaps === 1 && missed.explained === 0 && missed.trades === 60, `a buy and a sell missed by both reads: a gap, nothing before it is used`);
}
{
  // liquidity added not long before the window: the trades before it were large for the pool of their day
  for (const [grow, from] of [[4, 'five times'], [2, 'three times']]) {
    const made = madeUp({ mint: MINT, pool: POOL, n: 701, next: (j) => (j === 400 ? { gap: 1, add: grow } : j < 400 ? { gap: 1, sell: true, share: 0.00014 } : { gap: 1, sell: j % 2 === 0, share: 0.000001 }) });
    const r = await readTrades({ page: async (q) => upstreamOf(made.txs)(q), mint: MINT, pool: POOL, rule: V4, limit: 260 }), t = truth(made, V4, 0), coin = readCoin(r), done = replay(coin.trades, V4, { sig: settle(coin, V4).mem });
    ok(r.state === 'ok' && r.counted === 260 && r.pages <= 4 && done.every((x) => x.fee === t.get(`${x.slot}.${x.i}`)), `a pool made ${from} deeper just before the window: the older trades still weigh in (${r.pages} reads)`);
  }
}

// ---- what PumpSwap charged, in its unusual forms
{
  const leg = (o) => ammTrades(txOf(o.txs[0], o), o.pool)[0], free = leg(ODD.free), full = leg(ODD.fullStep), hop = COINS.SOLC.txs.flatMap((t) => ammTrades(txOf(t, COINS.SOLC), COINS.SOLC.pool)).find((l) => l.bps === 5);
  ok(free.bps === 0 && free.fee === 0n && !isHop(free) && full.bps === 105 && full.rates.lp === 0 && full.rates.creator === 0 && !isHop(full) && isHop(hop), 'a real trade charged nothing and a real route step charged 1.05% are not called 0.05% steps; one charged 0.05% is');
}

// ---- real coins
for (const name of Object.keys(COINS)) {
  const c = real(name), legs = c.txs.flatMap((t) => ammTrades(t, c.pool));
  ok(legs.length >= 20 && legs.every((l) => { const net = l.buy ? l.sol - l.fee : l.sol, want = l.buy ? (l.base * net) / (l.quote + net) : (l.quote * l.coin) / (l.base + l.coin), got = l.buy ? l.coin : l.sol; return Math.abs(Number(want - got)) <= Math.max(2, Number(got) * 1e-5, (2 * Number(got)) / Number(l.sol)); }), `${name}: ${legs.length} real trades, each worth what its reserves say, to the lamport`);
}
{
  const c = real('calm'), r = await readTrades({ page: async (o) => upstreamOf(c.txs, [], true)(o), mint: c.mint, pool: c.pool, rule: V4 }), body = { ...r, rule: { v: 4, hex: SHIPPED[4] } }, x = replayCoin(body);
  ok(r.state === 'ok' && r.trades === 90 && r.gaps === 0 && x.sum.n === r.counted && x.start === 90 - r.counted && x.start > 0 && x.sum.enough, `calm itself: ${x.sum.lower} of ${x.sum.n} lower, median ${x.sum.median} ppm against ${x.sum.pumpBps} bps`);
  // /trade counts its clock from slot 0: on that setting the same trades get the same fees
  const old = replay(readTape(r.tape), V4), at0 = replayCoin({ ...body, rule: { ...body.rule, anchor: 0 } });
  ok(at0.start === x.start && old.every((t, i) => i < x.start || (t.fee === at0.done[i].fee && t.lower === at0.done[i].lower && t.feeSol === at0.done[i].feeSol)), 'calm: the same trades get /trade\'s fees on /trade\'s clock');
  ok(x.clock.lower[0] <= x.sum.lower / x.sum.n && x.clock.lower[1] >= x.sum.lower / x.sum.n && x.clock.median[0] <= x.sum.median && x.clock.median[1] >= x.sum.median, 'the clock\'s range holds the figure given');
  ok(JSON.stringify(replayCoin(JSON.parse(JSON.stringify(body))).sum) === JSON.stringify(x.sum), 'the answer survives the trip as JSON');
  ok([null, {}, { ...body, rule: null }, { ...body, rule: { v: 4, hex: 'zz' } }, { ...body, warm: null }, { ...body, tape: null }, { ...body, rule: { v: 4, hex: '00'.repeat(80) } }].every((b) => replayCoin(b) === null), 'a body that is not one gives nothing');
}
{
  const c = real('MISANTHROPIC'), run = (txs) => readTrades({ page: async (o) => upstreamOf(txs)(o), mint: c.mint, pool: c.pool, rule: V4 }), r = await run(c.txs), w = c.txs.findIndex((t) => !ammTrades(t, c.pool).length);
  ok(r.gaps === 0 && r.explained === 1 && r.trades === 49, 'a real withdrawal of liquidity explains the one break around it');
  const g = await run(c.txs.filter((_, i) => i !== w));
  ok(g.gaps === 1 && g.explained === 0, 'without it, the same break is a gap');
}
{
  const c = real('young'), r = await readTrades({ page: async (o) => upstreamOf(c.txs)(o), mint: c.mint, pool: c.pool, rule: V4 });
  ok(ammCreated(c.txs[0], c.pool) && !ammCreated(c.txs[1], c.pool) && !ammCreated(c.txs[0], COINS.calm.pool), 'the transaction that opened a pool is known by its event');
  ok(r.state === 'ok' && r.warm.born && r.counted === 20, 'a real pool from its first trade: nothing is unknown, so all 20 count');
  const x = replayCoin({ ...r, rule: { v: 4, hex: SHIPPED[4] } });
  ok(x.done[0].fee === V4.feeMin || x.done[0].fee === feeOf(V4, 0, 0, x.done[0].sell ? 'a2b' : 'b2a'), 'its first trade pays the quiet fee');
  const cutOff = await readTrades({ page: async (o) => upstreamOf(c.txs.slice(1), [], true)(o), mint: c.mint, pool: c.pool, rule: V4 });
  ok(cutOff.state === 'quiet' || cutOff.state === 'too-busy', 'without its opening, the same seconds are too busy to replay');
}
{
  const c = real('SOLC'), rows = c.txs.flatMap((t) => ammTrades(t, c.pool)), r = await readTrades({ page: async (o) => upstreamOf(c.txs, [], true)(o), mint: c.mint, pool: c.pool, rule: V4 });
  ok(r.state === 'too-busy' && r.trades === 30, 'thirty trades in a few seconds: too busy, no figures');
  // the same trades with a known empty memory, to look at the longer routes' steps
  const hops = rows.filter(isHop), tape = { fields: TRADE_FIELDS, rows: c.txs.flatMap((t) => ammTrades(t, c.pool).map((l) => [t.blockTime, t.slot, t.transactionIndex, t.transaction.signatures[0], l.buy ? 0 : 1, ...[l.sol, l.coin, l.base, l.quote, l.fee].map(Number), l.bps, isHop(l) ? 1 : 0])) };
  const x = replayCoin({ tape, warm: { fields: WARM_FIELDS, rows: [], open: c.txs[0].slot, born: true }, rule: { v: 4, hex: SHIPPED[4] } });
  ok(hops.length > 0 && hops.length < 30 && hops.every((l) => l.bps === 5) && x.legs === hops.length && x.sum.n === 30, `${x.legs} of 30 are steps in longer routes, charged 0.05%, counted and said`);
}

// ---- the answer: the trigger before the tape, the clock's range, the dearer case
{
  const slot0 = 484_000_000 - (484_000_000 % 127), row = (k, share, sell = 0, bps = 125, slot = slot0 + 130 + k * 30) => { const sol = Math.round(85e9 * share), fee = Math.round(sol * bps / 1e4); return [1_797_000_000 + k, slot, 0, b58(Uint8Array.from({ length: 64 }, (_, i) => k * 7 + i + 1)), sell, sol, Math.round(2e14 * share * 0.98), 2e14, 85e9, fee, bps, 0]; };
  const body = (rows, warm, open = slot0) => ({ rule: { v: 4, hex: SHIPPED[4], anchor: 0 }, tape: { fields: TRADE_FIELDS, rows }, warm: { fields: WARM_FIELDS, rows: warm, open, born: true } }), lone = [[slot0, 0, 3], [slot0 + 100, 1, 9000], [slot0 + 120, 0, 40]];
  const calmDay = Array.from({ length: 30 }, (_, k) => row(k, 0.0001)), x = replayCoin(body(calmDay, lone));
  ok(x.before?.add === 9000 && x.before.sell && x.before.slot === slot0 + 100 && x.sum.trigger === -1 && x.done[x.sum.top].fee > 5000, 'a storm before the tape is named as what set the top fee off');
  // one trade is named only when it is most of the story
  const held = Array.from({ length: 60 }, (_, k) => row(k, 0.05, 1, 125, slot0 + 130 + k * 4)), h = replayCoin(body(held, [])), was = summarize(h.done, V4);
  ok(h.done[h.sum.top].fee === V4.feeMax && was.trigger >= 0 && h.sum.trigger === -1 && h.crowd && !h.before && !h.still, 'a fee held at the top by a run of trades: no single one is said to have set it off');
  const one = replayCoin(body(calmDay.map((z, k) => (k === 12 ? row(12, 0.2) : z)), []));
  ok(one.sum.trigger === 12 && !one.crowd && one.done[12].fee < one.done[one.sum.top].fee, 'one large trade in a calm market is');
  const b4 = replayCoin(body(calmDay, Array.from({ length: 9 }, (_, k) => [slot0 + 90 + k, 1, 1000])));
  // a trade that found the fee already up did not set it off, though its own, against the drift, was a few ppm lower
  const quietDay = Array.from({ length: 60 }, (_, k) => row(k, 0.0001)), hit = [...quietDay.slice(0, 30), row(30, 0.12, 1), row(31, 0.4, 0, 125, slot0 + 130 + 30 * 30 + 1), ...quietDay.slice(32)], late = replayCoin(body(hit, []));
  ok(late.done[31].fee < late.done[late.sum.top].fee && late.sum.trigger !== 31, 'a big buy one slot after the sell that raised the fee is not blamed for it');
  const twice = replayCoin(body(calmDay, [[slot0 + 100, 1, 3000], [slot0 + 101, 0, 6000]]));
  ok(twice.before === null, 'the same before the tape');
  ok(b4.crowd && b4.before === null && b4.sum.trigger === -1, 'nor is one of nine like it before the tape');
  const free = replayCoin(body(calmDay.map((z, k) => (k < 4 ? row(k, 0.0001, 0, 0) : z)), []));
  ok(free.free === 4 && free.legs === 0 && free.sum.n === 30, 'trades PumpSwap charged nothing are counted, and told apart from route steps');
  const y = replayCoin(body(calmDay, [])), flat = replayCoin(body(Array.from({ length: 30 }, (_, k) => row(k, 0.00001)), []));
  ok(flat.still && !flat.crowd && flat.sum.trigger === -1 && !x.still && !y.still, 'a market too quiet to move the fee: nothing set it off');
  ok(y.before === null && y.sum.lower === 30 && !y.dearer && y.sum.median < 1250, 'a calm coin: every trade lower');
  const z = replayCoin(body(Array.from({ length: 40 }, (_, k) => row(k, 0.05, k & 1, 30)), []));
  ok(z.dearer && z.sum.lower < z.sum.n / 2 && !z.clock.wide, 'a wild coin on a cheap pool: calm would have asked for more, and it says so');
  // one storm, then trades for a single half-life: how long it lasts is all down to the clock
  const w = replayCoin(body(Array.from({ length: 40 }, (_, k) => row(k, 0.00001, 1, 60, slot0 + 10 + k * 6)), [[slot0 + 5, 1, 900]]));
  ok(w.clock.wide && w.clock.median[1] > w.clock.median[0], 'figures that hang on the clock are marked, with their range');
  ok(replayCoin(body(calmDay.slice(0, 5), [])).sum.enough === false, 'five trades are not enough');
}
{
  const s = readFileSync(new URL('../web-src/coin-replay.mjs', import.meta.url), 'utf8');
  ok(EXAMPLES.length === 2 && EXAMPLES.every(([t, m]) => /^\$\w+$/.test(t) && isAddress(m)), 'the coins offered are named by ticker');
  ok(!/fetch\(|document|localStorage/.test(s), 'the core touches no page and no network');
}
console.log(`coin-replay: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
