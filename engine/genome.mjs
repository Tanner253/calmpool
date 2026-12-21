// Genome search operators: random genomes, mutation, crossover, repair into the protocol envelope,
// and plain-language descriptions. Every genome that leaves this file decodes under Lean `decode`
// and has a non-decreasing volatility curve (the certificate's monotonicity theorem).
import { encode, decode, toHex, fromHex, valid, volMonotone, MIN_FEE, MAX_FEE, SIG_CAP, HL_MIN, HL_MAX } from '../client/math.mjs';

export const SLOT_MS = 400;

/** Deterministic PRNG so a generation can be replayed from its seed. */
export function rng(seed) {
  let s = BigInt.asUintN(64, BigInt(seed));
  const next = () => {
    s = BigInt.asUintN(64, s + 0x9e3779b97f4a7c15n);
    let z = s;
    z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
    z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94d049bb133111ebn);
    return Number((z ^ (z >> 31n)) >> 11n) / 2 ** 53;
  };
  const r = {
    u: next,
    int: (a, b) => a + Math.floor(next() * (b - a + 1)),
    logu: (a, b) => Math.exp(Math.log(a) + next() * (Math.log(b) - Math.log(a))),
    normal: () => Math.sqrt(-2 * Math.log(next() || 1e-12)) * Math.cos(2 * Math.PI * next()),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
  };
  return r;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(v)));

/** Force a genome into the envelope: integer fields, ordered breakpoints, monotone volatility curve. */
export function repair(g) {
  const out = {
    rebate: clamp(g.rebate, 0, 100),
    feeMin: clamp(g.feeMin, MIN_FEE, MAX_FEE),
    feeMax: clamp(g.feeMax, MIN_FEE, MAX_FEE),
    halfLife: clamp(g.halfLife, HL_MIN, HL_MAX),
    vol: fixCurve(g.vol, true),
    drift: fixCurve(g.drift, false),
  };
  if (out.feeMax < out.feeMin) [out.feeMin, out.feeMax] = [out.feeMax, out.feeMin];
  return out;
}

function fixCurve(c, monotone) {
  const pts = c.map((p) => ({ x: clamp(p.x, 0, SIG_CAP), y: clamp(p.y, 0, MAX_FEE) })).sort((a, b) => a.x - b.x);
  for (let i = 1; i < 4; i++) if (pts[i].x <= pts[i - 1].x) pts[i].x = pts[i - 1].x + 1;
  for (let i = 3; i >= 0; i--) if (pts[i].x > SIG_CAP - (3 - i)) pts[i].x = SIG_CAP - (3 - i);
  for (let i = 1; i < 4; i++) if (pts[i].x <= pts[i - 1].x) pts[i].x = pts[i - 1].x + 1;
  if (monotone) for (let i = 1; i < 4; i++) pts[i].y = Math.max(pts[i].y, pts[i - 1].y);
  return pts;
}

export function check(g) {
  const b = encode(g);
  const d = decode(b);
  if (!d || !volMonotone(d)) throw new Error('genome left the envelope: ' + JSON.stringify(g));
  return toHex(b);
}

export const hexOf = (g) => check(repair(g));
export const ofHex = (h) => decode(fromHex(h));

export function flat(fee) {
  return repair({
    rebate: 0, feeMin: fee, feeMax: fee, halfLife: 150,
    vol: [0, 1, 2, 3].map((x) => ({ x, y: fee })),
    drift: [0, 1, 2, 3].map((x) => ({ x, y: 0 })),
  });
}

export function random(r) {
  const base = r.logu(100, 4000);
  const ys = [base, base * r.logu(1, 4), base * r.logu(1.5, 10), base * r.logu(2, 30)].sort((a, b) => a - b);
  const xs = [r.logu(1, 60), r.logu(60, 600), r.logu(600, 4000), r.logu(4000, 40000)];
  const dmax = r.logu(10, 20000);
  return repair({
    rebate: r.int(0, 100),
    feeMin: Math.min(base, r.logu(100, base)),
    feeMax: Math.max(ys[3], r.logu(ys[3], MAX_FEE)),
    halfLife: r.logu(20, 20000),
    vol: xs.map((x, i) => ({ x, y: ys[i] })),
    drift: [r.logu(1, 50), r.logu(50, 500), r.logu(500, 5000), r.logu(5000, 50000)].map((x, i) => ({ x, y: (dmax * i) / 3 })),
  });
}

/** Gaussian steps in log space; strength scales the step. */
export function mutate(g, r, strength = 1) {
  const m = structuredClone(g);
  const ln = (v, s) => Math.max(1, v) * Math.exp(r.normal() * s * strength);
  const which = r.int(0, 5);
  if (which === 0 || r.u() < 0.3) m.rebate += Math.round(r.normal() * 15 * strength);
  if (which === 1 || r.u() < 0.3) m.feeMin = ln(m.feeMin, 0.3);
  if (which === 1 || r.u() < 0.3) m.feeMax = ln(m.feeMax, 0.3);
  if (which === 2 || r.u() < 0.3) m.halfLife = ln(m.halfLife, 0.5);
  if (which === 3 || r.u() < 0.5) for (const p of m.vol) { if (r.u() < 0.5) p.y = ln(p.y, 0.3); if (r.u() < 0.4) p.x = ln(p.x, 0.4); }
  if (which === 4 || r.u() < 0.4) for (const p of m.drift) { if (r.u() < 0.5) p.y = ln(p.y + 20, 0.4); if (r.u() < 0.4) p.x = ln(p.x, 0.4); }
  if (which === 5) m.feeMax = Math.max(m.feeMax, ...m.vol.map((p) => p.y));
  return repair(m);
}

export function crossover(a, b, r) {
  const pick = (x, y) => (r.u() < 0.5 ? x : y);
  return repair({
    rebate: pick(a.rebate, b.rebate),
    feeMin: pick(a.feeMin, b.feeMin),
    feeMax: pick(a.feeMax, b.feeMax),
    halfLife: pick(a.halfLife, b.halfLife),
    vol: structuredClone(pick(a.vol, b.vol)),
    drift: structuredClone(pick(a.drift, b.drift)),
  });
}

const pct = (ppm) => `${(ppm / 10000).toFixed(ppm < 1000 ? 3 : 2)}%`;
const secs = (slots, slotMs = SLOT_MS) => {
  const s = (slots * slotMs) / 1000;
  return s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;
};

/** A one-paragraph reading of a genome, for the site and the LLM. slotMs: the network's slot time
 *  (the half-life is in slots; mainnet's slots run faster than the 0.4 s target). */
export function describe(g, { slotMs = SLOT_MS } = {}) {
  const v = g.vol;
  const flatFee = g.feeMin === g.feeMax;
  if (flatFee) return `Flat ${pct(g.feeMin)} fee on every trade.`;
  const dmax = Math.max(...g.drift.map((p) => p.y));
  const parts = [
    `Fee ${pct(Math.max(g.feeMin, Math.min(g.feeMax, v[0].y)))} when the market is quiet, rising to ${pct(Math.min(g.feeMax, v[3].y))} once recent price impact reaches ${v[3].x.toLocaleString('en-US')} bps.`,
    dmax > 0
      ? `Trades that push the price further the way it has been moving pay up to ${pct(dmax)} more${g.rebate ? `; trades against the move get ${g.rebate}% of that back` : ''}.`
      : 'No surcharge for direction.',
    `Signals halve every ${secs(g.halfLife, slotMs)}. Bounds ${pct(g.feeMin)} to ${pct(g.feeMax)}.`,
  ];
  return parts.join(' ');
}

/** Compact JSON form for prompts and the site. */
export const brief = (g) => ({
  rebate: g.rebate, feeMin: g.feeMin, feeMax: g.feeMax, halfLife: g.halfLife,
  vol: g.vol.map((p) => [p.x, p.y]), drift: g.drift.map((p) => [p.x, p.y]),
});

export const fromBrief = (j) => repair({
  rebate: j.rebate, feeMin: j.feeMin, feeMax: j.feeMax, halfLife: j.halfLife,
  vol: j.vol.map(([x, y]) => ({ x, y })), drift: j.drift.map(([x, y]) => ({ x, y })),
});

export { valid };
