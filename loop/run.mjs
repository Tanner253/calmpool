// The Eidos loop: Observe → Evolve → Simulate → Verify → Deploy, one generation at a time.
//
//   node loop/run.mjs                 run forever, a generation every EIDOS_INTERVAL_MIN minutes (60)
//   node loop/run.mjs --once          run one generation and exit
//   node loop/run.mjs --generations 3 run three back to back and exit
//
// Each generation: read the live pool and fresh market data; evolve and simulate; write the winner's
// Lean certificate and check it with lake; run a differential-test sample; propose the genome with
// the certificate hash; wait out the timelock; activate; publish every artifact and redeploy the site.
// State that must survive a crash (a proposal in flight) is in data/loop-state.<cluster>.json.
import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdirSync, statSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { connection, keypair, send, cluster, deployment, readPool, sleep, treasury } from './lib/chain.mjs';
import { claim as powClaim } from './pow.mjs';
import { SystemProgram } from '@solana/web3.js';
import { cancelIx } from '../client/eidos.mjs';
import { buildCert, certName, certPath } from './lib/cert.mjs';
import { writeGeneration, writeDeployment, readGeneration, deploySite, rebuildLineage, publishCert } from './lib/publish.mjs';
import { ROOT, DATA, KEYS } from './lib/paths.mjs';
import { intervalMin, siteCluster, slotClock } from './lib/net.mjs';
import { publishProgress, progressIdle } from './lib/progress.mjs';
import { fundMirror, mirrorStep } from './mirror.mjs';
import { observe, toSimInput, writeMarket, cached } from '../engine/fetch.mjs';
import { evolve, sim, marketSummary } from '../engine/evolve.mjs';
import { archiveTraining } from '../engine/archive.mjs';
import { runRealized } from './lib/realized.mjs';
import * as G from '../engine/genome.mjs';
import { decode, encode, toHex, fromHex } from '../client/math.mjs';
import { activateIx } from '../client/eidos.mjs';
import { propose as wotsPropose } from './lib/wots-chain.mjs';
import { signAndPublish } from './lib/pq-sign.mjs';
import { generationStatement, proposalStatement, rejectionStatement } from '../site-src/pq.mjs';
import { difftest } from './lib/difftest.mjs';
import { genesisRecord, theoremsOf } from './lib/genesis.mjs';
import { cycleNodes, publishCycle, markLive, publishCertToStore } from './lib/tree.mjs';
import { advancePools, registry as otherPools, writeIndex as writePoolIndex } from './lib/multipool.mjs';
import { warmLab } from './lib/lab-warm.mjs';
import { runBoard } from './lib/lab-board.mjs';
import { collect as collectBreed, runQueue, publishBoard, writeIndex } from './lib/breed-queue.mjs';
import { communitySeeds, recordWinner } from './lib/community.mjs';
import { publishRound } from './lib/challenge-round.mjs';

const C = cluster();
const STATE = join(DATA, `loop-state.${C}.json`);
const LOG = join(DATA, `loop.${C}.log`);
const MARKET = join(DATA, 'cache', 'market.txt');
const TRAIN_MARKET = join(DATA, 'cache', 'market-train.txt');
// selection: 'train' (default), 'validation' or 'walkforward' (engine/evolve.mjs); EIDOS_SELECTION switches it
const SELECTION = ['train', 'validation', 'walkforward'].includes(process.env.EIDOS_SELECTION) ? process.env.EIDOS_SELECTION : 'train';
const INTERVAL_MIN = intervalMin(C);
const envNum = (k, d) => { const v = process.env[k]; return v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d; };

mkdirSync(DATA, { recursive: true });
/** Keep the log under 5 MB: rotate to .1, .2, .3. */
function rotate(path, max = 5 << 20, keep = 3) {
  try {
    if (!existsSync(path) || statSync(path).size < max) return;
    for (let i = keep - 1; i >= 1; i--) if (existsSync(`${path}.${i}`)) renameSync(`${path}.${i}`, `${path}.${i + 1}`);
    renameSync(path, `${path}.1`);
  } catch {}
}
/** The site's live progress panel (loop/lib/progress.mjs). */
const P = (patch, opts = {}) => publishProgress(patch, { log, ...opts });
let genStarted = Date.now();

function log(...a) {
  const line = `${new Date().toISOString()} [${C}] ${a.join(' ')}`;
  console.log(line);
  rotate(LOG);
  appendFileSync(LOG, line + '\n');
}

/** Test hook: EIDOS_CRASH_AT=<step> kills the process at that step (tests/crash-recovery.mjs). */
function crashPoint(step) {
  if (process.env.EIDOS_CRASH_AT === step) { log(`crash test: exiting at ${step}`); process.exit(86); }
}

const loadState = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {});
const saveState = (s) => writeFileSync(STATE, JSON.stringify(s, null, 1));

async function waitForSlot(conn, target) {
  for (;;) {
    const slot = await conn.getSlot('confirmed');
    if (slot >= target) return slot;
    await sleep(Math.min(30_000, Math.max(2_000, (target - slot) * 400)));
  }
}

/** Publish generation 0 (the seed pool) once, so the lineage has its root (loop/lib/genesis.mjs). */
async function ensureGenesis(conn, dep, st) {
  if (readGeneration(0)) return false;
  // a fresh checkout has no market file yet: fetch one before scoring the seed
  if (!existsSync(MARKET)) writeMarket(toSimInput(await observe((m) => log(m))), MARKET);
  const rec0 = genesisRecord({ cluster: C, dep, st, market: MARKET });
  writeGeneration(rec0);
  pqSign('generation 0', (at) => generationStatement(rec0, at));
  log('published generation 0');
  return true;
}

async function generation(conn, dep, authority) {
  const state = loadState();
  let st = await readPool(conn, dep.poolKey);
  if (!st) throw new Error('pool not found: run loop/setup.mjs first');
  // a new network's first start: show its seed on the site at once, before the first proposal's timelock
  if (await ensureGenesis(conn, dep, st)) { await progressIdle(); const d = deploySite(log); if (d.ok) log('site redeployed with generation 0'); }

  // Resume whatever an earlier run left half done. Every step below checks the chain first, so a
  // crash at any point (before or after a transaction lands) resumes without doing anything twice.
  const inf = state.inflight;
  if (inf && st.generation >= inf.gen) {
    if (st.genomeHex === inf.genomeHex) { log(`resuming generation ${inf.gen}: already active, publishing`); return finish(conn, dep, authority, inf); }
    saveState({ last: st.generation }); // an older record; the chain has moved on
  } else if (inf && st.pending?.genomeHex === inf.genomeHex) {
    log(`resuming generation ${inf.gen}: waiting for slot ${st.pending.eta}`);
    await publishCerts(inf.gen);
    P({ gen: inf.gen, phase: 'timelock', eta: Number(st.pending.eta), proposeTx: inf.proposeTx ?? null, proposedSlot: Number(st.pending.proposed), proposal: proposalOf(inf) }, { replace: true });
    return finish(conn, dep, authority, { ...inf, eta: Number(st.pending.eta), proposedSlot: Number(st.pending.proposed) });
  } else if (inf && !st.pending && st.generation === inf.gen - 1) {
    log(`resuming generation ${inf.gen}: proposing the verified genome again`);
    return proposeAndFinish(conn, dep, authority, inf);
  }
  if (st.pending) {
    // Only this loop's key can propose, so a stray proposal is ours from a run whose state was lost.
    log('cancelling a pending proposal with no local record');
    await send(conn, [cancelIx({ authority: authority.publicKey, pool: dep.poolKey, programId: dep.programIdKey })], [authority]);
    st = await readPool(conn, dep.poolKey);
  }

  const gen = st.generation + 1;
  log(`generation ${gen}: observe`);
  const t0 = Date.now();
  P({ gen, parentGen: st.generation, phase: 'observing', startedAt: new Date(t0).toISOString(), etaProposal: new Date(t0 + 4 * 60_000).toISOString() }, { replace: true });
  let sets;
  try {
    crashPoint('observe');
    if (process.env.EIDOS_OFFLINE === '1') throw new Error('offline run');
    sets = await observe((m) => log(m));
  } catch (e) {
    log(`observe failed (${e.message}); using cached market data`);
    sets = cached();
  }
  const inputs = toSimInput(sets);
  writeMarket(inputs, MARKET);
  // training from the archive once it reaches further back than the 72-hour file's training windows;
  // the held-out windows stay the latest slice of MARKET either way. EIDOS_ARCHIVE_TRAIN=0 turns it off.
  let trainMarket = null;
  if (process.env.EIDOS_ARCHIVE_TRAIN !== '0') {
    try {
      const t = archiveTraining(inputs);
      if (t) {
        writeFileSync(TRAIN_MARKET, t.text);
        trainMarket = TRAIN_MARKET;
        log(`training from the archive: ${t.markets.map((m) => `${m.id} ${m.hours} h${m.archive ? '' : ' (72-hour file)'}`).join(', ')}`);
      }
    } catch (e) { log(`archive training unavailable (${e.message.split('\n')[0]}); training on the 72-hour file`); }
  }

  const parent = decode(st.genome);
  const ancestors = [];
  for (let g = 0; g < gen; g++) {
    const r = readGeneration(g);
    if (r) ancestors.push(G.ofHex(r.genome));
  }
  // the replay's clock: mainnet's measured slot rate (the pool's signals decay per slot)
  let clock;
  P({ phase: 'measuring clock' }, { deploy: false });
  try { clock = await slotClock(conn, C); } catch (e) {
    const prev = readGeneration(gen - 1)?.clock;
    if (C !== 'mainnet' || !prev?.measuredAt) throw new Error(`could not measure the slot rate (${e.message}); nothing evolved`);
    clock = { ...prev, source: `${prev.source} (generation ${gen - 1}'s; measuring failed: ${e.message})` };
  }
  log(`generation ${gen}: evolve (replay clock ${clock.slotMs} ms a slot, ${clock.slotsPerMin} slots a minute: ${clock.source})`);
  const tEvolve = Date.now();
  P({ phase: 'evolving', clock: { slotMs: clock.slotMs, slotsPerMin: clock.slotsPerMin, source: clock.source } });
  const onProgress = (p) => {
    const frac = Math.max(0.02, (p.round + 1) / p.rounds);
    P({ phase: p.phase, search: p, etaProposal: new Date(tEvolve + (Date.now() - tEvolve) / frac + 30_000).toISOString() });
  };
  // "beat the AI" (loop/lib/community.mjs): the arena's eligible rules join the search as seeds
  let seeds = [];
  if (C === 'mainnet' && process.env.CALM_COMMUNITY !== '0') {
    try { seeds = await communitySeeds({ conn, liveVersion: st.generation + 1, log }); } catch (e) { log(`community: reading the arena's rules failed (${e.message.split('\n')[0]}); searching without them`); }
  }
  const res = await evolve({ market: MARKET, trainMarket, inputs, parent, ancestors, seed: gen * 7919 + Math.floor(Date.now() / 3.6e6), clock, log, onProgress, selection: SELECTION, seeds });
  for (const c of res.community || []) log(`community: ${c.genome.slice(0, 12)}… by ${c.author.slice(0, 4)}…${c.author.slice(-4)} trained ${c.train ?? '?'} bps/day, rank ${c.rank ?? '-'} of the final population`);
  P({
    phase: 'certifying',
    heldOut: { winner: res.winner.test?.score ?? null, parent: res.parent.test?.score ?? null, bestFlat: res.bestFlat.test?.score ?? null, train: res.winner.train?.score ?? null, origin: res.winner.origin },
    search: { evaluated: res.evaluated, rounds: res.rounds.length, claude: { proposed: (res.llm.calls || []).reduce((n, c) => n + c.candidates.length, 0), calls: (res.llm.calls || []).length } },
    etaProposal: new Date(Date.now() + 30_000).toISOString(),
  });
  // The family tree (loop/lib/tree.mjs): every run publishes its notable candidates and their parents,
  // whatever the outcome, to the tree store that /api/gt/tree reads. Never stops the loop.
  const liveRec = readGeneration(st.generation);
  const live = { hex: toHex(st.genome), version: st.generation + 1, cert: liveRec?.cert?.hash ?? null }; // version N = generation N-1, as the site counts
  const calls = res.llm?.calls || [];
  const claude = calls.length ? { calls: calls.length, model: res.llm.model ?? null, input: calls.reduce((k, c) => k + (c.usage?.input || 0), 0), output: calls.reduce((k, c) => k + (c.usage?.output || 0), 0) } : null;
  const tree = async (outcome, note = null, proposedHex = null) => {
    try {
      const nodes = cycleNodes(res, { cycle: null, created: new Date().toISOString(), live, outcome, proposedHex });
      const cycle = await publishCycle(C, { started: new Date(t0).toISOString(), outcome, note, nodes, live, evaluated: res.evaluated, claude });
      log(`tree: cycle ${cycle} published (${outcome}, ${nodes.length} nodes)`);
    } catch (e) { log(`tree: publishing failed (${e.message.split('\n')[0]})`); }
  };
  // The proposal gate, on data the search never scored. A generation is proposed only if
  //  - its best candidate beats the live rule on the held-out windows by at least CALM_GATE_MARGIN
  //    bps/day (default 1), so near-ties never ship; and
  //  - at least CALM_MIN_NEW_DATA_MIN minutes (default 120) of market data arrived after the data the
  //    live rule was chosen on, so frequent runs cannot keep re-testing the same windows until one
  //    wins by luck.
  // Otherwise nothing is proposed and the live rule stays.
  const margin = envNum('CALM_GATE_MARGIN', 1), minNew = envNum('CALM_MIN_NEW_DATA_MIN', 120);
  const dataEnd = Math.min(...inputs.map((m) => m.start + m.minutes.length * 60));
  const newMin = liveRec?.dataEnd ? Math.floor((dataEnd - liveRec.dataEnd) / 60) : Infinity;
  const [wTest, pTest] = [res.winner.test?.score, res.parent.test?.score];
  if (!(Number.isFinite(wTest) && Number.isFinite(pTest) && wTest >= pTest + margin)) {
    log(`held-out gate: best candidate ${wTest?.toFixed?.(2)} bps/day vs parent ${pTest?.toFixed?.(2)} (needs a ${margin} bps/day margin); nothing proposed`);
    await tree('rejected', `held out ${Number.isFinite(wTest) ? wTest.toFixed(2) : '?'} vs live ${Number.isFinite(pTest) ? pTest.toFixed(2) : '?'} bps/day; needs +${margin}`);
    const num = (v) => (Number.isFinite(v) ? +v.toFixed(4) : null);
    throw Object.assign(new Error('held-out gate: the best candidate did not beat its parent; nothing proposed'), {
      note: `Generation ${gen}'s challenger was rejected: it scored ${Number.isFinite(wTest) ? wTest.toFixed(2) : '?'} bps/day on held-out data against generation ${st.generation}'s ${Number.isFinite(pTest) ? pTest.toFixed(2) : '?'}, so generation ${st.generation} defends. Nothing changed on chain.`,
      // the record the lineage keeps of every rejected challenger (site/data/attempts.json)
      attempt: {
        gen, defender: st.generation, at: new Date().toISOString(), startedAt: new Date(t0).toISOString(), outcome: 'rejected', reason: 'held-out',
        heldOut: { challenger: num(wTest), defender: num(pTest), bestFlat: num(res.bestFlat.test?.score) },
        train: { challenger: num(res.winner.train?.score), defender: num(res.parent.train?.score), bestFlat: num(res.bestFlat.train?.score) },
        selection: res.selection?.method ?? null, validation: { challenger: res.winner.validation ?? null, defender: res.parent.validation ?? null },
        evaluated: res.evaluated, rounds: res.rounds.length, claude: (res.llm.calls || []).reduce((k, c) => k + c.candidates.length, 0),
        origin: res.winner.origin ?? null, genome: res.winner.genome ?? null,
      },
    });
  }
  if (newMin < minNew) {
    const note = `the challenger beat the live rule (${wTest.toFixed(2)} vs ${pTest.toFixed(2)} bps/day held out), but only ${newMin} minutes of new market data have arrived since version ${st.generation} was chosen; proposing waits for ${minNew}`;
    log(`data gate: ${note}`);
    await tree('waiting', note);
    throw Object.assign(new Error('data gate: not enough new market data; nothing proposed'), { note: `${note}. Nothing changed on chain.` });
  }
  let winnerHex = res.winner.genome;
  if (winnerHex === toHex(st.genome)) {
    const alt = res.leaderboard.find((x) => x.genome !== winnerHex);
    log('winner equals the live genome; taking the runner-up');
    winnerHex = alt.genome;
  }
  const bytes = fromHex(winnerHex);
  // the proposed rule's author: an arena rule's wallet, else the ai
  const seed = seeds.find((x) => x.hex === winnerHex) || null;
  const author = seed ? { wallet: seed.wallet, name: seed.name, hash: seed.hash, round: seed.round } : null;
  if (author) log(`community: the proposed rule is ${author.hash} by ${author.wallet}`);

  crashPoint('evolve');
  log(`generation ${gen}: verify (lake build ${certName(gen)})`);
  const cert = buildCert(gen, bytes);
  if (!cert.ok) {
    log(`certificate failed; nothing proposed\n${cert.log}`);
    await tree('failed', 'the Lean certificate did not build');
    throw new Error('certificate failed');
  }
  log(`certificate ${cert.name} ok in ${cert.seconds}s, sha256 ${cert.hash}`);
  P({ phase: 'difftest', cert: { name: cert.name, hash: cert.hash, seconds: cert.seconds, theorems: (cert.text.match(/^theorem /gm) || []).length } });
  const dt = difftest(gen);
  log(`difftest sample: ${dt.total ?? '?'} cases, ${dt.mismatches ?? '?'} mismatches`);
  if (!dt.ok) { await tree('failed', 'the differential test sample failed'); throw new Error('differential test sample failed; nothing proposed'); }
  P({ phase: 'proposing', difftest: { cases: dt.total, mismatches: dt.mismatches } });

  crashPoint('verify');
  const inflight = {
    gen,
    genomeHex: winnerHex,
    proposeTx: null,
    startedAt: new Date(t0).toISOString(),
    record: {
      gen, parentGen: st.generation, time: new Date().toISOString(), dataEnd, genome: winnerHex, brief: G.brief(G.ofHex(winnerHex)), author: author?.wallet ?? 'ai', ...(author ? { community: author } : {}),
      description: G.describe(G.ofHex(winnerHex), { slotMs: clock.slotMs }), origin: res.winner.origin, changes: res.changes, clock,
      scores: { winner: res.winner, parent: res.parent, bestFlat: res.bestFlat },
      evolution: { seed: res.seed, evaluated: res.evaluated, rounds: res.rounds, leaderboard: res.leaderboard },
      llm: res.llm, market: res.market, trace: res.trace,
      cert: { name: cert.name, hash: cert.hash, ok: cert.ok, seconds: cert.seconds, log: cert.log, theorems: theoremsOf(cert.text), samples: cert.samples },
      difftest: { cases: dt.total, mismatches: dt.mismatches, seconds: dt.seconds, seed: dt.seed, ops: dt.ops ?? null },
    },
  };
  saveState({ ...state, inflight });
  await tree('proposed', null, winnerHex);
  return proposeAndFinish(conn, dep, authority, inflight);
}

/** What the site needs to verify a proposal during its timelock: the genome and its certificate. */
function proposalOf(inf) {
  const r = inf.record || {};
  // the held-out and training scores, slim: the share page (/gen/N) and its challenger plate show them
  // while the proposal is in its timelock
  const test = (x) => (x?.test ? { test: { score: x.test.score ?? x.test }, ...(x.train ? { train: { score: x.train.score ?? x.train } } : {}) } : null);
  const sc = r.scores || {};
  return {
    genome: inf.genomeHex, parentGen: r.parentGen ?? inf.gen - 1, description: r.description ?? null,
    origin: r.origin ?? null, author: r.author ?? 'ai', slotMs: r.clock?.slotMs ?? null, llm: r.llm ? { used: Boolean(r.llm.used) } : null, time: r.time ?? null, changes: r.changes ?? [],
    scores: { winner: test(sc.winner), parent: test(sc.parent), bestFlat: sc.bestFlat ? { ...test(sc.bestFlat), description: sc.bestFlat.description ?? null } : null },
    cert: r.cert ? { name: r.cert.name, hash: r.cert.hash, theorems: r.cert.theorems?.length ?? null } : null,
  };
}

// Post-quantum signatures on what the loop publishes (site-src/pq.mjs). Never stops the loop.
function pqSign(what, statementFn, i) {
  try {
    const r = signAndPublish(statementFn(new Date().toISOString()), i);
    log(r ? `${what}: post-quantum signed (ML-DSA-65 + SLH-DSA), statement sha256 ${r.sha256}` : `${what}: no post-quantum key on this machine; published unsigned`);
  } catch (e) { log(`${what}: post-quantum signing failed: ${e.message}`); }
}

// The proposal's certificate: into the site's data folder, and into the tree store, where the site's
// /source/v<N>.lean reads it without a rebuild. Version N is generation N-1, as on /proof.
async function publishCerts(gen) {
  try { publishCert(gen); } catch (e) { log(`publishing the proposal's certificate failed: ${e.message}`); }
  try {
    await publishCertToStore(C, { version: gen + 1, gen, lean: readFileSync(certPath(gen), 'utf8') });
    log(`tree: certificate v${gen + 1} published`);
  } catch (e) { log(`tree: publishing certificate v${gen + 1} failed (${e.message.split('\n')[0]})`); }
}

async function proposeAndFinish(conn, dep, authority, inflight) {
  log(`generation ${inflight.gen}: propose`);
  pqSign(`proposal ${inflight.gen}`, (at) => proposalStatement({ cluster: C, programId: dep.programId, pool: dep.pool }, inflight, at));
  crashPoint('propose-before-send');
  // with the pool's one-time key account, a WOTS+ signature is staged first (loop/lib/wots-chain.mjs)
  const proposeTx = await wotsPropose(conn, {
    pool: dep.poolKey, programId: dep.programId, authority: authority.publicKey, gen: inflight.gen, log,
    genome: fromHex(inflight.genomeHex), cert: Buffer.from(inflight.record.cert.hash, 'hex'), send: (ixs) => send(conn, ixs, [authority]),
  });
  crashPoint('propose-after-send');
  const st = await readPool(conn, dep.poolKey);
  const next = { ...inflight, proposeTx, proposedSlot: Number(st.pending.proposed), eta: Number(st.pending.eta) };
  saveState({ ...loadState(), inflight: next });
  log(`proposed ${proposeTx}; timelock until slot ${next.eta}`);
  await publishCerts(inflight.gen);
  P({ gen: inflight.gen, phase: 'timelock', proposeTx, eta: next.eta, proposedSlot: next.proposedSlot, proposal: proposalOf(inflight) });
  return finish(conn, dep, authority, next);
}

async function finish(conn, dep, authority, inflight) {
  let st = await readPool(conn, dep.poolKey);
  let activateTx = inflight.activateTx ?? null;
  if (st.generation < inflight.gen) {
    crashPoint('timelock');
    await waitForSlot(conn, inflight.eta);
    log(`generation ${inflight.gen}: activate`);
    activateTx = await send(conn, [activateIx({ authority: authority.publicKey, pool: dep.poolKey, programId: dep.programIdKey })], [authority]);
    saveState({ ...loadState(), inflight: { ...inflight, activateTx } });
    crashPoint('activate-after-send');
    st = await readPool(conn, dep.poolKey);
  }
  const h = st.history.find((x) => x.generation === inflight.gen);
  if (st.generation !== inflight.gen || st.genomeHex !== inflight.genomeHex || st.cert !== inflight.record.cert.hash) {
    throw new Error('on-chain state does not match the activated generation');
  }
  const rec = {
    ...inflight.record,
    activatedAt: inflight.activatedAt || new Date().toISOString(),
    cert: { ...inflight.record.cert, onChain: st.cert },
    chain: {
      cluster: C, programId: dep.programId, pool: dep.pool, proposeTx: inflight.proposeTx, activateTx,
      proposedSlot: inflight.proposedSlot, eta: inflight.eta, activeSlot: h ? Number(h.slot) : Number(st.activeSince),
    },
  };
  crashPoint('publish');
  writeGeneration(rec);
  pqSign(`generation ${inflight.gen}`, (at) => generationStatement(rec, at));
  saveState({ last: inflight.gen, lastActivated: rec.activatedAt });
  try { await markLive(C, { hex: inflight.genomeHex, version: inflight.gen + 1, cert: inflight.record.cert.hash, author: rec.author ?? 'ai' }); log(`tree: version ${inflight.gen + 1} joined the trunk`); } catch (e) { log(`tree: marking version ${inflight.gen + 1} live failed (${e.message.split('\n')[0]})`); }
  log(`generation ${inflight.gen} live: ${activateTx}`);
  if (C === 'mainnet') {
    // a community rule shipped: its wallet joins the bounty's winners (paid by hand: tools/calm-bounty.mjs)
    if (rec.community) {
      try { if (await recordWinner({ version: inflight.gen + 1, gen: inflight.gen, author: rec.community, activateTx })) log(`bounty: version ${inflight.gen + 1} by ${rec.community.wallet} recorded as a winner`); } catch (e) { log(`bounty: recording the winner failed (${e.message.split('\n')[0]})`); }
    }
    // the arena's next round: the new live rule as its champion, on the data of the cycle that chose it
    try { await publishRound({ log }); } catch (e) { log(`challenge round: not published (${e.message.split('\n')[0]}); run node tools/challenge-data.mjs between runs`); }
  }
  P({ phase: 'idle', lastGen: inflight.gen, nextDue: new Date(genStarted + INTERVAL_MIN * 60_000).toISOString() }, { replace: true, deploy: false });
  // the site reads versions and the tree through its API: nothing to redeploy
  return { gen: inflight.gen, deployed: false };
}

/**
 * Low-balance watcher (devnet). The authority only pays fees; the treasury refills it, the faucet and
 * the mirror. When the treasury runs low it tries the proof-of-work faucet, then says so in the log.
 */
async function keepFunded(conn, log) {
  if (C === 'mainnet') return lowBalance(conn, log);
  if (C !== 'devnet') return;
  const pay = treasury();
  // a hard daily refill budget per key: someone draining the faucet with many wallets cannot drain the treasury
  const BUDGET = { authority: 0.1e9, faucet: 0.15e9 };
  const ledgerPath = join(DATA, `refills.${C}.json`);
  const ledger = (existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, 'utf8')) : []).filter((e) => Date.now() - e.at < 24 * 3600_000);
  const top = async (name, below, to) => {
    const k = keypair(name);
    const have = await conn.getBalance(k.publicKey);
    if (have >= below * 1e9 || pay.publicKey.equals(k.publicKey)) return;
    const need = Math.round(to * 1e9) - have;
    const spent = ledger.filter((e) => e.name === name).reduce((s, e) => s + e.lamports, 0);
    if (spent + need > BUDGET[name]) { log(`watcher: ${name} refills paused: ${spent / 1e9} SOL already sent in the last 24 h (budget ${BUDGET[name] / 1e9})`); return; }
    if ((await conn.getBalance(pay.publicKey)) < need + 0.01e9) { log(`watcher: ${name} is low (${have / 1e9} SOL) and the treasury cannot cover it`); return; }
    await send(conn, [SystemProgram.transfer({ fromPubkey: pay.publicKey, toPubkey: k.publicKey, lamports: need })], [pay]);
    ledger.push({ at: Date.now(), name, lamports: need });
    writeFileSync(ledgerPath, JSON.stringify(ledger));
    log(`watcher: topped ${name} up to ${to} SOL`);
  };
  await top('authority', 0.02, 0.06);
  await top('faucet', 0.1, 0.25);
  const t = await conn.getBalance(pay.publicKey);
  if (t < 0.15e9) {
    const got = await powClaim(conn, 0.3, log).catch((e) => { log(`watcher: pow failed: ${e.message.split('\n')[0]}`); return 0; });
    if (!got && Date.now() - (keepFunded.warned || 0) > 6 * 3600_000) {
      keepFunded.warned = Date.now();
      log(`watcher: treasury holds ${t / 1e9} SOL and the PoW faucets are empty; send devnet SOL to ${pay.publicKey.toBase58()}`);
    }
  }
}

/**
 * Mainnet: nothing refills the loop's key; it holds SOL only for its own fees (about 0.00001 SOL a
 * transaction, two per generation). Below 0.01 SOL it says so in the log and in the heartbeat, which the
 * service script and the owner can see.
 */
let lowWarned = 0;
async function lowBalance(conn, log) {
  const k = keypair('authority').publicKey;
  const bal = await conn.getBalance(k);
  low = bal < 10_000_000 ? bal : null;
  if (low != null && Date.now() - lowWarned > 6 * 3600_000) {
    lowWarned = Date.now();
    log(`low balance: the loop key ${k.toBase58()} holds ${bal / 1e9} SOL; send it about 0.05 SOL`);
  }
}
let low = null;

/** data/heartbeat.<cluster>.json: when the loop last checked in and when the next generation is due. */
function heartbeat(nextDue) {
  writeFileSync(join(DATA, `heartbeat.${C}.json`), JSON.stringify({ at: new Date().toISOString(), nextDue: new Date(nextDue).toISOString(), pid: process.pid, ...(low != null ? { lowBalanceLamports: low } : {}) }));
}

/** Between generations: the mirror bot keeps the pool's price near SOL/USD (EIDOS_MIRROR=0 turns it off). */
const ARCHIVE_EVERY = Number(process.env.EIDOS_ARCHIVE_MIN || 60) * 60_000;
let lastArchive = 0, lastBreedPull = 0, lastRealized = 0;
async function idle(conn, dep, until) {
  const every = Number(process.env.EIDOS_MIRROR_MIN || 5) * 60_000;
  const on = C === 'devnet' && process.env.EIDOS_MIRROR !== '0' && existsSync(join(KEYS, 'mirror.json'));
  if (on) await fundMirror(conn, dep, log).catch((e) => log(`mirror fund failed: ${e.message}`));
  await keepFunded(conn, log).catch((e) => log(`watcher failed: ${e.message.split('\n')[0]}`));
  while (Date.now() < until - 30_000) {
    // run by the service (tools/loop-service.ps1): when the site moves to another network
    // (tools/site-switch.mjs), stop between generations; the service starts the loop again on that network
    if (process.env.EIDOS_FOLLOW_SITE === '1' && siteCluster() !== C) { log(`the site now shows ${siteCluster()}: stopping so the service restarts the loop there`); process.exit(0); }
    if (on) await mirrorStep(conn, dep, log).catch((e) => log(`mirror step failed: ${e.message.split('\n')[0]}`));
    // the other pools (loop/lib/multipool.mjs): one step each, only in this idle time
    if (otherPools().length) await advancePools({ conn, authority: keypair('authority'), dep, log, until, difftest }).catch((e) => log(`other pools: ${e.message.split('\n')[0]}`));
    // the Fee Lab's example buttons (loop/lib/lab-warm.mjs): warm at the edge, with a snapshot for busy times
    await warmLab({ log }).catch((e) => log(`lab warm: ${e.message.split('\n')[0]}`));
    // the Fee Lab board (loop/lib/lab-board.mjs): once a day, a few minutes of paced reads, never
    // within 25 minutes of a run; a new board ships with its own deploy
    if (until - Date.now() > 25 * 60_000) {
      const b = await runBoard({ log }).catch((e) => { log(`lab board: ${e.message.split('\n')[0]}`); return null; });
      if (b) {
        // each row's bred result also stands as its pool's "Bred for this pool" result and in /lab/bred
        try { const n = publishBoard(b); writeIndex(); if (n) log(`lab board: ${n} bred result(s) published to their pools`); } catch (e) { log(`lab board: publishing bred results failed: ${e.message.split('\n')[0]}`); }
        const d = deploySite(log); if (d.ok) log('site redeployed with the new Fee Lab board');
      }
    }
    // "Bred for this pool" (loop/lib/breed-queue.mjs): requests pulled from the request logs every 10
    // minutes; queued pools bred here, at most 10 a day, never within 25 minutes of a run; results
    // ship with their own deploy
    if (C === 'mainnet' && Date.now() - lastBreedPull >= 10 * 60_000) {
      lastBreedPull = Date.now();
      await collectBreed().then((n) => { if (n) log(`breed queue: ${n} new request(s)`); }).catch(() => {});
    }
    if (C === 'mainnet' && until - Date.now() > 25 * 60_000) {
      const w = await runQueue({ log, until }).catch((e) => { log(`breed queue: ${e.message.split('\n')[0]}`); return []; });
      if (w.length) { const d = deploySite(log); if (d.ok) log(`site redeployed with ${w.length} bred result(s)`); }
    }
    // the realized fee (loop/lib/realized.mjs): the pool's own swaps since Gen I, read once an hour,
    // never within 10 minutes of a run; /data/realized.json ships with a deploy only when there are new swaps
    if (C === 'mainnet' && Date.now() - lastRealized >= 3600e3 && until - Date.now() > 10 * 60_000) {
      lastRealized = Date.now();
      const z = await runRealized({ log }).catch((e) => { log(`realized fee: ${e.message.split('\n')[0]}`); return null; });
      if (z?.added) { const d = deploySite(log); if (d.ok) log('site redeployed with the realized fee'); }
    }
    // the market archive (engine/archive.mjs): a light observe between generations, so its history
    // grows by the hour, not only at each run. Mainnet's loop only (the replay markets are the same
    // for every network), and never within 10 minutes of a run.
    if (C === 'mainnet' && process.env.EIDOS_ARCHIVE !== '0' && Date.now() - lastArchive >= ARCHIVE_EVERY && until - Date.now() > 10 * 60_000) {
      lastArchive = Date.now();
      await observe(() => {}).then(() => log('archive: markets observed between runs')).catch((e) => log(`archive observe: ${e.message.split('\n')[0]}`));
    }
    heartbeat(until);
    await sleep(Math.max(30_000, Math.min(every, 60_000, until - Date.now())));
  }
  await sleep(Math.max(0, until - Date.now()));
}

const HOLD_LOOP = join(ROOT, 'data', 'hold-loop');

async function main() {
  const args = process.argv.slice(2);
  const once = args.includes('--once');
  const n = args.includes('--generations') ? Number(args[args.indexOf('--generations') + 1]) : once ? 1 : Infinity;
  const dep = deployment();
  if (!dep) throw new Error(`no deployment for ${C}: run loop/setup.mjs`);
  writeDeployment(dep);
  rebuildLineage();
  if (otherPools().length) writePoolIndex();
  const conn = connection();
  const authority = keypair('authority');
  log(`loop start: pool ${dep.pool}, ${n === Infinity ? 'continuous' : n + ' generation(s)'}`);
  // Continuous mode after a restart: keep the hourly rhythm instead of starting a generation at once
  // (unless a proposal is in flight, which resumes immediately).
  if (n === Infinity && !loadState().inflight) {
    // from the later of the last activation and the last run's start (a run that proposed nothing
    // still sets the rhythm: the next one is due an interval after it started)
    const s0 = loadState(), due = Math.max(Date.parse(s0.lastActivated || 0), Date.parse(s0.lastRun || 0)) + INTERVAL_MIN * 60_000;
    if (Date.now() < due) {
      log(`next generation due ${new Date(due).toISOString()}`);
      P({ phase: 'idle', lastGen: loadState().last ?? null, nextDue: new Date(due).toISOString() }, { replace: true });
      await idle(conn, dep, due);
    }
  }
  for (let i = 0; i < n; i++) {
    // data/hold-loop pauses new generations (the process keeps running), e.g. while the program is
    // upgraded; a proposal already in its timelock is finished first, on the next run after the hold
    if (existsSync(HOLD_LOOP)) {
      log('held: data/hold-loop exists; no new generation until it is removed');
      while (existsSync(HOLD_LOOP)) await new Promise((r) => setTimeout(r, 30_000));
      log('hold removed');
    }
    const started = Date.now();
    genStarted = started;
    if (n === Infinity) saveState({ ...loadState(), lastRun: new Date(started).toISOString() });
    try {
      const r = await generation(conn, dep, authority);
      log(`done: generation ${r.gen}${r.deployed ? ', site redeployed' : ''}`);
    } catch (e) {
      log(`generation failed: ${e.message}`);
      if (e.attempt) recordAttempt(e.attempt, dep);
      P({ phase: 'idle', lastGen: loadState().last ?? null, failed: e.note || 'The last run stopped before proposing; nothing changed on chain.', nextDue: new Date(started + INTERVAL_MIN * 60_000).toISOString() }, { replace: true });
      if (n !== Infinity) process.exitCode = 1;
    }
    if (i + 1 < n && n !== Infinity) continue;
    if (n === Infinity) await idle(conn, dep, started + INTERVAL_MIN * 60_000);
  }
}

// Every rejected challenger, newest last, for the lineage view, the strip and /gen/N. Written before
// the idle progress state, so the same deploy carries both.
function recordAttempt(a, dep) {
  const f = join(ROOT, 'site', 'data', 'attempts.json');
  try {
    const all = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : [];
    all.push(a);
    writeFileSync(`${f}.tmp`, `${JSON.stringify(all, null, 1)}\n`);
    renameSync(`${f}.tmp`, f);
    log(`recorded the rejected challenger for generation ${a.gen} (${all.length} on record)`);
    const i = all.filter((x) => x.gen === a.gen).length;
    pqSign(`rejected challenger ${a.gen}`, (at) => rejectionStatement({ cluster: C, programId: dep.programId, pool: dep.pool }, a, at), i);
  } catch (e) { log(`recording the attempt failed: ${e.message}`); }
}

main().catch((e) => {
  log(`fatal: ${e.stack || e.message}`);
  process.exit(1);
});
