// Other Eidos pools: one loop, one cadence, each pool its own lineage.
//
// The $EIDOS pool runs exactly as before (loop/run.mjs). In its idle time between generations the loop
// calls advancePools(), which moves every other pool in data/pools.<cluster>.json one step: publish its
// generation 0 once the owner has opened it, activate a proposal whose timelock has passed, or (when the
// pool is due and enough idle time is left) run one generation: observe the pool's own coin's market,
// evolve, gate on held-out data, certify in Lean, run a differential-test sample and propose. A proposal
// never blocks: its timelock runs while the loop idles, and a later tick activates it. So no other pool
// can delay the $EIDOS pool's next generation.
//
// Per pool, kept apart from the $EIDOS pool and from each other:
//   data/pools/<pool>.<cluster>.json      its state (a proposal in flight, when it last ran)
//   proofs/Certs/Pools/P<pool>/           its Lean certificates
//   <site data>/pools/<pool>/             lineage.json, gens/, certs/, attempts.json, pq/
//   ~/.calm-cold/wots.<cluster>.used.<pool>.json   its one-time key record (loop/lib/wots-chain.mjs)
// and <site data>/pools.json lists every pool for /pool/<mint>, /embed?pool= and /api/v1.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, copyFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { readPool, send, sleep } from './chain.mjs';
import { cluster, intervalMin, slotClock } from './net.mjs';
import { DATA, ROOT, siteData } from './paths.mjs';
import { buildCert, certName, certPath, sha256 } from './cert.mjs';
import { deploySite } from './publish.mjs';
import { propose as wotsPropose, readPq, poolChain, initIx as pqInit } from './wots-chain.mjs';
import { signAndPublish } from './pq-sign.mjs';
import { generationStatement, proposalStatement, rejectionStatement } from '../../site-src/pq.mjs';
import { observeOne, cachedOne, tokenPools, toSimInput, writeMarket } from '../../engine/fetch.mjs';
import { evolve, sim, marketSummary } from '../../engine/evolve.mjs';
import { pickPool } from '../../site-src/fee-lab-api.mjs';
import * as G from '../../engine/genome.mjs';
import { toHex, fromHex } from '../../client/math.mjs';
import { activateIx, cancelIx } from '../../client/eidos.mjs';

const C = cluster();
export const registryPath = (c = C) => join(DATA, `pools.${c}.json`);
const statePath = (pool) => join(DATA, 'pools', `${pool}.${C}.json`);
export const poolDir = (pool) => join(siteData(), 'pools', pool);
const writeJson = (f, v, pretty = 1) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(`${f}.tmp`, `${JSON.stringify(v, null, pretty)}\n`); renameSync(`${f}.tmp`, f); };
const readJson = (f, d) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : d);

/** The owner's list of other pools (tools/pool-open.mjs adds to it). */
export const registry = (c = C) => readJson(registryPath(c), []);
export function addToRegistry(entry, c = C) {
  const all = registry(c).filter((e) => e.pool !== entry.pool);
  all.push(entry);
  writeJson(registryPath(c), all);
}
const loadState = (pool) => readJson(statePath(pool), {});
const saveState = (pool, s) => writeJson(statePath(pool), s);

// ---- the pool's public record --------------------------------------------------------------------

const genFile = (pool, gen) => join(poolDir(pool), 'gens', `${certName(gen)}.json`);
export const readGen = (pool, gen) => readJson(genFile(pool, gen), null);

function writeGen(pool, rec, certFile) {
  writeJson(genFile(pool, rec.gen), rec, 0);
  mkdirSync(join(poolDir(pool), 'certs'), { recursive: true });
  copyFileSync(certFile, join(poolDir(pool), 'certs', `${certName(rec.gen)}.lean`));
}

/** lineage.json in the same shape as the $EIDOS pool's, plus the pool and any proposal in its timelock. */
export function rebuildPoolLineage(entry, extra = {}) {
  const dir = join(poolDir(entry.pool), 'gens');
  const gens = existsSync(dir) ? readdirSync(dir).filter((f) => /^(Gen|Local)\d{4}\.json$/.test(f)).sort().map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8'))) : [];
  const st = loadState(entry.pool);
  const inf = st.inflight;
  const lineage = {
    updated: new Date().toISOString(),
    intervalMin: intervalMin(),
    pool: publicEntry(entry),
    pending: inf?.eta ? { gen: inf.gen, genome: inf.genomeHex, eta: inf.eta, proposeTx: inf.proposeTx ?? null, cert: { name: inf.record.cert.name, hash: inf.record.cert.hash, file: `${certName(inf.gen)}.lean` } } : null,
    generations: gens.map((g) => ({
      gen: g.gen, parent: g.parentGen, time: g.activatedAt || g.time, genome: g.genome, origin: g.origin, description: g.description,
      score: { train: g.scores?.winner?.train?.score ?? null, test: g.scores?.winner?.test?.score ?? null, all: g.scores?.winner?.all?.score ?? null },
      parentTest: g.scores?.parent?.test?.score ?? null, flatTest: g.scores?.bestFlat?.test?.score ?? null,
      certHash: g.cert?.hash, certName: g.cert?.name, certFile: `${certName(g.gen)}.lean`, llm: Boolean(g.llm?.used), evaluated: g.evolution?.evaluated ?? 0,
      activateTx: g.chain?.activateTx ?? null,
      ...(g.clock ? { clock: { slotMs: g.clock.slotMs, slotsPerMin: g.clock.slotsPerMin, source: g.clock.source } } : {}),
    })),
    ...extra,
  };
  writeJson(join(poolDir(entry.pool), 'lineage.json'), lineage);
  return lineage;
}

const PUBLIC = ['pool', 'mint', 'mintB', 'symbol', 'symbolB', 'name', 'decimalsA', 'decimalsB', 'tokenProgramA', 'tokenProgramB', 'vaultA', 'vaultB', 'lpMint', 'timelockSlots', 'seed', 'market'];
const publicEntry = (e) => Object.fromEntries(PUBLIC.filter((k) => e[k] !== undefined).map((k) => [k, e[k]]));

/** <site data>/pools.json: every pool the program runs for other coins, and where each stands. */
export function writeIndex(status = {}) {
  const pools = registry().map((e) => {
    const lin = readJson(join(poolDir(e.pool), 'lineage.json'), null);
    const last = lin?.generations?.at(-1);
    return { ...publicEntry(e), status: status[e.pool] ?? (last ? 'live' : 'awaiting init'), generation: last?.gen ?? null, genome: last?.genome ?? null, certHash: last?.certHash ?? null, pending: lin?.pending ?? null };
  });
  writeJson(join(siteData(), 'pools.json'), { updated: new Date().toISOString(), cluster: C, pools });
  return pools;
}

// ---- the pool's market ---------------------------------------------------------------------------

// What each venue charges, for the flat baseline (the same table as /lab).
const VENUE_FEE = { 'pump-fun': 12500, pumpswap: 2500, raydium: 2500, 'raydium-clmm': 2500, meteora: 2500, 'meteora-damm-v2': 2500, orca: 3000 };
const dexOf = (p) => String(p?.relationships?.dex?.data?.id || '');

/** The coin's main market on GeckoTerminal (or the registry's fixed one), as a pools.json entry. */
async function marketOf(entry) {
  if (entry.market?.address) return { id: `m-${entry.market.address}`, dex: entry.market.dex || 'fixed', address: entry.market.address, base: entry.symbol || 'TOKEN', quote: 'SOL', feeRef: entry.market.feeRef ?? 2500, regime: `${entry.symbol || 'the coin'}'s own market` };
  const best = pickPool(await tokenPools(entry.mint), entry.mint);
  if (!best) throw Object.assign(new Error('no market for this coin on GeckoTerminal'), { reason: 'no-market' });
  const dex = dexOf(best);
  return { id: `m-${best.attributes.address}`, dex, address: best.attributes.address, base: entry.symbol || 'TOKEN', quote: 'SOL', feeRef: VENUE_FEE[dex] ?? 2500, regime: `${entry.symbol || 'the coin'}'s own market` };
}

const MIN_MINUTES = 12 * 60; // the held-out gate needs calm and volatile windows to compare

// ---- one step for one pool -----------------------------------------------------------------------

/**
 * ctx: { conn, authority (Keypair), dep (the $EIDOS deployment), log, until (ms: the $EIDOS pool's next
 * generation), difftest(seed) }. Returns a short status per pool. Never throws.
 */
export async function advancePools(ctx) {
  const out = {};
  if (existsSync(join(ROOT, 'data', 'hold-loop'))) return out;
  let deploy = false;
  for (const entry of registry()) {
    try {
      const r = await step(ctx, entry);
      out[entry.pool] = r.status;
      deploy ||= Boolean(r.deploy);
    } catch (e) {
      out[entry.pool] = 'error';
      ctx.log(`pool ${short(entry)}: ${e.message.split('\n')[0]}`);
      if (e.attempt) { recordAttempt(ctx, entry, e.attempt); deploy = true; }
    }
  }
  if (Object.keys(out).length) writeIndex(out);
  if (deploy) deploySite(ctx.log);
  return out;
}

const short = (e) => `${e.symbol || e.mint.slice(0, 6)} (${e.pool.slice(0, 6)}…)`;

async function step(ctx, entry) {
  const { conn, authority, log } = ctx;
  const pk = new PublicKey(entry.pool);
  const programId = new PublicKey(ctx.dep.programId);
  let st = await readPool(conn, pk);
  if (!st) return { status: 'awaiting init' };
  if (st.authority !== authority.publicKey.toBase58()) return { status: 'not this loop\'s pool' };
  let deploy = false;
  if (!readGen(entry.pool, 0)) { genesis(ctx, entry, st); deploy = true; }

  const S = loadState(entry.pool);
  const inf = S.inflight;
  if (inf && st.generation >= inf.gen) {
    if (st.genomeHex === inf.genomeHex) return { status: 'live', deploy: finalize(ctx, entry, st, inf) };
    saveState(entry.pool, { ...S, inflight: null });
  } else if (inf && st.pending?.genomeHex === inf.genomeHex) {
    const slot = await conn.getSlot('confirmed');
    if (slot < Number(st.pending.eta)) return { status: 'timelock', deploy };
    log(`pool ${short(entry)}: generation ${inf.gen}: activate`);
    const activateTx = await send(conn, [activateIx({ authority: authority.publicKey, pool: pk, programId })], [authority]);
    saveState(entry.pool, { ...S, inflight: { ...inf, activateTx } });
    st = await readPool(conn, pk);
    return { status: 'live', deploy: finalize(ctx, entry, st, { ...inf, activateTx }) };
  } else if (inf && !st.pending && st.generation === inf.gen - 1) {
    await proposeIt(ctx, entry, inf);
    return { status: 'timelock', deploy: true };
  }
  if (st.pending) {
    log(`pool ${short(entry)}: cancelling a pending proposal with no local record`);
    await send(conn, [cancelIx({ authority: authority.publicKey, pool: pk, programId })], [authority]);
    st = await readPool(conn, pk);
  }

  // a new generation: when due, and only if it can finish well before the $EIDOS pool's next run
  const due = Math.max(Date.parse(S.lastRun || 0), Date.parse(S.lastActivated || 0)) + intervalMin() * 60_000;
  if (Date.now() < due) return { status: 'idle', deploy };
  if (ctx.until - Date.now() < 20 * 60_000) return { status: 'waiting for idle time', deploy };
  saveState(entry.pool, { ...loadState(entry.pool), lastRun: new Date().toISOString() });
  await generation(ctx, entry, st);
  return { status: 'timelock', deploy: true };
}

/** Generation 0: the genome and certificate the owner opened the pool with (the $EIDOS pool's live one). */
function genesis(ctx, entry, st) {
  const seed = entry.seed || {};
  const file = seed.certPath ? join(ROOT, seed.certPath) : null;
  if (!file || !existsSync(file) || sha256(readFileSync(file)) !== st.history.find((h) => h.generation === 0)?.cert) {
    throw new Error('the certificate the pool was opened with is not on this machine; generation 0 not published');
  }
  const h0 = st.history.find((h) => h.generation === 0);
  const rec = {
    gen: 0, parentGen: null, time: entry.openedAt || new Date().toISOString(), activatedAt: entry.openedAt || null,
    genome: seed.genome, brief: G.brief(G.ofHex(seed.genome)), description: G.describe(G.ofHex(seed.genome)),
    origin: `seed: the $EIDOS pool's generation ${seed.gen}, with its certificate`, changes: [], scores: { winner: null, parent: null, bestFlat: null },
    evolution: null, llm: { used: false },
    cert: { name: seed.certName, hash: h0.cert, onChain: h0.cert, ok: true },
    chain: { cluster: C, programId: ctx.dep.programId, pool: entry.pool, proposeTx: null, activateTx: entry.initTx ?? null, activeSlot: Number(h0.slot) },
  };
  writeGen(entry.pool, rec, file);
  rebuildPoolLineage(entry);
  pqSign(ctx, entry, 'generation 0', (at) => generationStatement(rec, at));
  ctx.log(`pool ${short(entry)}: published generation 0`);
}

async function generation(ctx, entry, st) {
  const { conn, log } = ctx;
  const gen = st.generation + 1;
  const t0 = Date.now();
  log(`pool ${short(entry)}: generation ${gen}: observe`);
  const m = await marketOf(entry);
  let set;
  try { set = await observeOne(m, { log }); } catch (e) { set = cachedOne(m.id); if (!set) throw e; log(`pool ${short(entry)}: observe failed (${e.message}); using cached market data`); }
  // the replay's windows are spans of time: a quiet coin has candles only in the minutes it traded
  const span = set.candles?.length ? Math.round((set.candles.at(-1)[0] - set.candles[0][0]) / 60) : 0;
  if (span < MIN_MINUTES) {
    throw Object.assign(new Error(`only ${span} minutes of market history (needs ${MIN_MINUTES}); nothing evolved`), { quiet: true });
  }
  const inputs = toSimInput([set]);
  const market = join(DATA, 'cache', `market-${entry.pool}.txt`);
  writeMarket(inputs, market);
  const ancestors = [];
  for (let g = 0; g < gen; g++) { const r = readGen(entry.pool, g); if (r) ancestors.push(G.ofHex(r.genome)); }
  const clock = await slotClock(conn, C).catch(() => ({ slotMs: 400, slotsPerMin: 150, source: "Solana's 0.4 s slot target (measuring failed)" }));
  log(`pool ${short(entry)}: generation ${gen}: evolve on ${m.dex} ${m.address.slice(0, 6)}… (${clock.slotsPerMin} slots a minute)`);
  const seed = createHash('sha256').update(entry.pool).digest().readUInt32LE(0) ^ (gen * 7919);
  const res = await evolve({ market, inputs, parent: G.ofHex(toHex(st.genome)), ancestors, seed, clock, log: (x) => log(`pool ${short(entry)}: ${x}`) });
  const [wTest, pTest] = [res.winner.test?.score, res.parent.test?.score];
  const num = (v) => (Number.isFinite(v) ? +v.toFixed(4) : null);
  if (!(Number.isFinite(wTest) && Number.isFinite(pTest) && wTest > pTest)) {
    log(`pool ${short(entry)}: held-out gate: best candidate ${wTest?.toFixed?.(2)} bps/day vs parent ${pTest?.toFixed?.(2)}; nothing proposed`);
    throw Object.assign(new Error('held-out gate: nothing proposed'), {
      attempt: {
        gen, defender: st.generation, at: new Date().toISOString(), startedAt: new Date(t0).toISOString(), outcome: 'rejected', reason: 'held-out',
        heldOut: { challenger: num(wTest), defender: num(pTest), bestFlat: num(res.bestFlat.test?.score) },
        train: { challenger: num(res.winner.train?.score), defender: num(res.parent.train?.score), bestFlat: num(res.bestFlat.train?.score) },
        selection: res.selection?.method ?? null, validation: { challenger: res.winner.validation ?? null, defender: res.parent.validation ?? null },
        evaluated: res.evaluated, rounds: res.rounds.length, claude: (res.llm.calls || []).reduce((k, c) => k + c.candidates.length, 0),
        origin: res.winner.origin ?? null, genome: res.winner.genome ?? null, market: { dex: m.dex, address: m.address },
      },
    });
  }
  let winnerHex = res.winner.genome;
  if (winnerHex === toHex(st.genome)) winnerHex = res.leaderboard.find((x) => x.genome !== winnerHex).genome;
  const bytes = fromHex(winnerHex);
  log(`pool ${short(entry)}: generation ${gen}: verify (lake build Pools.P${entry.pool}.${certName(gen)})`);
  const cert = buildCert(gen, bytes, entry.pool);
  if (!cert.ok) throw new Error(`certificate failed; nothing proposed\n${cert.log}`);
  const dt = ctx.difftest(createHash('sha256').update(`${entry.pool}:${gen}`).digest().readUInt32LE(0));
  if (!dt.ok) throw new Error('differential test sample failed; nothing proposed');
  log(`pool ${short(entry)}: certificate ${cert.name} ok in ${cert.seconds}s; difftest ${dt.total} cases, ${dt.mismatches} mismatches`);
  const inflight = {
    gen, genomeHex: winnerHex, proposeTx: null, startedAt: new Date(t0).toISOString(),
    record: {
      gen, parentGen: st.generation, time: new Date().toISOString(), genome: winnerHex, brief: G.brief(G.ofHex(winnerHex)),
      description: G.describe(G.ofHex(winnerHex), { slotMs: clock.slotMs }), origin: res.winner.origin, changes: res.changes, clock,
      scores: { winner: res.winner, parent: res.parent, bestFlat: res.bestFlat },
      evolution: { seed: res.seed, evaluated: res.evaluated, rounds: res.rounds, leaderboard: res.leaderboard },
      llm: res.llm, market: marketSummary(inputs), replayMarket: { dex: m.dex, address: m.address }, trace: res.trace,
      cert: { name: cert.name, hash: cert.hash, ok: cert.ok, seconds: cert.seconds, log: cert.log, samples: cert.samples },
      difftest: { cases: dt.total, mismatches: dt.mismatches, seconds: dt.seconds, seed: dt.seed },
    },
  };
  saveState(entry.pool, { ...loadState(entry.pool), inflight });
  await proposeIt(ctx, entry, inflight);
}

async function proposeIt(ctx, entry, inflight) {
  const { conn, authority, log } = ctx;
  const pk = new PublicKey(entry.pool);
  const programId = new PublicKey(ctx.dep.programId);
  const chain = { cluster: C, programId: ctx.dep.programId, pool: entry.pool };
  // the pool's own one-time key account, once the $EIDOS pool has one (the program supports them)
  let pq = await readPq(conn, pk, programId);
  const keys = poolChain(entry.pool);
  if (!pq && keys && await readPq(conn, ctx.dep.poolKey, programId)) {
    log(`pool ${short(entry)}: creating its one-time key account`);
    await send(conn, [pqInit({ authority: authority.publicKey, pool: pk, programId, master: keys.master })], [authority]);
    pq = await readPq(conn, pk, programId);
  }
  pqSign(ctx, entry, `proposal ${inflight.gen}`, (at) => proposalStatement(chain, inflight, at));
  const proposeTx = await wotsPropose(conn, {
    pool: pk, programId, authority: authority.publicKey, gen: inflight.gen, chain: pq ? keys : null, log: (x) => log(`pool ${short(entry)}: ${x}`),
    genome: fromHex(inflight.genomeHex), cert: Buffer.from(inflight.record.cert.hash, 'hex'), send: (ixs) => send(conn, ixs, [authority]),
  });
  const st = await readPool(conn, pk);
  const next = { ...inflight, proposeTx, proposedSlot: Number(st.pending.proposed), eta: Number(st.pending.eta) };
  saveState(entry.pool, { ...loadState(entry.pool), inflight: next });
  mkdirSync(join(poolDir(entry.pool), 'certs'), { recursive: true });
  copyFileSync(certPath(inflight.gen, entry.pool), join(poolDir(entry.pool), 'certs', `${certName(inflight.gen)}.lean`));
  rebuildPoolLineage(entry);
  log(`pool ${short(entry)}: proposed generation ${inflight.gen} (${proposeTx}); timelock until slot ${next.eta}`);
}

function finalize(ctx, entry, st, inf) {
  if (st.generation !== inf.gen || st.genomeHex !== inf.genomeHex || st.cert !== inf.record.cert.hash) throw new Error('on-chain state does not match the activated generation');
  const h = st.history.find((x) => x.generation === inf.gen);
  const rec = {
    ...inf.record, activatedAt: inf.activatedAt || new Date().toISOString(), cert: { ...inf.record.cert, onChain: st.cert },
    chain: { cluster: C, programId: ctx.dep.programId, pool: entry.pool, proposeTx: inf.proposeTx, activateTx: inf.activateTx ?? null, proposedSlot: inf.proposedSlot, eta: inf.eta, activeSlot: h ? Number(h.slot) : Number(st.activeSince) },
  };
  writeGen(entry.pool, rec, certPath(inf.gen, entry.pool));
  saveState(entry.pool, { lastRun: loadState(entry.pool).lastRun, lastActivated: rec.activatedAt, last: inf.gen });
  rebuildPoolLineage(entry);
  pqSign(ctx, entry, `generation ${inf.gen}`, (at) => generationStatement(rec, at));
  ctx.log(`pool ${short(entry)}: generation ${inf.gen} live: ${inf.activateTx ?? '(activated earlier)'}`);
  return true;
}

function recordAttempt(ctx, entry, a) {
  const f = join(poolDir(entry.pool), 'attempts.json');
  const all = readJson(f, []);
  all.push(a);
  writeJson(f, all);
  rebuildPoolLineage(entry);
  const i = all.filter((x) => x.gen === a.gen).length;
  pqSign(ctx, entry, `rejected challenger ${a.gen}`, (at) => rejectionStatement({ cluster: C, programId: ctx.dep.programId, pool: entry.pool }, a, at), i);
}

function pqSign(ctx, entry, what, fn, i) {
  try {
    const r = signAndPublish(fn(new Date().toISOString()), i, { dir: join(poolDir(entry.pool), 'pq') });
    if (r) ctx.log(`pool ${short(entry)}: ${what}: post-quantum signed, statement sha256 ${r.sha256}`);
  } catch (e) { ctx.log(`pool ${short(entry)}: ${what}: post-quantum signing failed: ${e.message}`); }
}

export { sleep };
