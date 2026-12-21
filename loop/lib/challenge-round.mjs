// "Beat the AI": publish a round for /api/gt/challenge from the loop's latest finished cycle. The loop
// calls it after each activation, so the arena's champion is always the live rule; tools/challenge-data.mjs
// runs it by hand. The round is exactly what that cycle's held-out gate used:
//   training   data/cache/market-train.txt scored whole when the cycle trained from the archive (its log
//              says "training from the archive"), else data/cache/market.txt's training windows
//   held-out   data/cache/market.txt's test windows
//   clock      the cycle's measured slot rate (its log line "replay clock ... N slots a minute")
//   champion   the live rule, read from the pool account on chain, scored here on the same data
//   ai         that cycle's own best: its training score ("evolve: ... best X bps/day (train)") and, when
//              the gate rejected it, its held-out score; a rule ships only if the search picks it on the
//              training days, so this is the training score a community rule has to beat
// Scored with calm-sim in WebAssembly (site-src/fee-lab/calm-sim.wasm) and checked against the loop's
// native calm-sim on the champion: the two must print the same lines, or nothing is published.
// Refuses while a cycle is running (the market files change during one). Throws on any refusal.
// Writes the store (Vercel Blob):
//   challenge/mainnet/datasets/<id>.json   { id, cycle, at, slotsPerMin, trainSplit, champion, ai, train, test }
//   challenge/mainnet/current.json         the same without the market texts (the API's pointer)
import { readFileSync, existsSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { ROOT, DATA } from './paths.mjs';

const MARKET = join(DATA, 'cache', 'market.txt'), TRAIN = join(DATA, 'cache', 'market-train.txt');
const LOG = join(DATA, 'loop.mainnet.log');
const SIM = join(ROOT, 'target', 'x86_64-pc-windows-gnu', 'release', 'calm-sim.exe');

/** The Blob store the API reads, with the token from the environment or calm/.env (never logged). */
export async function challengeStore() {
  if (!process.env.BLOB_READ_WRITE_TOKEN && existsSync(join(ROOT, '.env'))) {
    const t = (parseEnv(readFileSync(join(ROOT, '.env'), 'utf8')).BLOB_READ_WRITE_TOKEN || '').trim();
    if (t) process.env.BLOB_READ_WRITE_TOKEN = t;
  }
  const { treeStore } = await import('../../web-src/tree-store.mjs');
  return treeStore();
}

/** The latest finished cycle in a loop log's lines: its slice, number, clock, training, gate and AI best. */
export function lastCycle(lines) {
  let lastObserve = -1, lastTree = -1;
  lines.forEach((l, i) => { if (/\] generation \d+: observe$/.test(l)) lastObserve = i; if (/\] tree: cycle \d+ published/.test(l)) lastTree = i; });
  if (lastTree < 0 || lastObserve < 0) throw new Error('no finished cycle in the loop log');
  if (lastObserve > lastTree) throw new Error('a cycle is running now (its market files are changing): try again when it has published');
  const cyc = lines.slice(lastObserve, lastTree + 1);
  const cycle = Number(/tree: cycle (\d+) published/.exec(lines[lastTree])[1]);
  const clockLine = cyc.find((l) => /replay clock .* (\d+) slots a minute/.test(l));
  if (!clockLine) throw new Error(`cycle ${cycle}: no replay clock line`);
  const gateLine = cyc.find((l) => /held-out gate: best candidate|held out .* vs live/.test(l)) || null;
  const best = cyc.map((l) => /evolve: \d+ genomes scored; best (-?[\d.]+) bps\/day \(train\)/.exec(l)).find(Boolean);
  const gate = gateLine && /best candidate (-?[\d.]+) bps\/day/.exec(gateLine);
  return {
    cycle, slotsPerMin: Number(/(\d+) slots a minute/.exec(clockLine)[1]),
    archive: cyc.some((l) => /training from the archive:/.test(l)),
    gateLog: gateLine ? gateLine.replace(/^\S+ \[\w+\] /, '').trim() : null,
    ai: best ? { train: Number(best[1]), heldOut: gate ? Number(gate[1]) : null } : null,
    t0: Date.parse(lines[lastObserve].slice(0, 24)), t1: Date.parse(lines[lastTree].slice(0, 24)),
  };
}

export async function publishRound({ log = console.log, dry = false, store = null } = {}) {
  const c = lastCycle(readFileSync(LOG, 'utf8').split('\n'));
  // the market files must be this cycle's (written after its observe began, before the next)
  for (const f of c.archive ? [MARKET, TRAIN] : [MARKET]) {
    const m = statSync(f).mtimeMs;
    if (m < c.t0 - 1000 || m > c.t1 + 1000) throw new Error(`${f.slice(ROOT.length + 1)} was not written by cycle ${c.cycle}`);
  }
  const test = readFileSync(MARKET, 'utf8');
  const train = c.archive ? readFileSync(TRAIN, 'utf8') : test;
  const trainSplit = c.archive ? 'all' : 'train';

  // the champion: the live rule on chain
  const { connection } = await import('./chain.mjs');
  const { PublicKey } = await import('@solana/web3.js');
  const dep = JSON.parse(readFileSync(join(DATA, 'deployment.mainnet.json'), 'utf8'));
  const acc = await connection('mainnet').getAccountInfo(new PublicKey(dep.pool), 'confirmed');
  if (!acc) throw new Error('pool account not found');
  const generation = acc.data.readUInt32LE(12), hex = Buffer.from(acc.data.subarray(256, 336)).toString('hex');
  if (acc.data[376] === 1) log('challenge round: a proposal is pending; the champion is the live rule until it activates');

  // score the champion in WebAssembly, and check it against the loop's own binary
  const { scorer, scoreRule, feePoints } = await import('../../web-src/challenge-core.mjs');
  const { decode, fromHex } = await import('../../client/math.mjs');
  const sim = await scorer(readFileSync(join(ROOT, 'site-src', 'fee-lab', 'calm-sim.wasm')));
  const s = scoreRule(sim, { slotsPerMin: c.slotsPerMin, trainSplit, train, test }, hex);
  if (existsSync(SIM)) {
    for (const [file, split] of [[c.archive ? TRAIN : MARKET, trainSplit], [MARKET, 'test']]) {
      const n = spawnSync(SIM, ['score', file, split, '--slots-per-min', String(c.slotsPerMin)], { input: hex + '\n', encoding: 'utf8', maxBuffer: 1 << 28 });
      const w = sim.score(split, c.slotsPerMin, [hex], split === 'test' ? test : train);
      if (n.status !== 0 || JSON.stringify(JSON.parse(n.stdout.trim())) !== JSON.stringify(w[0])) throw new Error(`WebAssembly and native calm-sim disagree on the ${split} split`);
    }
    log('challenge round: WebAssembly and the loop\'s native calm-sim agree on the champion, both splits');
  } else log('challenge round: no native calm-sim to cross-check');

  const champion = { version: generation + 1, rule: hex, train: s.train, heldOut: s.heldOut, fees: feePoints(decode(fromHex(hex))) };
  const meta = {
    cycle: c.cycle, at: new Date(c.t1).toISOString(), slotsPerMin: c.slotsPerMin, trainSplit, trainHours: s.trainHours, heldOutHours: s.heldOutHours,
    gateLog: c.gateLog, champion, ai: c.ai,
  };
  const id = createHash('sha256').update(JSON.stringify({ meta, train, test })).digest('hex').slice(0, 16);
  log(`challenge round ${id}: cycle ${c.cycle}, ${c.slotsPerMin} slots a minute, training ${s.trainHours} h, held out ${s.heldOutHours} h; champion v${champion.version} train ${s.train.toFixed(2)}, held out ${s.heldOut.toFixed(2)} bps/day${c.ai ? `; the ai's best trained ${c.ai.train}` : ''}`);
  if (dry) return { id, ...meta, published: false };
  const st = store || (await challengeStore());
  if (st.kind !== 'blob' && !process.env.CALM_TREE_DIR) throw new Error('no Blob token: the API reads the round from Vercel Blob');
  await st.put(`challenge/mainnet/datasets/${id}.json`, { id, ...meta, train, test });
  await st.put('challenge/mainnet/current.json', { id, ...meta, published: new Date().toISOString() });
  log(`challenge round ${id} published (${((train.length + test.length) / 1e6).toFixed(1)} MB)`);
  return { id, ...meta, published: true };
}
