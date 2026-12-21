// The proof trail of each shipped version, read from the chain, for /api/gt/tree's trunk nodes.
//
//   proof: {
//     cert:      { path: '/source/v<N>.lean', sha256 }   the hash the pool stores for that generation
//     opened:    { tx, slot }                             v1 only: the pool's init
//     proposed:  { tx, slot, eta, wotsKey }               null for v1
//     timelock:  { slots }                                null for v1
//     activated: { tx, slot, slotsAfterEta, manual }      null for v1
//     firstSwap: { tx, slot, feePpm }                     null until a swap lands under that version
//   }
//
// Sources, all on chain: the pool account (its history ring holds every version's activation slot
// and certificate hash; generation 0's slot is the pool's init), the program's own logs (calm:propose,
// calm:activate, calm:swap fee_ppm=), and the PQ account's count of one-time keys used. Only logs the
// calm program itself writes count; a log line from any other program in the same transaction does not.
//
// - wotsKey: the WOTS+ one-time key that signed the proposal. Every accepted proposal uses the next
//   key. When the keys used equal the proposals the history shows (no cancelled proposal in between),
//   version N's key is N-2; otherwise null, since the count alone cannot place it.
// - manual: who ran activate is not on chain (only the pool's authority key can, whoever holds it), so
//   it is null. slotsAfterEta says how soon after the timelock it landed.
//
// RPC use: one getMultipleAccounts (pool and PQ account) a minute per instance. A version's steps are
// searched once with getTransactionsForAddress filtered to the slots that matter, and kept once found
// (they never change). Only a version still waiting for its first swap is looked for again, at most
// once a minute, from its activation slot.

const HISTORY_AT = 584, HISTORY_ENTRY = 48, HISTORY_MAX = 16;
const hex = (b) => Buffer.from(b).toString('hex');

/** The parts of the pool account the trail needs (layout: program/src/state.rs). */
export function decodePool(d) {
  if (d.length < 1360 || d.subarray(0, 8).toString() !== 'CALMPL01') throw new Error('not a calm pool account');
  const n = Math.min(d.readUInt32LE(HISTORY_AT), HISTORY_MAX);
  const history = [];
  for (let i = 0; i < n; i++) {
    const o = HISTORY_AT + 8 + i * HISTORY_ENTRY;
    history.push({ generation: d.readUInt32LE(o), slot: Number(d.readBigUInt64LE(o + 8)), cert: hex(d.subarray(o + 16, o + 48)) });
  }
  history.sort((a, b) => a.generation - b.generation);
  return {
    generation: d.readUInt32LE(12),
    timelock: Number(d.readBigUInt64LE(208)),
    pending: d[376] === 1,
    history,
  };
}

/** Lines the calm program itself logged (the invoke stack decides whose a "Program log:" line is). */
export function calmLines(logs, programId) {
  const stack = [], out = [];
  for (const l of logs || []) {
    let m;
    if ((m = /^Program (\w+) invoke \[\d+\]$/.exec(l))) stack.push(m[1]);
    else if (/^Program \w+ (success|failed)/.test(l)) stack.pop();
    else if (l.startsWith('Program log: calm:') && stack[stack.length - 1] === programId) out.push(l.slice('Program log: '.length));
  }
  return out;
}

const field = (line, k) => {
  const m = new RegExp(`(?:^|\\s)${k}=(-?\\d+)`).exec(line);
  return m ? Number(m[1]) : null;
};

/** The first transaction (in the order given) whose calm lines match. */
function find(txs, programId, test) {
  for (const t of txs) {
    if (t.meta?.err) continue;
    for (const line of calmLines(t.meta?.logMessages, programId)) {
      if (test(line)) return { tx: t.transaction.signatures[0], slot: t.slot, line };
    }
  }
  return null;
}

/**
 * The trail finder for one pool. rpc(method, params) is the caller's JSON-RPC (it must offer
 * getTransactionsForAddress). The returned function gives { [version]: proof } for every version
 * the pool's history holds, or throws when the chain cannot be read.
 */
export function proofTrail({ rpc, pool, pq, programId, initTx, now = () => Date.now(), ttl = 60_000, pages = 3 }) {
  const done = new Map(); // version -> proof, complete (never searched again)
  const partial = new Map(); // version -> proof missing only its first swap, and when it was last looked for
  let state = null;

  const txs = async (filters, sortOrder) => {
    const out = [];
    let paginationToken;
    for (let p = 0; p < pages; p++) {
      const r = await rpc('getTransactionsForAddress', [pool, { transactionDetails: 'full', limit: 100, sortOrder, encoding: 'json', maxSupportedTransactionVersion: 1, filters: { status: 'succeeded', ...filters }, commitment: 'confirmed', ...(paginationToken ? { paginationToken } : {}) }]);
      out.push(...(r?.data || []));
      paginationToken = r?.paginationToken;
      // Helius gives a token even on the last, short page: a short page is the end
      if (!paginationToken || (r?.data?.length ?? 0) < 100) break;
    }
    return out;
  };

  const firstSwap = async (from, before) => {
    const filters = { slot: before == null ? { gte: from } : { gte: from, lt: before } };
    const s = find(await txs(filters, 'asc'), programId, (l) => l.startsWith('calm:swap '));
    return s ? { tx: s.tx, slot: s.slot, feePpm: field(s.line, 'fee_ppm') } : null;
  };

  async function build(h, next, keysUsed, proposals) {
    const version = h.generation + 1;
    const cert = { path: `/source/v${version}.lean`, sha256: h.cert };
    if (h.generation === 0) {
      return { cert, opened: initTx ? { tx: initTx, slot: h.slot } : null, proposed: null, timelock: null, activated: null, firstSwap: await firstSwap(h.slot, next?.slot) };
    }
    const act = find(await txs({ slot: { gte: h.slot, lte: h.slot } }, 'asc'), programId, (l) => l === `calm:activate rule=${h.generation}`);
    const prop = find(await txs({ slot: { lte: h.slot - state.timelock } }, 'desc'), programId, (l) => l.startsWith(`calm:propose rule=${h.generation} `));
    const eta = prop ? field(prop.line, 'eta') : null;
    // keys used = proposals seen: nothing was cancelled, so the n-th accepted proposal used key n-1
    const wotsKey = keysUsed != null && keysUsed === proposals ? h.generation - 1 : null;
    return {
      cert,
      opened: null,
      proposed: prop ? { tx: prop.tx, slot: prop.slot, eta, wotsKey } : null,
      timelock: { slots: state.timelock },
      activated: act ? { tx: act.tx, slot: act.slot, slotsAfterEta: eta != null ? act.slot - eta : null, manual: null } : null,
      firstSwap: await firstSwap(h.slot, next?.slot),
    };
  }

  return async function trail() {
    if (!state || now() - state.at >= ttl) {
      const r = await rpc('getMultipleAccounts', [[pool, pq], { encoding: 'base64', commitment: 'confirmed' }]);
      const [p, q] = r?.value || [];
      if (!p) throw new Error('pool account not found');
      const d = decodePool(Buffer.from(p.data[0], 'base64'));
      const qd = q ? Buffer.from(q.data[0], 'base64') : null;
      state = { ...d, keysUsed: qd && qd.subarray(0, 8).toString() === 'CALMPQ01' ? qd.readUInt32LE(12) : null, at: now() };
      for (const v of partial.keys()) partial.get(v).stale = true;
    }
    const proposals = state.history.filter((h) => h.generation > 0).length + (state.pending ? 1 : 0);
    const out = {};
    for (let i = 0; i < state.history.length; i++) {
      const h = state.history[i], next = state.history[i + 1], version = h.generation + 1;
      if (done.has(version)) { out[version] = done.get(version); continue; }
      const found = (pr) => (h.generation === 0 ? pr.opened != null : pr.proposed != null && pr.activated != null);
      const part = partial.get(version);
      let proof;
      if (part && !part.stale) proof = part.proof;
      else if (part && found(part.proof)) proof = { ...part.proof, firstSwap: await firstSwap(h.slot, next?.slot) };
      else proof = await build(h, next, state.keysUsed, proposals);
      // complete once every step that applies is found; a later version's activation closes the
      // window for a first swap, so a version with a successor and no swap keeps null for good.
      // Anything less is looked for again once the pool account is next read (a minute on).
      if (found(proof) && (proof.firstSwap || next)) { done.set(version, proof); partial.delete(version); }
      else partial.set(version, { proof, stale: false });
      out[version] = proof;
    }
    return out;
  };
}
