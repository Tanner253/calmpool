// What a trade receives here against PumpSwap, for the exact size typed: each venue's own maths (calm's quote
// comes from client/math.mjs, PumpSwap's from client/pumpswapmath.mjs), each after its fee and its price
// impact. PumpSwap's pool is the one /api/gt/pump carries (`pool`: the reserves its newest trade left).
// Pure: no page, no network (tests/best-fill.mjs). Amounts are raw units (BigInt), rates SOL per whole coin.
import { ammBuy, ammSell, ammFeeBps } from '../client/pumpswapmath.mjs';
import PUMP from './pump-fees.json';

export const MAX_AGE = 300; // seconds: an older reading of PumpSwap is not compared
export const PUMP_LATE = 90; // seconds: past this (three missed reads) a comparison is no longer "right now"
export const SAME = 0.001; // closer than 0.1% is "about the same"

const TIERS = PUMP.pumpswap.tiers.map((t) => ({ threshold: BigInt(t.mcapLamports), fees: { lp: BigInt(t.lp), protocol: BigInt(t.protocol), creator: BigInt(t.creator) } }));
const ONE = Uint8Array.of(1);

/**
 * PumpSwap's pool as client/pumpswapmath.mjs quotes it, from /api/gt/pump's `pool`, or null. The fee is the
 * tier its market cap falls in now. If the newest trade paid a fee that is on no tier we know (the schedule
 * changed after it was read), the fee that trade paid is used instead.
 */
export function ammOf(pool) {
  let base, quote, virtualQuote, supply;
  try { base = BigInt(pool.base); quote = BigInt(pool.quote); virtualQuote = BigInt(pool.virtualQuote); supply = BigInt(pool.supply); } catch { return null; }
  if (!(base > 0n && quote > 0n && supply > 0n && quote + virtualQuote > 0n)) return null;
  const f = pool.fees;
  const paid = f && [f.lp, f.protocol, f.creator].every((x) => Number.isInteger(x) && x >= 0 && x < 10_000) ? { lp: BigInt(f.lp), protocol: BigInt(f.protocol), creator: BigInt(f.creator) } : null;
  const known = !paid || TIERS.some((t) => t.fees.lp === paid.lp && t.fees.protocol === paid.protocol && t.fees.creator === paid.creator);
  return {
    pool: { virtualQuote, mayhem: false, creatorFeeBps: 0n, coinCreator: ONE, cashback: false, protocolFees: 0n, creatorFees: 0n },
    global: { creatorFeeConfigurable: false }, feeConfig: { tiers: known ? TIERS : [{ threshold: 0n, fees: paid }] },
    baseReserve: base, quoteVault: quote, mintSupply: supply, canonical: true,
  };
}
export const ammBps = (amm) => Number(ammFeeBps(amm).total);
/** PumpSwap's price now, SOL per whole coin (6 decimals against SOL's 9). */
export const ammPrice = (amm) => Number(amm.quoteVault + amm.pool.virtualQuote) / Number(amm.baseReserve) / 1000;

/** What `amount` receives on PumpSwap, or 0n. dir: 'b2a' pays SOL for the coin, 'a2b' sells the coin. */
export const ammOut = (amm, dir, amount) => (dir === 'b2a' ? ammBuy(amm, amount) : ammSell(amm, amount));

/**
 * The comparison: { better: 'calm' | 'pumpswap' | 'same', pct, calm, ps }, or null when either venue gives
 * nothing. pct: how much more the better venue pays than the other (0.43: 43% more).
 */
export function compareFill({ dir, amount, calmOut, amm }) {
  if (!amm || !(amount > 0n) || !(calmOut > 0n)) return null;
  const ps = ammOut(amm, dir, amount);
  if (!(ps > 0n)) return null;
  const a = Number(calmOut), b = Number(ps), pct = Math.max(a, b) / Math.min(a, b) - 1;
  return { better: pct < SAME ? 'same' : a > b ? 'calm' : 'pumpswap', pct, calm: calmOut, ps };
}

/** Rounded down to two figures, as a plain decimal the amount box takes ("0.053", "120000"), or null under one unit. */
export function niceAmount(v, decimals) {
  if (!(v > 0) || !Number.isFinite(v)) return null;
  const e = Math.floor(Math.log10(v)) - 1; // the second figure's place
  const n = Math.floor(v / 10 ** e + 1e-9);
  if (e >= 0) return String(BigInt(n) * 10n ** BigInt(e));
  if (-e > decimals) { const u = Math.floor(v * 10 ** decimals); return u > 0 ? (u / 10 ** decimals).toFixed(decimals).replace(/0+$/, '') : null; }
  return (n / 10 ** -e).toFixed(-e).replace(/\.?0+$/, '');
}
/** The amount to pay that moves this pool's fill `impact` off its price (0.01: 1%), its fee on top. */
export function sizeFor(pool, side, impact, feePpm, { decA = 6, decB = 9 } = {}) {
  const buy = side === 'buy', r = Number(buy ? pool.rb : pool.ra), dec = buy ? decB : decA;
  return niceAmount(((r * impact) / (1 - impact) / (1 - feePpm / 1e6)) / 10 ** dec, dec);
}
/** How far short of the pool's own price a fill lands, its fee left out: 0.05 is a 5% loss. */
export function impactOf(pool, dir, amount, q) {
  const [ri, ro] = dir === 'b2a' ? [pool.rb, pool.ra] : [pool.ra, pool.rb];
  return Math.max(0, 1 - Number(q.out) / (((Number(amount) * Number(ro)) / Number(ri)) * (1 - q.fee / 1e6)));
}

/**
 * The price change to show, from minute points [t, price] (oldest first) up to `now`: over 24 hours, or since
 * the first point while the series is younger. Null when fewer than `least` points fall inside it: a
 * percentage off a handful of trades says nothing. A series with a hole in it (complete: false) can leave
 * nothing near the 24 hour mark: the last price from before the hole is not "24 hours ago", so the change is
 * then taken from the first point inside, and the label says how far back that is.
 */
const HOLE = 1800; // seconds: how far before the 24 hour mark a base may lie in a series with a hole
export function changeOf(points, px, now, { complete = true, least = 10 } = {}) {
  if (!points?.length || !(px > 0)) return null;
  const cut = now - 86_400;
  let base = null, n = 0;
  for (const p of points) if (p[0] <= cut) base = p; else n++;
  if (n < least) return null;
  if (base && !complete && cut - base[0] > HOLE) base = null;
  const young = !base;
  base ||= points[points.length - n];
  if (!(base[1] > 0)) return null;
  const h = Math.max(1, Math.round((now - base[0]) / 3600));
  return { pct: (px / base[1] - 1) * 100, label: young ? (complete ? `since launch, ${h}h` : `last ${h}h`) : '24h change' };
}

/** 0.4312 as "43%", 0.0312 as "3.1%", 0.0041 as "0.41%". */
export const pctOf = (x) => { const v = Math.abs(x) * 100; return `${v.toFixed(v >= 9.95 ? 0 : v >= 0.995 ? 1 : 2)}%`; };
/** A formatted amount without idle zeros: 130.0k is 130k, 1.40m is 1.4m. */
export const trimmed = (t) => t.replace(/(\.\d*?)0+(?=[kmb]$)/, '$1').replace(/\.(?=[kmb]$)/, '');
/** Seconds as "12s", "4m", "2h". */
export const ageOf = (s) => (s < 60 ? `${Math.max(0, Math.round(s))}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`);
