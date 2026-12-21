// "Beat the AI": /api/gt/challenge. A visitor's fee rule, scored by the loop's own simulator on the loop's
// own data, against the live champion (mainnet).
//   GET  /api/gt/challenge          the round: its data, the champion (rule, scores, fees), the bar, limits
//   POST /api/gt/challenge          { rule, round?, name?, ... } -> the rule's train and held-out scores, its lead over the
//                                   champion against the +1 bps/day bar the loop's gate uses, its fees, its rank
//   GET  /api/gt/challenge/board    the round's top 20 by held-out (vercel.json rewrites it to ?board=1)
//   GET  /api/gt/bounty             the bounty: its wallet and live balance, its rules, its winners (rewritten to ?bounty=1)
// The bounty: a $calm holder signs { round, rule hash, wallet, time } (web-src/bounty-core.mjs bountyMessage)
// with their wallet. A signed rule that clears the bar, from a wallet holding at least the minimum, is
// eligible: the loop adds the round's eligible rules to its next searches while the round's champion is
// live, and a rule that ships names its wallet as the version's author. A rule scored unsigned can be
// claimed later only with the one-time claimToken its first score returned, so nobody claims another's
// rule off the board. No IP is stored; no key is ever held.
// The round (tools/challenge-data.mjs) is the loop's latest finished cycle, as its held-out gate saw it:
// the same market files, the same measured clock, the same splits; scored by calm-sim compiled to
// WebAssembly from the library the loop's native binary is built from (engine/sim-wasm), so a rule scores
// here what it would in the loop (tests/challenge.mjs checks both, line for line).
// Store (Vercel Blob, private, as the tree):
//   challenge/mainnet/current.json                 the round's pointer      (tools/challenge-data.mjs)
//   challenge/mainnet/datasets/<id>.json           the round's data         (tools/challenge-data.mjs)
//   challenge/mainnet/rounds/<id>/rules/<hash>.json one scored rule: rule, scores, name, time; no IP, ever
//   challenge/mainnet/rounds/<id>/board.json       the top 50 and the count
//   challenge/mainnet/qualified.json               every rule that cleared the bar, for the loop's seeds later
// Limits: 6 scores a minute per visitor (in memory, per instance), a 4 KB body, one score at a time per
// instance; a rule already scored this round comes from its record (cache by genome hash).
import { createHash, randomBytes } from 'node:crypto';
import WASM from '../site-src/fee-lab/calm-sim.wasm';
import { treeStore } from './tree-store.mjs';
import { parseRule, cleanName, feePoints, scorer, scoreRule, RuleError, BODY_MAX, NAME_MAX } from './challenge-core.mjs';
import { MINT, DEFAULTS, SIGN_WINDOW_S, BK, wallet32, shortWallet, bountyMessage, verifySig, holding } from './bounty-core.mjs';
import { MIN_FEE, MAX_FEE, SIG_CAP, HL_MIN, HL_MAX, decode, fromHex } from '../client/math.mjs';

const C = 'mainnet';
const MARGIN = DEFAULTS.margin; // bps/day: the loop's CALM_GATE_MARGIN (tools/loop-service.ps1)
const PER_MIN = 6;
const K = {
  current: `challenge/${C}/current.json`,
  dataset: (id) => `challenge/${C}/datasets/${id}.json`,
  rule: (id, h) => `challenge/${C}/rounds/${id}/rules/${h}.json`,
  board: (id) => `challenge/${C}/rounds/${id}/board.json`,
  qualified: `challenge/${C}/qualified.json`,
  ...BK(C),
};
let store = null;
const st = () => (store ||= treeStore());
let simP = null;
const sim = () => (simP ||= scorer(WASM));
const r4 = (v) => (Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : null);
const marginOf = (heldOut, ds) => {
  const lead = r4(heldOut - ds.champion.heldOut);
  return { lead, pass: lead >= MARGIN };
};
const sha = (s) => createHash('sha256').update(s).digest('hex');
const fail = (status, code, message, extra = {}) => Object.assign(new Error(message), { status, code, ...extra });

// the chain, read-only: the same upstream as the other gt functions; its address is never returned or logged
const PUBLIC_RPC = 'https://api.mainnet-beta.solana.com';
const upstream = () => (process.env.CALM_INDEX_RPC_URL || '').trim() || (process.env.CALM_RPC_URL || '').trim() || PUBLIC_RPC;
async function rpc(method, params) {
  console.log(`calm-upstream ${method}`); // the method only
  const r = await fetch(upstream(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`upstream ${method}: http ${r.status}`);
  const j = await r.json();
  if (j.error) throw new Error(`upstream ${method}: ${j.error.code}`);
  return j.result;
}

// the round: its pointer re-read every minute, its data kept while the pointer names it
const cur = { at: 0, meta: null }, data = { id: null, ds: null };
async function round() {
  if (!cur.meta || Date.now() - cur.at > 60_000) {
    const m = await st().get(K.current, { fresh: true }).catch(() => null);
    if (m?.id) { cur.meta = m; cur.at = Date.now(); }
  }
  if (!cur.meta) return null;
  if (data.id !== cur.meta.id) {
    const ds = await st().get(K.dataset(cur.meta.id));
    if (!ds?.train || !ds?.test) return null;
    data.id = ds.id; data.ds = ds;
  }
  return data.ds;
}
const needRound = async () => { const ds = await round(); if (!ds) throw fail(503, 'no_dataset', 'no round is published yet'); return ds; };
// the bounty's settings (tools/calm-bounty.mjs), re-read every minute
const cfg = { at: 0, v: null };
async function bountyCfg() {
  if (!cfg.v || Date.now() - cfg.at > 60_000) {
    const v = await st().get(K.config, { fresh: true }).catch(() => null);
    cfg.v = { wallet: null, winners: [], ...v, minHold: Number.isFinite(v?.minHold) ? v.minHold : DEFAULTS.minHold };
    cfg.at = Date.now();
  }
  return cfg.v;
}
const authorOf = (b, version) => b.winners.find((w) => w.version === version)?.wallet ?? 'ai';
const roundOut = (ds) => ({ id: ds.id, cycle: ds.cycle, at: ds.at, slotsPerMin: ds.slotsPerMin, trainHours: ds.trainHours, heldOutHours: ds.heldOutHours });
const champOut = (ds, b) => ({ version: ds.champion.version, train: r4(ds.champion.train), heldOut: r4(ds.champion.heldOut), author: authorOf(b, ds.champion.version) });
// the AI's own best this round, on the same data: to ship, a rule is chosen by the loop's search on the
// training days (it must out-train the AI's best there) and then clears the bar on the held-out days
const aiOut = (ds) => (ds.ai ? { train: r4(ds.ai.train), heldOut: r4(ds.ai.heldOut) } : null);

// per-visitor budget; the address is used here only and never stored
const hits = new Map();
function allow(ip) {
  const now = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.at > 60_000) hits.delete(k);
  const h = hits.get(ip);
  const c = h && now - h.at < 60_000 ? h : { at: now, n: 0 };
  c.n += 1;
  hits.set(ip, c);
  return c.n <= PER_MIN ? 0 : Math.max(1, Math.ceil((c.at + 60_000 - now) / 1000));
}
let busy = Promise.resolve();
const oneAtATime = (f) => { const p = busy.then(f, f); busy = p.catch(() => {}); return p; };

const tooLarge = () => fail(413, 'too_large', `the body is larger than ${BODY_MAX} bytes`);
// the raw body, at most BODY_MAX bytes; or what the platform already parsed (Vercel parses JSON lazily)
async function readBody(req) {
  let pre;
  try { pre = req.body; } catch { throw new RuleError('bad_json', 'the body is not valid JSON'); }
  if (pre != null) {
    const text = typeof pre === 'string' ? pre : Buffer.isBuffer(pre) ? pre.toString('utf8') : JSON.stringify(pre);
    if (text.length > BODY_MAX) throw tooLarge();
    return typeof pre === 'object' && !Buffer.isBuffer(pre) ? pre : text;
  }
  let n = 0;
  const parts = [];
  for await (const c of req) {
    n += c.length;
    if (n > BODY_MAX) throw tooLarge();
    parts.push(Buffer.from(c));
  }
  return Buffer.concat(parts).toString('utf8');
}

const FIELDS = new Set(['rule', 'round', 'name', 'wallet', 'signature', 'at', 'claimToken']);
/** The signing part of a body: none, or { wallet, signature, at } complete and well formed. */
function signedPart(body) {
  const has = ['wallet', 'signature', 'at'].filter((k) => body[k] !== undefined && body[k] !== null);
  if (!has.length) { if (body.claimToken != null) throw new RuleError('bad_sig', 'a claimToken needs wallet, signature and at', 'claimToken'); return null; }
  if (has.length < 3) throw new RuleError('bad_sig', 'a signed submission needs wallet, signature and at', ['wallet', 'signature', 'at'].find((k) => !has.includes(k)));
  if (typeof body.wallet !== 'string' || !wallet32(body.wallet)) throw new RuleError('bad_wallet', 'wallet must be a Solana address (base58)', 'wallet');
  if (typeof body.signature !== 'string' || body.signature.length > 100) throw new RuleError('bad_sig', 'signature must be base58 (64 bytes)', 'signature');
  if (typeof body.at !== 'string' || body.at.length > 40 || !Number.isFinite(Date.parse(body.at))) throw new RuleError('bad_sig', 'at must be an ISO time', 'at');
  if (body.claimToken != null && (typeof body.claimToken !== 'string' || !/^[0-9a-f]{32}$/.test(body.claimToken))) throw new RuleError('bad_sig', 'claimToken must be 32 hex', 'claimToken');
  return { wallet: body.wallet, signature: body.signature, at: body.at, claimToken: body.claimToken ?? null };
}

async function score(req, ip) {
  const ct = String(req.headers?.['content-type'] || '');
  if (!/^application\/json\b/i.test(ct)) throw fail(415, 'not_json', 'send JSON (Content-Type: application/json)');
  const raw = await readBody(req);
  let body;
  if (typeof raw === 'string') { try { body = JSON.parse(raw); } catch { throw new RuleError('bad_json', 'the body is not valid JSON'); } } else body = raw;
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new RuleError('bad_json', 'the body must be an object { rule, round?, name?, wallet?, signature?, at?, claimToken? }');
  for (const k of Object.keys(body)) if (!FIELDS.has(k)) throw new RuleError('bad_field', `unknown field ${k.slice(0, 32)}`, k.slice(0, 32));
  if (!('rule' in body)) throw new RuleError('bad_rule', 'missing rule', 'rule');
  const { genome, hex, adjustments } = parseRule(body.rule);
  const name = cleanName(body.name);
  const signed = signedPart(body);
  const wait = allow(ip);
  if (wait) throw fail(429, 'rate_limited', `at most ${PER_MIN} scores a minute: try again in ${wait} s`, { retryAfter: wait });
  const ds = await needRound();
  if ('round' in body && body.round !== ds.id) throw fail(409, 'round_changed', 'a new round has started. review your curve against the new rule before scoring again.');
  const hash = sha(hex).slice(0, 16);
  // a signature first: a bad one scores nothing and changes nothing
  if (signed) {
    const skew = Math.abs(Date.now() - Date.parse(signed.at)) / 1000;
    const message = bountyMessage({ round: ds.id, hash, wallet: signed.wallet, at: signed.at });
    if (skew > SIGN_WINDOW_S) throw fail(400, 'bad_sig', `the signed time is more than ${SIGN_WINDOW_S / 60} minutes from now: sign again`, { field: 'at', sign: message });
    if (!verifySig(signed.wallet, message, signed.signature)) throw fail(400, 'bad_sig', 'the signature does not match this wallet, round and rule: sign the text in "sign"', { field: 'signature', sign: message });
  }
  const b = await bountyCfg();
  let rec = await st().get(K.rule(ds.id, hash), { fresh: true }).catch(() => null);
  const cached = Boolean(rec);
  let claimToken = null;
  if (rec && signed) {
    // a claim on a rule already scored: its own wallet, or the first scorer's token
    if (rec.wallet && rec.wallet !== signed.wallet) throw fail(409, 'claimed', 'another wallet already holds this rule');
    if (!rec.wallet && !(signed.claimToken && rec.tokenHash === sha(signed.claimToken))) throw fail(409, 'not_yours', 'this rule was first scored by someone else; only its first scorer can claim it (with the claimToken that score returned)');
  }
  if (!rec) {
    const s = await oneAtATime(async () => scoreRule(await sim(), ds, hex));
    rec = { hash, rule: hex, train: r4(s.train), heldOut: r4(s.heldOut), name, at: new Date().toISOString(), source: 'community', wallet: null, held: null, heldAt: null, eligible: false };
    if (!signed) { claimToken = randomBytes(16).toString('hex'); rec.tokenHash = sha(claimToken); }
  }
  const { lead, pass } = marginOf(rec.heldOut, ds);
  let reason = null;
  if (signed) {
    rec.wallet = signed.wallet;
    delete rec.tokenHash;
    try { rec.held = await holding(rpc, signed.wallet); rec.heldAt = new Date().toISOString(); } catch { reason = 'balance_unread'; }
    if (!reason) reason = rec.held >= b.minHold ? (pass ? null : 'below_bar') : 'hold';
    rec.eligible = reason === null;
  }
  if (!cached || signed) {
    await st().put(K.rule(ds.id, hash), rec);
    await toBoard(ds, rec, !cached);
    if (signed) await toEligible(ds, rec);
  }
  const board = await st().get(K.board(ds.id), { fresh: true }).catch(() => null);
  const rank = board ? (board.entries.findIndex((e) => e.hash === hash) + 1 || null) : null;
  return {
    ok: true, cached,
    rule: { hex, hash, genome, adjusted: adjustments.length > 0, adjustments },
    fees: feePoints(genome),
    score: { train: rec.train, heldOut: rec.heldOut },
    champion: champOut(ds, b),
    ai: aiOut(ds),
    margin: { needed: MARGIN, lead, pass },
    dataset: { id: ds.id, cycle: ds.cycle },
    board: { rank, total: board?.total ?? null },
    name: rec.name ?? null,
    bounty: {
      signed: Boolean(signed), wallet: rec.wallet, held: rec.held, minHold: b.minHold, eligible: Boolean(rec.eligible),
      reason: rec.wallet ? reason : 'unsigned',
      // shown once, to the rule's first scorer: with it, the same rule can be signed and claimed later
      ...(claimToken ? { claimToken } : {}),
      sign: bountyMessage({ round: ds.id, hash, wallet: '<your wallet>', at: '<now, ISO>' }),
    },
  };
}

// the round's board: read, upsert, write (a lost race drops a board line, never a rule's own record)
async function toBoard(ds, rec, isNew) {
  const b = (await st().get(K.board(ds.id), { fresh: true }).catch(() => null)) || { entries: [], total: 0 };
  const line = { hash: rec.hash, rule: rec.rule, name: rec.name, train: rec.train, heldOut: rec.heldOut, at: rec.at, wallet: rec.wallet ?? null, eligible: Boolean(rec.eligible) };
  const i = b.entries.findIndex((e) => e.hash === rec.hash);
  if (i >= 0) b.entries[i] = line;
  else if (isNew) {
    b.entries.push(line);
    b.entries.sort((x, y) => y.heldOut - x.heldOut || x.at.localeCompare(y.at));
    b.entries = b.entries.slice(0, 50);
  }
  if (isNew) b.total += 1;
  b.updated = new Date().toISOString();
  await st().put(K.board(ds.id), b);
  if (isNew && marginOf(rec.heldOut, ds).pass) {
    const q = (await st().get(K.qualified, { fresh: true }).catch(() => null)) || [];
    q.push({ round: ds.id, cycle: ds.cycle, hash: rec.hash, rule: rec.rule, name: rec.name, heldOut: rec.heldOut, train: rec.train, champion: { version: ds.champion.version, heldOut: ds.champion.heldOut }, at: rec.at, source: 'community' });
    await st().put(K.qualified, q.slice(-500));
  }
}
// the round's eligible rules, which the loop reads (loop/lib/community.mjs): added, refreshed or removed
async function toEligible(ds, rec) {
  const list = (await st().get(K.eligible(ds.id), { fresh: true }).catch(() => null)) || [];
  const e = { round: ds.id, champion: ds.champion.version, hash: rec.hash, rule: rec.rule, wallet: rec.wallet, name: rec.name, train: rec.train, heldOut: rec.heldOut, held: rec.held, at: rec.at, claimed: new Date().toISOString() };
  const i = list.findIndex((x) => x.hash === rec.hash);
  if (!rec.eligible) { if (i < 0) return; list.splice(i, 1); } // re-signed below the minimum: it leaves
  else if (i >= 0) list[i] = e; else list.push(e);
  await st().put(K.eligible(ds.id), list.slice(-500));
}

async function boardOut() {
  const ds = await needRound();
  const b = await bountyCfg();
  const brd = (await st().get(K.board(ds.id)).catch(() => null)) || { entries: [], total: 0, updated: null };
  return {
    ok: true, dataset: roundOut(ds), champion: champOut(ds, b), ai: aiOut(ds), bar: r4(ds.champion.heldOut + MARGIN),
    entries: brd.entries.slice(0, 20).map((e, i) => ({
      rank: i + 1, hash: e.hash, rule: e.rule, name: e.name ?? null, train: e.train, heldOut: e.heldOut,
      ...marginOf(e.heldOut, ds), at: e.at,
      wallet: shortWallet(e.wallet ?? null), eligible: Boolean(e.eligible),
      shipped: Boolean(e.wallet && e.hash && b.winners.some((w) => w.round === ds.id && w.hash === e.hash && w.wallet === e.wallet)),
    })),
    total: brd.total, updated: brd.updated ?? null,
  };
}

async function setup() {
  const ds = await needRound();
  const b = await bountyCfg();
  return {
    ok: true, dataset: roundOut(ds),
    champion: { ...champOut(ds, b), rule: ds.champion.rule, genome: decode(fromHex(ds.champion.rule)), fees: ds.champion.fees },
    ai: aiOut(ds),
    bar: r4(ds.champion.heldOut + MARGIN), margin: MARGIN,
    limits: { feeMin: MIN_FEE, feeMax: MAX_FEE, halfLife: [HL_MIN, HL_MAX], signalMax: SIG_CAP, rebate: [0, 100], nameMax: NAME_MAX, perMinute: PER_MIN },
    bounty: { minHold: b.minHold, mint: MINT, signWindowS: SIGN_WINDOW_S },
  };
}

// GET /api/gt/bounty: the wallet the owner funds (its balance read live), the rules, the winners
const bal = { at: 0, wallet: null, sol: null };
async function bountyOut() {
  const b = await bountyCfg();
  const ds = await round();
  if (b.wallet && (bal.wallet !== b.wallet || Date.now() - bal.at > 30_000)) {
    try { const r = await rpc('getBalance', [b.wallet, { commitment: 'confirmed' }]); bal.sol = r.value / 1e9; bal.wallet = b.wallet; bal.at = Date.now(); } catch { if (bal.wallet !== b.wallet) bal.sol = null; }
  }
  const elig = ds ? (await st().get(K.eligible(ds.id)).catch(() => null)) || [] : [];
  return {
    ok: true,
    wallet: b.wallet ?? null,
    balanceSol: b.wallet ? bal.sol : null,
    rules: {
      mint: MINT, minHold: b.minHold, margin: MARGIN,
      bar: ds ? r4(ds.champion.heldOut + MARGIN) : null,
      round: ds ? { id: ds.id, cycle: ds.cycle } : null,
      champion: ds ? champOut(ds, b) : null,
      ai: ds ? aiOut(ds) : null,
      signWindowS: SIGN_WINDOW_S,
      sign: bountyMessage({ round: ds?.id ?? '<round>', hash: '<rule hash>', wallet: '<your wallet>', at: '<now, ISO>' }),
      steps: [
        `hold at least ${b.minHold.toLocaleString('en-US')} $calm and sign your rule with that wallet`,
        `beat the live rule by ${MARGIN} bps a day on the held-out days`,
        'your rule then joins the ai\'s searches while that rule is live; it ships if the search picks it (on the training days) and it clears the same held-out gate, Lean certificate, WOTS+ signature and 2,250-slot timelock as every version',
        'a shipped rule names your wallet as its author; the bounty is paid to that wallet by hand, and the payment is listed here',
      ],
    },
    eligible: elig.length,
    winners: b.winners.map((w) => ({ version: w.version, round: w.round ?? null, wallet: w.wallet, name: w.name ?? null, rule: w.hash ?? null, shippedAt: w.shippedAt ?? null, activateTx: w.activateTx ?? null, payoutTx: w.payoutTx ?? null, payoutSol: w.payoutSol ?? null, paidAt: w.paidAt ?? null })),
  };
}

export default async function handler(req, res) {
  const send = (code, body, cache = 'no-store') => {
    res.statusCode = code;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', cache);
    if (body.retryAfter) res.setHeader('Retry-After', String(body.retryAfter));
    res.end(JSON.stringify(body));
  };
  try {
    const url = new URL(req.url || '/', 'http://x');
    const isBoard = url.searchParams.get('board') === '1' || url.pathname.endsWith('/board');
    const isBounty = url.searchParams.get('bounty') === '1' || url.pathname.endsWith('/bounty');
    if (req.method === 'GET') {
      if (isBounty) return send(200, await bountyOut(), 'public, s-maxage=30, stale-while-revalidate=60');
      return send(200, isBoard ? await boardOut() : await setup(), isBoard ? 'public, s-maxage=15, stale-while-revalidate=60' : 'public, s-maxage=60, stale-while-revalidate=300');
    }
    if (req.method === 'POST' && !isBoard && !isBounty) {
      const ip = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim() || req.headers?.['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
      return send(200, await score(req, ip));
    }
    res.setHeader('Allow', isBoard || isBounty ? 'GET' : 'GET, POST');
    return send(405, { ok: false, error: 'method', message: 'GET or POST' });
  } catch (e) {
    if (e instanceof RuleError) return send(400, { ok: false, error: e.code, message: e.message, ...(e.field ? { field: e.field } : {}) });
    if (e.status) return send(e.status, { ok: false, error: e.code || 'error', message: e.message, ...(e.field ? { field: e.field } : {}), ...(e.sign ? { sign: e.sign } : {}), ...(e.retryAfter ? { retryAfter: e.retryAfter } : {}) });
    console.error('challenge:', e?.message);
    return send(500, { ok: false, error: 'internal', message: 'scoring failed' });
  }
}
