// Differential check of the browser's JavaScript interpreter (client/math.mjs, served as
// site/assets/math.js) against the Lean model's executable. The website quotes swaps and decodes
// the on-chain genome with this copy, so it gets its own check.
//   node loop/jscheck.mjs [cases] [seed]   → site/data/jscheck.json
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { decode, feeOf, decay, swap, fromHex, toHex } from '../client/math.mjs';
import { rng, random, mutate, hexOf } from '../engine/genome.mjs';
import { ROOT, siteData } from './lib/paths.mjs';

const N = Number(process.argv[2] || 200_000);
const SEED = Number(process.argv[3] || 20261218);
const r0 = rng(SEED);
// r.int(n): uniform integer in [0, n)
const r = { ...r0, int: (n) => Math.floor(r0.u() * n) };
const lean = join(ROOT, 'proofs', '.lake', 'build', 'bin', process.platform === 'win32' ? 'calmref.exe' : 'calmref');

// Genomes: valid ones from the evolution operators, plus corrupted bytes so decode's rejections
// are compared too.
const pool = [];
for (let i = 0; i < 400; i++) {
  let g = random(r0);
  if (i % 3 === 0) g = mutate(g, r0, 3);
  pool.push(hexOf(g));
}
function genomeHex() {
  const h = pool[r.int(pool.length)];
  if (r.u() < 0.12) {
    const b = fromHex(h);
    const k = r.int(80);
    b[k] = r.int(256);
    return toHex(b);
  }
  return h;
}
const big = (bits) => {
  let v = 0n;
  for (let i = 0; i < bits; i += 30) v = (v << 30n) | BigInt(r.int(1 << 30));
  return v & ((1n << BigInt(bits)) - 1n);
};
const amount = () => {
  const p = r.u();
  if (p < 0.05) return 0n;
  if (p < 0.6) return big(8 + r.int(40));
  return big(1 + r.int(64));
};
const sigVol = () => (r.u() < 0.3 ? 0 : r.int(1_000_001));
const sigDrift = () => (r.u() < 0.3 ? 0 : r.int(2_000_001) - 1_000_000);

const kinds = { D: 0, F: 0, Y: 0, S: 0 };
const cases = [];
for (let i = 0; i < N; i++) {
  const p = r.u();
  if (p < 0.1) {
    const h = genomeHex();
    kinds.D++;
    const g = decode(fromHex(h));
    const js = g ? `some ${g.rebate} ${g.feeMin} ${g.feeMax} ${g.halfLife} ${g.vol.map((q) => `${q.x} ${q.y}`).join(' ')} ${g.drift.map((q) => `${q.x} ${q.y}`).join(' ')}` : 'none';
    cases.push([`D ${h}`, js]);
  } else if (p < 0.4) {
    const h = genomeHex();
    const v = r.u() < 0.5 ? r.int(30_000) : r.int(1_000_001);
    const d = r.u() < 0.2 ? 0 : (r.u() < 0.5 ? r.int(60_001) - 30_000 : r.int(2_000_001) - 1_000_000);
    const dir = r.int(2);
    kinds.F++;
    const g = decode(fromHex(h));
    cases.push([`F ${h} ${v} ${d} ${dir}`, g ? String(feeOf(g, v, d, dir ? 'b2a' : 'a2b')) : 'none']);
  } else if (p < 0.55) {
    const hl = r.u() < 0.1 ? 0 : 10 + r.int(216_000 - 9);
    const sig = { vol: sigVol(), drift: sigDrift(), anchor: big(1 + r.int(40)) };
    const now = r.u() < 0.2 ? sig.anchor - BigInt(r.int(5)) : sig.anchor + big(1 + r.int(30));
    const nowC = now < 0n ? 0n : now;
    kinds.Y++;
    const s = decay(hl, sig, nowC);
    cases.push([`Y ${hl} ${sig.vol} ${sig.drift} ${sig.anchor} ${nowC}`, `${s.vol} ${s.drift} ${s.anchor}`]);
  } else {
    const h = genomeHex();
    const ra = r.u() < 0.05 ? 0n : big(10 + r.int(54)), rb = r.u() < 0.05 ? 0n : big(10 + r.int(54));
    const supply = big(10 + r.int(50));
    const sig = { vol: sigVol(), drift: sigDrift(), anchor: big(1 + r.int(36)) };
    const now = sig.anchor + big(1 + r.int(24));
    const dir = r.int(2);
    const amt = amount();
    const minOut = r.u() < 0.8 ? 0n : big(1 + r.int(40));
    kinds.S++;
    const g = decode(fromHex(h));
    let js = 'none';
    if (g) {
      const res = swap(g, { ra, rb, supply, sig }, dir ? 'b2a' : 'a2b', amt, minOut, now);
      if (res) js = `${res.pool.ra} ${res.pool.rb} ${res.pool.supply} ${res.pool.sig.vol} ${res.pool.sig.drift} ${res.pool.sig.anchor} ${res.out} ${res.feeAmt} ${res.fee}`;
    }
    cases.push([`S ${h} ${ra} ${rb} ${supply} ${sig.vol} ${sig.drift} ${sig.anchor} ${dir} ${amt} ${minOut} ${now}`, js]);
  }
}

const t0 = Date.now();
const child = spawn(lean, [], { stdio: ['pipe', 'pipe', 'inherit'] });
const rl = createInterface({ input: child.stdout });
let i = 0, mismatches = 0, succeeded = 0;
const examples = [];
const done = new Promise((resolve) => {
  rl.on('line', (line) => {
    const [cmd, js] = cases[i++];
    if (line.trim() !== js) {
      mismatches++;
      if (examples.length < 5) examples.push({ cmd, lean: line.trim(), js });
    } else if (js !== 'none') succeeded++;
    if (i === cases.length) resolve();
  });
});
(async () => {
  for (let k = 0; k < cases.length; k += 5000) {
    const chunk = cases.slice(k, k + 5000).map((c) => c[0]).join('\n') + '\n';
    if (!child.stdin.write(chunk)) await new Promise((ok) => child.stdin.once('drain', ok));
  }
  child.stdin.write('!\n');
  child.stdin.end();
})();
await done;
const seconds = (Date.now() - t0) / 1000;
const out = { total: cases.length, mismatches, succeeded, seconds, seed: SEED, kinds, examples, checkedAt: new Date().toISOString() };
writeFileSync(join(siteData(), 'jscheck.json'), JSON.stringify(out, null, 1));
console.log(`JS mirror vs Lean: ${cases.length} cases (${JSON.stringify(kinds)}), ${mismatches} mismatches, ${seconds.toFixed(1)} s`);
for (const e of examples) console.log(' ', JSON.stringify(e));
process.exit(mismatches ? 1 : 0);
