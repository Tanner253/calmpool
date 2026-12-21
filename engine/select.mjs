// Robust selection: an inner validation slice inside the training windows.
//
// calm-sim cuts each pool's minutes into 6-hour windows and holds the most recent quarter out as the
// test split (engine/sim/src/lib.rs build_windows). Selection never reads those. Here the training
// windows are split once more, in time: the most recent quarter of them (at least one, leaving at
// least one) is the validation slice, the rest are the search windows. The genetic search ranks on
// the search windows only; the finalists are then ranked on validation, data the search never
// scored. The held-out gate in loop/run.mjs is unchanged.
//
// The simulator already scores every training window (`calm-sim score <market> train` lists each
// pool's window results in time order), so search and validation scores are recomputed here from
// those results, with the simulator's own calm/volatile tags: no second simulator run, and the
// simulator, its wasm build and the gate stay exactly as they were.
import { readFileSync } from 'node:fs';

const WIN = 360; // minutes per window, as in lib.rs

/**
 * Per pool, its training windows in time order: { id, wins: [{ volatile, part: 'search'|'val', block }] }.
 * allTraining: every window of the file is training (a training file built from the archive and scored
 * with the simulator's `all` split); otherwise the latest quarter is the held-out test split, left out.
 * block: the window's place among `blocks` equal time blocks (walk-forward folds).
 */
export function trainingWindows(text, { allTraining = false, blocks = 5 } = {}) {
  const pools = [];
  for (const line of text.split('\n')) {
    const f = line.trim().split(/\s+/);
    if (f[0] === 'pool') pools.push({ id: f[1], m: [] });
    else if (f[0] === 'm' && pools.length) {
      const v = f.slice(1, 6).map(Number);
      if (v.slice(0, 4).every((p) => Number.isFinite(p) && p > 0)) pools.at(-1).m.push(v);
    }
  }
  return pools.map(({ id, m }) => {
    const n = Math.floor(m.length / WIN), held = allTraining ? 0 : Math.max(1, Math.floor(n / 4)), nt = Math.max(0, n - held);
    const rv = [];
    for (let w = 0; w < nt; w++) {
      const s = w * WIN;
      let prev = m[s][0], sum = 0;
      for (let k = s; k < s + WIN; k++) { const x = Math.log(m[k][3] / prev); sum += x * x; prev = m[k][3]; }
      rv.push(Math.sqrt(sum));
    }
    const median = [...rv].sort((a, b) => a - b)[rv.length >> 1] ?? 0;
    const val = nt >= 2 ? Math.min(nt - 1, Math.max(1, Math.floor(nt / 4))) : 0;
    return { id, wins: rv.map((r, w) => ({ volatile: r >= median, part: w >= nt - val ? 'val' : 'search', block: Math.floor((w * blocks) / Math.max(1, nt)) })) };
  });
}

export const loadTrainingWindows = (file, o) => trainingWindows(readFileSync(file, 'utf8'), o);

/**
 * A scored line (calm-sim score … train) over a subset of its training windows: per pool,
 * 0.5·mean(calm) + 0.5·mean(volatile) (just the one present when a regime has no window there),
 * averaged over the pools that have windows in the subset. part: 'search', 'val', 'all', or a
 * function of a window's tag.
 */
export function subsetScore(line, tags, part) {
  const per = [];
  for (const p of line.pools || []) {
    const t = tags.find((x) => x.id === p.id);
    if (!t || t.wins.length !== p.windows.length) throw new Error(`windows for ${p.id} don't match the market file`);
    const calm = [], vol = [];
    const inPart = typeof part === 'function' ? part : (w) => part === 'all' || w.part === part;
    p.windows.forEach((v, i) => { if (inPart(t.wins[i])) (t.wins[i].volatile ? vol : calm).push(v); });
    if (!calm.length && !vol.length) continue;
    const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
    per.push({ id: p.id, score: calm.length && vol.length ? 0.5 * mean(calm) + 0.5 * mean(vol) : mean(calm.length ? calm : vol) });
  }
  return { score: per.length ? per.reduce((s, x) => s + x.score, 0) / per.length : NaN, pools: per };
}

/**
 * The finalists and the winner: the k best distinct genomes on the search windows (the parent
 * excluded), then the one best on validation (ties: the better search score).
 * lines: scored training lines (each with .fit and .val set); returns { winner, finalists }.
 */
export function pickOnValidation(lines, parentHex, k = 10) {
  const finalists = lines.filter((s) => s.genome !== parentHex && Number.isFinite(s.fit) && Number.isFinite(s.val))
    .sort((a, b) => b.fit - a.fit).slice(0, k);
  const winner = [...finalists].sort((a, b) => b.val - a.val || b.fit - a.fit)[0] ?? null;
  return { winner, finalists };
}
