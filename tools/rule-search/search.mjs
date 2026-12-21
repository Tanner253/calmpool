// Fresh launch-rule search on a shallow seed pool. Uses the loop's own search operators
// (engine/genome.mjs random/mutate/crossover/repair) and the program's fee math (client/math.mjs),
// scored by shallow.mjs on real memecoin days at measured mainnet slot speed.
// Usage: node tools/rule-search/search.mjs <calmRoot> <slotsPerMin> <seed> [rounds] [pop]  -> JSON on stdout, progress on stderr.
// WARM=<hex,...> adds rules to the first population. The reference it must match is the devnet rehearsal rule.
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { load, events, replay, stats } from './shallow.mjs';

const [calm, spmArg, seedArg, roundsArg, popArg] = process.argv.slice(2);
const spm = +spmArg, SEED = +seedArg, ROUNDS = +(roundsArg || 30), POP = +(popArg || 64), ELITE = 8;
const G = await import(pathToFileURL(join(calm, 'engine/genome.mjs')).href);
const { V1_HEX } = await import(pathToFileURL(join(calm, 'client/v1.mjs')).href);
const { M, sets } = await load(calm);
const FLOOR = 1100, CAP = 100000;
export const REF = M.decode(M.fromHex(V1_HEX)); // the rehearsal rule (devnet's version 1)

const SIZES = [[20, 0.25], [50, 0.5], [100, 0.25]];
const CASES = [['claudia', 1], ['claudia', 3], ['bonk', 1], ['young', 1]];
const EV = new Map();
for (const [S] of SIZES) for (const [id, busy] of CASES) {
  const pi = sets.findIndex((d) => d.id === id);
  EV.set(`${S}|${id}|${busy}`, { d: sets[pi], ws: events(sets[pi], pi, S, { spm, busy }) });
}

/** A scripted panic on a calm pool of S SOL a side: 24 sells of 2.5% of the SOL depth each over 60 s,
 *  then one dip buy. And the mirror: a 24-buy chase. Fee paid, percent. */
function scripted(g, S, side, minutes = 1, n = 24, frac = 0.025) {
  const R0 = BigInt(Math.round(S * 1e9));
  let pool = { ra: R0, rb: R0, supply: R0, sig: { vol: 0, drift: 0, anchor: 0n } };
  const fees = [], step = Math.round((spm * minutes) / n), base = 10n * BigInt(spm); // start 10 minutes in, from rest
  for (let i = 0; i < n; i++) {
    const now = base + BigInt(i * step);
    const solAmt = frac * S * 1e9; // SOL worth
    const price = Number(pool.rb) / Number(pool.ra); // SOL per token
    const dir = side === 'sell' ? 'a2b' : 'b2a';
    const amt = side === 'sell' ? solAmt / price : solAmt;
    const r = M.swap(g, pool, dir, BigInt(Math.floor(amt)), 0n, now);
    pool = r.pool; fees.push(r.fee);
  }
  const after = base + BigInt(n * step + Math.round(spm / 6));
  const s = M.decay(g.halfLife, pool.sig, after);
  const counter = M.feeOf(g, s.vol, s.drift, side === 'sell' ? 'b2a' : 'a2b'); // dip buy after a dump / sell into a pump
  const same = M.feeOf(g, s.vol, s.drift, side === 'sell' ? 'a2b' : 'b2a');
  const tail = fees.slice(n >> 1);
  // how long until the fee is back near the floor (within 0.02%), minutes
  let back = null;
  for (let k = 1; k <= 240; k++) { const t = after + BigInt(k * spm); const q = M.decay(g.halfLife, pool.sig, t); if (Math.max(M.feeOf(g, q.vol, q.drift, 'a2b'), M.feeOf(g, q.vol, q.drift, 'b2a')) <= g.feeMin + 200) { back = k; break; } }
  return { first: fees[0] / 1e4, tailMean: tail.reduce((a, b) => a + b, 0) / tail.length / 1e4, peak: Math.max(...fees) / 1e4, counter: counter / 1e4, sameSideAfter: same / 1e4, calmAgainMin: back };
}

export function evaluate(g, detail = false) {
  const per = [];
  let cost = 0, lp = 0, lpW = 0; const dumpFees = [];
  for (const [S, w] of SIZES) {
    let c = 0;
    for (const [id, busy] of CASES) {
      const { d, ws } = EV.get(`${S}|${id}|${busy}`);
      const r = replay(M, g, d, ws, S, spm), st = stats(r.fills);
      const cw = id === 'young' ? 1.5 : 1;
      c += cw * (2 * st.median / 1e4 + 0.25 * st.p90 / 1e4 + 3 * st.over1);
      if (id !== 'young') { lp += w * r.lpBpsDay; lpW += w; }
      if (S === 50 && busy === 1) for (const f of r.fills) if (f.sell && f.r10 <= -0.05) dumpFees.push(f.fee);
      if (detail) per.push({ S, id, busy, ...st, lpBpsDay: r.lpBpsDay });
    }
    cost += w * c / 4.5;
  }
  const dumps = SIZES.map(([S]) => scripted(g, S, 'sell'));
  const pumps = SIZES.map(([S]) => scripted(g, S, 'buy'));
  const p5 = scripted(g, 50, 'sell', 5), p10 = scripted(g, 50, 'sell', 10), pmod = scripted(g, 50, 'sell', 3, 12, 0.015);
  dumpFees.sort((a, b) => a - b);
  const realDump = dumpFees.length ? dumpFees[dumpFees.length >> 1] / 1e4 : 0;
  return { cost, lp: lp / lpW, dumpTail: dumps[1].tailMean, dumpTailMin: Math.min(...dumps.map((x) => x.tailMean)), p5: p5.tailMean, p10: p10.tailMean, pmod: pmod.tailMean, dip5: p5.counter, realDump, dumps, pumps, per };
}

// Targets from the rehearsal rule: panic sellers pay at least what they pay under the rehearsal rule (90% of it), and LPs
// earn at least what they earn under the rehearsal rule (minus 5 bps/day) on the shallow pool.
const ref = evaluate(REF);
// Panic must still pay: the 1-minute dump near the rehearsal rule's, the 5-minute, 10-minute and moderate 3-minute
// panics at 85% of the rehearsal rule's, and sellers in the real dump minutes at 80% of what they pay under the rehearsal rule.
// A small credit for a cheap dip buy after the 5-minute dump.
const fit = (e) => e.cost
  + 3 * Math.max(0, 0.9 * ref.dumpTailMin - e.dumpTailMin)
  + 0.3 * (Math.max(0, 0.85 * ref.p5 - e.p5) + Math.max(0, 0.85 * ref.p10 - e.p10) + Math.max(0, 0.85 * ref.pmod - e.pmod))
  + 2 * Math.max(0, 0.8 * ref.realDump - e.realDump)
  + 0.01 * e.dip5
  + 0.02 * Math.max(0, ref.lp - 5 - e.lp);

// distance from the rehearsal rule in log space over its shape (half-life, curve knots)
const ln = (v) => Math.log(Math.max(1, v));
export function dist(g) {
  const a = [ln(g.halfLife), ...g.vol.flatMap((p) => [ln(p.x), ln(p.y)]), ...g.drift.flatMap((p) => [ln(p.x), ln(p.y + 20)]), g.rebate / 25];
  const b = [ln(REF.halfLife), ...REF.vol.flatMap((p) => [ln(p.x), ln(p.y)]), ...REF.drift.flatMap((p) => [ln(p.x), ln(p.y + 20)]), REF.rebate / 25];
  return Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0) / a.length);
}
const MIN_DIST = 0.35;

// the quiet chart costs the floor: the volatility curve's first point at or under it
const pin = (g) => { const h = G.repair({ ...g, feeMin: FLOOR, feeMax: CAP }); h.feeMin = FLOOR; h.feeMax = CAP; h.vol[0].y = Math.min(h.vol[0].y, FLOOR); return G.ofHex(G.hexOf(G.repair(h))); };
const r = G.rng(SEED);
const seen = new Map();
const score = (g) => {
  const h = G.hexOf(g);
  if (seen.has(h)) return seen.get(h);
  const e = evaluate(g), dd = dist(g);
  const s = { g, h, e, d: dd, f: fit(e) + (dd < MIN_DIST ? 1 : 0) };
  seen.set(h, s); return s;
};

let pop = [];
for (let i = 0; i < POP * 2; i++) pop.push(score(pin(G.random(r))));
for (const fee of [1100]) pop.push(score(pin(G.flat(fee))));
for (const h of (process.env.WARM || '').split(',').filter(Boolean)) pop.push(score(pin(G.ofHex(h))));
pop.sort((a, b) => a.f - b.f); pop = pop.slice(0, POP);
for (let round = 0; round < ROUNDS; round++) {
  const next = pop.slice(0, ELITE);
  const tour = () => { const a = pop[r.int(0, pop.length - 1)], b = pop[r.int(0, pop.length - 1)]; return a.f < b.f ? a : b; };
  while (next.length < POP) {
    const u = r.u();
    let child;
    if (u < 0.35) child = G.crossover(tour().g, tour().g, r);
    else if (u < 0.92) child = G.mutate(tour().g, r, round < ROUNDS / 2 ? 1 : 0.5);
    else child = G.random(r);
    next.push(score(pin(child)));
  }
  pop = [...new Map(next.map((s) => [s.h, s])).values()].sort((a, b) => a.f - b.f);
  const b = pop[0];
  process.stderr.write(`round ${round} best fit ${b.f.toFixed(4)} cost ${b.e.cost.toFixed(4)} lp ${b.e.lp.toFixed(1)} dumpTail ${b.e.dumpTailMin.toFixed(2)} p5 ${b.e.p5.toFixed(2)} p10 ${b.e.p10.toFixed(2)} pmod ${b.e.pmod.toFixed(2)} real ${b.e.realDump.toFixed(2)} dip ${b.e.dip5.toFixed(2)} dist ${b.d.toFixed(2)} (seen ${seen.size})\n`);
}
const top = pop.slice(0, 5).map((s) => ({ hex: s.h, fit: s.f, cost: s.e.cost, lp: s.e.lp, dumpTailMin: s.e.dumpTailMin, p5: s.e.p5, p10: s.e.p10, pmod: s.e.pmod, realDump: s.e.realDump, dip5: s.e.dip5, dist: s.d, genome: s.g }));
console.log(JSON.stringify({ seed: SEED, spm, rounds: ROUNDS, pop: POP, evaluated: seen.size, ref: { fit: fit(ref), cost: ref.cost, lp: ref.lp, dumpTailMin: ref.dumpTailMin, p5: ref.p5, p10: ref.p10, pmod: ref.pmod, realDump: ref.realDump, dip5: ref.dip5 }, top }, null, 1));
