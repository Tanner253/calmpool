// Side-by-side numbers for launch/RULE.md, and held-out checks (another noise seed, TRUMP/USDC, the loop's own
// calm-sim score). Usage: node tools/rule-search/valid.mjs <calmRoot> <slotsPerMin> <hex> [hex...] (the devnet rule is always included)
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { load, events, replay, stats } from './shallow.mjs';
const [calm, spmArg, ...hexes] = process.argv.slice(2);
const spm = +spmArg;
const { M, sets, extra } = await load(calm);
const { V1_HEX } = await import(pathToFileURL(join(calm, 'client/v1.mjs')).href);
const rules = { rehearsal: V1_HEX, ...Object.fromEntries(hexes.map((h, i) => [`new${i + 1}`, h])) };
const pc = (ppm) => +(ppm / 1e4).toFixed(3);
const pooled = (g, S, ids, busy, salt) => {
  const all = []; let lp = 0;
  for (const id of ids) { const pi = sets.findIndex((d) => d.id === id); const d = pi >= 0 ? sets[pi] : extra[id];
    const scale = id === 'trump' ? 60 : 1; // USDC pool of the same depth as S SOL
    const r = replay(M, g, d, events(d, pi >= 0 ? pi : 9, S * scale, { spm, busy, ...(salt ? { salt } : {}) }), S * scale, spm); all.push(...r.fills); lp += r.lpBpsDay / ids.length; }
  const st = stats(all);
  return { dumpSellMedian: pc(st.dumpSellMedian), dumpN: st.dumpN, n: st.n, median: pc(st.median), p90: pc(st.p90), over1Pct: +(100 * st.over1).toFixed(2), calmMedian: pc(st.calmMedian), lpBpsDay: +lp.toFixed(0) };
};
function scripted(g, S, side, minutes = 1) {
  const R0 = BigInt(Math.round(S * 1e9));
  let pool = { ra: R0, rb: R0, supply: R0, sig: { vol: 0, drift: 0, anchor: 0n } };
  const fees = [], step = Math.round((spm * minutes) / 24), base = 10n * BigInt(spm);
  for (let i = 0; i < 24; i++) {
    const now = base + BigInt(i * step), price = Number(pool.rb) / Number(pool.ra), sol = 0.025 * S * 1e9;
    const r = M.swap(g, pool, side === 'sell' ? 'a2b' : 'b2a', BigInt(Math.floor(side === 'sell' ? sol / price : sol)), 0n, now);
    pool = r.pool; fees.push(r.fee);
  }
  const after = base + BigInt(24 * step + Math.round(spm / 6)), s = M.decay(g.halfLife, pool.sig, after);
  let back = null;
  for (let k = 1; k <= 600; k++) { const q = M.decay(g.halfLife, pool.sig, after + BigInt(k * spm)); if (Math.max(M.feeOf(g, q.vol, q.drift, 'a2b'), M.feeOf(g, q.vol, q.drift, 'b2a')) <= g.feeMin + 200) { back = k; break; } }
  return { firstSell: pc(fees[0]), sell6: pc(fees[5]), tailMean: pc(fees.slice(12).reduce((a, b) => a + b, 0) / 12), counterAfter: pc(M.feeOf(g, s.vol, s.drift, side === 'sell' ? 'b2a' : 'a2b')), calmAgainMin: back };
}
const out = {};
for (const [name, hex] of Object.entries(rules)) {
  const g = M.decode(M.fromHex(hex));
  const o = { genome: { floorPct: g.feeMin / 1e4, capPct: g.feeMax / 1e4, halfLifeSlots: g.halfLife, halfLifeSec: +(g.halfLife * 60 / spm).toFixed(0), rebate: g.rebate, vol: g.vol, drift: g.drift } };
  for (const S of [20, 50, 100]) {
    o[S] = {
      memecoins: pooled(g, S, ['claudia', 'bonk', 'young'], 1),
      claudia: pooled(g, S, ['claudia'], 1),
      claudiaBusy3: pooled(g, S, ['claudia'], 3),
      young: pooled(g, S, ['young'], 1),
      heldOutNoise: pooled(g, S, ['claudia', 'bonk', 'young'], 1, 0x5EED0001n),
      heldOutTrump: pooled(g, S, ['trump'], 1),
      panicDump: scripted(g, S, 'sell'), slowDump5m: scripted(g, S, 'sell', 5), slowDump10m: scripted(g, S, 'sell', 10), chasePump: scripted(g, S, 'buy'),
    };
  }
  out[name] = o;
}
// the loop's own score (calm-sim on the loop's markets, bps/day over a fixed 0.3% pool... its own units)
const SIM = join(calm, 'target/x86_64-pc-windows-gnu/release/calm-sim.exe');
const r = spawnSync(SIM, ['score', join(calm, 'data/cache/market.txt'), 'all', '--slots-per-min', String(spm)], { input: Object.values(rules).join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 28 });
if (r.status === 0) { const ls = r.stdout.trim().split('\n').map((l) => JSON.parse(l)); for (const [i, name] of Object.keys(rules).entries()) out[name].loopScore = { score: +ls[i].score.toFixed(2), pools: ls[i].pools.map((p) => [p.id, +p.score.toFixed(2), Math.round(p.avgFee)]) }; }
else out.loopScoreError = r.stderr.slice(0, 300);
console.log(JSON.stringify(out, null, 1));
