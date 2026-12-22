// the versions: a living web of fee rules. Every rule the search tested is a dot; a tweak hangs off
// one parent, a cross joins two, and rules carried from one search into the next tie the searches
// together, so the lineages cross into a web. Time runs along a glowing trunk, from the oldest
// version (its roots at the start) to now. The shipped versions sit on it and the live one pulses;
// each search blooms out from the trunk where it ran, lineages clustering, dead ends fading at the
// edges, and the line that led to each shipped version glows through its bloom. A challenger that
// was not enough better hangs as a struck-out red bud. New rules sprout as they are tested, a spark
// marks each new best, and a shipped version gets its moment. Replay plays the last day's growth in
// a few seconds. Hover or tap a dot for its detail, with its fee curve against its parent's; drag to
// pan, pinch or ctrl+scroll to zoom. The trunk runs across wide screens and up tall ones. Live data
// comes from /api/gt/tree (schema 1); the demo grows to the same shape.
import { $, el, svgEl, reduced, exUrl } from './ui.mjs';
import { feePct } from './fee-format.mjs';
import { decode, feeOf } from '../client/math.mjs';

// who wrote a version: the ai, or a wallet (author: { kind: 'wallet', address }, from /arena's bounty)
export const authorOf = (n) => { const a = n?.author; if (!a) return null; if (typeof a === 'string') return a !== 'ai' && a.length >= 32 ? a : null; return a.kind === 'wallet' && typeof a.address === 'string' ? a.address : null; };
const shortAddr = (a) => (a.length > 10 ? `${a.slice(0, 3)}\u2026${a.slice(-2)}` : a);

const TAU = Math.PI * 2;
const DAY = 86_400_000;
const ago = (ms) => {
  const s = Math.max(1, (Date.now() - ms) / 1000);
  return s < 90 ? `${Math.round(s)}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${(s / 3600).toFixed(s < 36000 ? 1 : 0)}h ago` : `${Math.round(s / 86400)}d ago`;
};
const fee = (x) => (x == null ? '·' : feePct(x * 1e4)); // x in percent, as the tree API gives it
const OPS = { mutation: 'a tweak of one parent', crossover: 'a cross of two parents', random: 'a fresh random rule', claude: 'a suggested rule', seed: 'the live rule' };
const STATUS = { live: 'live', retired: 'retired', proposed: 'proposed, in its waiting period', finalist: 'a finalist', rejected: 'a finalist, not enough better', tested: 'tested, never shipped' };
const hashU = (s) => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const jit = (s, k) => (hashU(`${s}:${k}`) % 100000) / 100000 - 0.5;
const iso = (t) => new Date(t).toISOString();
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const nfmt = (n) => Number(n).toLocaleString('en-US');
// the most a rule charges, over the volatility it reads
const peakOf = (g) => { const top = (g.vol?.at(-1)?.x || 20000) * 1.3; let m = 0; for (let i = 0; i <= 200; i++) m = Math.max(m, feeOf(g, Math.round((i / 200) * top), 0, 'a2b')); return m; };

/* ── the demo: the same schema, grown from a seeded search ──────────────────────────────────── */
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const hex12 = (s) => (hashU(`a${s}`).toString(16).padStart(8, '0') + hashU(`b${s}`).toString(16).padStart(8, '0')).slice(0, 12);
export function demoTree(now = Date.now(), live = 42) {
  const r = rng(4207), N = () => (r() + r() + r() - 1.5) * 1.6;
  const CYC = 120 * 60_000, FAST = 9 * 60_000, NOW = 10; // the loop's beat: a search every 2 hours
  // ten searches so far, the tenth running now at the demo's quick pace
  const cNow = now - 3.2 * 60_000;
  const startOf = (c) => cNow - (NOW - c) * CYC;
  const lenOf = (c) => (c < NOW ? CYC * 0.9 : FAST);
  // four versions shipped along the way, the last of them live; the other searches were turned away
  const SHIP = { 2: live - 3, 4: live - 2, 6: live - 1, 8: live };
  const OUT = { 1: 'rejected', 3: 'rejected', 5: 'waiting', 7: 'rejected', 9: 'rejected' };
  const nodes = [], cycles = [];
  const v0 = live - 4;
  const root = { id: hex12(`v${v0}`), parents: [], op: 'seed', cycle: 1, round: 0, score: 48.2, heldOut: 13.9, status: 'retired', version: v0, feeCalm: 0.14, feeMax: 7.5, created: iso(startOf(1) - 5 * 3600_000), joined: iso(startOf(1) - 4.6 * 3600_000), cert: hex12(`c${v0}`) + hex12(`d${v0}`) };
  nodes.push(root);
  let liveNode = root, elites = [];
  const trunk = [root.id];
  for (let c = 1; c <= NOW; c++) {
    const t0 = startOf(c), step = lenOf(c) / 21, mine = [];
    const add = (n, round, j, of) => {
      n.id = hex12(`${c}:${round}:${j}`); n.cycle = c; n.round = round;
      n.created = iso(t0 + round * step + (step * (j + 1)) / (of + 1));
      n.score = Math.round(Math.max(26, Math.min(70 + c * 4.2, n.score)) * 10) / 10; n.heldOut = null; n.status = 'tested'; n.version = null; n.cert = null;
      n.feeCalm = Math.max(0.04, Math.min(0.16, n.feeCalm)); n.feeMax = Math.max(4, Math.min(10, n.feeMax));
      nodes.push(n); mine.push(n);
      return n;
    };
    // round 0: fresh random rules in the first searches; later, tweaks of the last search's best,
    // which is what ties one search to the next
    const k0 = c <= 2 ? 8 + Math.floor(r() * 4) : 6 + Math.floor(r() * 3);
    for (let j = 0; j < k0; j++) {
      if (c <= 2) add({ parents: [], op: 'random', score: 36 + r() * 24, feeCalm: 0.05 + r() * 0.1, feeMax: 5 + r() * 5 }, 0, j, k0 + 2);
      else { const p = elites[j % elites.length]; add({ parents: [p.id], op: 'mutation', score: p.score - 3 + N() * 4, feeCalm: p.feeCalm + N() * 0.01, feeMax: p.feeMax + N() * 0.4 }, 0, j, k0 + 2); }
    }
    for (let j = 0; j < 2; j++) add({ parents: [liveNode.id], op: 'claude', score: liveNode.score - 6 + N() * 5, feeCalm: liveNode.feeCalm + N() * 0.02, feeMax: liveNode.feeMax - r() }, 0, k0 + j, k0 + 2);
    const pool = () => [liveNode, ...elites.slice(0, 4), ...mine].sort((a, b) => b.score - a.score).slice(0, 22);
    const pickP = () => { const p = pool(); return p[Math.floor(r() ** 1.25 * p.length)]; };
    for (let round = 1; round <= 20; round++) {
      const k = 5 + Math.floor(r() * 4);
      for (let j = 0; j < k; j++) {
        const u = r();
        if (u < 0.6) { const p = pickP(); add({ parents: [p.id], op: 'mutation', score: p.score + 0.9 + N() * 5.5, feeCalm: p.feeCalm + N() * 0.012, feeMax: p.feeMax + N() * 0.5 }, round, j, k); }
        else if (u < 0.95) { const a = pickP(); let b = pickP(); if (b === a) b = pool()[1]; add({ parents: [a.id, b.id], op: 'crossover', score: Math.max(a.score, b.score) * 0.62 + Math.min(a.score, b.score) * 0.38 + 1.4 + N() * 4.5, feeCalm: (a.feeCalm + b.feeCalm) / 2, feeMax: (a.feeMax + b.feeMax) / 2 }, round, j, k); }
        else add({ parents: [liveNode.id], op: 'claude', score: liveNode.score - 3 + N() * 6, feeCalm: liveNode.feeCalm + N() * 0.02, feeMax: liveNode.feeMax }, round, j, k);
      }
    }
    // the finalists, and what became of the best
    const challenged = liveNode;
    const outcome = c >= NOW ? 'running' : SHIP[c] ? 'proposed' : OUT[c];
    let note = null;
    if (c < NOW) {
      const fin = [...mine].sort((a, b) => b.score - a.score).slice(0, 4);
      fin.forEach((f) => { f.status = 'finalist'; f.heldOut = Math.round((f.score * 0.26 + N()) * 100) / 100; });
      const best = fin[0];
      if (SHIP[c]) {
        best.status = 'live'; best.version = SHIP[c];
        best.heldOut = Math.max(best.heldOut, (liveNode.heldOut ?? 0) + 1.6); best.cert = hex12(`c${SHIP[c]}`) + hex12(`d${SHIP[c]}`);
        best.joined = iso(t0 + lenOf(c) + 15 * 60_000);
        liveNode.status = 'retired';
        liveNode = best; trunk.push(best.id);
      } else if (outcome === 'rejected') {
        best.status = 'rejected';
        best.heldOut = Math.round(((challenged.heldOut ?? 10) + 0.1 + r() * 0.7) * 100) / 100;
        note = `held out ${best.heldOut.toFixed(2)} vs live ${(challenged.heldOut ?? 10).toFixed(2)} bps/day; needs +1`;
      } else note = 'the challenger beat the live rule, but waits for more new market data';
    }
    elites = [...mine].sort((a, b) => b.score - a.score).slice(0, 6);
    cycles.push({ cycle: c, started: iso(t0), finished: c < NOW ? iso(t0 + lenOf(c)) : null, outcome, note, nodes: mine.length, evaluated: 1580 + Math.floor(r() * 160), live: challenged.id, proposed: SHIP[c] ? liveNode.id : null, shipped: SHIP[c] ?? null });
  }
  return { schema: 1, cluster: 'demo', latestCycle: NOW, cycles, trunk, nodes, source: 'demo' };
}

/* ── the layout: a trunk through time, a bloom for each search ──────────────────────────────── */
// Coordinates are (u, v): u runs along the trunk, one step per search; v runs across it. Each
// search blooms from its point on the trunk, alternately to either side: a radial family tree, each
// lineage a wedge sized by how many tips it has. A rule hangs off its first parent in the same
// search; a rule whose parents are all elsewhere (a carried-over best, the live version) hangs off
// the trunk, and its other parents are drawn as threads across: that is the web.
/* ── the proof trail: each shipped version's chain of evidence, in order, each step linking to its
   proof on chain or in the published source. The tree API carries it per version (node.proof); until
   a step has happened it is drawn as still to come, never filled in. ── */
/* global __CALM_DEPLOYMENT__ */
const DEP_T = typeof __CALM_DEPLOYMENT__ === 'undefined' ? {} : __CALM_DEPLOYMENT__;
const sig8 = (s) => (s ? `${s.slice(0, 8)}…` : '');
const ppmPct = (ppm) => `${(ppm / 1e4).toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}%`;
const SHA = new Map();
const srcOf = (n) => n.proof?.cert?.path || `/source/v${n.version}.lean`;
async function hashSrc(path) {
  if (SHA.has(path)) return SHA.get(path);
  const p = fetch(path, { cache: 'force-cache' }).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject())).then((b) => crypto.subtle.digest('SHA-256', b))
    .then((d) => [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('')).catch(() => null);
  SHA.set(path, p);
  const h = await p;
  SHA.set(path, h);
  return h;
}
// the first swap a version priced: the pool's first trade inside its time in charge (the API's value wins)
let TRADES = null, tradesP = null;
const getTrades = () => (tradesP ||= fetch('/api/gt/chart', { cache: 'no-store' }).then((r) => r.json())
  .then((j) => (TRADES = (j?.trades || []).map((x) => ({ ...x, ms: x.t > 1e12 ? x.t : x.t * 1000 })).sort((a, b) => a.ms - b.ms))).catch(() => null));
function firstSwapOf(n) {
  if (!TRADES?.length || n.version == null) return null;
  const from = n.prevV?.retired ? Date.parse(n.prevV.retired) : -Infinity, to = n.retired ? Date.parse(n.retired) : Infinity;
  const x = TRADES.find((t) => t.ms >= from && t.ms < to);
  return x && x.sig && x.feePct != null ? { tx: x.sig, feePpm: Math.round(x.feePct * 1e4) } : null;
}
export function trailOf(n) {
  if (n.version == null) return [];
  const P = n.proof || {}, v = n.version, first = v === 1;
  const got = SHA.get(srcOf(n));
  const sha = P.cert?.sha256 || (typeof got === 'string' ? got : null);
  const live = n.status === 'live' || n.status === 'retired';
  const steps = [];
  steps.push({ k: 'certificate', short: 'certified', sub: `v${v}.lean`, done: true, v: `v${v}.lean${sha ? ` · sha256 ${sha.slice(0, 8)}…${sha.slice(-6)}` : ''}`, href: srcOf(n) });
  if (first) {
    const tx = P.opened?.tx || DEP_T.initTx || null;
    steps.push({ k: 'opened with the pool', short: 'opened', sub: 'with the pool', done: true, v: tx ? `tx ${sig8(tx)}${P.opened?.slot ? ` · slot ${Number(P.opened.slot).toLocaleString('en')}` : ''}` : DEP_T.pool ? `the pool\u2019s first rule · pool ${sig8(DEP_T.pool)}` : 'the pool\u2019s first rule', href: tx ? exUrl('tx', tx) : DEP_T.pool ? exUrl('address', DEP_T.pool) : null });
  } else {
    const pr = P.proposed;
    steps.push({ k: 'proposed', short: 'proposed', sub: pr?.wotsKey != null ? `key ${pr.wotsKey}` : 'in public', done: !!pr || live, v: pr ? `tx ${sig8(pr.tx)}${pr.wotsKey != null ? ` · wots+ key ${pr.wotsKey}` : ''}` : 'signed with a wots+ key', href: pr?.tx ? exUrl('tx', pr.tx) : null });
    const slots = P.timelock?.slots ?? DEP_T.timelockSlots ?? null;
    steps.push({ k: 'public wait', short: 'waited', sub: slots ? `${Number(slots).toLocaleString('en')} slots` : 'in public', done: !!P.activated || live, v: slots ? `${Number(slots).toLocaleString('en')} slots in public` : 'the waiting period', href: '/proof#f-wait' });
    const ac = P.activated;
    steps.push({ k: 'switched on', short: 'live', sub: ac?.slotsAfterEta != null ? `${ac.slotsAfterEta} slots after` : ac?.manual === false ? 'automatic' : 'on chain', done: !!ac || live, v: ac ? `slot ${Number(ac.slot).toLocaleString('en')}${ac.slotsAfterEta != null ? `, ${ac.slotsAfterEta} slots after the wait` : ''} · tx ${sig8(ac.tx)}${ac.manual === false ? ' · no manual step' : ''}` : live ? 'by the program, after the wait' : 'after the wait', href: ac?.tx ? exUrl('tx', ac.tx) : null });
  }
  const fs = P.firstSwap || firstSwapOf(n);
  steps.push({ k: 'first swap priced by it', short: '1st swap', sub: fs ? ppmPct(fs.feePpm) : 'to come', done: !!fs, v: fs ? `${ppmPct(fs.feePpm)} fee · fee_ppm ${fs.feePpm} in the log · tx ${sig8(fs.tx)}` : n.status === 'live' ? 'the next swap' : '·', href: fs?.tx ? exUrl('tx', fs.tx) : null });
  return steps;
}
function trailEls(n) {
  const steps = trailOf(n);
  if (!steps.length) return [];
  const link = (txt, href, cls) => {
    if (!href) return el('span', cls, txt);
    const a = el('a', cls, txt); a.href = href;
    if (/^https:/.test(href)) { a.target = '_blank'; a.rel = 'noopener'; }
    return a;
  };
  const head = el('p', 'vd-trail-h', 'proof trail');
  // simple: one line of linked steps
  const line = el('ol', 'vd-steps simple-only');
  line.style.setProperty('--n', String(steps.length));
  for (const st of steps) {
    const li = el('li', st.done ? 'done' : 'todo');
    li.append(el('i', 'vs-dot'), link(st.short, st.href, 'vs-k'), el('span', 'vs-s', st.sub || ''));
    line.append(li);
  }
  // pro: the full list, a step a row
  const ol = el('ol', 'vd-trail pro-only');
  for (const st of steps) {
    const li = el('li', st.done ? 'done' : 'todo');
    li.append(el('span', 'vt-k', st.k), link(st.v, st.href, 'vt-v'));
    ol.append(li);
  }
  const box = el('div', 'vd-trail-w');
  box.append(head, line, ol);
  return [box];
}
/* ── the gate's record: every search since the live version shipped had to beat it on unseen data
   by a set margin, and each one's result is kept. cycle.gate carries it when the tree API gives it;
   older records carry the same numbers in their note ("held out X vs live Y bps/day; needs +Z"). ── */
const CADENCE = 120 * 60_000; // the loop's beat (every 2 hours since 2026-12-21); /api/gt/tree's next.everyMin overrides it
export function gateOf(c, trunk = []) {
  if (!c) return null;
  const G = c.gate || {};
  const m = /held out ([\d.]+) vs live ([\d.]+)[^;]*; needs \+([\d.]+)/.exec(c.note || '');
  const heldBest = G.heldOut?.best ?? (m ? +m[1] : null), heldLive = G.heldOut?.live ?? (m ? +m[2] : null);
  const margin = G.margin ?? (m ? +m[3] : null);
  const tb = G.train?.best, tl = G.train?.live;
  const verdict = G.verdict === 'held' ? 'rejected' : G.verdict || (c.shipped != null ? 'shipped' : c.outcome === 'proposed' ? 'proposed' : c.outcome === 'rejected' ? 'rejected' : c.finished ? (c.outcome || 'done') : 'running');
  const shippedV = c.shipped ?? G.proposal?.version ?? null;
  const tx = G.proposal?.tx || (shippedV != null ? trunk.find((n) => n.version === shippedV)?.proof?.proposed?.tx : null) || null;
  return {
    cycle: c.cycle, at: Date.parse(c.finished || c.started) || null, scored: G.scored ?? c.evaluated ?? null,
    trainGain: tb != null && tl ? (tb / tl - 1) * 100 : null, liveV: trunk.find((n) => n.id === c.live)?.version ?? null, heldBest, heldLive, margin, verdict, shippedV, tx,
  };
}
// the searches with both sides measured on the same unseen trades, oldest first
export const scorePairs = (cycles = [], trunk = [], max = 24) => [...cycles]
  .filter((c) => c?.cycle != null).sort((x, y) => x.cycle - y.cycle).map((c) => gateOf(c, trunk))
  .filter((r) => Number.isFinite(r.heldBest) && Number.isFinite(r.heldLive))
  .map((r) => ({ cycle: r.cycle, best: r.heldBest, live: r.heldLive, margin: r.margin ?? 0, liveV: r.liveV, shippedV: r.shippedV, verdict: r.verdict }))
  .slice(-max);
// the searches that shipped a version but have no saved pair, so the chart can't draw them: said beside it
export const scoreGaps = (cycles = [], trunk = []) => [...cycles]
  .filter((c) => c?.cycle != null).sort((x, y) => x.cycle - y.cycle).map((c) => gateOf(c, trunk))
  .filter((r) => r.shippedV != null && !(Number.isFinite(r.heldBest) && Number.isFinite(r.heldLive)))
  .map((r) => ({ cycle: r.cycle, shippedV: r.shippedV }));
export const gapsText = (gaps, max = 24) => `up to ${max} searches are drawn, the latest ones.${gaps.length ? ` not drawn, because no such pair was saved: ${gaps.map((g) => `search ${g.cycle}, which shipped v${g.shippedV}`).join('; ')}.` : ''}`;
const signed = (v) => `${v < 0 ? '\u2212' : '+'}${Math.abs(v).toFixed(2)}`;
export const pairGap = (p) => signed(p.best - p.live);
export function pairText(p) {
  const v = p.liveV != null ? `v${p.liveV}` : 'the live rule';
  const end = p.verdict === 'shipped' ? `it shipped as v${p.shippedV}.` : p.verdict === 'proposed' ? 'it is proposed.' : `${v} stayed.`;
  return `search ${p.cycle}: its best scored ${p.best.toFixed(2)}, ${v} scored ${p.live.toFixed(2)}. that is ${pairGap(p)} bps a day; it needed +${p.margin}. ${end}`;
}
// "version 2 has held off 4,970 challengers in 3 searches": the searches run while it was live, none of them through the gate
export function gateRecord(cycles = [], trunk = [], now = Date.now(), next = null, rollup = null) {
  const live = [...trunk].reverse().find((n) => n.status === 'live') || null;
  const cs = [...cycles].filter((c) => c && c.cycle != null).sort((a, b) => a.cycle - b.cycle);
  const held = live ? cs.filter((c) => c.live === live.id && c.finished && c.shipped == null && c.outcome !== 'proposed') : [];
  const last = cs[cs.length - 1];
  const lastStart = last ? Date.parse(last.started) : NaN;
  // next.at is null while a proposal waits out its public wait: no next-search time then
  const beat = Number(next?.everyMin) > 0 ? Number(next.everyMin) * 60_000 : CADENCE;
  let nextAt = next ? (next.at ? Date.parse(next.at) : NaN) : Number.isFinite(lastStart) ? lastStart + beat : NaN;
  // the loop runs once a beat; a record more than two beats old means it is resting, so no promise
  if (Number.isFinite(lastStart) && now - lastStart > 2.5 * beat && !next?.at) nextAt = NaN;
  const running = last && !last.finished && now - lastStart < beat;
  return {
    live, version: live?.version ?? null,
    searches: rollup?.live?.version === live?.version && rollup?.heldSinceLive != null ? rollup.heldSinceLive : held.length,
    challengers: rollup?.live?.version === live?.version && rollup?.scoredSinceLive != null ? rollup.scoredSinceLive : held.reduce((s, c) => s + (Number(c.evaluated ?? c.gate?.scored) || 0), 0),
    running, nextMin: running || !Number.isFinite(nextAt) ? null : Math.max(0, Math.round((nextAt - now) / 60_000)),
    rows: cs.map((c) => gateOf(c, trunk)).reverse(),
  };
}
const fmtN = (v) => Number(v).toLocaleString('en');
const hhmm = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
function gateEls(rec) {
  const out = [];
  const line = el('p', 'gate-line');
  const b = (t) => el('b', '', t);
  if (rec.version != null && rec.searches) {
    line.append(`version ${rec.version} has held off `, b(fmtN(rec.challengers)), ` challengers in `, b(String(rec.searches)), rec.searches === 1 ? ' search' : ' searches');
  } else if (rec.version != null) line.append(`version ${rec.version} is live; no search has challenged it yet`);
  if (rec.running) line.append(el('span', 'gate-sep', '·'), el('span', 'gate-next live', 'a search is running now'));
  else if (rec.nextMin != null) line.append(el('span', 'gate-sep', '·'), el('span', 'gate-next', rec.nextMin <= 1 ? 'the next search starts any minute' : `the next search runs in ~${rec.nextMin} min`));
  out.push(line);
  if (!rec.rows.length) return out;
  const wrap = el('div', 'gate-tw pro-only');
  // one cell per column; a column with nothing in any row (training, until the API gives it) stays out
  const cells = (r) => {
    const gap = r.heldBest != null && r.heldLive != null ? r.heldBest - r.heldLive : null;
    const unseen = r.heldBest != null ? [`${r.heldBest.toFixed(2)} vs ${r.heldLive.toFixed(2)}`, gap != null ? el('span', gap >= (r.margin ?? 0) && gap > 0 ? 'g-up' : 'g-dn', ` ${gap >= 0 ? '+' : '\u2212'}${Math.abs(gap).toFixed(2)}`) : ''] : null;
    const word = r.verdict === 'rejected' ? (r.liveV != null ? `v${r.liveV} holds` : 'live holds') : r.verdict === 'shipped' ? `shipped v${r.shippedV}` : r.verdict === 'proposed' ? 'proposed' : r.verdict === 'running' ? 'running' : r.verdict === 'failed' ? 'no finalist' : r.verdict;
    let pill;
    if (r.tx) { pill = el('a', 'gv-pill', `${word} \u2197`); pill.href = exUrl('tx', r.tx); pill.target = '_blank'; pill.rel = 'noopener'; } else pill = el('span', 'gv-pill', word);
    return {
      search: `#${r.cycle}`, time: r.at ? hhmm(r.at) : null, scored: r.scored != null ? fmtN(r.scored) : null,
      train: r.trainGain != null ? `${r.trainGain >= 0 ? '+' : '\u2212'}${Math.abs(r.trainGain).toFixed(1)}%` : null,
      unseen, needs: r.margin != null ? `+${r.margin}` : null, pill,
    };
  };
  const rows = rec.rows.map((r) => ({ r, c: cells(r) }));
  const COLS = [['search', 'search', 'gc'], ['time', 'time', ''], ['scored', 'scored', 'n'], ['train', 'best, training', 'n'], ['unseen', 'unseen data: best vs live', 'n'], ['needs', 'needs', 'n']]
    .filter(([k]) => k === 'search' || rows.some(({ c }) => c[k] != null));
  const fill = (node, v) => { if (v == null) node.append('\u00b7'); else if (Array.isArray(v)) node.append(...v); else node.append(v); return node; };
  // wide: a table
  const t = el('table', 'gate-t');
  const head = el('tr');
  for (const [, h, cls] of COLS) head.append(el('th', cls === 'gc' ? '' : cls, h));
  head.append(el('th', '', 'verdict'));
  const th = el('thead'); th.append(head);
  const tb = el('tbody');
  for (const { r, c } of rows) {
    const tr = el('tr', `v-${r.verdict}`);
    for (const [k, , cls] of COLS) tr.append(fill(el('td', cls), c[k]));
    const vd = el('td', 'gv'); vd.append(c.pill); tr.append(vd);
    tb.append(tr);
  }
  t.append(th, tb);
  // narrow: a list, one search a card
  const ol = el('ol', 'gate-l');
  for (const { r, c } of rows) {
    const li = el('li', `v-${r.verdict}`);
    const top = el('p', 'gl-top');
    top.append(el('b', 'gc', c.search), el('span', 'gl-t', c.time || ''), c.pill.cloneNode(true));
    const meta = el('p', 'gl-m');
    for (const [k, h] of COLS) if (k !== 'search' && k !== 'time' && c[k] != null) { const sp = el('span', ''); sp.append(el('i', '', h === 'unseen data: best vs live' ? 'unseen' : h === 'best, training' ? 'training' : h), ' '); fill(sp, Array.isArray(c[k]) ? c[k].map((x) => (typeof x === 'string' ? x : x.cloneNode(true))) : c[k]); meta.append(sp); }
    li.append(top, meta);
    ol.append(li);
  }
  wrap.append(t, ol, el('p', 'gate-foot', 'bps a day for liquidity providers. training scores run high; what counts is unseen data, trading the search never saw. a challenger ships only if it beats the live version there by the margin.'));
  out.push(wrap);
  return out;
}
const RANK = { tested: 0, finalist: 1, rejected: 2, proposed: 3, retired: 4, live: 5 };
export const wave = (u) => 0.06 * Math.sin(u * 1.7 + 0.4) + 0.025 * Math.sin(u * 4.3 + 1.1);
function layout(nodes, cyclesIn, keep) {
  const byId = new Map();
  for (const n of nodes) {
    const o = byId.get(n.id);
    if (o) {
      // a later record of the same rule: keep its place, take its news (shipped, retired, scored on unseen data)
      if (n.version != null || (RANK[n.status] ?? 0) > (RANK[o.status] ?? 0) || (o.status === 'live' && n.status === 'retired')) o.status = n.status;
      Object.assign(o, { version: n.version ?? o.version, cert: n.cert ?? o.cert, proof: n.proof ?? o.proof, joined: n.joined ?? o.joined, retired: n.retired ?? o.retired, heldOut: n.heldOut ?? o.heldOut });
      continue;
    }
    byId.set(n.id, { ...n, t: Date.parse(n.created), kids: [], sub: [] });
  }
  const all = [...byId.values()].sort((a, b) => a.t - b.t || (a.cycle ?? 0) - (b.cycle ?? 0) || (a.round ?? 0) - (b.round ?? 0));
  all.forEach((n, i) => (n.ord = i));
  for (const n of all) { n.ps = (n.parents || []).map((p) => byId.get(p)).filter((p) => p && p !== n); for (const p of n.ps) p.kids.push(n); }
  const shipped = all.filter((n) => n.version != null).sort((a, b) => a.version - b.version);
  const root = shipped[0] || all[0];
  // the searches, in order: listed by the feed, or read off the rules
  const cyc = new Map();
  for (const c of cyclesIn || []) if (c?.cycle != null) cyc.set(c.cycle, { ...c });
  for (const n of all) if (n.cycle != null && !cyc.has(n.cycle)) cyc.set(n.cycle, { cycle: n.cycle, started: n.created });
  const C = [...cyc.values()].sort((a, b) => a.cycle - b.cycle);
  const cOf = new Map(C.map((c) => [c.cycle, c]));
  // older searches fold up: their finalists stay, the rest leave the picture
  const cut = C.length > keep ? C[C.length - keep].cycle : -Infinity;
  for (const n of all) n.hide = n !== root && n.version == null && n.status === 'tested' && n.cycle < cut;
  let u = 0;
  for (const c of C) { c.fold = c.cycle < cut; u += c.fold ? 0.25 : 1; c.u = u; }
  const L = u + 0.75;
  // the versions sit on the trunk, just after the search that found them
  root.pin = 0;
  for (const v of shipped) if (v !== root) {
    const c = C.find((x) => x.proposed === v.id) || cOf.get(v.cycle);
    v.pin = c ? c.u + (c.fold ? 0.12 : 0.55) : L - 0.3;
  }
  const anchors = C.map((c, i) => {
    c.side = i % 2 ? -1 : 1; c.R = c.fold ? 0.34 : 1.6; c.maxD = 1; c.n = 0;
    c.A = { id: `a:${c.cycle}`, anchor: true, c, tu: c.u, tv: wave(c.u), depth: 0, sub: [], t: Date.parse(c.started || '') || 0 };
    return c.A;
  });
  for (const n of all) {
    if (n.pin != null || n.hide) continue;
    const c = cOf.get(n.cycle) || C[0];
    if (!c) continue;
    n.c = c; c.n++;
    const p = n.ps.find((q) => q.c === c && q.ord < n.ord && !q.hide && q.pin == null);
    n.up = p || c.A;
    n.depth = n.up.depth + 1;
    c.maxD = Math.max(c.maxD, n.depth);
    n.up.sub.push(n);
  }
  // a lineage's share grows with the square root of its tips, so small lines still get room
  const tips = (n) => (n.w = n.sub.length ? Math.sqrt(n.sub.reduce((a, k) => a + tips(k) ** 2, 0)) + 0.6 : 1);
  const place = (n, a0, a1) => {
    n.a = (a0 + a1) / 2;
    let a = a0;
    const tot = n.sub.reduce((t, k) => t + k.w, 0);
    for (const k of n.sub) { const span = ((a1 - a0) * k.w) / tot; place(k, a, a + span); a += span; }
  };
  for (const c of C) if (c.A.sub.length) { tips(c.A); const mid = (c.side * Math.PI) / 2, half = c.fold ? 1.1 : 1.66; place(c.A, mid - half, mid + half); }
  for (const n of all) {
    if (n.pin != null) { n.tu = n.pin; n.tv = wave(n.pin); continue; }
    if (!n.c) continue;
    const c = n.c, k = n.depth / c.maxD;
    const rr = c.R * (0.1 + 0.9 * k ** 0.72) * (1 + 0.07 * jit(n.id, 1));
    const a = n.a + 0.035 * jit(n.id, 2);
    n.tu = c.A.tu + Math.cos(a) * rr; n.tv = c.A.tv + Math.sin(a) * rr;
    n.rk = k;
    c.ext = Math.max(c.ext ?? 0.4, c.side * (n.tv - c.A.tv));
  }
  const shown = all.filter((n) => n.tu != null && !n.hide);
  // every search tries far more rules than it keeps as dots: count them all
  for (const c of C) c.list = [];
  for (const n of all) if (n.pin == null) cOf.get(n.cycle)?.list.push(n);
  const rs = C.filter((c) => c.evaluated && c.list.length).map((c) => c.evaluated / c.list.length);
  const ratio = rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : 1;
  // the line of descent to each shipped version glows through its bloom
  const line = new Set();
  for (const v of shipped) {
    let p = v.ps.filter((q) => q.c && q.c.cycle === v.cycle).sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
    if (p) v.lineFrom = p;
    for (; p && !p.anchor; p = p.up) line.add(p);
  }
  // scores compare within a search
  const lo = new Map(), hi = new Map();
  for (const n of all) if (n.score != null) { const k = n.cycle; lo.set(k, Math.min(lo.get(k) ?? Infinity, n.score)); hi.set(k, Math.max(hi.get(k) ?? -Infinity, n.score)); }
  for (const n of all) { const a = lo.get(n.cycle), b = hi.get(n.cycle); n.q = n.score != null && b > a ? (n.score - a) / (b - a) : 0.5; }
  return { all, shown, byId, trunk: shipped, root, C, anchors, L, line, ratio };
}

/* ── the view ──────────────────────────────────────────────────────────────────────────────── */
export function renderVersions(src, { demo }) {
  const box = document.querySelector('.treebox');
  const cv = $('tree-cv');
  if (!box || !cv) return;
  const ctx = cv.getContext('2d');
  const tip = $('tree-tip');
  const still = reduced();
  // ?tree=real shows the search's published tree even on the demo site
  const realTree = new URLSearchParams(location.search).get('tree') === 'real';
  const fake = demo && !realTree;
  // the demo's tree is a simulation: its running version is "current", never "live"
  if (fake) STATUS.live = 'current (demo)';
  let data = null, T = null, W = 1, H = 1, dpr = 1, R = 1, raf = 0, inView = false, horiz = true, US = 1;
  let view = { x: 0, y: 0, k: 1 }, armed = false, sel = null, hover = null;
  let replay = null, shown = new Set(), cycBest = new Map(), firstPaint = true, lastT = 0;
  const fx = [];
  const keep = () => (innerWidth < 700 ? 7 : 12);

  async function load() {
    if (fake) {
      // the current version is the rule the rest of the page runs on: its fees come from that rule
      const d = demoTree(Date.now(), src.version);
      const lv = d.nodes.find((n) => n.status === 'live');
      if (lv && src.rule) { lv.feeCalm = feeOf(src.rule, 0, 0, 'a2b') / 1e4; lv.feeMax = peakOf(src.rule) / 1e4; }
      return d;
    }
    try {
      const r = await fetch('/api/gt/tree', { cache: 'no-store' });
      const j = await r.json();
      if (j?.nodes?.length) return { ...j, nodes: [...(j.trunkNodes || []), ...j.nodes] };
    } catch {}
    // no tree published yet: the trunk from the chain
    const vs = src.versions || [];
    return { schema: 1, nodes: vs.map((v) => ({ id: v.id, parents: v.parent ? [v.parent] : [], op: 'seed', cycle: 0, round: v.v, score: null, status: v.status, version: v.v, created: new Date(v.t).toISOString(), joined: new Date(v.t).toISOString(), cert: v.cert ?? null })), trunk: vs.map((v) => v.id), cycles: [] };
  }
  // the first record of a rule wins (it has its real parents; later searches list the live rule
  // again as a parentless seed); later records only update its status. Searches merge by number.
  function merge(j) {
    const cyc = new Map((data?.cycles || []).map((c) => [c.cycle, c]));
    for (const c of j.cycles || []) cyc.set(c.cycle, c);
    data = data ? { ...j, nodes: [...data.nodes, ...j.nodes], cycles: [...cyc.values()] } : j;
    const prev = T;
    T = layout(data.nodes, data.cycles, keep());
    // "growing now" only while the search is actually running: its last cycle under 45 minutes old
    { const last = Math.max(0, ...(data.cycles || []).map((c) => Date.parse(c.finished || c.started) || 0)), tn = document.querySelector('.tg-now'); if (tn) tn.hidden = !(last && Date.now() - last < 45 * 60_000); }
    orient(prev);
    counts();
    paintScore();
    paintGate();
  }
  // the gate's record, under the tree: a real record only, never the demo's
  function paintGate() {
    const g = $('gate');
    if (!g || !T) return;
    if (fake) { g.hidden = true; return; }
    const rec = gateRecord(data?.cycles || [], T.trunk, Date.now(), data?.next || null, data?.gateRollup || null);
    g.hidden = rec.version == null;
    $('gate-body')?.replaceChildren(...gateEls(rec));
  }
  // the trunk runs across a wide stage and up a tall one
  function orient(prev) {
    if (!T) return;
    horiz = W >= H * 1.05;
    US = horiz ? 1 : 0.68;
    const map = (n) => { n.tx = horiz ? n.tu : n.tv; n.ty = horiz ? -n.tv : -n.tu * US; };
    for (const n of T.shown) map(n);
    for (const A of T.anchors) map(A);
    for (const n of [...T.shown, ...T.anchors]) {
      // first paint: in place; later, a new rule grows out of its parent, and the rest glide to make room
      const o = prev && (prev.byId.get(n.id) || prev.anchors.find((a) => a.id === n.id));
      const from = !prev ? null : o?.x != null ? o : n.up && (prev.byId.get(n.up.id) || prev.anchors.find((a) => a.id === n.up.id));
      n.x = from?.x ?? n.tx; n.y = from?.y ?? n.ty;
    }
    // the box it fills: blooms, the roots, the trunk's tip and room for each search's label
    const P = [[-0.55, 0], [T.L, 0]];
    for (const n of T.shown) P.push([n.tu, n.tv]);
    for (const c of T.C) if (!c.fold) P.push([c.u, c.A.tv + c.side * ((c.ext ?? c.R) + 0.32)]);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [u, v] of P) { const x = horiz ? u : v, y = horiz ? -v : -u * US; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    T.fit = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, hw: Math.max(0.3, (x1 - x0) / 2), hh: Math.max(0.3, (y1 - y0) / 2) };
    fitTo();
  }

  function size() {
    const r = cv.getBoundingClientRect();
    dpr = Math.min(devicePixelRatio || 1, 2);
    W = Math.max(1, r.width); H = Math.max(1, r.height);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const was = horiz;
    orient(null);
    if (was !== horiz) view = { x: 0, y: 0, k: 1 };
    draw();
  }
  // fit the scene to the stage, clear of the counters, the legend and (on wide screens) the card
  let KX = 1, KY = 1, FX = 0, FY = 0, CX = 0, CY = 0;
  // on wide screens the card floats over the scene's right side: keep the tree clear of it
  const cardRight = () => {
    const d = $('vdetail');
    if (!d || getComputedStyle(d).position !== 'absolute') return 26;
    return Math.max(26, cv.getBoundingClientRect().right - d.getBoundingClientRect().left + 18);
  };
  // on a wide screen the web sits inside the page's column, clear of the left edge and the roots' reach
  const cardLeft = () => {
    const w = cv.closest('section')?.querySelector('.wrap');
    if (!w) return 26;
    return Math.max(26, w.getBoundingClientRect().left - cv.getBoundingClientRect().left + 56);
  };
  const insets = () => (horiz ? { l: 30, r: Math.max(cardRight() + 70, W * 0.3), t: 70, b: 134 } : { l: 12, r: 12, t: 84, b: 118 });
  function fitTo() {
    if (!T?.fit) return;
    const f = T.fit, ins = insets();
    const rx = Math.max(40, (W - ins.l - ins.r) / 2), ry = Math.max(40, (H - ins.t - ins.b) / 2);
    const kx = rx / f.hw, ky = ry / f.hh, k = Math.min(kx, ky);
    KX = horiz ? kx : Math.min(kx, k * 1.6); KY = Math.min(ky, k * (horiz ? 1.75 : 1.35));
    FX = f.cx; FY = f.cy; CX = ins.l + rx; CY = ins.t + ry;
    R = Math.min(KX, KY);
  }
  const px = (x) => CX + ((x - FX) * KX + view.x) * view.k;
  const py = (y) => CY + ((y - FY) * KY + view.y) * view.k;
  const sx = (n) => px(n.x);
  const sy = (n) => py(n.y);
  // a point on the trunk, on screen
  const tX = (u) => px(horiz ? u : wave(u));
  const tY = (u) => py(horiz ? -wave(u) : -u * US);
  const clock = () => (replay ? replay.at(performance.now()) : Date.now());
  const shipAt = (n) => Date.parse(n.joined || n.created);

  /* drawing */
  function drawTrunk(now, zk) {
    // it grows as the searches run: to just past the latest search that has started
    let end = 0.35;
    for (const c of T.C) if (c.A.t <= now) end = c.u + 0.5;
    for (const v of T.trunk) if (v.t <= now) end = Math.max(end, v.pin + 0.2);
    end = Math.min(T.L, end);
    // roots: a few tendrils back from the oldest version, fading into the deep
    ctx.lineCap = 'round';
    for (let k = 0; k < 7; k++) {
      const s = (k - 3) / 3, len = 0.42 + 0.14 * Math.abs(jit('root', k)) + 0.1 * (1 - Math.abs(s));
      const ex = -len, ev = s * 0.34 + 0.05 * jit('rv', k);
      const P = (u, v) => [px(horiz ? u : v), py(horiz ? -v : -u * US)];
      const [x0, y0] = P(0, wave(0)), [cx, cy] = P(-len * 0.45, ev * 0.25), [x1, y1] = P(ex, ev);
      for (const [w, a] of [[2.6, 0.1], [1, 0.32]]) {
        ctx.strokeStyle = `rgba(169, 203, 230, ${a})`; ctx.lineWidth = w * zk;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(cx, cy, x1, y1); ctx.stroke();
      }
    }
    // the trunk: an engraved ribbon, wide at the roots and tapering toward now
    const step = 0.035, pts = [];
    for (let u = 0; u <= end + 1e-6; u += step) pts.push(u);
    if (pts.length < 2) return;
    const wOf = (u) => (2.4 + 4.4 * (1 - u / T.L)) * zk;
    const Lft = [], Rgt = [];
    for (let i = 0; i < pts.length; i++) {
      const u = pts[i], x = tX(u), y = tY(u);
      const u2 = pts[Math.min(pts.length - 1, i + 1)], u1 = pts[Math.max(0, i - 1)];
      let dx = tX(u2) - tX(u1), dy = tY(u2) - tY(u1);
      const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
      const w = wOf(u);
      Lft.push([x - dy * w, y + dx * w]); Rgt.push([x + dy * w, y - dx * w]);
    }
    const spine = new Path2D();
    pts.forEach((u, i) => (i ? spine.lineTo(tX(u), tY(u)) : spine.moveTo(tX(u), tY(u))));
    ctx.strokeStyle = 'rgba(110, 155, 192, .13)'; ctx.lineWidth = 22 * zk; ctx.stroke(spine);
    ctx.strokeStyle = 'rgba(169, 203, 230, .12)'; ctx.lineWidth = 11 * zk; ctx.stroke(spine);
    const body = new Path2D();
    Lft.forEach(([x, y], i) => (i ? body.lineTo(x, y) : body.moveTo(x, y)));
    for (let i = Rgt.length - 1; i >= 0; i--) body.lineTo(Rgt[i][0], Rgt[i][1]);
    body.closePath();
    ctx.fillStyle = 'rgba(8, 22, 34, .92)'; ctx.fill(body);
    // hatching across it, like an engraving
    const hatch = new Path2D();
    for (let i = 0; i < pts.length - 1; i++) { hatch.moveTo(Lft[i][0], Lft[i][1]); hatch.lineTo(Rgt[i + 1][0], Rgt[i + 1][1]); }
    ctx.strokeStyle = 'rgba(169, 203, 230, .42)'; ctx.lineWidth = 0.7; ctx.stroke(hatch);
    const edges = new Path2D();
    Lft.forEach(([x, y], i) => (i ? edges.lineTo(x, y) : edges.moveTo(x, y)));
    Rgt.forEach(([x, y], i) => (i ? edges.lineTo(x, y) : edges.moveTo(x, y)));
    ctx.strokeStyle = 'rgba(214, 233, 246, .82)'; ctx.lineWidth = 1.1; ctx.stroke(edges);
    // the growing tip
    const ex = tX(end), ey = tY(end);
    const g = ctx.createRadialGradient(ex, ey, 0, ex, ey, 16 * zk);
    g.addColorStop(0, 'rgba(214, 233, 246, .55)'); g.addColorStop(1, 'rgba(214, 233, 246, 0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(ex, ey, 16 * zk, 0, TAU); ctx.fill();
  }

  function star(x, y, r) {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4 - Math.PI / 2, rr = i % 2 ? r * 0.36 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
    ctx.closePath();
  }
  // labels placed this frame: a label that would land on one already placed is left out, unless it must show
  let placed = [];
  function label(text, x, y, { size = 11, weight = 600, color = 'rgba(243, 240, 232, .88)', align = 'left', back = true, must = false } = {}) {
    size = Math.max(12, size);
    ctx.font = `${weight} ${size}px Inter, system-ui, sans-serif`;
    {
      const w0 = ctx.measureText(text).width, a0 = align === 'center' ? x - w0 / 2 : align === 'right' ? x - w0 : x;
      if (a0 < 14) x += 14 - a0; else if (a0 + w0 > W - 14) x -= a0 + w0 - (W - 14);
    }
    {
      const w = ctx.measureText(text).width, x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
      const r = [x0 - 4, y - size * 0.75, x0 + w + 4, y + size * 0.75];
      if (!must && placed.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])) return false;
      placed.push(r);
    }
    ctx.textAlign = align; ctx.textBaseline = 'middle';
    if (back) {
      const w = ctx.measureText(text).width, x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
      ctx.fillStyle = 'rgba(5, 14, 23, .7)'; ctx.beginPath(); ctx.roundRect?.(x0 - 5, y - size * 0.8, w + 10, size * 1.6, 5); ctx.fill();
    }
    // a dark halo round the letters, so a label reads cleanly over the trunk and the branches
    ctx.lineJoin = 'round'; ctx.lineWidth = W < 700 ? 5 : 4; ctx.strokeStyle = 'rgba(4, 12, 20, .92)'; ctx.strokeText(text, x, y);
    ctx.fillStyle = color; ctx.fillText(text, x, y);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    return true;
  }
  const shortNote = (c) => {
    const m = /held out ([\d.]+) vs (?:live )?([\d.]+)/.exec(c.note || '');
    const d = m ? Number(m[1]) - Number(m[2]) : null;
    return d != null ? `set aside · ${d >= 0 ? '+' : ''}${d.toFixed(2)}, needs +1` : 'set aside';
  };

  function draw() {
    if (!T) return;
    placed = [];
    const now = clock(), tnow = performance.now();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const vis = T.shown.filter((n) => n.t <= now);
    const newest = vis.length ? vis.at(-1).t : now;
    const g = (n) => (still ? 1 : Math.min(1, (now - n.t) / (replay ? replay.rate * 700 : 700)));
    // a spark when a rule beats the best so far in its search
    for (const n of vis) if (!shown.has(n.id)) {
      shown.add(n.id);
      if (n.score == null) continue;
      const b = cycBest.get(n.cycle);
      if (!firstPaint && b != null && n.score > b && fx.length < 40 && n.pin == null) fx.push({ kind: 'best', n, t: tnow });
      if (b == null || n.score > b) cycBest.set(n.cycle, n.score);
    }
    for (const n of T.trunk) if (!shown.has(`ship:${n.id}`) && shipAt(n) <= now) {
      shown.add(`ship:${n.id}`);
      if (!firstPaint && n.version != null && n !== T.root) fx.push({ kind: 'ship', n, t: tnow });
    }
    firstPaint = false;
    const ease = still ? 1 : 1 - Math.exp(-Math.min(0.25, (tnow - (lastT || tnow)) / 1000) * 7);
    lastT = tnow;
    for (const n of T.shown) { n.x += (n.tx - n.x) * ease; n.y += (n.ty - n.y) * ease; }
    for (const A of T.anchors) { A.x += (A.tx - A.x) * ease; A.y += (A.ty - A.y) * ease; }
    const zk = Math.max(1, Math.min(1.8, Math.sqrt(view.k)));
    const lw = Math.max(0.6, Math.min(1.4, view.k * 0.8));
    const fresh = newest - 3 * 60_000;
    // which rules went nowhere
    for (const n of vis) n.dead = n.pin == null && !T.line.has(n) && n.status === 'tested' && n.t < fresh && !n.kids.some((k) => k.t <= now && !k.hide);
    // the edges, batched by kind
    const P = { thread: new Path2D(), cross: new Path2D(), deadFar: new Path2D(), dead: new Path2D(), plain: new Path2D(), strong: new Path2D(), line: new Path2D(), aside: new Path2D() };
    const curve = (path, x0, y0, cx, cy, x1, y1, k) => {
      path.moveTo(x0, y0);
      if (k >= 1) path.quadraticCurveTo(cx, cy, x1, y1);
      else { const ax = x0 + (cx - x0) * k, ay = y0 + (cy - y0) * k, bx = cx + (x1 - cx) * k, by = cy + (y1 - cy) * k; path.quadraticCurveTo(ax, ay, ax + (bx - ax) * k, ay + (by - ay) * k); }
    };
    // a branch in a bloom: it bends round the bloom's centre, like a fan
    const branch = (p, n, path) => {
      const A = n.c.A, ax = sx(A), ay = sy(A);
      const x0 = sx(p), y0 = sy(p), x1 = sx(n), y1 = sy(n);
      const pr = Math.hypot(x0 - ax, y0 - ay), an = Math.atan2(y1 - ay, x1 - ax);
      curve(path, x0, y0, ax + Math.cos(an) * pr, ay + Math.sin(an) * pr, x1, y1, g(n));
    };
    // a thread to a parent elsewhere: a long, slack arc
    const thread = (p, n, path) => {
      const x0 = sx(p), y0 = sy(p), x1 = sx(n), y1 = sy(n), dx = x1 - x0, dy = y1 - y0;
      const s = jit(n.id + p.id, 3) > 0 ? 1 : -1;
      curve(path, x0, y0, (x0 + x1) / 2 - dy * 0.22 * s, (y0 + y1) / 2 + dx * 0.22 * s, x1, y1, g(n));
    };
    for (const n of vis) {
      if (n.pin != null) { if (n.lineFrom && n.lineFrom.t <= now && !n.lineFrom.hide) thread(n.lineFrom, n, P.line); continue; }
      const path = T.line.has(n) ? P.line : n.dead ? (n.rk > 0.62 ? P.deadFar : P.dead) : n.status !== 'tested' ? P.strong : P.plain;
      branch(n.up, n, path);
      for (const p of n.ps) if (p !== n.up && p.t <= now && !p.hide && p.x != null) (p.c === n.c ? branch : thread)(p, n, p.c === n.c ? P.cross : P.thread);
      if (n.status === 'rejected') { const A = n.c.A; P.aside.moveTo(sx(n), sy(n)); P.aside.lineTo(sx(A), sy(A)); }
    }
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(150, 190, 222, .075)'; ctx.lineWidth = lw * 0.8; ctx.stroke(P.thread);
    ctx.strokeStyle = 'rgba(150, 190, 222, .08)'; ctx.lineWidth = lw * 0.8; ctx.stroke(P.cross);
    ctx.strokeStyle = 'rgba(150, 190, 222, .05)'; ctx.lineWidth = lw * 0.8; ctx.stroke(P.deadFar);
    ctx.strokeStyle = 'rgba(150, 190, 222, .1)'; ctx.lineWidth = lw * 0.9; ctx.stroke(P.dead);
    ctx.strokeStyle = 'rgba(150, 190, 222, .2)'; ctx.lineWidth = lw; ctx.stroke(P.plain);
    ctx.strokeStyle = 'rgba(190, 220, 242, .42)'; ctx.lineWidth = lw * 1.3; ctx.stroke(P.strong);
    ctx.setLineDash([3, 4]); ctx.strokeStyle = 'rgba(229, 72, 77, .45)'; ctx.lineWidth = 1.1; ctx.stroke(P.aside); ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(169, 203, 230, .16)'; ctx.lineWidth = 7 * zk; ctx.stroke(P.line);
    ctx.strokeStyle = 'rgba(214, 233, 246, .78)'; ctx.lineWidth = 1.7 * zk; ctx.stroke(P.line);
    drawTrunk(now, zk);
    // the dots, by kind
    const rad = (n) => (1.1 + n.q * 1.7) * Math.max(0.8, Math.min(2.2, view.k));
    const dot = (list, fill, scale = 1) => { if (!list.length) return; ctx.fillStyle = fill; ctx.beginPath(); for (const n of list) { const k = g(n), r = rad(n) * scale * (k < 1 ? 0.4 + k * 0.9 : 1), x = sx(n), y = sy(n); ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU); } ctx.fill(); };
    const live = [], vers = [], deadFar = [], dead = [], tested = [], fin = [], rej = [], wait = [];
    for (const n of vis) {
      if (n.status === 'live') live.push(n);
      else if (n.pin != null) vers.push(n);
      else if (n.status === 'rejected') rej.push(n);
      else if (n.status === 'proposed') wait.push(n);
      else if (n.status === 'finalist') fin.push(n);
      else if (n.dead) (n.rk > 0.62 ? deadFar : dead).push(n);
      else tested.push(n);
    }
    dot(deadFar, 'rgba(120, 150, 175, .16)', 0.75);
    dot(dead, 'rgba(120, 150, 175, .34)', 0.8);
    dot(tested, 'rgba(150, 190, 222, .82)');
    // finalists: buds, a halo and a bright core (halos, not shadow blur: cheap on phones)
    dot(fin, 'rgba(169, 203, 230, .16)', 3.4);
    dot(fin, 'rgba(214, 233, 246, .95)', 1.35);
    // challengers set aside: a struck-out red bud
    for (const n of rej) {
      const x = sx(n), y = sy(n), r = 4.6 * zk;
      ctx.fillStyle = 'rgba(5, 14, 23, .85)'; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(229, 72, 77, .9)'; ctx.lineWidth = 1.2; ctx.stroke();
      const d = r * 0.6; ctx.beginPath(); ctx.moveTo(x - d, y - d); ctx.lineTo(x + d, y + d); ctx.moveTo(x + d, y - d); ctx.lineTo(x - d, y + d); ctx.stroke();
    }
    // in its waiting period: a dashed ring
    for (const n of wait) { ctx.setLineDash([2, 3]); ctx.strokeStyle = 'rgba(214, 233, 246, .9)'; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.arc(sx(n), sy(n), 6 * zk, 0, TAU); ctx.stroke(); ctx.setLineDash([]); }
    dot(wait, 'rgba(214, 233, 246, .95)', 1.5);
    // the versions on the trunk: a ring round a dot
    for (const n of vers) {
      const x = sx(n), y = sy(n), r = 5.6 * zk;
      ctx.fillStyle = 'rgba(5, 14, 23, .95)'; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(243, 240, 232, .95)'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = 'rgba(243, 240, 232, .95)'; ctx.beginPath(); ctx.arc(x, y, 1.7 * zk, 0, TAU); ctx.fill();
    }
    // the live version: a star that pulses
    for (const n of live) {
      const ph = still ? 0.5 : (tnow / 1600) % 1;
      const x = sx(n), y = sy(n), r = 9 * zk;
      ctx.strokeStyle = `rgba(169, 203, 230, ${(0.8 * (1 - ph)).toFixed(3)})`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, r + ph * 22, 0, TAU); ctx.stroke();
      const gg = ctx.createRadialGradient(x, y, 0, x, y, r * 3.2);
      gg.addColorStop(0, 'rgba(169, 203, 230, .45)'); gg.addColorStop(1, 'rgba(169, 203, 230, 0)');
      ctx.fillStyle = gg; ctx.beginPath(); ctx.arc(x, y, r * 3.2, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(214, 233, 246, .95)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, r * 1.1, 0, TAU); ctx.stroke();
      star(x, y, r); ctx.fillStyle = '#d6e9f6'; ctx.fill();
    }
    // the versions, named; each bloom, counted
    const across = (x, y, d) => (horiz ? [x, y - d] : [x + d, y]);
    for (const n of [...vers, ...live]) {
      if (n.version == null) continue;
      const x = sx(n), y = sy(n), isLive = n.status === 'live';
      const side = T.C.find((c) => c.u > n.pin)?.side ?? 1;
      const [lx, ly] = horiz ? [x, y + (side > 0 ? 22 : -38) * zk] : [x - side * 16 * zk, y];
      const al = horiz ? 'center' : side > 0 ? 'right' : 'left';
      const shownV = label(isLive ? `version ${n.version} · current${fake ? ' (demo)' : ''}` : `version ${n.version}`, lx, ly, { size: isLive ? 13 : 11.5, color: isLive ? '#d6e9f6' : 'rgba(243, 240, 232, .9)', align: al, must: isLive });
      if (shownV && n.feeCalm != null) label(`${fee(n.feeCalm)} when calm`, lx, ly + 15, { size: 10, weight: 500, color: 'rgba(169, 203, 230, .85)', align: al, back: false, must: true });
      // a version a person wrote (an /arena entry that shipped), named by its wallet
      const by = authorOf(n);
      // above the trunk the lines stack upward, so the name goes over the version's; below, under its fee
      const up = horiz && side <= 0;
      if (shownV && by) label(`written by ${shortAddr(by)}`, lx, up ? ly - 15 : ly + (n.feeCalm != null ? 29 : 15), { size: 10, weight: 650, color: '#e3c27a', align: al, back: false, must: true });
    }
    // on a wide screen the card hangs off its version by a leader line
    { const d = $('vdetail');
      if (horiz && sel && d && getComputedStyle(d).position === 'absolute') {
        const c = cv.getBoundingClientRect(), q = d.getBoundingClientRect(), x = sx(sel), y = sy(sel), x2 = q.left - c.left, y2 = Math.max(q.top - c.top + 28, Math.min(q.bottom - c.top - 28, y));
        if (x < x2 - 12) {
          ctx.strokeStyle = 'rgba(214, 233, 246, .6)'; ctx.lineWidth = 1.3; ctx.setLineDash([5, 4]);
          ctx.beginPath(); ctx.moveTo(x + 12, y); ctx.bezierCurveTo((x + x2) / 2, y, (x + x2) / 2, y2, x2 - 3, y2); ctx.stroke(); ctx.setLineDash([]);
          ctx.fillStyle = '#d6e9f6'; ctx.beginPath(); ctx.arc(x2 - 3, y2, 3, 0, TAU); ctx.fill();
        }
      } }
    // the searches' labels, stepped into rows where neighbours would collide
    const rows = new Map();
    for (const c of T.C) {
      if (c.fold || !(c.A.t <= now)) continue;
      const done = c.finished && Date.parse(c.finished) <= now;
      const nv = vis.reduce((a, n) => a + (n.c === c), 0);
      if (!nv) continue;
      const tu = c.u, tv = c.A.tv + c.side * ((c.ext ?? c.R) + 0.17);
      const x = px(horiz ? tu : tv);
      let y = py(horiz ? -tv : -tu * US);
      const al = horiz ? 'center' : c.side > 0 ? 'right' : 'left';
      if (horiz) {
        const hw = 72, side = rows.get(c.side) || []; rows.set(c.side, side);
        let r = 0;
        while (side.some((b) => b.r === r && Math.abs(b.x - x) < hw * 2 + 8)) r++;
        side.push({ x, r });
        y -= c.side * r * 30;
      }
      const x2 = horiz ? x : x + (c.side > 0 ? -2 : 2);
      const dy = (horiz ? -c.side : 1) * (W < 700 ? 15 : 14);
      const okT = label(`${nfmt(done && c.evaluated ? c.evaluated : Math.round(nv * T.ratio))} tested`, x2, y, { size: 11, weight: 600, color: 'rgba(214, 233, 246, .82)', align: al, back: false });
      let say = '';
      if (done) say = c.outcome === 'proposed' || c.shipped != null ? (c.shipped != null ? `found version ${c.shipped}` : 'found a better rule') : c.outcome === 'rejected' ? shortNote(c) : c.outcome === 'waiting' ? 'better · still collecting data' : '';
      else if (c === T.C.at(-1)) say = 'searching now';
      if (okT && say) label(say, x2, horiz ? y - dy : y + dy, { size: 10, weight: 500, color: c.outcome === 'rejected' && done ? 'rgba(240, 130, 134, .85)' : 'rgba(169, 203, 230, .7)', align: al, back: false });
    }
    // sparks for a new best, and a version's shipping moment
    for (let i = fx.length - 1; i >= 0; i--) {
      const f = fx[i], a = (tnow - f.t) / (f.kind === 'ship' ? 2600 : 1100);
      if (a >= 1) { fx.splice(i, 1); continue; }
      const x = sx(f.n), y = sy(f.n);
      if (f.kind === 'best') {
        ctx.strokeStyle = `rgba(255, 226, 160, ${(0.9 * (1 - a)).toFixed(3)})`; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(x, y, 4 + a * 26, 0, TAU); ctx.stroke();
        ctx.fillStyle = `rgba(255, 226, 160, ${(1 - a).toFixed(3)})`;
        for (let k = 0; k < 8; k++) { const t = (k / 8) * TAU + jit(f.n.id, k), d = 6 + a * 30; ctx.fillRect(x + Math.cos(t) * d - 1, y + Math.sin(t) * d - 1, 2, 2); }
      } else {
        ctx.strokeStyle = `rgba(214, 233, 246, ${(1 - a).toFixed(3)})`; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(x, y, 6 + a * 90, 0, TAU); ctx.stroke();
        ctx.globalAlpha = Math.min(1, (1 - a) * 2);
        label(`version ${f.n.version} shipped`, x, y - 34, { size: 14, color: 'rgb(243, 240, 232)', align: 'center', back: true, must: true });
        ctx.globalAlpha = 1;
      }
    }
    // the picked rule, and the lines to its parents
    for (const [n, c] of [[hover, 'rgba(255,255,255,.55)'], [sel, '#fff']]) if (n && n.t <= now && n.x != null) {
      ctx.strokeStyle = c; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(sx(n), sy(n), rad(n) * 2.2 + (n.pin != null ? 9 : 5), 0, TAU); ctx.stroke();
      if (n === sel) { ctx.strokeStyle = 'rgba(255,255,255,.4)'; for (const p of n.ps) if (p.x != null && !p.hide) { ctx.beginPath(); ctx.moveTo(sx(n), sy(n)); ctx.lineTo(sx(p), sy(p)); ctx.stroke(); } }
    }
    if (replay) {
      const k = replay.k(performance.now());
      if (k >= 1) { replay = null; $('tree-replay').textContent = replayLabel(); box.classList.remove('replaying'); counts(); }
      else $('tree-replay').textContent = `replaying · ${ago(now)}`;
    }
  }

  function frame() {
    raf = 0;
    if (!inView) return;
    draw();
    raf = requestAnimationFrame(frame);
  }

  /* the counter and the score line */
  const triedIn = (from, at) => {
    let s = 0;
    for (const c of T.C) {
      const fin = c.finished ? Date.parse(c.finished) : null;
      if (c.evaluated && fin && fin <= at) { if (fin > from) s += c.evaluated; continue; }
      s += Math.round(c.list.filter((n) => n.t > from && n.t <= at).length * T.ratio);
    }
    return s;
  };
  function counts() {
    if (!T) return;
    const at = Date.now();
    const win = span();
    const day = T.all.filter((n) => n.t <= at && n.t > at - win && n.version == null && n.status !== 'live');
    const shipped = T.trunk.filter((n) => n.version != null && shipAt(n) <= at && shipAt(n) > at - win);
    for (const e of document.querySelectorAll('#versions [data-span]')) e.textContent = spanText().replace(' hours', 'h').replace(/^(hour|day)$/, 'last $1');
    const lastPair = scorePairs(data?.cycles || [], T.trunk).at(-1);
    $('tg-tested').textContent = nfmt(triedIn(at - win, at));
    $('tg-shipped').textContent = String(shipped.length);
    $('tg-best').textContent = lastPair ? pairGap(lastPair) : '·';
    const vers = T.trunk.filter((n) => n.version != null);
    // versions are numbered from 0 or 1, all of them shipped
    const vn = vers.map((n) => n.version);
    const nv = vn.length ? Math.max(...vn) + (Math.min(...vn) === 0 ? 1 : 0) : 0;
    // day one: one version, and the search has only begun
    const first = nv <= 1;
    $('v-count').textContent = first ? 'version 1' : String(nv);
    if ($('v-word')) $('v-word').textContent = first ? '· the search starts now.' : 'versions';
    if ($('v-tail')) $('v-tail').hidden = first;
    $('v-tried').textContent = nfmt(triedIn(at - span(), at));
    $('v-span').textContent = spanText();
  }
  const span = () => { const t0 = T.all.find((n) => n !== T.root && n.version == null)?.t ?? Date.now() - 3600_000; return Math.max(3600_000, Date.now() - t0); };
  const spanText = () => { const h = span() / 3600_000; return h < 1.5 ? 'hour' : h < 23.5 ? `${Math.round(h)} hours` : 'day'; };
  const replayLabel = () => `replay the last ${spanText().replace(' hours', 'h')}`;
  /* each search's best rule against the live rule, on the same unseen trades. the trades change from
     search to search, so a pair can be compared and two pairs cannot: no line joins them */
  let scoreAt = null, scoreW = 0;
  function paintScore() {
    const box2 = $('score'), wrap = $('score-wrap');
    if (!box2 || !T) return;
    const ps = scorePairs(data?.cycles || [], T.trunk);
    if (ps.length < 2) { wrap.hidden = true; return; }
    wrap.hidden = false;
    if ($('score-gaps')) $('score-gaps').textContent = gapsText(scoreGaps(data?.cycles || [], T.trunk));
    const w = scoreW = Math.round(box2.clientWidth);
    if (!w) return; // the simple view hides it: the resize observer draws it once it shows
    const h = 210, L = 34, Rr = 14, tp = 14, bt = 26;
    // drawn as the lead over the live rule: 0 is the live rule on that search's own trades
    const all = ps.flatMap((p) => [p.best - p.live, 0, p.margin]);
    const pad = Math.max(0.3, (Math.max(...all) - Math.min(...all)) * 0.1), lo = Math.min(...all) - pad, hi = Math.max(...all) + pad;
    const X = (i2) => L + ((w - L - Rr) * (i2 + 0.5)) / ps.length, Y = (v) => tp + (1 - (v - lo) / (hi - lo)) * (h - tp - bt);
    const had = document.activeElement?.closest?.('#score');
    const g = svgEl('svg', { viewBox: `0 0 ${w} ${h}`, width: w, height: h, tabindex: 0, role: 'group', 'aria-label': 'each search: its best rule against the live rule on the same unseen trades. use the left and right arrow keys', 'aria-describedby': 'score-say' });
    const stepV = [1, 2, 5, 10, 20, 50].find((q) => (hi - lo) / q <= 5) || 100;
    for (let v = Math.ceil(lo / stepV) * stepV; v <= hi; v += stepV) {
      const t = svgEl('text', { class: 'sax', x: L - 8, y: Y(v) + 4, 'text-anchor': 'end' });
      t.textContent = v > 0 ? `+${v}` : v < 0 ? `\u2212${-v}` : '0';
      g.append(svgEl('line', { class: v === 0 ? 'szero' : 'sgrid', x1: L, x2: w - Rr, y1: Y(v), y2: Y(v) }), t);
    }
    const every = Math.ceil(ps.length / Math.max(2, Math.floor((w - L) / 46)));
    const marks = ps.map((p, i2) => {
      const x = X(i2), m = svgEl('g', { class: `spair${p.best > p.live ? ' up' : ''}${p.shippedV != null ? ' ship' : ''}` });
      const half = (w - L - Rr) / ps.length / 2;
      m.append(svgEl('line', { class: 'sbar', x1: x - half * 0.7, x2: x + half * 0.7, y1: Y(p.margin), y2: Y(p.margin) }),
        svgEl('line', { class: 'sstem', x1: x, x2: x, y1: Y(0), y2: Y(p.best - p.live) }),
        svgEl('circle', { class: 'slive', cx: x, cy: Y(0), r: 3.5 }), svgEl('circle', { class: 'sbest', cx: x, cy: Y(p.best - p.live), r: 5 }));
      if ((ps.length - 1 - i2) % every === 0) { const t = svgEl('text', { class: 'sax', x, y: h - 6, 'text-anchor': 'middle' }); t.textContent = `#${p.cycle}`; m.append(t); }
      g.append(m);
      return m;
    });
    let at = ps.findIndex((p) => p.cycle === scoreAt);
    const show = (i2, keep = true) => {
      at = Math.max(0, Math.min(ps.length - 1, i2));
      if (keep) scoreAt = at === ps.length - 1 ? null : ps[at].cycle; // null: follow the latest search
      marks.forEach((m, k) => m.classList.toggle('on', k === at));
      const words = pairText(ps[at]);
      if ($('score-say').textContent !== words) $('score-say').textContent = words;
    };
    const near = (e) => { const r = g.getBoundingClientRect(); show(Math.round(((e.clientX - r.left - L) / (w - L - Rr)) * ps.length - 0.5)); };
    g.addEventListener('pointermove', near);
    g.addEventListener('pointerdown', near);
    g.addEventListener('keydown', (e) => {
      const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: ps.length - 1 }[e.key];
      if (to == null) return;
      e.preventDefault(); show(to);
    });
    show(at < 0 ? ps.length - 1 : at, at >= 0);
    box2.replaceChildren(g);
    if (had) g.focus({ preventScroll: true });
  }
  if ($('score') && window.ResizeObserver) new ResizeObserver(() => { if (Math.abs($('score').clientWidth - scoreW) > 1) paintScore(); }).observe($('score'));

  /* the fee curve: the rule itself when the search published it, else a sketch from its two fees */
  const hexBytes = (h) => (typeof h === 'string' && /^[0-9a-f]+$/i.test(h) && h.length % 2 === 0 ? Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16)) : []);
  const rules = new Map(), cycReq = new Map();
  async function ruleOf(n) {
    if (!n) return null;
    if (rules.has(n.id)) return rules.get(n.id);
    if (n.status === 'live' && src.rule && (!demo || fake)) return src.rule;
    if (fake || n.cycle == null) return null;
    if (!cycReq.has(n.cycle)) cycReq.set(n.cycle, fetch(`/api/gt/tree?cycle=${n.cycle}`).then((r) => r.json()).then((j) => {
      for (const x of j?.nodes || []) if (x.rule && !rules.has(x.id)) { const g = decode(hexBytes(x.rule)); if (g) rules.set(x.id, g); }
    }).catch(() => {}));
    await cycReq.get(n.cycle);
    return rules.get(n.id) ?? null;
  }
  const sketch = (n) => {
    const lo = 0.12 + 0.22 * (hashU(n.id) % 1000) / 1000, hi = lo + 0.3 + (0.25 * (hashU(`${n.id}b`) % 1000)) / 1000;
    const a = n.feeCalm ?? 0.1, b = n.feeMax ?? 10;
    return (x) => a + (b - a) * smooth(lo, hi, x);
  };
  let curveTok = 0;
  async function paintCurve(n) {
    const fig = $('vd-curve'), say = $('vd-say');
    if (!fig) return;
    const tok = ++curveTok;
    const p = n.ps.find((q) => q.version != null) || n.ps[0] || null;
    const [g, gp] = await Promise.all([ruleOf(n), ruleOf(p)]);
    if (tok !== curveTok) return;
    let f, fp;
    if (g) {
      const xmax = Math.min(Math.max(g.vol.at(-1).x, gp?.vol.at(-1).x ?? 0) * 1.3, 1e6);
      f = (x) => feeOf(g, Math.round(x * xmax), 0, 'a2b') / 1e4;
      fp = p && (gp ? ((x) => feeOf(gp, Math.round(x * xmax), 0, 'a2b') / 1e4) : sketch(p));
    } else { f = sketch(n); fp = p && sketch(p); }
    const w = 300, h = 112, l = 4, b = 16, M = 64;
    const xs = Array.from({ length: M + 1 }, (_, i) => i / M);
    const ys = xs.map(f), yp = fp ? xs.map(fp) : null;
    // the axis runs to the 10% cap, drawn dashed: no version can pass it
    const top = 10.6;
    const X = (x) => l + x * (w - l * 2), Y = (y) => 6 + (1 - y / top) * (h - b - 6);
    const path = (v) => v.map((y, i) => `${i ? 'L' : 'M'}${X(xs[i]).toFixed(1)} ${Y(y).toFixed(1)}`).join(' ');
    const s = svgEl('svg', { viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': `its fee: ${fee(ys[0])} when calm, up to ${fee(Math.max(...ys))}` });
    s.append(svgEl('path', { d: `${path(ys)} L${X(1)} ${Y(0)} L${X(0)} ${Y(0)} Z`, class: 'vc-area' }));
    if (yp) s.append(svgEl('path', { d: path(yp), class: 'vc-parent' }));
    s.append(svgEl('path', { d: path(ys), class: 'vc-line' }), svgEl('line', { x1: X(0), x2: X(1), y1: Y(0), y2: Y(0), class: 'vc-axis' }), svgEl('line', { x1: X(0), x2: X(1), y1: Y(10), y2: Y(10), class: 'vc-cap' }));
    const t = (x, y, txt, anchor = 'start') => { const e = svgEl('text', { x, y, 'text-anchor': anchor, class: 'vc-t' }); e.textContent = txt; s.append(e); };
    t(X(0), h - 3, 'calm'); t(X(1), h - 3, 'panic →', 'end'); t(X(0) + 2, Y(10) - 3, '10% cap');
    if (yp) t(X(0.5), h - 3, 'dashed: its parent', 'middle');
    fig.replaceChildren(s);
    const pk = Math.max(...ys);
    say.textContent = `${fee(ys[0])} when the market is quiet, up to ${fee(pk)} when it panics. 10% is the cap no version can pass${pk < 9.95 ? `; this one peaks at ${fee(pk)}` : ''}.`;
  }

  /* the detail card */
  function pick(n) {
    if (!n) return;
    sel = n;
    const d = $('vdetail');
    d.dataset.status = n.status;
    $('vd-title').textContent = n.version != null ? `version ${n.version}` : ['finalist', 'rejected', 'proposed'].includes(n.status) ? 'a finalist' : 'a candidate';
    $('vd-status').textContent = STATUS[n.status] || n.status;
    // simple mode says when; pro adds which search and round
    const pro = document.documentElement.dataset.view === 'pro';
    $('vd-when').textContent = n.version != null ? (n.status === 'live' ? `since ${ago(shipAt(n))}` : `shipped ${ago(shipAt(n))}`) : `tested ${ago(n.t)}${n.cycle && pro ? `, search ${n.cycle}, round ${n.round}` : ''}`;
    if (n.version != null && authorOf(n)) $('vd-when').textContent += ` \u00b7 written by ${shortAddr(authorOf(n))}`;
    const rows = $('vd-rows');
    rows.replaceChildren();
    const row = (k, v, pro) => { const r = el('div', pro ? 'pro-only' : ''); r.append(el('dt', '', k), el('dd', '', v)); rows.append(r); };
    if (n.score != null) row('training score', `${n.score.toFixed(1)} bps a day`, true);
    if (n.heldOut != null) row('on unseen data', `${n.heldOut.toFixed(1)} bps a day`, true);
    row('made by', OPS[n.op] || n.op, true);
    {
      const r = el('div', 'pro-only'), dd = el('dd', 'vd-parents');
      r.append(el('dt', '', n.ps.length > 1 ? 'two parents' : 'parent'), dd);
      if (!n.ps.length) dd.textContent = n.pin != null && n === T.root ? 'the first version here' : 'none, a fresh start';
      n.ps.forEach((p, i) => {
        if (i) dd.append(' + ');
        const b = el('button', 'vd-link', who(p, n));
        b.type = 'button';
        b.onclick = () => { pick(p); if (still) draw(); };
        dd.append(b);
      });
      rows.append(r);
    }
    if (n.kids.length) row('children', String(n.kids.length), true);
    if (n.cert && (demo || n.version == null)) row('certificate', `${n.cert.slice(0, 16)}…`, true);
    if (!demo && n.version != null) n.prevV = T.trunk.find((x) => x.version === n.version - 1) || null;
    $('vd-trail')?.replaceChildren(...(demo ? [] : trailEls(n)));
    if (!demo && n.version != null) {
      const again = (ok) => { if (ok && sel === n) $('vd-trail')?.replaceChildren(...trailEls(n)); };
      if (!n.proof?.cert?.sha256 && typeof SHA.get(srcOf(n)) !== 'string') hashSrc(srcOf(n)).then(again);
      if (!n.proof?.firstSwap && !TRADES) getTrades().then(again);
    }
    const a = $('vd-proof');
    a.hidden = n.version == null;
    const own = !demo && n.version >= 1;
    a.href = own ? `/source/v${n.version}.lean` : '/proof#fee-rule';
    a.textContent = own ? `v${n.version}.lean, its proof →` : 'how every version is proven →';
    paintCurve(n);
    if (still) draw();
  }
  // a rule, in words: a version, a finalist of some search, or a rule from a round
  function who(p, from) {
    if (p.version != null) return `version ${p.version}`;
    if (['finalist', 'rejected', 'proposed'].includes(p.status)) return `a search ${p.cycle} finalist`;
    if (p.cycle === from?.cycle) return `a round ${p.round} rule`;
    return `a rule from search ${p.cycle}`;
  }
  function nearest(qx, qy, max = 16) {
    if (!T) return null;
    const now = clock();
    let best = null, bd = max * max;
    for (const n of T.shown) {
      if (n.t > now) continue;
      const d = (sx(n) - qx) ** 2 + (sy(n) - qy) ** 2 - (n.pin != null ? 60 : 0);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }
  function showTip(n, qx, qy) {
    if (!n) { tip.hidden = true; return; }
    tip.replaceChildren(
      el('b', '', n.version != null ? `version ${n.version}` : STATUS[n.status] || n.status),
      el('span', '', `${fee(n.feeCalm)} when calm${n.score != null ? ` · training score ${n.score.toFixed(1)}` : ''}`),
      el('span', 'm', `${OPS[n.op] || n.op}${n.ps.length ? `, from ${n.ps.map((p) => who(p, n)).join(' + ')}` : ''}`),
    );
    tip.hidden = false;
    const left = Math.min(W - 240, Math.max(8, qx + 14)), top = Math.max(8, qy - 76);
    tip.style.transform = `translate(${left.toFixed(0)}px, ${top.toFixed(0)}px)`;
  }

  /* pan and zoom: the wheel only once the tree is clicked (or with ctrl/cmd), drag to pan, pinch */
  const clampView = () => {
    view.k = Math.max(1, Math.min(10, view.k));
    const mx = (W / 2) / view.k + W * 0.1, my = (H / 2) / view.k + H * 0.1;
    view.x = Math.max(-mx, Math.min(mx, view.x)); view.y = Math.max(-my, Math.min(my, view.y));
    if (view.k <= 1.001) { view.x = 0; view.y = 0; }
    cv.style.touchAction = view.k > 1.02 ? 'none' : 'pan-y';
    box.classList.toggle('zoomed', view.k > 1.02);
  };
  function zoomAt(qx, qy, f) {
    const wx = (qx - CX) / view.k - view.x, wy = (qy - CY) / view.k - view.y;
    view.k *= f; clampView();
    view.x = (qx - CX) / view.k - wx; view.y = (qy - CY) / view.k - wy; clampView();
    if (still) draw();
  }
  cv.addEventListener('wheel', (e) => {
    if (!armed && !e.ctrlKey && !e.metaKey) { box.classList.add('hint-on'); clearTimeout(box._h); box._h = setTimeout(() => box.classList.remove('hint-on'), 1400); return; }
    e.preventDefault();
    const r = cv.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0022));
  }, { passive: false });
  let drag = null, tipT = 0;
  const pts = new Map();
  cv.addEventListener('pointerdown', (e) => {
    armed = true; box.classList.add('armed');
    const r = cv.getBoundingClientRect();
    pts.set(e.pointerId, [e.clientX - r.left, e.clientY - r.top]);
    if (pts.size === 1) drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: 0, pid: e.pointerId };
    if (e.pointerType === 'mouse' || view.k > 1.02 || pts.size > 1) { e.preventDefault(); cv.setPointerCapture?.(e.pointerId); }
  });
  cv.addEventListener('pointermove', (e) => {
    const r = cv.getBoundingClientRect();
    const qx = e.clientX - r.left, qy = e.clientY - r.top;
    if (pts.size === 2 && pts.has(e.pointerId)) {
      const [a, b] = [...pts.values()];
      const d0 = Math.hypot(a[0] - b[0], a[1] - b[1]);
      pts.set(e.pointerId, [qx, qy]);
      const [c, d] = [...pts.values()];
      const d1 = Math.hypot(c[0] - d[0], c[1] - d[1]);
      if (d0 > 0) zoomAt((c[0] + d[0]) / 2, (c[1] + d[1]) / 2, d1 / d0);
      drag = null;
      return;
    }
    if (drag && drag.pid === e.pointerId && (e.pointerType === 'mouse' ? e.buttons & 1 : view.k > 1.02)) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
      if (view.k > 1.02) { view.x = drag.vx + dx / view.k; view.y = drag.vy + dy / view.k; clampView(); if (still) draw(); }
    }
    if (e.pointerType === 'mouse' && !(e.buttons & 1)) { hover = nearest(qx, qy); showTip(hover, qx, qy); cv.style.cursor = hover ? 'pointer' : view.k > 1.02 ? 'grab' : 'default'; if (still) draw(); }
  });
  const up = (e) => {
    const r = cv.getBoundingClientRect();
    const qx = e.clientX - r.left, qy = e.clientY - r.top;
    if (drag && drag.pid === e.pointerId && drag.moved < 6) { const n = nearest(qx, qy, e.pointerType === 'mouse' ? 16 : 26); if (n) { pick(n); if (e.pointerType !== 'mouse') { showTip(n, qx, qy); clearTimeout(tipT); tipT = setTimeout(() => (tip.hidden = true), 2600); } } }
    pts.delete(e.pointerId);
    if (!pts.size) drag = null;
  };
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', (e) => { pts.delete(e.pointerId); drag = null; });
  cv.addEventListener('pointerleave', (e) => {
    if (e.pointerType !== 'mouse') return;
    // releasing pointer capture can send a leave while the pointer is still over the tree
    const r = cv.getBoundingClientRect();
    if (e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom) return;
    hover = null; tip.hidden = true; armed = false; box.classList.remove('armed');
  });
  // two fingers on the tree zoom it, never the page
  cv.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  cv.addEventListener('dblclick', (e) => { const r = cv.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, 2); });
  $('tz-in').onclick = () => zoomAt(CX, CY, 1.6);
  $('tz-out').onclick = () => zoomAt(CX, CY, 1 / 1.6);
  $('tz-fit').onclick = () => { view = { x: 0, y: 0, k: 1 }; clampView(); if (still) draw(); };
  // keyboard: arrows step through the shipped versions
  box.tabIndex = 0;
  box.addEventListener('keydown', (e) => {
    if (!T || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const tr = T.trunk;
    const i = Math.max(0, tr.indexOf(sel));
    pick(tr[Math.max(0, Math.min(tr.length - 1, i + (e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : -1)))]);
  });

  /* replay: the last day's growth in nine seconds */
  // from: how much of the span is already grown when it starts (the first view starts well formed)
  const startReplay = (ms = 9000, from = 0) => {
    if (!T || still) return;
    const t0 = Date.now() - span() * (1 - from), t1 = Date.now(), s0 = performance.now();
    replay = { rate: (t1 - t0) / ms, k: (t) => Math.min(1, (t - s0) / ms), at: (t) => t0 + (t1 - t0) * Math.min(1, ((t - s0) / ms) ** 1.15) };
    box.classList.add('replaying');
    shown = new Set(T.all.filter((n) => n.t <= t0).map((n) => n.id));
    for (const n of T.trunk) if (shipAt(n) <= t0) shown.add(`ship:${n.id}`);
    cycBest = new Map();
    for (const n of T.all) if (n.t <= t0 && n.score != null && !(cycBest.get(n.cycle) >= n.score)) cycBest.set(n.cycle, n.score);
  };
  $('tree-replay').onclick = () => startReplay(9000);

  (async () => {
    merge(await load());
    size();
    pick(T.all.find((n) => n.status === 'live') || T.trunk.at(-1) || T.all.at(-1));
    $('tree-replay').textContent = replayLabel();
    if (still) { $('tree-replay').hidden = true; new ResizeObserver(() => size()).observe(cv); return; }
    new ResizeObserver(() => size()).observe(cv);
    // the first time it comes into view, it grows from the first version to now in six seconds
    let grown = false;
    new IntersectionObserver((es) => {
      inView = es[0].isIntersecting;
      if (inView && !grown) { grown = true; startReplay(5000, 0.45); }
      if (inView && !raf) raf = requestAnimationFrame(frame);
    }, { threshold: 0.2 }).observe(cv);
    // the counter keeps up; live mode picks up new searches as they are published
    setInterval(() => { if (!replay) counts(); }, 5000);
    setInterval(paintGate, 30_000);
    setInterval(async () => {
      if (fake) { paintScore(); return; }
      try {
        const r = await fetch(`/api/gt/tree?since=${data.latestCycle ?? 0}`, { cache: 'no-store' });
        const j = await r.json();
        if (j?.nodes?.length) { const keepSel = sel?.id; merge({ ...j, nodes: [...(j.trunkNodes || []), ...j.nodes] }); sel = T.byId.get(keepSel) || sel; }
      } catch {}
    }, demo ? 60_000 : 90_000);
  })();
}
