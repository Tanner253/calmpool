// Evolve: search the genome space against the replayed market and pick the next generation.
//
// Each generation runs a small genetic search (elitism, mutation, crossover) scored by calm-sim on
// the training windows. If Anthropic credentials are present, Claude proposes candidates with its
// reasoning at the start and halfway through; otherwise the mutation operator carries the search
// and the generation says so. Selection (engine/select.mjs): the search ranks on the earlier training
// windows only; its ten best finalists are ranked on the most recent training windows, which the
// search never scored, and the best there is the winner. The winner is then re-scored on the
// held-out test windows, which selection never reads.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { ROOT } from '../loop/lib/paths.mjs';
import * as G from './genome.mjs';
import { loadTrainingWindows, subsetScore, pickOnValidation } from './select.mjs';

const SIM = process.env.CALM_SIM || (process.platform === 'win32' ? join(ROOT, 'target', 'x86_64-pc-windows-gnu', 'release', 'calm-sim.exe') : join(ROOT, 'target', 'release', 'calm-sim'));
// The model the search consults, and how: CALM_MODEL, CALM_EFFORT, CALM_CLAUDE_CALLS (calls a run: 1 at
// mid-search, 2 at the start and mid-search, 0 none). Defaults as before; the proposed cheaper setting
// is CALM_MODEL=claude-sonnet-5-5 CALM_EFFORT=medium CALM_CLAUDE_CALLS=1.
const MODEL = process.env.CALM_MODEL || process.env.EIDOS_MODEL || 'claude-opus-5-5';
const EFFORT = ['low', 'medium', 'high', 'xhigh', 'max'].includes(process.env.CALM_EFFORT) ? process.env.CALM_EFFORT : 'high';
const CALLS = ['0', '1', '2'].includes(process.env.CALM_CLAUDE_CALLS) ? Number(process.env.CALM_CLAUDE_CALLS) : 2;
const FLATS = [100, 250, 500, 1000, 2000, 3000, 5000, 10000];

/** The replay's clock: Solana's 0.4 s target, unless a run passes the rate it measured. */
export const TARGET_CLOCK = Object.freeze({ slotMs: 400, slotsPerMin: 150, source: "Solana's 0.4 s slot target" });

export function sim(mode, market, split, hexes, slotsPerMin = TARGET_CLOCK.slotsPerMin) {
  if (!existsSync(SIM)) throw new Error('calm-sim not built: cargo build --release -p calm-sim');
  const r = spawnSync(SIM, [mode, market, split, '--slots-per-min', String(slotsPerMin)], { input: hexes.join('\n') + '\n', maxBuffer: 1 << 28, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('calm-sim failed: ' + r.stderr);
  return mode === 'score' ? r.stdout.trim().split('\n').map((l) => JSON.parse(l)) : JSON.parse(r.stdout);
}

/** Per-pool market summary for prompts and the site. */
export function marketSummary(inputs) {
  return inputs.map((d) => {
    const m = d.minutes;
    let rv = 0;
    for (let i = 1; i < m.length; i++) rv += Math.log(m[i][3] / m[i - 1][3]) ** 2;
    const days = m.length / 1440;
    const vol = m.reduce((s, x) => s + x[4], 0) / d.tvlQuote / days;
    return {
      id: d.id, name: d.name, dex: d.dex, address: d.address, feeRef: d.feeRef, tvlUsd: Math.round(d.tvlUsd),
      hours: Math.round(m.length / 60), dailyVolPct: +(Math.sqrt(rv / days) * 100).toFixed(2),
      turnoverPerDay: +vol.toFixed(2), changePct: +((m.at(-1)[3] / m[0][0] - 1) * 100).toFixed(2),
      medianTradeUsd: +(d.sizeFracs[d.sizeFracs.length >> 1] * d.tvlUsd).toFixed(2),
      start: d.start,
      path: Array.from({ length: 240 }, (_, i) => +(m[Math.min(m.length - 1, Math.floor((i * m.length) / 240))][3] / m[0][0]).toFixed(5)),
    };
  });
}

const systemPrompt = (slotMs) => `You design fee policies for an automated market maker on Solana. A policy is a small "genome" that a fixed on-chain interpreter reads; a Lean 4 proof covers every genome, so you cannot break safety, only performance.

The pool is constant-product (x*y=k). The fee is charged on the input side, in parts per million (ppm; 3000 ppm = 0.30%). Two signals, both in basis points of price impact, are kept on-chain:
- vol: every swap adds its impact (2 x trade size / reserve, in bps, capped at 20000 per swap); the sum halves every halfLife slots (1 slot = ${slotMs === 400 ? '0.4 s' : `${(slotMs / 1000).toFixed(3)} s, the rate measured on this network`}).
- drift: the same impacts, signed (+ when a trade pushes the price of the base token up), with the same decay.

The fee for a trade is clamp(V(vol) +/- D(|drift|), feeMin, feeMax):
- V is the "vol" curve, D the "drift" curve: 4 points each, [x in bps, y in ppm], x strictly increasing; linear between points, flat outside.
- A trade in the direction of the drift pays V + D. A trade against it pays V - D*rebate/100 (never below 0 before the clamp).
Envelope: 100 <= feeMin <= feeMax <= 100000; 0 <= rebate <= 100; 10 <= halfLife <= 216000; x <= 1000000; y <= 100000. The vol curve's y values must be non-decreasing (the certificate proves the fee never falls as volatility rises).

Scoring (the simulator): real one-minute price paths and trade sizes from three live Solana pools are replayed. An arbitrageur trades the pool to the edge of its no-arbitrage band at every tick (4 per minute), paying the fee for its direction. Uninformed traders bring half the real pool's volume, split into real trade sizes; their flow scales with exp(-(fee/reference fee - 1)), capped at 2.5x, where the reference fee is what the replayed venue charges, so overcharging loses flow and undercharging wins it, per trade. Score = LP value minus holding the deposit, in bps of the deposit per day, over 6-hour windows; calm and volatile windows count equally; the three pools are averaged. Higher is better.`;

const SCHEMA = {
  type: 'object',
  properties: {
    reasoning: { type: 'string', description: 'What the leaderboard shows and why these candidates should beat it, under 180 words.' },
    candidates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          idea: { type: 'string', description: 'One sentence.' },
          rebate: { type: 'integer' },
          feeMin: { type: 'integer' },
          feeMax: { type: 'integer' },
          halfLife: { type: 'integer' },
          vol: { type: 'array', items: { type: 'array', items: { type: 'integer' } } },
          drift: { type: 'array', items: { type: 'array', items: { type: 'integer' } } },
        },
        required: ['name', 'idea', 'rebate', 'feeMin', 'feeMax', 'halfLife', 'vol', 'drift'],
        additionalProperties: false,
      },
    },
  },
  required: ['reasoning', 'candidates'],
  additionalProperties: false,
};

// Credentials for the Claude proposer: ANTHROPIC_API_KEY (or EIDOS_LLM=1 after `ant auth login`) in
// .env at the repo root. .env is gitignored, left out of the source archive, the Docker image and
// the site deploy. It is read before every generation, so a key pasted in takes effect at the next
// generation without restarting the loop; a value in .env wins over the process environment.
function loadDotEnv() {
  const f = join(ROOT, '.env');
  if (!existsSync(f)) return;
  let v;
  try { v = parseEnv(readFileSync(f, 'utf8')); } catch { return; }
  for (const k of ['ANTHROPIC_API_KEY', 'EIDOS_LLM', 'CALM_LLM']) { const x = (v[k] || '').trim(); if (x) process.env[k] = x; }
}
export const llmAvailable = () => { loadDotEnv(); if (process.env.CALM_LLM === '0' || CALLS === 0) return false; return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.EIDOS_LLM === '1'); };

const four = (pts) => {
  const p = (Array.isArray(pts) ? pts : []).filter((q) => Array.isArray(q) && q.length >= 2).slice(0, 4).map(([x, y]) => [Number(x) || 0, Number(y) || 0]);
  while (p.length < 4) p.push([(p.at(-1)?.[0] ?? 0) + 1, p.at(-1)?.[1] ?? 0]);
  return p;
};

async function askClaude(summary, board, n, slotMs) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic();
  const user = `Market (last ${summary[0]?.hours ?? 72} hours, per pool):
${JSON.stringify(summary, null, 1)}

Leaderboard (training windows; score and per-pool score in bps/day, avgFee in ppm, noiseVol and arbVol in pool turnover per day):
${JSON.stringify(board, null, 1)}

Propose ${n} new genomes that you expect to beat the leader. Vary them: at least one refinement of the leader and at least one structurally different idea.`;
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: EFFORT, format: { type: 'json_schema', schema: SCHEMA } },
    system: systemPrompt(slotMs),
    messages: [{ role: 'user', content: user }],
  });
  if (response.stop_reason === 'refusal') throw new Error('model declined');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const out = JSON.parse(text);
  const candidates = out.candidates.map((c) => ({
    name: String(c.name).slice(0, 60),
    idea: String(c.idea).slice(0, 300),
    genome: G.fromBrief({ ...c, vol: four(c.vol), drift: four(c.drift) }),
  }));
  const u = response.usage || {};
  const usage = { input: u.input_tokens ?? null, output: u.output_tokens ?? null, cacheRead: u.cache_read_input_tokens ?? null, effort: EFFORT };
  return { model: response.model, reasoning: String(out.reasoning).slice(0, 2000), candidates, usage };
}

// What Claude sees: the search score (s.fit) and, per pool, the search-window score; under
// validation selection the calm/volatile split and the full training score are left out, since they
// include the validation windows.
const boardOf = (scored, k = 8) =>
  scored.slice(0, k).map((s) => ({
    genome: G.brief(G.ofHex(s.genome)),
    score: s.fit, ...(s.searchPools ? {} : { calm: s.calm, volatile: s.volatile }),
    pools: s.pools.map((p) => ({ id: p.id, score: s.searchPools?.find((q) => q.id === p.id)?.score ?? p.score, avgFee: Math.round(p.avgFee), noiseVol: p.noiseVol, arbVol: p.arbVol })),
  }));

const pctOf = (ppm) => `${(ppm / 10000).toFixed(ppm < 1000 ? 3 : 2)}%`;

/** Plain statement of what changed from parent to child, for generations without a model. */
export function diffNote(a, b, slotMs = TARGET_CLOCK.slotMs) {
  const out = [];
  const qa = Math.max(a.feeMin, Math.min(a.feeMax, a.vol[0].y)), qb = Math.max(b.feeMin, Math.min(b.feeMax, b.vol[0].y));
  if (qa !== qb) out.push(`quiet-market fee ${pctOf(qa)} → ${pctOf(qb)}`);
  const pa = Math.min(a.feeMax, a.vol[3].y), pb = Math.min(b.feeMax, b.vol[3].y);
  if (pa !== pb || a.vol[3].x !== b.vol[3].x) out.push(`peak fee ${pctOf(pa)} → ${pctOf(pb)} (reached at ${b.vol[3].x.toLocaleString('en-US')} bps of recent impact)`);
  const da = Math.max(...a.drift.map((p) => p.y)), db = Math.max(...b.drift.map((p) => p.y));
  if (da !== db) out.push(`with-the-move surcharge up to ${pctOf(da)} → ${pctOf(db)}`);
  if (a.rebate !== b.rebate) out.push(`against-the-move rebate ${a.rebate}% → ${b.rebate}%`);
  if (a.halfLife !== b.halfLife) out.push(`signal half-life ${(a.halfLife * slotMs / 1000).toFixed(0)} s → ${(b.halfLife * slotMs / 1000).toFixed(0)} s`);
  if (a.feeMin !== b.feeMin || a.feeMax !== b.feeMax) out.push(`bounds ${pctOf(a.feeMin)}–${pctOf(a.feeMax)} → ${pctOf(b.feeMin)}–${pctOf(b.feeMax)}`);
  return out;
}

/**
 * Run one generation's search.
 * @param {object} o market: path to the simulator input; inputs: toSimInput() datasets;
 *   parent: live genome; ancestors: earlier winners (genomes); seed: integer.
 */
export async function evolve({ market, trainMarket = null, inputs, parent, ancestors = [], seed, rounds = 20, pop = 96, elite = 10, clock = TARGET_CLOCK, log = console.log, onProgress = null, selection = 'train', finalists: nFinal = 10, useLLM = true, fitWindows = null, heldOut = true, simCache = new Map(), folds = 4, foldFinalists = 5, seeds = [] }) {
  const spm = clock.slotsPerMin, desc = (g) => G.describe(g, { slotMs: clock.slotMs });
  // Training data: the run's market file's training split, or, when the archive holds more history
  // (engine/archive.mjs archiveTraining), a training file of its own, scored whole. The held-out test
  // windows always come from `market`, the latest 72 hours, exactly as before.
  const trainFile = trainMarket || market, trainSplit = trainMarket ? 'all' : 'train';
  // selection 'train' (the default): search and pick on all training windows.
  // 'validation': search on the earlier training windows, pick on the latest (engine/select.mjs).
  // 'walkforward': rolling forward folds (below). fitWindows: rank on a subset of training windows.
  const tags = selection !== 'train' || fitWindows ? loadTrainingWindows(trainFile, { allTraining: Boolean(trainMarket), blocks: folds + 1 }) : null;
  const fitOf = (s) => {
    if (fitWindows) { s.fit = subsetScore(s, tags, fitWindows).score; s.val = NaN; return s; }
    if (selection !== 'validation') { s.fit = s.score; s.val = NaN; return s; }
    const a = subsetScore(s, tags, 'search');
    s.fit = a.score; s.searchPools = a.pools; s.val = subsetScore(s, tags, 'val').score;
    return s;
  };
  // walk-forward: run first, so the main search below is only the place its winner is reported from
  const wf = selection === 'walkforward' ? await walkForward() : null;
  if (wf) { rounds = 0; useLLM = false; }
  async function walkForward() {
    const parentHex0 = G.hexOf(parent);
    const lines = new Map();
    const raw = (hexes) => {
      const fresh = [...new Set(hexes)].filter((h) => !simCache.has(h));
      if (fresh.length) for (const l of sim('score', trainFile, trainSplit, fresh, spm)) simCache.set(l.genome, l);
      for (const h of hexes) lines.set(h, simCache.get(h));
    };
    const blockScore = (h, j) => subsetScore(simCache.get(h), tags, (t) => t.block === j).score;
    const cands = [];
    for (let f = 1; f <= folds; f++) {
      const sub = await evolve({ market, trainMarket, inputs, parent, ancestors, seed: seed * 31 + f, rounds, pop, elite, clock, log: () => {}, selection: 'train', useLLM: false, fitWindows: (t) => t.block < f, heldOut: false, simCache, folds });
      const top = sub.leaderboard.filter((x) => x.genome !== parentHex0).slice(0, foldFinalists);
      raw([parentHex0, ...top.map((x) => x.genome)]);
      for (const x of top) {
        const fwd = [];
        for (let j = f; j <= folds; j++) fwd.push(blockScore(x.genome, j) - blockScore(parentHex0, j));
        const ok = fwd.filter(Number.isFinite);
        cands.push({ genome: x.genome, fold: f, origin: x.origin, edge: ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : NaN, folds: ok.length });
      }
      onProgress?.({ phase: 'evolving', round: Math.round(((f) / folds) * rounds) - 1, rounds, evaluated: simCache.size, best: null, parent: null, bestFlat: null, claude: { calls: 0, proposed: 0, lines: [] } });
    }
    const pick = cands.filter((c) => Number.isFinite(c.edge)).sort((a, b) => b.edge - a.edge || a.fold - b.fold)[0] ?? null;
    log(`walk-forward: ${folds} folds, ${cands.length} finalists; best mean forward edge over the live rule ${pick ? pick.edge.toFixed(2) : '?'} bps/day (fold ${pick?.fold}, ${pick?.folds} forward blocks)`);
    return { pick, cands };
  }
  const r = G.rng(seed);
  const summary = marketSummary(inputs);
  const parentHex = G.hexOf(parent);
  const seen = new Map();
  const origin = new Map();
  // the family tree: each candidate's parents (none for random and seeded ones; one for a mutation or a
  // Claude idea, which starts from the live rule; two for a crossover) and the round it first appeared
  const parentsOf = new Map(), bornIn = new Map(), eliteLog = [];
  const llm = { used: false, model: null, calls: [] , error: null };
  const add = (g, why, list, parents = [], round = -1) => {
    const h = G.hexOf(g);
    if (!origin.has(h)) { origin.set(h, why); parentsOf.set(h, parents.filter((p) => p !== h)); bornIn.set(h, round); }
    list.push(h);
  };
  let population = [];
  add(parent, 'parent (live genome)', population);
  for (const a of ancestors.slice(-6)) add(a, 'ancestor', population);
  for (const f of FLATS) add(G.flat(f), `flat ${pctOf(f)}`, population);
  // the arena's eligible rules (loop/lib/community.mjs): seeds like the others, each with its author's wallet
  const authors = new Map();
  for (const s of seeds) {
    add(G.ofHex(s.hex), `community: ${s.name || `${s.wallet.slice(0, 4)}…${s.wallet.slice(-4)}`}`, population);
    authors.set(s.hex, s.wallet);
  }
  const score = (hexes) => {
    const fresh = [...new Set(hexes)].filter((h) => !seen.has(h));
    const need = fresh.filter((h) => !simCache.has(h));
    if (need.length) for (const l of sim('score', trainFile, trainSplit, need, spm)) simCache.set(l.genome, l);
    for (const h of fresh) { const l = simCache.get(h); if (l) seen.set(h, l.error ? l : fitOf({ ...l })); }
    return [...new Set(hexes)].map((h) => seen.get(h)).filter((s) => s && !s.error).sort((a, b) => b.fit - a.fit);
  };
  const consult = async (scored, round) => {
    if (!useLLM || !llmAvailable()) return;
    try {
      const res = await askClaude(summary, boardOf(scored), 6, clock.slotMs);
      llm.used = true;
      llm.model = res.model;
      llm.calls.push({ round, reasoning: res.reasoning, usage: res.usage, candidates: res.candidates.map((c) => ({ name: c.name, idea: c.idea, genome: G.hexOf(c.genome) })) });
      for (const c of res.candidates) add(c.genome, `Claude: ${c.name}`, population, [G.hexOf(parent)], round);
      log(`evolve: Claude proposed ${res.candidates.length} candidates (round ${round}; ${MODEL} at ${EFFORT}, ${res.usage.input ?? '?'} tokens in, ${res.usage.output ?? '?'} out)`);
    } catch (e) {
      llm.error = e?.constructor?.name ? `${e.constructor.name}${e.status ? ' ' + e.status : ''}` : 'error';
      log(`evolve: Claude unavailable (${llm.error}); mutation operator continues`);
    }
  };
  // progress for the site (loop/lib/progress.mjs): cheap, and never allowed to stop the search
  const flatHexes = FLATS.map((f) => G.hexOf(G.flat(f)));
  const report = (phase, round) => {
    if (!onProgress) return;
    try {
      const all = [...seen.values()].filter((s) => !s.error).sort((a, b) => b.fit - a.fit);
      const ci = all.findIndex((s) => (origin.get(s.genome) || '').startsWith('Claude'));
      const flatBest = Math.max(...flatHexes.map((h) => seen.get(h)?.fit ?? -Infinity));
      onProgress({
        phase, round, rounds, evaluated: seen.size,
        best: all[0]?.fit ?? null, bestOrigin: all[0] ? origin.get(all[0].genome) ?? 'search' : null,
        parent: seen.get(parentHex)?.fit ?? null, bestFlat: isFinite(flatBest) ? flatBest : null,
        claude: { calls: llm.calls.length, proposed: llm.calls.reduce((n, c) => n + c.candidates.length, 0), bestRank: ci >= 0 ? ci + 1 : null, bestScore: ci >= 0 ? all[ci].fit : null, bestName: ci >= 0 ? origin.get(all[ci].genome).replace(/^Claude: /, '') : null,
          // each proposal, once scored: its name, idea, training score and rank (training data only;
          // the held-out windows are scored after selection, never here)
          lines: llm.calls.flatMap((c) => c.candidates.map((x) => {
            const s = seen.get(x.genome), rank = s && !s.error ? all.findIndex((y) => y.genome === x.genome) + 1 : null;
            return { round: c.round, name: String(x.name).slice(0, 60), idea: String(x.idea || '').slice(0, 140), score: s && !s.error ? +s.fit.toFixed(3) : null, rank: rank || null };
          })) },
      });
    } catch { /* progress only */ }
  };
  for (let i = 0; i < 24; i++) add(G.random(r), 'random', population);
  let scored = score(population);
  report('claude', 0);
  if (CALLS >= 2) await consult(scored, 0);
  const history = [];
  for (let round = 0; round < rounds; round++) {
    scored = score(population);
    const elites = scored.slice(0, elite);
    eliteLog.push({ round, genomes: elites.map((s) => s.genome) });
    history.push({ round, best: +elites[0].fit.toFixed(3), median: +scored[scored.length >> 1].fit.toFixed(3), evaluated: seen.size });
    if (round === Math.floor(rounds / 2)) {
      report('claude', round);
      await consult(scored, round);
      scored = score(population);
    }
    report('evolving', round);
    const strength = 1.2 - (round / rounds) * 0.9;
    const next = elites.map((s) => s.genome);
    while (next.length < pop) {
      const u = r.u();
      const aHex = r.pick(elites.slice(0, Math.max(3, elite))).genome, a = G.ofHex(aHex);
      let child, why, from = [aHex];
      if (u < 0.65) { child = G.mutate(a, r, strength); why = 'mutation'; }
      else if (u < 0.93) { const bHex = r.pick(elites).genome; child = G.crossover(a, G.ofHex(bHex), r); if (r.u() < 0.5) child = G.mutate(child, r, strength * 0.5); why = 'crossover'; from = [aHex, bHex]; }
      else { child = G.random(r); why = 'random'; from = []; }
      add(child, why, next, from, round + 1);
    }
    population = next;
  }
  scored = score(population);
  // The winner: on validation (the finalists' scores on the latest training windows), or, under the
  // earlier rule, the best training score.
  const picked = selection === 'validation' ? pickOnValidation([...seen.values()].filter((s) => !s.error), parentHex, nFinal) : null;
  if (wf?.pick) { add(G.ofHex(wf.pick.genome), wf.pick.origin || 'search', []); origin.set(wf.pick.genome, `${wf.pick.origin || 'search'} (walk-forward fold ${wf.pick.fold})`); score([wf.pick.genome]); }
  const best = (wf?.pick && seen.get(wf.pick.genome)) || picked?.winner || scored[0];
  if (!heldOut) return { evaluated: seen.size, leaderboard: scored.slice(0, 10).map((s) => ({ genome: s.genome, score: s.score, search: s.fit, origin: origin.get(s.genome) ?? 'search' })) };
  const flats = score(FLATS.map((f) => G.hexOf(G.flat(f))));
  const bestFlat = flats[0];
  // Held-out check: winner, parent and best flat fee on the test windows.
  const testHexes = [...new Set([best.genome, parentHex, bestFlat.genome])];
  const test = new Map(sim('score', market, 'test', testHexes, spm).map((s) => [s.genome, s]));
  const all = new Map(sim('score', market, 'all', testHexes, spm).map((s) => [s.genome, s]));
  const trace = sim('trace', market, 'all', testHexes, spm);
  const winner = G.ofHex(best.genome);
  const num = (v) => (Number.isFinite(v) ? +v.toFixed(4) : null);
  const strip = (s) => { if (!s) return null; const { fit, val, searchPools, ...rest } = s; return rest; };
  const pick = (h) => ({ genome: h, train: strip(seen.get(h)), search: num(seen.get(h)?.fit), validation: num(seen.get(h)?.val), test: test.get(h) ?? null, all: all.get(h) ?? null });
  const pv = seen.get(parentHex);
  // The run's family tree, trimmed to what reads as a tree: every round's elites, Claude's ideas, the
  // finalists, the winner and the live rule, plus every ancestor of those (by construction a child's
  // parents are elites of its round, so this stays small: roughly 60 to 150 of the run's candidates).
  const finalistHexes = (picked?.finalists || wf?.cands || scored.slice(0, nFinal)).map((x) => x.genome);
  const keep = new Set([parentHex, best.genome, ...finalistHexes, ...eliteLog.flatMap((e) => e.genomes), ...llm.calls.flatMap((c) => c.candidates.map((x) => x.genome)), ...[...authors.keys()].filter((h) => seen.has(h))]);
  for (const stack = [...keep]; stack.length;) for (const q of parentsOf.get(stack.pop()) || []) if (!keep.has(q)) { keep.add(q); stack.push(q); }
  const eliteRounds = new Map();
  for (const e of eliteLog) for (const g of e.genomes) eliteRounds.set(g, (eliteRounds.get(g) || 0) + 1);
  const opOf = (why = '') => (['mutation', 'crossover', 'random'].includes(why) ? why : why.startsWith('Claude') ? 'claude' : 'seed');
  const tree = [...keep].map((h) => ({
    genome: h, parents: parentsOf.get(h) || [], op: opOf(origin.get(h)), origin: origin.get(h) ?? null,
    round: Math.max(0, bornIn.get(h) ?? 0), score: num(seen.get(h)?.score), eliteRounds: eliteRounds.get(h) || 0,
    finalist: finalistHexes.includes(h), winner: h === best.genome, live: h === parentHex,
    ...(authors.has(h) ? { author: authors.get(h) } : {}),
  }));
  log(`evolve: ${seen.size} genomes scored; best ${best.score.toFixed(2)} bps/day (train), parent ${pv?.score.toFixed(2)}, best flat ${bestFlat.score.toFixed(2)}`);
  if (picked) log(`selection: ${picked.finalists.length} finalists on the earlier training windows; the winner scored ${best.fit.toFixed(2)} there and ${best.val.toFixed(2)} on the latest training windows (parent ${pv?.fit?.toFixed(2)} and ${pv?.val?.toFixed(2)})`);
  return {
    seed,
    evaluated: seen.size,
    rounds: history,
    winner: { ...pick(best.genome), origin: origin.get(best.genome) ?? 'search', description: desc(winner), brief: G.brief(winner), author: authors.get(best.genome) ?? 'ai' },
    community: [...authors.keys()].map((h) => ({ genome: h, author: authors.get(h), train: num(seen.get(h)?.score), rank: scored.findIndex((x) => x.genome === h) + 1 || null })),
    parent: { ...pick(parentHex), description: desc(parent), brief: G.brief(parent) },
    bestFlat: { ...pick(bestFlat.genome), description: desc(G.ofHex(bestFlat.genome)) },
    changes: diffNote(parent, winner, clock.slotMs),
    clock,
    leaderboard: scored.slice(0, 10).map((s) => ({ genome: s.genome, score: s.score, search: num(s.fit), validation: num(s.val), calm: s.calm, volatile: s.volatile, origin: origin.get(s.genome) ?? 'search' })),
    training: trainMarket ? 'archive' : 'latest 72 hours',
    selection: wf
      ? { method: 'walkforward', note: `Searched ${folds} times on growing early slices of the training windows; each search's finalists scored on the later blocks it never saw, against the live rule there. The winner has the best mean forward edge.`,
        finalists: wf.cands.map((c) => ({ genome: c.genome, fold: c.fold, forwardEdge: num(c.edge), forwardBlocks: c.folds, origin: c.origin })) }
      : picked
      ? { method: 'validation', note: 'Searched on the earlier training windows; the winner is the best of the top finalists on the most recent training windows, which the search never scored.',
        finalists: picked.finalists.map((s) => ({ genome: s.genome, search: num(s.fit), validation: num(s.val), origin: origin.get(s.genome) ?? 'search' })) }
      : { method: 'train', note: 'Searched and picked on all training windows.' },
    llm,
    tree,
    market: summary,
    trace,
  };
}
