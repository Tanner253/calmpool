// bag check (/bag), the maths: what a pool would pay for a whole bag of its coin, sold at once. Pure: no page, no network.
// Money is counted in BigInt lamports and coin units, by the same integer steps as the programs.
//
// The screen's figure is the coins times the pool's price. The pool pays less, for two reasons and no others:
//   price   the price falls while the bag is sold. gross = quote x coins / (base + coins), against quote x coins / base
//   fee     PumpSwap's three fees, each rounded up, out of that gross (client/pumpswapmath.mjs ammSell)
// so screen = paid + price + fee, to the lamport: each is worked out as what is left between two of those figures.
//
// PumpSwap can set its price by more SOL than the pool holds: the reserve that is priced has a virtual part, and a sale is
// paid from the real part alone. A sale worth more than that is refused whole. pool.real is that part (realOf()), null
// when the coin's answer does not say; until it is known, a bag is only called payable up to SURE of the priced reserve.
//
// calm's side is client/math.mjs swap() on the same reserves. Its fee is taken from the coins that go in, and what it
// costs in SOL is what is left between the same gross and what comes out: the price part is then the same in both pools.
import { swap, feeOf, decay } from '../client/math.mjs';
import { pumpVenue } from './sandwich.mjs';
import { readCoin, clocks, settle, CALM_ANCHOR } from './coin-replay.mjs';

export const KEEPS = 95; // percent of the screen's figure that the "largest bag" still brings
export const U64 = (1n << 64n) - 1n; // no account holds more units than this
export const SURE = 4n; // with the real part not known: a quarter of the priced reserve
export const TINY = 10_000n; // lamports: below this the fees' rounding up is most of what sets two pools apart
const whole = (v) => (typeof v === 'string' && /^-?\d{1,20}$/.test(v) ? BigInt(v) : null);
/** The SOL a sale can be paid from, in lamports, and the coins that exist, in units: each null when the answer does not say. body: /api/gt/replay's. */
export const realOf = (body, { quote }) => { const v = whole(body?.virtualQuote); return v === null ? null : quote > v ? quote - v : 0n; };
export const supplyOf = (body) => { const v = whole(body?.supply); return v > 0n ? v : null; };
/** The coins, in units, that the screen shows at so many lamports: to six figures, so that the number can be read and typed. */
export function coinsWorth({ base, quote }, lamports) {
  const c = (lamports * base + quote / 2n) / quote, unit = 10n ** BigInt(Math.max(0, String(c).length - 6));
  const r = ((c + unit / 2n) / unit) * unit;
  return r < 1n ? 1n : r > U64 ? U64 : r;
}
/** What the screen says a bag is worth: the coins times the price the reserves give, in lamports. */
export const screenOf = ({ base, quote }, coins) => (coins * quote) / base;
/** What a constant-product pool gives for these coins with no fee. */
export const grossOf = ({ base, quote }, coins) => (quote * coins) / (base + coins);
const parts = (pool, coins, paid, rest) => { const screen = screenOf(pool, coins), gross = grossOf(pool, coins); return { coins, screen, gross, paid, price: screen - gross, fee: gross - paid, ...rest }; };

/** Whether the pool holds the SOL for this sale: what leaves its vault is the gross, less the lp fee (ammSell's own check). */
const holds = (pool, rates, coins) => { const q = grossOf(pool, coins); return q - (q * BigInt(rates.lp) + 9_999n) / 10_000n <= pool.real; };
/** The most coins one sale can have, of at most so many: 0n when not even one unit can be paid. */
export function mostTaken(pool, rates, coins = U64) {
  if (pool.real == null || holds(pool, rates, coins)) return coins;
  let lo = 0n, hi = coins; while (hi - lo > 1n) { const m = (lo + hi) / 2n; if (holds(pool, rates, m)) lo = m; else hi = m; }
  return lo;
}
/**
 * The whole bag sold on PumpSwap: { coins, screen, gross, paid, price, fee, push, limit, takes }. All lamports; screen = paid + price + fee.
 * push: the share the pool's price falls by, 0 to 1. A bag too small to bring anything after its fees is paid 0n.
 * limit: '' when the pool can pay for it; 'refused' when it does not hold the SOL: then the figures are those of the most
 *   coins one sale can have (takes), and price has the coins that bring nothing in it too; 'unsure' when the answer does not
 *   say what the pool holds and the bag is too big to be certain: then the figures are the most it could be paid.
 */
export function sellBag(pool, rates, coins) {
  const takes = mostTaken(pool, rates, coins), r = pumpVenue(rates).sell(pool, takes), to = r?.pool ?? pool, paid = r?.out ?? 0n;
  const push = r ? Math.max(0, 1 - (Number(to.quote) / Number(to.base)) * (Number(pool.base) / Number(pool.quote))) : 0;
  if (takes === coins) return parts(pool, coins, paid, { push, takes, limit: pool.real == null && grossOf(pool, coins) * SURE > pool.quote ? 'unsure' : '' });
  const screen = screenOf(pool, coins), gross = grossOf(pool, takes);
  return { coins, screen, gross, paid, price: screen - gross, fee: gross - paid, push, takes, limit: 'refused' };
}
/** The same bag sold in one trade under calm's rule, in a pool with these reserves: as sellBag(), and rate, the fee it was asked (ppm).
 *  sig, slot: the rule's memory and the moment. Left out: a pool that has been quiet. null when the program would refuse it. */
export function sellBagCalm(pool, rule, coins, { sig = { vol: 0, drift: 0, anchor: 0n }, slot = 0n } = {}) {
  const r = swap(rule, { ra: pool.base, rb: pool.quote, supply: 0n, sig }, 'a2b', coins, 0n, slot);
  return r && parts(pool, coins, r.out, { rate: r.fee });
}

/** The least calm would pay for it in one trade: with its fee at the highest the rule goes. */
export const sellBagAtCap = (pool, rule, coins) => sellBagCalm(pool, { ...rule, feeMin: rule.feeMax }, coins);

/**
 * The rule's memory as the coin's own latest trades leave it, for a sale in the block of the newest one: { low, high }, the
 * settings of the rule's clock that ask the least and the most of that sale, each as { sig, slot, rate }. The memory halves at
 * fixed steps counted from the slot a pool opened at, and the pool compared here never opened: every setting is as good as
 * another. null when the trades read are too few to be sure of the fee on every one of them. body: /api/gt/replay's.
 */
export function memoryOf(body, rule) {
  const coin = readCoin(body), last = coin?.trades.at(-1);
  if (!last) return null;
  const anchor = Number.isSafeInteger(body.rule?.anchor) && body.rule.anchor >= 0 ? body.rule.anchor : CALM_ANCHOR, slot = BigInt(last.slot);
  // every trade read is what came before; the one that counts is one more sale after them
  const all = { ...coin, warm: [...coin.warm, ...coin.trades], trades: [{ ...last, sell: true, add: 0 }] };
  let low = null, high = null;
  for (const c of clocks(rule.halfLife, anchor)) {
    const { start, mem } = settle(all, rule, c);
    if (start) return null;
    const sig = { ...mem, anchor: mem.anchor - BigInt(c) }, now = decay(rule.halfLife, sig, slot), at = { sig, slot, rate: feeOf(rule, now.vol, now.drift, 'a2b') };
    if (!low || at.rate < low.rate) low = at;
    if (!high || at.rate > high.rate) high = at;
  }
  return { low, high };
}

/** The largest bag, to three figures rounded down, that still brings KEEPS percent of what the screen says. 0n: the fee alone takes more. */
export function largestKept(pool, rates, keeps = KEEPS) {
  const ok = (c) => { const r = sellBag(pool, rates, c); return r.limit !== 'refused' && r.paid > 0n && r.paid * 100n >= r.screen * BigInt(keeps); };
  const f = (rates.lp + rates.protocol + rates.creator) / 1e4, share = (1 - f) / (keeps / 100) - 1;
  if (share <= 0) return 0n;
  // (1 - f) x base / (base + coins) is the share kept: solved for the coins, then the exact steps have the last word
  let c = BigInt(Math.floor(Number(pool.base) * share));
  c = mostTaken(pool, rates, c > U64 ? U64 : c);
  const unit = 10n ** BigInt(Math.max(0, String(c).length - 3));
  c = (c / unit) * unit;
  for (let i = 0; i < 40 && c > 0n; i++) { if (ok(c)) return c; c -= unit; }
  return 0n;
}

/** The maths against the coin's own trades: { sells, exact }: how many real sells there are, and how many got just what sellBag's steps say. */
export function checkSells(view, ratesFor) {
  let sells = 0, exact = 0;
  for (const x of view.trades) {
    if (!x.sell || x.hop || !x.bps) continue; // a step in a longer route pays another fee, and a free one none
    sells++;
    if (sellBag({ base: BigInt(x.base), quote: BigInt(x.quote) }, ratesFor(x.bps), BigInt(x.coin)).paid === BigInt(x.sol - x.pumpFee)) exact++;
  }
  return { sells, exact };
}
