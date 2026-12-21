// The best-price router, as a pure module: the same quotes the swap box gives (site-src/lab.mjs
// quote(), routeFor(), planBuy() and earnQuote()), from the same primitives: the genome's own swap
// math (client/math.mjs) for the Eidos pool, pump.fun's curve math (client/pumpmath.mjs) for the
// curve, and bestSplit for where to split. Once the curve completes and the coin's liquidity is on
// its canonical PumpSwap pool, PumpSwap (client/pumpswapmath.mjs) takes the curve's place as the
// second venue, by the same split; with neither, the route is the Eidos pool alone. Used by the public trade API (site-src/api-v1.mjs) and
// the Blinks (site-src/actions.mjs). Amounts are raw units (BigInt) throughout.
import { decode, feeOf, decay, swap as poolSwap } from '../client/math.mjs';
import { quoteBuy as curveBuy, quoteSell as curveSell, curveFeeBps, bestSplit } from '../client/pumpmath.mjs';
import { ammBuy, ammSell, ammFeeBps } from '../client/pumpswapmath.mjs';

/**
 * A market snapshot: the pool account (decoded by client/state.mjs), the slot, pump.fun's curve
 * state (client/pumpmath.mjs curveStateOf) or null, and the coin's canonical PumpSwap pool
 * (client/pumpswap.mjs ammState) or null. coinSide: which pool side is the coin ('a'|'b').
 * venue: the second venue now: 'pump-curve' while the curve trades, 'pumpswap' once it has
 * completed and the PumpSwap pool can trade, null otherwise. graduated: the curve has completed.
 */
export function market({ pool, slot, curve, amm = null, coinSide }) {
  const g = decode(pool.genome);
  const live = curve && !curve.curve.complete ? curve : null;
  const graduated = Boolean(curve?.curve?.complete);
  const a = !live && graduated && amm ? amm : null;
  return { g, st: pool, now: BigInt(slot), slot: Number(slot), curve: live, amm: a, venue: live ? 'pump-curve' : a ? 'pumpswap' : null, graduated, coinSide };
}

// the side directions: buying the coin pays SOL into the pool's other side
export const dirOf = (m, side) => ((side === 'buy') === (m.coinSide === 'a') ? 'b2a' : 'a2b');

const poolOut = (m, dir, x) => (x > 0n ? poolSwap(m.g, m.st.pool, dir, x, 0n, m.now)?.out ?? 0n : 0n);
// the second venue's output: the curve's, or PumpSwap's once the curve has graduated
function curveOut(m, dir, x) {
  if (!m.venue || x <= 0n) return 0n;
  const buyingCoin = (m.coinSide === 'a') === (dir === 'b2a');
  const out = m.curve ? (buyingCoin ? curveBuy(m.curve, x) : curveSell(m.curve, x)) : (buyingCoin ? ammBuy(m.amm, x) : ammSell(m.amm, x));
  return out > 0n ? out : 0n;
}

/** The fee each venue charges now, in basis points (the pool's for this direction). */
export function fees(m, dir) {
  const s = decay(m.g.halfLife, m.st.pool.sig, m.now);
  return {
    poolBps: feeOf(m.g, s.vol, s.drift, dir) / 100,
    curveBps: m.curve ? Number(curveFeeBps(m.curve).total) : null,
    pumpswapBps: m.amm ? Number(ammFeeBps(m.amm).total) : null,
    otherBps: m.curve ? Number(curveFeeBps(m.curve).total) : m.amm ? Number(ammFeeBps(m.amm).total) : null,
  };
}

/** The best route for amt in: all pool, all curve, or a split; null if neither venue can fill. */
export function route(m, dir, amt, { eidosOnly = false } = {}) {
  if (amt <= 0n) return null;
  const rt = !eidosOnly && m.venue ? bestSplit(amt, (x) => poolOut(m, dir, x), (x) => curveOut(m, dir, x)) : null;
  if (rt && rt.out > 0n) return { a: rt.a, b: rt.b, outA: rt.outA, outB: rt.outB, out: rt.out };
  const o = poolOut(m, dir, amt);
  return o > 0n ? { a: amt, b: 0n, outA: o, outB: 0n, out: o } : null;
}

/** A swap quote with each leg's minimum out at slippageBps, as the swap box signs it. */
export function swapQuote(m, side, amt, slippageBps = 100, opts = {}) {
  const dir = dirOf(m, side);
  const rt = route(m, dir, amt, opts);
  if (!rt) return null;
  const less = (v) => (v * BigInt(10_000 - slippageBps)) / 10_000n;
  const pool = rt.a > 0n ? { amountIn: rt.a, out: rt.outA, minOut: less(rt.outA) } : null;
  const curve = rt.b > 0n ? { amountIn: rt.b, out: rt.outB, minOut: less(rt.outB) } : null;
  // price impact: the average rate against the rate for a sliver of the same trade, through the
  // same route logic; both include every fee, so what is left is the move the trade itself makes
  const tiny = amt / 10_000n > 1000n ? amt / 10_000n : 1000n;
  const rTiny = route(m, dir, tiny, opts);
  const impactBps = rTiny && rTiny.out > 0n ? Math.max(0, 10_000 - Number((rt.out * tiny * 10_000n) / (amt * rTiny.out))) : null;
  // legs.curve is the second venue's leg, whichever it is (venue)
  return { side, dir, amountIn: amt, out: rt.out, minOut: (pool?.minOut ?? 0n) + (curve?.minOut ?? 0n), slippageBps, impactBps, fees: fees(m, dir), legs: { pool, curve }, venue: m.venue, graduated: m.graduated, slot: m.slot };
}

/**
 * An Earn deposit of T of the SOL side, as the Earn box plans it: buy the coin with part of it
 * (best route), then deposit the rest with that coin at the pool's ratio after the buy. The split
 * keeps 0.8% of headroom on the coin, as the box does.
 */
export function depositQuote(m, T, slippageBps = 50, opts = {}) {
  const { ra, rb, supply } = m.st.pool;
  if (T <= 0n || !(supply > 0n && ra > 0n && rb > 0n)) return null;
  const inA = m.coinSide !== 'a'; // the SOL side is the input
  const [Rin, Ro] = inA ? [ra, rb] : [rb, ra];
  const dir = inA ? 'a2b' : 'b2a'; // spending the SOL side for the coin
  const needFor = (x, rin, ro) => x * ro / rin + 1n;
  const plan = (s) => {
    const rt = route(m, dir, s, opts);
    return rt ? { out: rt.out, poolIn: rt.a, poolOut: rt.outA, rt } : { out: 0n, poolIn: 0n, poolOut: 0n, rt: null };
  };
  const fits = (d) => { const b = plan(T - d); return b.out * 1000n >= needFor(d, Rin + b.poolIn, Ro - b.poolOut) * 1008n ? b : null; };
  let lo = 0n, hi = T, best = null;
  for (let i = 0; i < 26 && hi - lo > 1n; i++) { const mid = (lo + hi) / 2n, b = fits(mid); if (b) { lo = mid; best = b; } else hi = mid; }
  if (!best || lo <= 0n) return null;
  const rin = Rin + best.poolIn, ro = Ro - best.poolOut;
  const d = lo, sh = d * supply / rin, other = (sh * ro + supply - 1n) / supply;
  const less = (v) => (v * BigInt(10_000 - slippageBps)) / 10_000n;
  const buy = swapQuote(m, 'buy', T - d, slippageBps, opts);
  return {
    amountIn: T, slot: m.slot, slippageBps,
    buy, // step 1: the coin, by the best route
    deposit: { sol: d, coin: other, shares: sh, minShares: less(sh), shareOfPool: Number(sh) / Number(supply + sh) }, // step 2
  };
}
