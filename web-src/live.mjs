// calm's live mode: the same shape as the demo (sim.mjs). The pool's state comes from the chain
// through the site's market API (/api/gt/pool, edge-cached), else its relay (/api/rpc), priced with client/math.mjs, the math the program runs. The
// trades, SOL/USD and holder count come from the site's market API (/api/gt/chart, price, holders);
// if that is down, the trades are read from the chain directly.
import { decodePool } from '../client/state.mjs';
import { decode, feeOf, decay, swap } from '../client/math.mjs';
import { eventsFromTx } from '../site-src/pool-events.mjs';
import { PANIC_PPM, SLOT_MS } from './sim.mjs';
import { slotSec } from './ui.mjs';
import { LATE_S, WAIT_S } from './health.mjs';

const RPC = `${location.origin}/api/rpc`;
const DAY = 86_400_000;
let id = 0;
async function rpc(calls) {
  const one = typeof calls[0] === 'string';
  const body = (one ? [calls] : calls).map(([method, params]) => ({ jsonrpc: '2.0', id: ++id, method, params }));
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const out = await r.json();
  const list = Array.isArray(out) ? out : [out];
  const byId = new Map(list.map((x) => [x.id, x]));
  const res = body.map((b) => { const x = byId.get(b.id); if (!x || x.error) throw new Error(x?.error?.message || 'rpc error'); return x.result; });
  if (!one) res.keptSec = Number(r.headers?.get?.('x-kept-sec')) || 0; // the relay stood in with an answer this old
  return one ? res[0] : res;
}
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function createLive(DEP, { onTrade } = {}) {
  let st, rule, slotAt = { slot: 0n, t: 0 };
  const trades = [];
  const seen = new Set();
  // slot length measured on this cluster (mainnet runs faster than the 0.4 s default): from the pool route,
  // else measured once through the relay
  let slotMs = SLOT_MS, slotAsked = false;
  const slotNow = () => slotAt.slot + BigInt(Math.floor((Date.now() - slotAt.t) / slotMs));
  const slotTime = (slot) => slotAt.t - Number(slotAt.slot - BigInt(slot)) * slotMs;

  // The pool account: from the market API's edge-cached read (one upstream read every few seconds for
  // everyone), else straight from the relay. `stale` says the last read is old: the API served its last
  // good answer, or neither source answered and the page keeps the state it has.
  const health = { stale: false, staleSec: 0, at: 0 };
  // every feed on the page: when its data was true (edge and stale time taken off), whether the last
  // try failed, and the age at which it is old for that feed's own pace (health.mjs lists them)
  const feeds = [['pool', 'pool and fee', 30], ['trades', 'trades', 180], ['price', 'sol price', 900], ['holders', 'holders', 3600]]
    .map(([id, name, late]) => ({ id, name, late, asOf: 0, failed: false }));
  const feed = Object.fromEntries(feeds.map((f) => [f.id, f]));
  const got = (f, r, j) => Object.assign(f, { failed: false, asOf: Date.now() - ((Number(r?.headers.get('age')) || 0) + (Number(j?.staleSec) || 0)) * 1000 });
  let again = false;
  // `held` is the slot of the reading on the page, `floor` the newest slot this page knows a trade of yours
  // landed in: a reading from before either is refused, so a cached answer can never undo what you just did.
  // `anew` lets go of `held`, never of `floor`: one answer with a slot too far ahead can't hold the page for good.
  let held = 0n, floor = 0n, why = null;
  function accept(data, slot, anew = false) {
    const at = BigInt(slot);
    if ((at < held && !anew) || at < floor) return false;
    const next = decodePool(b64(data));
    rule = decode(next.genome);
    st = next; held = at;
    return true;
  }
  async function fromApi() {
    try {
      const r = await fetch('/api/gt/pool');
      if (!r.ok) throw new Error(`pool ${r.status}`);
      const j = await r.json();
      const age = Number(r.headers.get('age')) || 0; // seconds the edge has held this answer
      // a quiet edge hands out its old copy while it fetches a new one: come back for that one
      if (age + (j.staleSec || 0) > 10 && !again) { again = true; setTimeout(() => refresh().catch(() => {}).finally(() => { again = false; }), 1500); }
      // another edge can hold an older copy: the newer state on screen stays while it is fresh.
      // once it is late, or from before a trade of yours, the chain is asked
      if (st && held >= floor && BigInt(j.slot) < held && Date.now() - slotAt.t < LATE_S * 1000) return true;
      if (!accept(j.data, j.slot)) return false;
      if (j.slotMs > 0) slotMs = j.slotMs;
      else if (!slotAsked) { slotAsked = true; slotSec().then((x) => (slotMs = x * 1000)); }
      slotAt = { slot: BigInt(j.slot), t: Date.now() - (age + (j.staleSec || 0)) * 1000 };
      got(feed.pool, r, j);
      Object.assign(health, { stale: Boolean(j.stale), staleSec: (j.staleSec || 0) + age, at: Date.now() });
      return true;
    } catch { return false; } // the relay instead
  }
  async function fromRelay() {
    try {
      const answer = await rpc([['getAccountInfo', [DEP.pool, { encoding: 'base64', commitment: 'confirmed', ...(floor > held ? { minContextSlot: Number(floor) } : {}) }]], ['getSlot', [{ commitment: 'confirmed' }]]]);
      const [acc, slot] = answer, age = answer.keptSec, t = Date.now() - age * 1000;
      if (!acc.value) throw new Error('pool not found');
      const at = acc.context?.slot ?? slot;
      if (age && st && t < slotAt.t && held >= floor) return true; // what is on screen is newer than the relay's kept copy
      // a fresh chain read stands in for a reading the page has held for more than a minute, whatever its slot says
      if (!accept(acc.value.data[0], at, !age && Date.now() - slotAt.t > WAIT_S * 1000)) return false;
      slotAt = { slot: BigInt(Math.max(slot, at)), t };
      got(feed.pool, null, { staleSec: age });
      Object.assign(health, { stale: age > 10, staleSec: age, at: Date.now() });
      if (!slotAsked) { slotAsked = true; slotSec().then((x) => (slotMs = x * 1000)); }
      return true;
    } catch (e) { why = e; return false; }
  }
  /** Read the pool again; true once the page holds a reading at least as new as minSlot (after your own
   *  trade: the slot it confirmed in, read from the chain and not from the shared cache). */
  async function refresh({ minSlot = 0 } = {}) {
    if (BigInt(minSlot) > floor) floor = BigInt(minSlot);
    const behind = floor > held;
    if (!behind && await fromApi()) return true;
    for (let i = 0; i < (behind && minSlot ? 6 : 1); i++) {
      if (i) await new Promise((r) => setTimeout(r, 600));
      if (await fromRelay()) return true;
    }
    if (behind && await fromApi()) return true;
    feed.pool.failed = true;
    if (!st) throw why ?? new Error('the pool could not be read');
    Object.assign(health, { stale: true, staleSec: Math.round((Date.now() - slotAt.t) / 1000) });
    return held >= floor;
  }

  async function poll() {
    const sigs = (await rpc(['getSignaturesForAddress', [DEP.pool, { limit: 20, commitment: 'confirmed' }]])).filter((x) => !x.err && !seen.has(x.signature));
    const fresh = [];
    for (let i = 0; i < sigs.length; i += 10) {
      const part = sigs.slice(i, i + 10);
      const txs = await rpc(part.map((s) => ['getTransaction', [s.signature, { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }]]));
      txs.forEach((tx, j) => {
        const s = part[j];
        seen.add(s.signature);
        if (!tx) return;
        for (const e of eventsFromTx(tx, s.signature, 0, DEP, { raw: true })) {
          if (e.eventType !== 'swap') continue;
          const x = e.raw;
          const buy = x.dir === 'b2a';
          const solAmt = Number(buy ? x.amtIn : x.amtOut) / 1e9;
          const coins = Number(buy ? x.amtOut : x.amtIn) / 10 ** Number(DEP.decimalsA);
          const feeRaw = (Number(x.amtIn) * x.ppm) / 1e6;
          const feeSol = buy ? feeRaw / 1e9 : (feeRaw / Number(x.amtIn)) * solAmt;
          fresh.push({ t: (tx.blockTime ?? s.blockTime) * 1000, dir: x.dir, sol: solAmt, coins, supplyPct: (coins / (Number(DEP.supplyA) / 10 ** Number(DEP.decimalsA))) * 100, fee: x.ppm, feeSol, panic: x.ppm >= PANIC_PPM, id: s.signature, sig: s.signature, px: coins ? solAmt / coins : 0, wallet: String(tx.transaction?.message?.accountKeys?.[0]?.pubkey ?? tx.transaction?.message?.accountKeys?.[0] ?? '') });
        }
      });
    }
    fresh.sort((p, q) => p.t - q.t);
    trades.push(...fresh);
    trades.sort((p, q) => p.t - q.t);
    return fresh;
  }

  // the market API: one cached read gives every recent trade (polled every 20s; it caches 15-30s)
  const supplyA = Number(DEP.supplyA) / 10 ** Number(DEP.decimalsA);
  let apiOk = false, solUsd = null, holders = null, apiStats = null, apiLp = null;
  async function pollApi() {
    const r = await fetch('/api/gt/chart'); // the browser may not bypass the edge cache: one upstream read serves everyone
    if (!r.ok) throw new Error(`chart ${r.status}`);
    const j = await r.json();
    got(feed.trades, r, j);
    // the API's own read of the pool: whether 24h was reached, pool age, the 7-day sums (null when out of reach)
    if (j.stats) apiStats = j.stats;
    if (j.lp) apiLp = j.lp;
    const fresh = [];
    for (const x of j.trades || []) {
      if (seen.has(x.sig)) continue;
      seen.add(x.sig);
      const buy = x.side === 'buy', solAmt = Number(x.sol), coins = Number(x.coin);
      const ppm = Math.round(x.feePct * 10_000);
      const feeSol = buy ? Number(x.fee) : Number(x.fee) * (x.price || (coins ? solAmt / coins : 0));
      fresh.push({ t: x.t * 1000, dir: buy ? 'b2a' : 'a2b', sol: solAmt, coins, supplyPct: supplyA ? (coins / supplyA) * 100 : 0, fee: ppm, feeSol, panic: ppm >= PANIC_PPM, id: x.sig, sig: x.sig, px: x.price || (coins ? solAmt / coins : 0), wallet: x.maker || '' });
    }
    apiOk = true;
    fresh.sort((p, q) => p.t - q.t);
    trades.push(...fresh);
    trades.sort((p, q) => p.t - q.t);
    return fresh;
  }
  const read = async (f, take) => { try { const r = await fetch(`/api/gt/${f.id}`), j = r.ok ? await r.json() : null; if (!take(j)) throw new Error(f.id); got(f, r, j); } catch { f.failed = true; } };
  const getPrice = () => read(feed.price, (j) => j?.solUsd > 0 && (solUsd = j.solUsd));
  const getHolders = () => read(feed.holders, (j) => Number.isFinite(j?.holders) && ((holders = j.holders), true));
  // every browser reading the chain itself is the last resort: only after the market API has failed
  // twice in a row, then backing off (20s, 40s, 80s… up to 5 min), 20 transactions at a time
  let apiFails = 0, rpcNext = 0;
  // null: nothing was read this time (the api failed and the chain read is backing off)
  const pull = async () => {
    try { const f = await pollApi(); apiFails = 0; return f; } catch {
      apiFails++; feed.trades.failed = true;
      if (apiFails < 2 || Date.now() < rpcNext) return null;
      rpcNext = Date.now() + Math.min(300_000, 20_000 * 2 ** (apiFails - 2));
      const f = await poll();
      got(feed.trades);
      return f;
    }
  };

  // only the pool read gates the page (three tries); the trades, price and holders arrive after it
  for (const wait of [500, 1500, 4000, -1]) {
    try { await refresh(); break; } catch (e) { if (wait < 0) throw e; await new Promise((r) => setTimeout(r, wait)); }
  }
  // the first read that lands is the backlog: it goes into the list silently, never replayed as live
  // trades (a page opening on hours of old panics would be a storm that isn't happening)
  let filled = false, backOk;
  const backfilled = new Promise((r) => (backOk = r));
  const take = (f) => {
    if (f === null) return;
    if (!filled) { filled = true; backOk(); return; }
    for (const t of f) onTrade?.(t);
  };
  queueMicrotask(() => { pull().then(take).catch(() => {}); getPrice(); getHolders(); });
  const ready = 0;

  const versions = () => {
    const v = st.generation + 1;
    const hist = [...st.history].sort((p, q) => p.generation - q.generation);
    const nodes = hist.map((h, i) => ({ id: `v${h.generation + 1}`, v: h.generation + 1, parent: i ? `v${hist[i - 1].generation + 1}` : null, t: slotTime(h.slot), rule: h.generation + 1 === v ? rule : null, score: null, status: h.generation + 1 === v ? 'live' : 'retired', cert: h.cert }));
    if (!nodes.some((n) => n.v === v)) nodes.push({ id: `v${v}`, v, parent: nodes.at(-1)?.id ?? null, t: slotTime(st.activeSince), rule, score: null, status: 'live', cert: st.cert });
    return nodes;
  };

  const api = {
    mode: 'live',
    solUsd: () => solUsd,
    holders: () => holders,
    lp: () => apiLp,
    get feed() { return apiOk ? 'api' : 'rpc'; },
    // { stale, staleSec, at }: true while the pool state shown is an old read (the upstream is down or busy);
    // asOf, slot: when the pool state shown was true; feeds: every feed's last read (health.mjs draws them)
    get health() { return { ...health, asOf: slotAt.t, slot: Number(slotAt.slot), updating: again, feeds: feeds.map((f) => ({ ...f })) }; },
    get rule() { return rule; },
    get version() { return st.generation + 1; },
    get versions() { return versions(); },
    get pool() { return st.pool; },
    get pending() { return st.pending; },
    trades,
    slotNow,
    price: () => Number(st.pool.rb) / Number(st.pool.ra),
    priceSolPerCoin: () => (Number(st.pool.rb) / 1e9) / (Number(st.pool.ra) / 10 ** Number(DEP.decimalsA)),
    feesNow() {
      const s = decay(rule.halfLife, st.pool.sig, slotNow());
      return { sell: feeOf(rule, s.vol, s.drift, 'a2b'), buy: feeOf(rule, s.vol, s.drift, 'b2a'), vol: s.vol };
    },
    quote: (dir, amt, from = st.pool, slot = slotNow()) => swap(rule, from, dir, amt, 0n, slot),
    tvlSol: () => (Number(st.pool.rb) / 1e9) * 2,
    stats() {
      const since = Date.now() - DAY;
      let vol = 0, fees = 0, panicFees = 0, n = 0, panics = 0;
      for (const t of trades) if (t.t >= since) { vol += t.sol; fees += t.feeSol; n++; if (t.panic && t.dir === 'a2b') { panicFees += t.feeSol; panics++; } }
      const tvl = api.tvlSol();
      const a = apiStats, fees7d = Number.isFinite(a?.fees7dSol) ? a.fees7dSol : null;
      return {
        tvl, vol, fees, panicFees, n, panics, apr: tvl ? ((fees * 365) / tvl) * 100 : 0, version: api.version,
        complete: a ? a.complete !== false : true,
        firstTradeTs: Number.isFinite(a?.firstTradeTs) ? a.firstTradeTs * 1000 : null,
        sevenDays: typeof a?.sevenDays === 'boolean' ? a.sevenDays : null,
        apr7: fees7d != null && tvl ? (((fees7d / 7) * 365) / tvl) * 100 : null,
      };
    },
    hourly() {
      const h1 = Math.floor(Date.now() / 3600_000);
      const out = Array.from({ length: 24 }, (_, i) => ({ h: h1 - 23 + i, vol: 0, fees: 0, panicFees: 0, n: 0 }));
      for (const t of trades) { const k = Math.floor(t.t / 3600_000) - (h1 - 23); if (k >= 0 && k < 24) { const b = out[k]; b.vol += t.sol; b.fees += t.feeSol; if (t.panic && t.dir === 'a2b') b.panicFees += t.feeSol; b.n++; } }
      return out;
    },
    advance() { return []; },
    refresh,
    ready,
    backfilled,
  };
  setInterval(() => { if (document.hidden) return; refresh().catch(() => {}); }, 15_000);
  // back from a hidden tab: the state is as old as the absence, so read at once
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - slotAt.t > 10_000) refresh().catch(() => {}); });
  setInterval(async () => { if (document.hidden) return; try { take(await pull()); } catch {} }, 20_000);
  setInterval(getPrice, 120_000);
  setInterval(getHolders, 180_000);
  return api;
}
