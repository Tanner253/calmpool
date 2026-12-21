// calm math in JavaScript: the genome decoder, the fee interpreter and the swap quote.
// A third mirror of proofs/calm/*.lean (after core/ in Rust), used by the website for live quotes
// and curves. loop/jscheck.mjs compares it against the Lean reference executable.
// Integers that can exceed 2^53 use BigInt.

export const FEE_DEN = 1_000_000n;
export const MIN_FEE = 100;
export const MAX_FEE = 100_000;
export const SIG_CAP = 1_000_000;
export const IMPACT_CAP = 20_000n;
export const HL_MIN = 10;
export const HL_MAX = 216_000;
export const MIN_LIQ = 1000n;
export const GENOME_LEN = 80;
const U64_LIM = 1n << 64n;

const rd32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 16777216;

function rdCurve(b, o) {
  const c = [];
  for (let i = 0; i < 4; i++) c.push({ x: rd32(b, o + 8 * i), y: rd32(b, o + 8 * i + 4) });
  return c;
}

const curveOK = (c) =>
  c.length === 4 && c.every((p, i) => i === 0 || c[i - 1].x < p.x) && c.every((p) => p.x <= SIG_CAP && p.y <= MAX_FEE);

export function valid(g) {
  return (
    g.rebate <= 100 && MIN_FEE <= g.feeMin && g.feeMin <= g.feeMax && g.feeMax <= MAX_FEE &&
    HL_MIN <= g.halfLife && g.halfLife <= HL_MAX && curveOK(g.vol) && curveOK(g.drift)
  );
}

/** Lean `decode`: bytes (Uint8Array or number[]) to a genome, or null. */
export function decode(b) {
  if (b.length !== GENOME_LEN || b[0] !== 0x45 || b[1] !== 0x47 || b[2] !== 1) return null;
  const g = { rebate: b[3], feeMin: rd32(b, 4), feeMax: rd32(b, 8), halfLife: rd32(b, 12), vol: rdCurve(b, 16), drift: rdCurve(b, 48) };
  return valid(g) ? g : null;
}

export function encode(g) {
  const b = new Uint8Array(GENOME_LEN);
  const dv = new DataView(b.buffer);
  b.set([0x45, 0x47, 1, g.rebate]);
  dv.setUint32(4, g.feeMin, true);
  dv.setUint32(8, g.feeMax, true);
  dv.setUint32(12, g.halfLife, true);
  g.vol.forEach((p, i) => { dv.setUint32(16 + 8 * i, p.x, true); dv.setUint32(20 + 8 * i, p.y, true); });
  g.drift.forEach((p, i) => { dv.setUint32(48 + 8 * i, p.x, true); dv.setUint32(52 + 8 * i, p.y, true); });
  return b;
}

export const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export const fromHex = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));

/** Lean `lerp` (x0 < s < x1). Products stay below 2^53. */
function lerp(x0, y0, x1, y1, s) {
  return y0 <= y1
    ? y0 + Math.floor(((y1 - y0) * (s - x0)) / (x1 - x0))
    : y0 - Math.floor(((y0 - y1) * (s - x0)) / (x1 - x0));
}

/** Lean `interp` on a 4-point curve. */
export function interp(c, s) {
  for (let i = 0; ; i++) {
    if (i === c.length - 1) return c[i].y;
    const p = c[i], q = c[i + 1];
    if (s <= p.x) return p.y;
    if (s < q.x) return lerp(p.x, p.y, q.x, q.y, s);
  }
}

/** dir: 'a2b' (sell A) or 'b2a' (sell B). Lean `Dir.up` is b2a. */
export function feeRaw(g, vol, drift, dir) {
  const v = interp(g.vol, vol);
  const d = interp(g.drift, Math.abs(drift));
  if (drift === 0) return v;
  if ((drift > 0) === (dir === 'b2a')) return v + d;
  return Math.max(0, v - Math.floor((d * g.rebate) / 100));
}

/** Lean `feeOf`: the fee in parts per million. */
export function feeOf(g, vol, drift, dir) {
  const r = feeRaw(g, vol, drift, dir);
  return r < g.feeMin ? g.feeMin : g.feeMax < r ? g.feeMax : r;
}

const shr = (v, n) => (n >= 32 ? 0 : Math.floor(v / 2 ** n));
const shrI = (d, n) => (d >= 0 ? shr(d, n) : -shr(-d, n));

/** Lean `decay`. anchor and now are BigInt slots. */
export function decay(hl, sig, now) {
  if (now <= sig.anchor) return sig;
  const n = hl === 0 ? 0n : (now - sig.anchor) / BigInt(hl);
  if (n === 0n) return sig;
  const k = n > 64n ? 64 : Number(n);
  return { vol: shr(sig.vol, k), drift: shrI(sig.drift, k), anchor: sig.anchor + n * BigInt(hl) };
}

const clampI = (d) => Math.max(-SIG_CAP, Math.min(SIG_CAP, d));

/**
 * Lean `swapCore`. pool = { ra, rb, supply: BigInt, sig: { vol, drift: number, anchor: BigInt } }.
 * Returns { pool, out, feeAmt, fee } or null.
 */
export function swap(g, pool, dir, amtIn, minOut, now) {
  const s = decay(g.halfLife, pool.sig, now);
  const f = feeOf(g, s.vol, s.drift, dir);
  const x = dir === 'a2b' ? pool.ra : pool.rb;
  const y = dir === 'a2b' ? pool.rb : pool.ra;
  if (amtIn === 0n || x === 0n || y === 0n || U64_LIM <= x + amtIn) return null;
  const feeAmt = (amtIn * BigInt(f) + (FEE_DEN - 1n)) / FEE_DEN;
  const e = amtIn > feeAmt ? amtIn - feeAmt : 0n;
  const out = (e * y) / (x + e);
  if (out === 0n || out < minOut) return null;
  let impact = (amtIn * 20000n) / x;
  if (impact > IMPACT_CAP) impact = IMPACT_CAP;
  const imp = Number(impact);
  const sig = { vol: Math.min(s.vol + imp, SIG_CAP), drift: clampI(s.drift + (dir === 'b2a' ? imp : -imp)), anchor: s.anchor };
  const p = dir === 'a2b'
    ? { ...pool, ra: x + amtIn, rb: y - out, sig }
    : { ...pool, ra: y - out, rb: x + amtIn, sig };
  return { pool: p, out, feeAmt, fee: f };
}

/** Lean `ysMono` on the volatility curve. */
export const volMonotone = (g) => g.vol.every((p, i) => i === 0 || g.vol[i - 1].y <= p.y);

const ceilDiv = (a, b) => (a + b - 1n) / b;

/**
 * Lean `addLiq` (core/src/pool.rs add_liquidity), exactly: shares = min(maxA·S/ra, maxB·S/rb), and each side
 * paid rounded up. pool = { ra, rb, supply } as BigInt. Returns { aIn, bIn, shares, pool } or null (the
 * program would refuse). The first deposit locks MIN_LIQ shares.
 */
export function addLiquidity(pool, maxA, maxB, minShares = 0n) {
  const { ra, rb, supply } = pool;
  if (supply === 0n) {
    if (maxA === 0n || maxB === 0n) return null;
    let s = BigInt(Math.floor(Math.sqrt(Number(maxA * maxB))));
    while (s * s > maxA * maxB) s--;
    while ((s + 1n) * (s + 1n) <= maxA * maxB) s++;
    if (s <= MIN_LIQ || s - MIN_LIQ < minShares) return null;
    return { aIn: maxA, bIn: maxB, shares: s - MIN_LIQ, pool: { ...pool, ra: maxA, rb: maxB, supply: s } };
  }
  if (ra === 0n || rb === 0n) return null;
  const a = (maxA * supply) / ra, b = (maxB * supply) / rb;
  const shares = a < b ? a : b;
  if (shares === 0n || shares < minShares) return null;
  const aIn = ceilDiv(shares * ra, supply), bIn = ceilDiv(shares * rb, supply);
  if (U64_LIM <= ra + aIn || U64_LIM <= rb + bIn || U64_LIM <= supply + shares) return null;
  return { aIn, bIn, shares, pool: { ...pool, ra: ra + aIn, rb: rb + bIn, supply: supply + shares } };
}

/**
 * Lean `removeLiq` (core/src/pool.rs remove_liquidity), exactly: each side is shares·reserve/supply rounded
 * down. Returns { aOut, bOut, pool } or null (the program would refuse: no shares, MIN_LIQ would not stay
 * in the pool, below the minimums, or nothing out).
 */
export function removeLiquidity(pool, shares, minA = 0n, minB = 0n) {
  const { ra, rb, supply } = pool;
  if (shares === 0n || supply < shares + MIN_LIQ) return null;
  const aOut = (shares * ra) / supply, bOut = (shares * rb) / supply;
  if (aOut < minA || bOut < minB || (aOut === 0n && bOut === 0n)) return null;
  return { aOut, bOut, pool: { ...pool, ra: ra - aOut, rb: rb - bOut, supply: supply - shares } };
}

/** A part of a holding for the withdraw chips: pct of shares (100 = all), rounded down. */
export const sharesPart = (shares, pct) => (pct >= 100 ? shares : (shares * BigInt(Math.round(pct * 100))) / 10000n);
