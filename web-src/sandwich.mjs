// sandwich check (/sandwich), the maths: the most a bot could take from one buy. Pure: no page, no network. Money
// is counted in BigInt lamports and coin units, by the same steps as the programs.
//
// A sandwich, as counted here: the bot buys, the visitor buys, the bot sells exactly what it bought, all in one
// block with nothing in between. The bot picks the size that earns it most while the visitor's buy still passes
// its slippage limit. What the bot is left with is its take, after the pool's fees and before its network costs.
//
// PumpSwap takes two kinds of buy, and its trades show both (bestAttack and bestAttackFixed):
//   - one spends a set amount of SOL and takes the coins that brings, down to its quote less the limit
//   - one takes a set number of coins and pays the SOL they cost, up to its quote plus the limit
// The page's figures are for the first; the second is worth more to a bot at a wide limit, so its figure stands beside
// them, and a limit or a size is only called safe when it is for both. calm's program has only the first kind.
//
// PumpSwap (client/pumpswapmath.mjs ammBuy and ammSell, on a pool given by its two reserves):
//   - a buy's fee is charged on the SOL that reaches the price, a sell's on the SOL that comes out: both in SOL
//   - only the liquidity providers' part stays in the pool, and it is small: 0.02% of a 1.25% fee. The rest leaves
//   - the rate goes by the coin's size, so it is held still over the three trades
// calm: client/math.mjs swap(), the program's own maths. The fee is charged on what goes in and all of it stays in
//   the pool. Trades in one block share one slot, so nothing fades between them: each meets the ones before it.
import { decode, fromHex, feeOf, swap } from '../client/math.mjs';
import { readCoin } from './coin-replay.mjs';
import PUMP from './pump-fees.json' with { type: 'json' };

export const SOL = 1_000_000_000n;
export const LIMIT_MAX = 5000; // the highest slippage limit looked at, in basis points
// A take this small or smaller is not worth an attack: an allowance for the bot's own costs, stated on the page. Its two
// transactions pay the network 0.00001 SOL at the very least, and more to land in the right order
export const COST = 1_000_000n;
const TEN = 10_000n;
const up = (amount, bps) => (amount * bps + 9_999n) / TEN;
const abs = (v) => (v < 0n ? -v : v);

/* ── the two venues: buy(pool, lamports) and sell(pool, coin units) give { pool, out, fee (ppm) }, or null ── */
/** PumpSwap at these rates (basis points): pool = { base, quote } in BigInt, the reserves the price uses. */
export function pumpVenue({ lp, protocol, creator }) {
  const [l, p, c] = [lp, protocol, creator].map(BigInt), t = l + p + c, fee = Number(t) * 100;
  return {
    kind: 'pumpswap', fee, lp: lp / 1e4, total: Number(t) / 1e4,
    buy({ base, quote }, sol) {
      let q = (sol * TEN) / (TEN + t);
      const stays = up(q, l), over = q + stays + up(q, p) + up(q, c) - sol;
      if (over > 0n) q -= over;
      if (q <= 1n) return null;
      const out = (base * (q - 1n)) / (quote + q - 1n); // the program prices a lamport less
      return out > 0n ? { pool: { base: base - out, quote: quote + q + stays }, out, fee } : null;
    },
    /** The other kind of buy: exactly this many coins, for the SOL they cost (paid). */
    buyCoins({ base, quote }, coin) {
      if (coin <= 0n || coin >= base) return null;
      const q = (quote * coin + (base - coin) - 1n) / (base - coin), stays = up(q, l);
      return { pool: { base: base - coin, quote: quote + q + stays }, paid: q + stays + up(q, p) + up(q, c), fee };
    },
    sell({ base, quote }, coin) {
      const q = (quote * coin) / (base + coin), stays = up(q, l), out = q - stays - up(q, p) - up(q, c);
      return out > 0n ? { pool: { base: base + coin, quote: quote - q + stays }, out, fee } : null;
    },
  };
}
/** calm under this rule (client/math.mjs decode): the same pool, quiet until these trades. */
export function calmVenue(rule) {
  const at = (p) => ({ ra: p.base, rb: p.quote, supply: 0n, sig: p.sig || { vol: 0, drift: 0, anchor: 0n } });
  const run = (p, dir, amount) => { const r = amount > 0n ? swap(rule, at(p), dir, amount, 0n, 0n) : null; return r && { pool: { base: r.pool.ra, quote: r.pool.rb, sig: r.pool.sig }, out: r.out, fee: r.fee }; };
  return { kind: 'calm', rule, buy: (p, sol) => run(p, 'b2a', sol), sell: (p, coin) => run(p, 'a2b', coin) };
}
/** One flat fee, all of it kept in the pool (for comparison and the tests). */
export const flatVenue = (rule, ppm) => calmVenue({ ...rule, feeMin: ppm, feeMax: ppm });

/* ── one attack ── */
/** The three trades with `front` lamports of the bot's: { front, coin, out, take, got, fees }, or null when the buy
 *  would not pass its limit (fewer than min coins) or a trade comes to nothing. */
export function attack(venue, pool, sol, min, front) {
  const a = front > 0n ? venue.buy(pool, front) : null, v = a && venue.buy(a.pool, sol);
  if (!v || v.out < min) return null;
  const b = venue.sell(v.pool, a.out);
  return b && { front, coin: a.out, out: b.out, take: b.out - front, got: v.out, fees: [a.fee, v.fee, b.fee] };
}
/** The coins a buy must bring under a limit, in basis points, of what it was quoted. */
export const minOut = (quoted, limit) => (quoted * BigInt(10_000 - limit)) / TEN;

/* ── the bot's best size ──
 * A plain floating-point pass finds where the best sizes are; the exact maths decides between them.
 * PumpSwap's rate stands still, so the take rises to one top and falls: a golden-section search finds it.
 * Under calm's rule the fees move with the bot's own size, in whole steps of 1/20,000 of the pool: the take climbs
 * along a step and drops at the next one, thousands of times. Between two steps every fee stands still, so each piece
 * is smooth: every piece is looked at, and none is stepped over. */
const GOLD = (Math.sqrt(5) - 1) / 2;
function top(f, a, b, n = 60) {
  let c = b - GOLD * (b - a), d = a + GOLD * (b - a), fc = f(c), fd = f(d);
  for (let i = 0; i < n && b - a > 0.5; i++) if (fc < fd) { a = c; c = d; fc = fd; d = a + GOLD * (b - a); fd = f(d); } else { b = d; d = c; fd = fc; c = b - GOLD * (b - a); fc = f(c); }
  return (a + b) / 2;
}
// the size at which the visitor's coins fall to m, when the fees of the first two trades are known: the bot's SOL works
// on the price as in1 a lamport and stays in the pool as kept1, and the visitor's brings e2 to the price. A quadratic
function sizeFor(X, Y, in1, kept1, e2, m) {
  const c = X * (X + e2) - (X * Y * e2) / m, b = X * kept1 + in1 * (X + e2), a = in1 * kept1;
  return c >= 0 ? 0 : (-2 * c) / (b + Math.sqrt(b * b - 4 * a * c));
}

const TABLES = new WeakMap(); // a rule -> its fee as a buy after k steps of buying meets it, and a sell
function table(rule) {
  let t = TABLES.get(rule);
  if (!t) { t = { buy: new Float64Array(20_001).fill(-1), sell: new Float64Array(40_001).fill(-1) }; TABLES.set(rule, t); }
  return t;
}
const kept = (t, i, get) => (t[i] < 0 ? (t[i] = get()) : t[i]);

/** Sizes worth an exact look, best ones first: numbers of lamports, each with the piece it lies on. */
function spots(venue, pool, sol, min) {
  const X = Number(pool.quote), Y = Number(pool.base), V = Number(sol), m = Math.max(1, Number(min));
  if (venue.kind === 'pumpswap') {
    const n = 1 / (1 + venue.total), k = n * (1 + venue.lp), e2 = V * n, hi = sizeFor(X, Y, n, k, e2, m);
    const take = (F) => {
      const c = (Y * F * n) / (X + F * n), X1 = X + F * k, Y1 = Y - c, Y2 = Y1 - (Y1 * e2) / (X1 + e2), X2 = X1 + V * k;
      return ((X2 * c) / (Y2 + c)) * (1 - venue.total) - F;
    };
    return hi > 1 ? [{ at: top(take, 0, hi), a: 0 }] : [];
  }
  const { rule } = venue, T = table(rule), M = 1e6, f1 = kept(T.buy, 0, () => feeOf(rule, 0, 0, 'b2a')), in1 = 1 - f1 / M;
  const far = sizeFor(X, Y, in1, 1, V * (1 - rule.feeMin / M), m), best = [];
  for (let k = 0; k <= 20_000; k++) {
    const lo = (k * X) / 20_000;
    if (lo > far) break;
    const f2 = kept(T.buy, k, () => feeOf(rule, k, k, 'b2a')), e2 = V * (1 - f2 / M);
    const hi = Math.min(k === 20_000 ? Infinity : ((k + 1) * X) / 20_000, sizeFor(X, Y, in1, 1, e2, m));
    let from = lo, i2 = Math.min(20_000, Math.floor((V * 20_000) / (X + lo)));
    while (from < hi) {
      const s = k + i2, sell = 1 - kept(T.sell, s, () => feeOf(rule, s, s, 'a2b')) / M;
      const to = i2 ? Math.min(hi, (V * 20_000) / i2 - X) : hi;
      if (to > from) {
        const take = (F) => {
          const e1 = F * in1, c = (Y * e1) / (X + e1), X1 = X + F, Y1 = Y - c, Y2 = Y1 - (Y1 * e2) / (X1 + e2), e3 = c * sell;
          return ((X1 + V) * e3) / (Y2 + e3) - F;
        };
        // a piece is a sliver of the pool: a parabola through three of its points is its top to well under a lamport
        const h = (to - from) / 2, p0 = take(from), p1 = take(from + h), p2 = take(to), bend = p0 - 2 * p1 + p2;
        let at = p0 > p2 ? from : to, p = Math.max(p0, p2);
        if (bend < 0) { const x = from + h + (h * (p0 - p2)) / (2 * bend); if (x > from && x < to) { const px = take(x); if (px > p) { at = x; p = px; } } }
        if (best.length < 6 || p > best.at(-1).p) { best.push({ at, a: from, p }); best.sort((x, y) => y.p - x.p); if (best.length > 6) best.pop(); }
      }
      from = to; i2--;
      if (i2 < 0) break;
    }
  }
  return best;
}

// the exact maths over the sizes the plain pass found: attackOf(front) is one attack, or null when the buy would not pass
function bestOf(venue, pool, sizes, attackOf) {
  let best = null;
  const tryAt = (F) => { const r = attackOf(F); if (r && (!best || r.take > best.take)) best = r; return r; };
  for (const { at, a } of sizes) {
    const near = BigInt(Math.max(1, Math.round(at)));
    for (let d = -3n; d <= 3n; d++) tryAt(near + d);
    // past the last size that still passes the limit? whole coin units move that edge by a few lamports: find it exactly
    if (!tryAt(near + 4n)) { let lo = BigInt(Math.max(0, Math.floor(a))), hi = near + 4n; while (hi - lo > 1n) { const mid = (lo + hi) / 2n; if (tryAt(mid)) lo = mid; else hi = mid; } }
  }
  // coins come whole: the least SOL that buys the same coins, or one more or fewer, is what the bot would spend
  if (best) {
    const { front, coin } = best, gets = (F) => { const r = venue.buy(pool, F); return r ? r.out : 0n; }, unit = (front * 3n) / coin + 2n;
    for (let c = coin + 2n; c > 0n && c >= coin - 2n; c--) {
      let lo = front - unit * 2n, hi = front + unit;
      if (lo < 0n) lo = 0n;
      if (gets(hi) < c || gets(lo) >= c) continue;
      while (hi - lo > 1n) { const mid = (lo + hi) / 2n; if (gets(mid) >= c) hi = mid; else lo = mid; }
      tryAt(hi);
    }
  }
  return best && best.take > 0n ? best : null;
}

/** The bot's best attack on a buy of `sol` lamports with a limit in basis points:
 *  { quoted, min, fee (the buy's own, alone), take, front, out, coin, got, fees, lost }. lost: the share of the quoted
 *  coins the buy goes without. take 0n and front 0n when no attack earns anything. null: the buy itself comes to nothing. */
export function bestAttack(venue, pool, sol, limit) {
  const plain = sol > 0n ? venue.buy(pool, sol) : null;
  if (!plain) return null;
  const quoted = plain.out, min = minOut(quoted, limit);
  const r = bestOf(venue, pool, spots(venue, pool, sol, min), (F) => attack(venue, pool, sol, min, F)) || { front: 0n, out: 0n, take: 0n, coin: 0n, got: quoted, fees: null };
  return { quoted, min, fee: plain.fee, ...r, lost: Number(quoted - r.got) / Number(quoted) };
}

/** One attack on a buy of exactly `want` coins that pays `cap` lamports at most: { front, coin, out, take, paid }, or null. */
export function attackFixed(venue, pool, want, cap, front) {
  const a = front > 0n ? venue.buy(pool, front) : null, v = a && venue.buyCoins(a.pool, want);
  if (!v || v.paid > cap) return null;
  const b = venue.sell(v.pool, a.out);
  return b && { front, coin: a.out, out: b.out, take: b.out - front, paid: v.paid };
}
/** The best attack on the other kind of buy: the coins `sol` lamports are quoted, for up to the limit more SOL. PumpSwap only.
 *  { want, cap, take, front, out, coin, paid, more }. more: how much more than `sol` it pays, as a share. */
export function bestAttackFixed(venue, pool, sol, limit) {
  const plain = sol > 0n ? venue.buy(pool, sol) : null;
  if (!plain) return null;
  const want = plain.out, cap = (sol * BigInt(10_000 + limit)) / TEN;
  const X = Number(pool.quote), Y = Number(pool.base), w = Number(want), n = 1 / (1 + venue.total), k = n * (1 + venue.lp), q = Number(cap) * n;
  // the size at which the coins cost the cap: a quadratic, as in sizeFor()
  const a = w * k * n, b = w * (X * (k + n) + q * n), c = w * X * (X + q) - q * X * Y, hi = c >= 0 ? 0 : (-2 * c) / (b + Math.sqrt(b * b - 4 * a * c));
  const take = (F) => {
    const got = (Y * F * n) / (X + F * n), X1 = X + F * k, Y1 = Y - got, X2 = X1 + ((X1 * w) / (Y1 - w)) * (1 + venue.lp);
    return ((X2 * got) / (Y1 - w + got)) * (1 - venue.total) - F;
  };
  const r = (hi > 1 && bestOf(venue, pool, [{ at: top(take, 0, hi), a: 0 }], (F) => attackFixed(venue, pool, want, cap, F))) || { front: 0n, out: 0n, take: 0n, coin: 0n, paid: sol };
  return { want, cap, ...r, more: Math.max(0, Number(r.paid) / Number(sol) - 1) };
}

/** Whether a take is worth the bot's while. */
export const worth = (take) => take > COST;
// what a bot could take from whichever kind of buy is worth more to it
const either = (venue, pool, sol, limit) => { const a = bestAttack(venue, pool, sol, limit)?.take ?? 0n, b = venue.buyCoins && !worth(a) ? bestAttackFixed(venue, pool, sol, limit)?.take ?? 0n : 0n; return a > b ? a : b; };
/** The highest limit (basis points, to most) at which the best attack takes no more than COST, whichever kind the buy is: a
 *  lower limit leaves the bot fewer sizes to choose from, so its best can only fall. */
export function safeLimit(venue, pool, sol, most = LIMIT_MAX) {
  const ok = (l) => !worth(either(venue, pool, sol, l));
  if (ok(most)) return most;
  let lo = 0, hi = most; // with no slippage allowed the bot has no room at all
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ok(mid)) lo = mid; else hi = mid; }
  return lo;
}
/**
 * Under calm's rule: the smallest buy, in lamports, worth attacking at the limit `most`, or the pool's whole SOL. A bigger buy
 * is not always worth more to a bot there: at each step of 1/20,000 of the pool the fee on the bot's sale goes up and the
 * take drops back. So it is not found by halving: for every size of the bot's buy, and every step the visitor's buy can
 * end on, the SOL that would leave the bot COST is a quadratic. The least of them is the answer.
 */
function firstWorth({ rule }, pool, most) {
  const X = Number(pool.quote), Y = Number(pool.base), T = table(rule), M = 1e6, C = Number(COST), N = 20_000, low = 1 - most / 1e4;
  const in1 = 1 - kept(T.buy, 0, () => feeOf(rule, 0, 0, 'b2a')) / M, feeMin = 1 - rule.feeMin / M;
  const floor = new Float64Array(2 * N + 1); // the lowest fee a sale meets after this many steps or more
  for (let s = 2 * N, f = Infinity; s >= 0; s--) floor[s] = f = Math.min(f, kept(T.sell, s, () => feeOf(rule, s, s, 'a2b')));
  let best = X;
  for (let k = 0; k <= N; k++) {
    const r = 1 - kept(T.buy, k, () => feeOf(rule, k, k, 'b2a')) / M, from = (k * X) / N;
    if ((feeMin * X * X) / ((X + from * in1) * (X + from)) < low * in1) break; // even the smallest buy would miss its limit
    for (let j = 0; j <= 4; j++) {
      const F = from + ((X / N) * Math.min(j, 3.9999)) / 4, c = (Y * F * in1) / (X + F * in1), X1 = X + F, Y1 = Y - c, A = F + C;
      if (F <= 0) continue;
      const need = (sell) => { const e = c * sell, a = e * r, b = e * (X1 * (1 + r) - A * r), z = X1 * (e * X1 - A * Y1 - A * e); return z >= 0 ? 0 : (-2 * z) / (b + Math.sqrt(b * b - 4 * a * z)); };
      for (let i = 0; i <= N; i++) {
        // no step before this one can do: even at the lowest fee from here on, the sale needs more
        for (let to; (to = Math.min(N, Math.floor((need(1 - floor[k + i] / M) * N) / X1))) > i;) i = to;
        const least = (i * X1) / N;
        if (least >= best) break;
        const v = Math.max(least, need(1 - T.sell[k + i] / M));
        if (v >= ((i + 1) * X1) / N) continue;
        const e = v * r, e0 = v * in1;
        if (v < best && (Y1 * e) / (X1 + e) >= (low * Y * e0) / (X + e0)) best = v;
        break;
      }
    }
  }
  return best;
}
/** The largest buy, to two figures rounded down, such that neither it nor any smaller one is worth attacking at any limit
 *  up to most, whichever kind of buy it is. */
export function freeSize(venue, pool, most = LIMIT_MAX) {
  let lo;
  if (venue.kind === 'calm') {
    const v = firstWorth(venue, pool, most);
    if (v >= Number(pool.quote)) return pool.quote;
    lo = BigInt(Math.floor(v * 0.9999)); // floats: a hair of room
  } else {
    const ok = (v) => !worth(either(venue, pool, v, most));
    let hi = pool.quote;
    lo = 0n;
    if (ok(hi)) return hi;
    while (hi - lo > lo / 400n + 1n) { const mid = (lo + hi) / 2n; if (ok(mid)) lo = mid; else hi = mid; }
  }
  const unit = 10n ** BigInt(Math.max(0, String(lo).length - 2));
  return (lo / unit) * unit;
}

/* ── the pool as it stands, from the trades ── */
const ROWS = PUMP.pumpswap.tiers;
/** What reached the price (a buy) or came out before fees (a sell): the amount PumpSwap charges its rates on. */
const net = (x) => (x.sell ? x.sol : x.sol - x.pumpFee);
const coinsAfter = (x) => (x.sell ? x.base + x.coin : x.base - x.coin);
/** The rates behind a total: how much of it stays in the pool is read off the reserves of the trades themselves, one
 *  against the next; the table of PumpSwap's published rates splits the rest (it only moves rounding by a lamport). */
export function ratesOf(trades, bps) {
  const seen = new Map();
  for (let i = trades.length - 2, n = 0; i >= 0 && n < 40; i--) {
    const x = trades[i], y = trades[i + 1];
    if (x.hop || x.bps !== bps || net(x) < 1e6 || coinsAfter(x) !== y.base) continue;
    const lp = ((y.quote - (x.sell ? x.quote - x.sol : x.quote + net(x))) * 1e4) / net(x), r = Math.round(lp);
    if (r < 0 || r > bps || Math.abs(lp - r) > 0.05) continue;
    seen.set(r, (seen.get(r) || 0) + 1); n++;
  }
  const read = [...seen].sort((a, b) => b[1] - a[1])[0]?.[0], row = ROWS.find((t) => t.bps === bps && (read == null || t.lp === read));
  const lp = read ?? row?.lp ?? Math.min(20, bps), protocol = row?.protocol ?? bps - lp;
  return { lp, protocol, creator: bps - lp - protocol, read: read != null };
}
/** The reserves a trade left behind (readCoin's rows carry those it was priced on, before it). */
export function after(x, rates) {
  const lp = x.hop || !x.bps ? 0n : BigInt(rates.lp), n = BigInt(net(x)), stays = up(n, lp);
  return { base: BigInt(coinsAfter(x)), quote: BigInt(x.quote) + (x.sell ? stays - n : n + stays) };
}
/** The API's body (state "ok") as { trades, pool, rates, bps, rule, v, t, at, complete }, or null when it cannot be read.
 *  pool: the reserves after the newest trade. bps: what PumpSwap charged the newest trade that was not a step in a longer
 *  route (those pay 0.05%) and not free. t: when that pool last traded; at: when it was read. */
export function readPool(body) {
  const coin = readCoin(body), rule = /^[0-9a-f]{160}$/.test(body?.rule?.hex) ? decode(fromHex(body.rule.hex)) : null, last = coin?.trades.at(-1);
  if (!last || !rule) return null;
  const { trades } = coin, full = trades.findLast((x) => !x.hop && x.bps > 0) ?? last, rates = ratesOf(trades, full.bps);
  const pool = after(last, last.bps === full.bps ? rates : ratesOf(trades, last.bps));
  if (pool.base <= 0n || pool.quote <= 0n) return null;
  return { trades, pool, rates, bps: full.bps, rule, v: body.rule.v, t: last.t, at: Number.isSafeInteger(body.at) && body.at > 0 ? body.at : last.t, complete: body.complete !== false };
}

/* ── how often a limit would have been too tight ── */
export const WAIT = 5; // seconds between a quote and its landing, for the check below
/** For a buy of this size quoted right after each trade on the tape and landing WAIT seconds later: the share of its coins
 *  the trades in between cost it, sorted. A trade too near the end of the tape to know is left out. */
export function drifts(trades, sol, bps, wait = WAIT) {
  const v = Number(sol) / (1 + bps / 1e4), out = [], end = trades.at(-1)?.t ?? 0;
  const gets = (x) => { const e = x.sell ? -x.sol : net(x); return coinsAfter(x) / (x.quote + e + v); }; // up to one factor, the same for both
  for (let i = 0, j = 0; i < trades.length && trades[i].t + wait <= end; i++) {
    j = Math.max(i, j);
    while (j + 1 < trades.length && trades[j + 1].t <= trades[i].t + wait) j++;
    out.push(1 - gets(trades[j]) / gets(trades[i]));
  }
  return out.sort((a, b) => a - b);
}
/** How many of them a limit would have stopped. */
export const stopped = (sorted, limit) => { let lo = 0, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] > limit / 1e4 + 1e-12) hi = m; else lo = m + 1; } return sorted.length - lo; };

/* ── trades that look like one ── */
export const NEAR = 10_000; // the sell must be of the coins bought, to one part in this many
/**
 * Newest first: { t, slot, open, close, in, out, gain, buys, bought }. A buy, then at least one other buy, then a sell of
 * the first buy's coins, in that order in one block, and more SOL out than in after the pool's fees. The tape names
 * no wallets, so it is only ever "looks like". What is left out, and why:
 *   - both legs in one transaction (a router's or an arbitrage's own loop): nobody can trade inside a transaction
 *   - a leg that was a step in a longer route, or free: a route's step, not a trade of its own
 *   - trades whose place in the block is not known
 *   - no other buy strictly between: someone's own quick round trip
 *   - nothing gained: whatever it was, it did not take anything
 * Each trade is used once. A bot that splits its trades, or works across blocks, is not found.
 */
export function looksLike(trades) {
  const out = [], used = new Set(), placed = (x) => Number.isSafeInteger(x.i) && x.i >= 0;
  for (let i = 0; i < trades.length; i++) {
    const a = trades[i];
    if (a.sell || a.hop || !a.bps || !placed(a) || used.has(i)) continue;
    for (let j = i + 2; j < trades.length && trades[j].slot === a.slot; j++) {
      const z = trades[j];
      if (!z.sell || z.hop || !z.bps || used.has(j) || !placed(z) || z.i <= a.i || z.sig === a.sig) continue;
      if (abs(BigInt(z.coin) - BigInt(a.coin)) * BigInt(NEAR) > BigInt(a.coin)) continue;
      const buys = trades.slice(i + 1, j).filter((x) => !x.sell && placed(x) && x.i > a.i && x.i < z.i && x.sig !== a.sig && x.sig !== z.sig), gain = z.sol - z.pumpFee - a.sol;
      if (!buys.length || gain <= 0) continue;
      used.add(i); used.add(j);
      out.push({ t: a.t, slot: a.slot, open: a, close: z, in: a.sol, out: z.sol - z.pumpFee, gain, buys, bought: buys.reduce((s, x) => s + x.sol, 0) });
      break;
    }
  }
  return out.reverse();
}
