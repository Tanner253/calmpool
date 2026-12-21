// Selection on an inner validation slice (engine/select.mjs): the split, the subset scores, the pick,
// and, where calm-sim is built, that the window tags reproduce the simulator's own training score.
import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { trainingWindows, subsetScore, pickOnValidation } from '../engine/select.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log(`  FAIL ${m}`); } };

// a synthetic market: pool a with 12 windows (9 training: 7 search, 2 validation), pool b with 3
// (2 training: 1 search, 1 validation), pool c with 1 window (no training windows at all)
const minutes = (n, seed) => {
  const out = [];
  let p = 1, s = seed;
  for (let i = 0; i < n * 360; i++) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const amp = Math.floor(i / 360) % 2 ? 0.02 : 0.001; // alternate calm and volatile windows
    const c = p * (1 + (s / 2147483648 - 0.5) * amp);
    out.push(`m ${p} ${Math.max(p, c)} ${Math.min(p, c)} ${c} 0.01`);
    p = c;
  }
  return out;
};
const text = ['pool a 3000', 'sizes 0.001', ...minutes(12, 7), 'pool b 3000', 'sizes 0.001', ...minutes(3, 9), 'pool c 3000', 'sizes 0.001', ...minutes(1, 3)].join('\n');
const tags = trainingWindows(text);
const [a, b, c] = tags;
ok(a.wins.length === 9, 'pool a: the held-out quarter (3 of 12) is not in the training windows');
ok(a.wins.filter((w) => w.part === 'val').length === 2 && a.wins.slice(-2).every((w) => w.part === 'val'), 'pool a: the latest quarter of training (2) is validation');
ok(b.wins.length === 2 && b.wins[0].part === 'search' && b.wins[1].part === 'val', 'pool b: one search window, then one validation window');
ok(c.wins.length === 0, 'pool c: a single window is all held out');
ok(a.wins.filter((w) => w.volatile).length === 5, 'calm/volatile tags split at the median of the training windows');

// subset scores: per pool 0.5·calm + 0.5·volatile, averaged over pools
const line = { genome: 'x', pools: [
  { id: 'a', windows: a.wins.map((w, i) => (w.part === 'val' ? 100 : w.volatile ? 10 : 20) + i * 0) },
  { id: 'b', windows: [4, 8] },
] };
const search = subsetScore(line, tags, 'search'), val = subsetScore(line, tags, 'val');
ok(Math.abs(search.pools[0].score - 15) < 1e-9, 'search score on pool a balances calm (20) and volatile (10)');
ok(Math.abs(val.pools[0].score - 100) < 1e-9 && Math.abs(val.pools[1].score - 8) < 1e-9, 'validation reads only the validation windows');
ok(Math.abs(search.score - (15 + 4) / 2) < 1e-9, 'pools are averaged');
let threw = false;
try { subsetScore({ pools: [{ id: 'a', windows: [1, 2] }] }, tags, 'search'); } catch { threw = true; }
ok(threw, 'a window count that does not match the market file is an error');

// walk-forward blocks: five equal time blocks over the training windows; a function picks a subset
ok(a.wins.map((w) => w.block).join('') === '001122334', `pool a's 9 windows fall in 5 time blocks (${a.wins.map((w) => w.block).join('')})`);
const whole = trainingWindows(text, { allTraining: true });
ok(whole[0].wins.length === 12 && whole[2].wins.length === 1, 'allTraining: every window of a training file counts');
ok(Math.abs(subsetScore(line, tags, (w) => w.block === 4).pools[0].score - 100) < 1e-9, 'a function of the tag picks the windows');

// the pick: top k on search (parent excluded), then best on validation
const L = [
  { genome: 'p', fit: 99, val: 99 }, { genome: 'g1', fit: 50, val: 10 }, { genome: 'g2', fit: 49, val: 30 },
  { genome: 'g3', fit: 48, val: 30 }, { genome: 'g4', fit: 10, val: 90 },
];
const r = pickOnValidation(L, 'p', 3);
ok(r.finalists.map((x) => x.genome).join() === 'g1,g2,g3', 'finalists: the 3 best on search, parent excluded');
ok(r.winner.genome === 'g2', 'winner: best validation among finalists, ties to the better search score');
ok(pickOnValidation([], 'p').winner === null, 'no finalists, no winner');

// against the simulator itself, when it is built
const SIM = join(process.cwd(), 'target', 'x86_64-pc-windows-gnu', 'release', 'calm-sim.exe');
if (existsSync(SIM)) {
  const { sim } = await import('../engine/evolve.mjs');
  const G = await import('../engine/genome.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'eidos-select-'));
  const f = join(dir, 'market.txt');
  writeFileSync(f, text);
  const rr = G.rng(11), hexes = [G.hexOf(G.flat(2500)), ...Array.from({ length: 8 }, () => G.hexOf(G.random(rr)))];
  let worst = 0;
  for (const l of sim('score', f, 'train', hexes, 150)) if (!l.error) worst = Math.max(worst, Math.abs(subsetScore(l, tags, 'all').score - l.score));
  ok(worst < 1e-3, `the tags reproduce calm-sim's training score (max difference ${worst.toExponential(1)})`);
  rmSync(dir, { recursive: true, force: true });
} else console.log('  (calm-sim not built: the check against the simulator is skipped)');

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
