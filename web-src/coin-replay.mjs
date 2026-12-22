// fee replay: any pump.fun coin's latest PumpSwap trades put through calm's live fee rule. Pure: no page, no
// network. The replay itself is web-src/shadow.mjs's, unchanged; this file adds what another coin's tape needs:
// which of its trades have a fee that is certain, and how much the answer leans on the rule's clock. The reader
// (web-src/coin-reader.mjs) and the page run the same functions over the same rows, so they agree.
//
// Which trades count. The tape opens in the middle of a market, so the rule's memory there is unknown. Every
// memory the program can hold lies between three: empty, and full (SIG_CAP) with drift pulled all the way up or
// down. Halving, adding a trade and clamping all keep that order, so the three runs box in every start as the
// trades go by. The fee does not keep order (its curves may bend back), so feeRange takes the least and the most
// the rule can ask anywhere in the box. A trade counts from the point where, for it and every trade after it,
// the two are the same number: its fee is then exact, whatever came before the tape.
//
// The clock. A pool's memory halves on multiples of the half-life counted from the slot it was opened at (its anchor
// only ever moves by whole half-lives). The figures given are on calm's own clock, from its pool's anchor. A pool
// opened at another moment would tick at other moments, so the answer is worked out on every other setting too;
// clock says how far it moves, and wide when that is too far for one number.
import { decode, fromHex, interp, feeOf, SIG_CAP } from '../client/math.mjs';
import { readTape, replay, summarize } from './shadow.mjs';

export const CLOCKS = 128; // settings at most: every one of the shipped rule's 127
export const CALM_ANCHOR = 484_151_443; // calm's pool on 21 Dec 2026, for a body that does not carry it
// the coins the page offers to start from. The API keeps their answers longer and counts them apart (coin-tape.mjs)
export const EXAMPLES = [['$P27', 'G6j9kwezpNDrt9b6ahm9XVpX7dyLjMaxvPT28Exwpump'], ['$USFF', '14HmzsV2x8CZxFa9UBYhzAWhKV36xjQCB5VyRVuJpump']];

/* ── what a visitor pastes, and what the chain says back ── */
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
/** A Solana address: base58 of exactly 32 bytes (each has one spelling). */
export function isAddress(s) {
  if (typeof s !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return false;
  const b = [];
  for (const c of s) {
    let x = B58.indexOf(c);
    for (let i = 0; i < b.length; i++) { x += b[i] * 58; b[i] = x & 255; x >>= 8; }
    while (x) { b.push(x & 255); x >>= 8; }
  }
  return b.length + s.match(/^1*/)[0].length === 32;
}
/** The mint in what was pasted: an address, or a pump.fun coin link. Else null. */
export function mintOf(text) {
  const s = String(text ?? '').trim();
  if (isAddress(s)) return s;
  if (s.length > 300) return null;
  let u;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return null; }
  if (!/^(www\.)?pump\.fun$/.test(u.hostname)) return null;
  const m = /^\/(?:coin\/)?([1-9A-HJ-NP-Za-km-z]{32,44})\/?$/.exec(u.pathname);
  return m && isAddress(m[1]) ? m[1] : null;
}
/** A name or symbol from the chain, safe to show as text: no control, bidi or invisible characters, no stacked
 *  accents, one line, at most max characters. null when nothing is left. */
export function cleanText(s, max = 32) {
  const t = String(s ?? '').slice(0, 2000).replace(/[\s\p{Z}]+/gu, ' ').replace(/[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu, '').replace(/(\p{M}{2})\p{M}+/gu, '$1').replace(/ {2,}/g, ' ').trim();
  const c = [...t];
  return (c.length > max ? `${c.slice(0, max - 1).join('').trim()}…` : t) || null;
}
/** Coin units as whole coins, short: "12.3m". decimals: the mint's own. */
export function coinText(units, decimals) {
  const v = Number(units) / 10 ** decimals;
  for (const [n, u] of [[1e12, 't'], [1e9, 'b'], [1e6, 'm'], [1e3, 'k']]) if (v >= n * 0.9995) return `${Number((v / n).toPrecision(3))}${u}`;
  return v >= 0.001 || v === 0 ? String(Number(v.toPrecision(3))) : '<0.001';
}

/* ── the tape ── */
export const TRADE_FIELDS = ['t', 'slot', 'i', 'sig', 'sell', 'sol', 'coin', 'base', 'quote', 'fee', 'bps', 'hop']; // /api/gt/pump's, plus hop
export const WARM_FIELDS = ['slot', 'sell', 'add'];
/** What a trade adds to the rule's memory: 20,000 x amount in / reserve on that side, at most 20,000. */
export const addOf = (x) => { const [a, r] = x.sell ? [x.coin, x.base] : [x.sol, x.quote]; const n = (BigInt(a) * 20_000n) / BigInt(r); return n > 20_000n ? 20_000 : Number(n); };

const whole = (v) => Number.isSafeInteger(v) && v >= 0;
/** The API's body as { trades, warm, open, born }, or null when it is not one. Trades as readTape's, with hop and add. */
export function readCoin(body) {
  const f = body?.tape?.fields, rows = body?.tape?.rows, w = body?.warm;
  if (!Array.isArray(f) || !Array.isArray(rows) || !Array.isArray(w?.rows) || !whole(w.open)) return null;
  const hop = f.indexOf('hop'), trades = rows.flatMap((r) => (readTape({ fields: f, rows: [r] }) || []).map((x) => ({ ...x, hop: r[hop] === 1, add: addOf(x) })));
  const warm = w.rows.filter((r) => Array.isArray(r) && whole(r[0]) && whole(r[2]) && r[2] <= 20_000).map(([slot, sell, add]) => ({ slot, sell: sell === 1, add }));
  return { trades, warm, open: w.open, born: w.born === true };
}

/* ── which trades count ── */
const cut = (v, n) => (n > 31 ? 0 : Math.floor(v / 2 ** n)); // client/math.mjs decay, on plain numbers (tests/coin-replay.mjs compares them)
const halve = (m, hl, slot) => {
  const n = slot > m.at ? Math.floor((slot - m.at) / hl) : 0;
  if (n) { m.vol = cut(m.vol, n); m.drift = m.drift < 0 ? -cut(-m.drift, n) : cut(m.drift, n); m.at += n * hl; }
};
const push = (m, sell, add) => { m.vol = Math.min(m.vol + add, SIG_CAP); m.drift = Math.max(-SIG_CAP, Math.min(SIG_CAP, m.drift + (sell ? -add : add))); };

// the least and the most a curve gives on [a, b]: at the two ends, or at a corner between them
const span = (c, a, b) => { const ys = [interp(c, a), interp(c, b)]; for (const p of c) if (p.x > a && p.x < b) ys.push(p.y); return [Math.min(...ys), Math.max(...ys)]; };
/** The least and the most the rule asks of a trade (dir as client/math.mjs) with vol in [v0, v1] and drift in [d0, d1]. */
export function feeRange(g, v0, v1, d0, d1, dir) {
  const [lo, hi] = span(g.vol, v0, v1), up = dir === 'b2a', t = [];
  const more = (a, b) => t.push(...span(g.drift, a, b));
  const less = (a, b) => t.push(...span(g.drift, a, b).map((y) => -Math.floor((y * g.rebate) / 100)));
  if (d0 <= 0 && d1 >= 0) t.push(0);
  if (d1 > 0) (up ? more : less)(Math.max(1, d0), d1);
  if (d0 < 0) (up ? less : more)(Math.max(1, -d1), -d0);
  const cl = (x) => Math.max(g.feeMin, Math.min(g.feeMax, Math.max(0, x)));
  return [cl(lo + Math.min(...t)), cl(hi + Math.max(...t))];
}

/** The clock settings, in slots added to every slot: the one of a pool with this anchor first. */
export const clocks = (hl, anchor = 0) => {
  const n = Math.min(hl, CLOCKS), own = (hl - (anchor % hl)) % hl;
  return Array.from({ length: n }, (_, k) => (own + Math.floor((k * hl) / n)) % hl);
};

/**
 * One clock setting: { start, mem }. start: the first trade from which every fee is certain (trades.length: none),
 * never below from: a caller that knows an earlier one cannot count spares the work.
 * mem: the memory the first trade meets, from the emptiest start: what replay() begins with.
 */
export function settle({ trades, warm, open, born }, rule, clock = 0, from = 0) {
  const hl = rule.halfLife, s0 = open + clock, at = s0 - (s0 % hl);
  let box = (born ? [[0, 0]] : [[0, 0], [SIG_CAP, SIG_CAP], [SIG_CAP, -SIG_CAP]]).map(([vol, drift]) => ({ vol, drift, at }));
  const step = (x) => { for (const m of box) halve(m, hl, x.slot + clock); };
  // once the three meet they stay together: from there on every fee is certain
  const add = (x) => { for (const m of box) push(m, x.sell, x.add); if (box.length > 1 && box[0].vol === box[1].vol && box[1].drift === box[2].drift) box = [box[0]]; };
  for (const x of warm) { step(x); add(x); }
  const mem = { vol: box[0].vol, drift: box[0].drift, anchor: BigInt(box[0].at) };
  let start = from;
  for (let k = 0; k < trades.length && box.length > 1; k++) {
    const x = trades[k];
    step(x);
    if (k >= from) {
      const [lo, hi] = feeRange(rule, box[0].vol, box[1].vol, box[2].drift, box[1].drift, x.sell ? 'a2b' : 'b2a');
      if (lo !== hi) start = k + 1;
    }
    add(x);
  }
  return { start, mem };
}
/** The first trade certain on every clock setting, so all of them are judged on the same trades. */
export const countFrom = (coin, rule, anchor = 0) => clocks(rule.halfLife, anchor).reduce((from, c) => settle(coin, rule, c, from).start, 0);

/** The highest fee (ppm) at which a trade still comes out with more than PumpSwap gave: client/math.mjs swap(), solved for the fee. -1: none. */
export function breakEven(x) {
  const [amt, rin, rout] = (x.sell ? [x.coin, x.base, x.quote] : [x.sol, x.quote, x.base]).map(BigInt), want = BigInt(x.sell ? x.sol - x.pumpFee : x.coin) + 1n;
  if (want >= rout) return -1;
  const spare = amt - (want * rin + rout - want - 1n) / (rout - want); // what the fee may take
  return spare < 0n ? -1 : Number((spare * 1_000_000n) / amt);
}
/** On one clock setting, over the trades from start: { lower, median }, as summarize() counts them. even: breakEven() of each trade. */
export function onClock(coin, rule, clock, start, even) {
  const m = settle(coin, rule, clock, coin.trades.length).mem, mem = { vol: m.vol, drift: m.drift, at: Number(m.anchor) }, fees = new Int32Array(coin.trades.length - start);
  let lower = 0;
  coin.trades.forEach((x, i) => {
    halve(mem, rule.halfLife, x.slot + clock);
    if (i >= start) { const f = fees[i - start] = feeOf(rule, mem.vol, mem.drift, x.sell ? 'a2b' : 'b2a'); if (f <= even[i]) lower++; }
    push(mem, x.sell, x.add);
  });
  const s = fees.sort(), h = s.length >> 1;
  return { lower, median: s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2 };
}

/** The memory (its volume half) that one of the warm-up's rows met, from an empty start. */
function metBy(warm, row, hl, clock) {
  const m = { vol: 0, drift: 0, at: 0 };
  for (const x of warm) { if (m.at === 0) m.at = x.slot + clock - ((x.slot + clock) % hl); halve(m, hl, x.slot + clock); if (x === row) break; push(m, x.sell, x.add); }
  return m.vol;
}

/* ── the answer ── */
/**
 * Everything the page draws, from the API's body (state "ok"), or null when it cannot be read:
 *   v, rule      calm's live rule, as the pool had it when the coin was read
 *   done, start  shadow.mjs replay()'s trades for the river and the list; warm on those before start, which do not count
 *   sum          shadow.mjs summarize()'s: n, enough, lower, median (ppm), pumpBps, top, trigger, from, to. Its trigger is
 *                kept only when that one trade is at least half of the memory at the top, and the fee was not there yet
 *   before       set when what set the top fee off came before the tape: { slot, sell, add } (sum.trigger is then -1)
 *   crowd        many trades together made the top fee, no single one of them (sum.trigger is then -1)
 *   still        the rule never asked for more than it does of a pool nobody trades
 *   legs, free   counted trades PumpSwap charged 0.05% as a step in a longer route, and those it charged nothing
 *   dearer       calm's median fee is above what PumpSwap charged
 *   clock        { lower: [least, most] (shares of n), median: [least, most] (ppm), wide, far }; far: the count itself moves too far
 */
export function replayCoin(body) {
  const coin = readCoin(body), rule = /^[0-9a-f]{160}$/.test(body?.rule?.hex) ? decode(fromHex(body.rule.hex)) : null;
  if (!coin || !rule) return null;
  const { trades, warm } = coin, hl = rule.halfLife, anchor = whole(body.rule.anchor) ? body.rule.anchor : CALM_ANCHOR;
  const set = clocks(hl, anchor), own = set[0], start = countFrom(coin, rule, anchor), { mem } = settle(coin, rule, own, trades.length);
  const done = replay(trades, rule, { sig: { ...mem, anchor: mem.anchor - BigInt(own) } }).map((x, i) => ({ ...x, warm: i < start }));
  const sum = summarize(done, rule), top = done[sum.top];
  let lower = [0, 0], median = [0, 0];
  if (sum.enough) {
    const even = trades.map(breakEven), all = set.map((c) => onClock(coin, rule, c, start, even)), range = (f) => { const xs = all.map(f); return [Math.min(...xs), Math.max(...xs)]; };
    lower = range((s) => s.lower / sum.n); median = range((s) => s.median);
  } else if (sum.n) { lower = [sum.lower / sum.n, sum.lower / sum.n]; median = [sum.median, sum.median]; }
  // what set the top fee off: a trade on the tape or, by the same count over the warm-up's rows, one before it
  const still = !top || top.fee <= feeOf(rule, 0, 0, 'a2b'), tick = (slot) => Math.floor((slot + own) / hl);
  const left = (slot, add) => add / 2 ** (tick(top.slot) - tick(slot));
  let trigger = sum.trigger, before = null, most = 0, crowd = false;
  if (still) trigger = -1;
  else {
    if (trigger >= 0) most = left(done[trigger].slot, done[trigger].after.vol - done[trigger].before.vol);
    for (const x of warm) if (tick(top.slot) - tick(x.slot) <= 30 && left(x.slot, x.add) > most) { most = left(x.slot, x.add); before = x; }
    if (before) trigger = -1;
    // one trade is named only when it is most of the story: at least half of the memory, and the fee not there before it.
    // The memory's own fee is compared, not the trade's: that is a little lower for one that goes against the drift
    const met = before ? metBy(warm, before, hl, own) : trigger >= 0 ? done[trigger].before.vol : 0;
    if (most && (most * 2 < top.before.vol || interp(rule.vol, met) > 0.9 * interp(rule.vol, top.before.vol))) { trigger = -1; before = null; crowd = true; }
  }
  return {
    v: body.rule.v, rule, done, start, before, crowd, still, sum: { ...sum, trigger },
    legs: done.filter((x) => !x.warm && x.hop).length, free: done.filter((x) => !x.warm && !x.bps).length,
    dearer: sum.n > 0 && sum.median > sum.pumpBps * 100,
    clock: { lower, median, far: lower[1] - lower[0] > 0.05, wide: lower[1] - lower[0] > 0.05 || median[1] > median[0] * 1.1 },
  };
}
