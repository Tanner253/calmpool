// calm's demo mode: a seeded, deterministic market run through the pool's real fee math
// (client/math.mjs, the same code the program and the proofs agree on). Every visitor sees the
// same trades at the same moment: the trades in each ten-minute block come from a hash of the
// block's number, and the pool is replayed from 24 hours ago up to now, then kept running.
// Nothing here touches the chain. The pages label everything it drives as demo data.
import { decode, encode, valid, swap, feeOf, decay, fromHex } from '../client/math.mjs';

export const SLOT_MS = 400;
export const PANIC_PPM = 10_000; // a trade that pays 1% or more is a panic
const BLOCK_S = 600;
const DAY_S = 86_400;
const DEC_A = 6, DEC_B = 9;
const SUPPLY_A = 1_000_000_000; // whole coins
// mainnet's version 1 fee rule, the 80 bytes its pool opens with (proofs/Certs/Mainnet/Gen0000.lean)
const SEED_RULE = Uint8Array.from([69, 71, 1, 59, 76, 4, 0, 0, 160, 134, 1, 0, 188, 0, 0, 0, 17, 0, 0, 0, 188, 1, 0, 0, 35, 1, 0, 0, 80, 26, 0, 0, 241, 1, 0, 0, 98, 27, 0, 0, 84, 3, 0, 0, 160, 134, 1, 0, 12, 0, 0, 0, 99, 0, 0, 0, 174, 2, 0, 0, 149, 0, 0, 0, 231, 4, 0, 0, 19, 1, 0, 0, 219, 20, 0, 0, 179, 0, 0, 0]);

/* ── seeded randomness ─────────────────────────────────────────────── */
function hash32(...xs) {
  let h = 0x9e3779b9 ^ 0x5bd1e995;
  for (const x of xs) {
    let k = typeof x === 'number' ? x | 0 : [...String(x)].reduce((a, c) => Math.imul(a ^ c.charCodeAt(0), 16777619), 2166136261);
    k = Math.imul(k, 0xcc9e2d51); k = (k << 15) | (k >>> 17); k = Math.imul(k, 0x1b873593);
    h ^= k; h = (h << 13) | (h >>> 19); h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return h >>> 0;
}
export function rng(...seed) {
  let a = hash32(...seed);
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const normal = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

/* ── the versions: a deep tree of fee rules, most of them never shipped ── */
// every shipped version is a small, valid change to the one before; branches that scored lower die
const SEED = decode(SEED_RULE);
function mutate(g, r, strength) {
  const n = structuredClone(g);
  // each value wanders, but stays within a quarter of version 1's
  const jig = (v, base, lo = 0, hi = 1_000_000) => {
    const x = Math.round(v * (1 + (r() - 0.5) * strength));
    return Math.max(lo, Math.round(base * 0.75), Math.min(hi, Math.round(base * 1.25), x));
  };
  n.feeMin = Math.max(1000, Math.min(1150, jig(n.feeMin, SEED.feeMin)));
  n.halfLife = jig(n.halfLife, SEED.halfLife);
  for (const k of ['vol', 'drift']) {
    const c = n[k];
    for (let i = 0; i < 4; i++) c[i] = { x: jig(c[i].x, SEED[k][i].x, 1), y: jig(c[i].y, SEED[k][i].y, 0, 100_000) };
    for (let i = 1; i < 4; i++) if (c[i].x <= c[i - 1].x) c[i].x = c[i - 1].x + 1;
  }
  n.vol[0].y = Math.min(n.vol[0].y, n.feeMin);
  for (let i = 1; i < 4; i++) n.vol[i].y = Math.max(n.vol[i].y, n.vol[i - 1].y); // the fee only rises with volatility
  n.vol[3].y = 100_000;
  n.feeMax = 100_000;
  return valid(n) ? n : g;
}

export function versions(now = Date.now()) {
  const r = rng('calm-versions', 7);
  const SHIPPED = 42;
  const start = now - 43 * DAY_S * 1000;
  let rule = decode(SEED_RULE);
  let score = 1.1; // % more for LPs than a fixed 0.3% pool, replayed on the last 72 hours
  const nodes = [];
  let t = start;
  let prev = null;
  for (let v = 1; v <= SHIPPED; v++) {
    t += (0.55 + r() * 0.9) * DAY_S * 1000;
    if (t > now - 3600_000) t = now - (SHIPPED - v + 1) * 1800_000;
    if (v > 1) { rule = mutate(rule, r, 0.12); score += (10.4 - score) * (0.05 + r() * 0.08) + (r() - 0.35) * 0.12; }
    const node = { id: `v${v}`, v, parent: prev ? prev.id : null, t, rule, score: Math.round(score * 100) / 100, status: v === SHIPPED ? 'live' : 'retired', lane: 0 };
    nodes.push(node);
    // the candidates tested against this version that never shipped: chains of 1 to 4, some branching
    const tries = r() < 0.75 ? 1 + Math.floor(r() * 2.2) : 0;
    for (let k = 0; k < tries && v < SHIPPED; k++) {
      let p = node, s = node.score, cr = rule;
      const len = 1 + Math.floor(r() * r() * 4);
      for (let j = 0; j < len; j++) {
        cr = mutate(cr, r, 0.3);
        s = Math.round((s + (r() - 0.62) * 1.4) * 100) / 100;
        const c = { id: `${node.id}.${k}.${j}`, v: null, parent: p.id, t: p.t + (0.08 + r() * 0.3) * DAY_S * 1000, rule: cr, score: s, status: 'tested', why: j === len - 1 ? (r() < 0.8 ? 'scored below the live version in replay' : 'beaten by the next version') : 'kept testing', lane: 0 };
        nodes.push(c);
        p = c;
      }
    }
    prev = node;
  }
  return nodes;
}

/* ── the market ────────────────────────────────────────────────────── */
// how the demo market trades. A meme market, not a bond: it runs in half-hour moods (a pump, a slow
// bleed, or chop), a whale now and then, and every so often a panic: one big sell, a few more right
// behind it, then dip buyers who take most of it back.
// tuned so the demo's fills look like what mainnet's version 1 charged on a real young memecoin's day
// (CLAUDIA/SOL at its real depth, launch/RULE.md: median 0.160%, p90 0.457%, 0.19% of trades over 1%,
// and sellers in its dump minutes, down 5% or more in 10 minutes, 0.60%). Measured on 24 demo days: median 0.165%,
// p90 0.30%, 0.41% of trades over 1%, dump-minute sellers 0.58%, and one heavy panic a day (the episode below)
export const TUNE = { poolSol: 8_000, poolCoins: 200_000_000, rate: 5.4, size: 0.22, pump: 0.28, bleed: 0.18, wander: 0.2, lean: 1.8, panic: 0.015, flips: 1, flipSz: 14, sigma: 0.55, whale: 0.001, busy: 0.3, pumpSize: 1.45, pumpRate: 1.3, epN: 5, epShare: 0.022 };
const moodOf = (w) => {
  const r = rng('calm-mood', w);
  const x = r();
  return x < 0.17 ? { k: 'pump', bias: TUNE.pump * (0.7 + r() * 0.6), size: TUNE.pumpSize, rate: TUNE.pumpRate } : x < 0.38 ? { k: 'bleed', bias: -TUNE.bleed * (0.7 + r() * 0.6), size: 0.9, rate: 1.0 } : { k: 'chop', bias: (r() - 0.5) * 0.08, size: 1.0, rate: 0.9 };
};
const LULLS = 1;
function blockEvents(b) {
  const r = rng('calm-block', b);
  const ev = [];
  const busy = 1 - TUNE.busy / 2 + TUNE.busy * Math.sin((b * BLOCK_S / DAY_S) * 2 * Math.PI + 1.3) ** 2; // a daily rhythm
  const m = moodOf(Math.floor(b / 3));
  // now and then the chart goes quiet for a few minutes: the fee settles to the floor, and the
  // first trades after the lull pay it
  const rl = rng('calm-lull', b), lulls = [];
  for (let k = 0; k < LULLS; k++) if (rl() < 0.55) { const l0 = rl() * BLOCK_S, len = 120 + rl() * 150; lulls.push([l0, l0 + len]); }
  let t = 0;
  for (;;) {
    t += -Math.log(1 - r()) * (TUNE.rate / busy / m.rate);
    if (t >= BLOCK_S) break;
    if (lulls.some(([a, z]) => t > a && t < z)) { r(); r(); r(); r(); continue; }
    let sol = Math.min(45, Math.exp(normal(r) * TUNE.sigma + TUNE.size) * m.size); // median ~0.5 sol
    if (r() < TUNE.whale) sol = Math.min(70, sol * (6 + r() * 18)); // now and then a whale
    ev.push({ at: b * BLOCK_S + t, kind: 'noise', sol, buyBias: r(), mood: m.bias });
  }
  // quick round trips: a burst one way and most of it back within a minute, the wicks on a chart
  const flips = Math.floor(r() * TUNE.flips * m.rate);
  for (let i = 0; i < flips; i++) {
    const at = b * BLOCK_S + r() * (BLOCK_S - 60), up = r() < 0.5 + m.bias, sz = 2 + r() * r() * TUNE.flipSz;
    ev.push({ at, kind: 'flip', dir: up ? 'b2a' : 'a2b', sol: sz });
    ev.push({ at: at + 8 + r() * 50, kind: 'flip', dir: up ? 'a2b' : 'b2a', sol: sz * (0.6 + r() * 0.45) });
  }
  if (r() < TUNE.panic) {
    let at = b * BLOCK_S + r() * (BLOCK_S - 300);
    const n = 2 + Math.floor(r() * r() * 5);
    const first = 0.003 + r() * r() * r() * 0.006; // share of the pool's coins
    let sold = 0;
    for (let i = 0; i < n; i++) {
      const share = i ? first * (0.4 + r() * 0.6) : first;
      ev.push({ at, kind: 'panic', share });
      sold += share;
      at += 1.5 + r() * 5;
    }
    // dip buyers put back most of what was sold, over the next few minutes
    at += 120 + r() * 200;
    const buys = 6 + Math.floor(r() * 8);
    for (let i = 0; i < buys; i++) { ev.push({ at, kind: 'dip', back: (sold * (0.75 + r() * 0.3)) / buys }); at += 20 + r() * 60; }
  }
  return ev.sort((a, b2) => a.at - b2.at);
}
// the day's big one, about an hour back so it sits inside the chart's window: a fast pump that
// chasers buy into, then a heavy panic (a few sells of about 2% of the pool, seconds apart), the price
// slides for half an hour, and
// dip buyers take some of it back
function episode(E) {
  const r = rng('calm-episode', E);
  const ev = [];
  let at = E - 170;
  for (let i = 0; i < 12; i++) { ev.push({ at, kind: 'flip', dir: 'b2a', sol: 20 + r() * 15 }); at += 5 + r() * 5; }
  at = E;
  // the heavy panic: back-to-back sells of a few % of the pool's coins, the size of launch/RULE.md's
  // scripted panics. The rule charges them what it charges; at this size that climbs to the cap
  for (let i = 0; i < TUNE.epN; i++) { ev.push({ at, kind: 'panic', share: TUNE.epShare * (i ? 0.5 + r() * 0.5 : 1) }); at += 3 + r() * 9; }
  for (let i = 0; i < 26; i++) ev.push({ at: E + 60 + r() * 1740, kind: 'flip', dir: 'a2b', sol: 3 + r() * 8 });
  for (let i = 0; i < 10; i++) ev.push({ at: E + 300 + r() * 1200, kind: 'flip', dir: 'b2a', sol: 4 + r() * 8 });
  return ev;
}

export function createSim({ now = Date.now(), onTrade } = {}) {
  const vs = versions(now);
  const live = vs.find((n) => n.status === 'live');
  const rule = live.rule;
  const ruleBytes = encode(rule);
  // the pool: 20% of the supply against 8,000 sol, about a 40k sol market cap
  const pool = { ra: BigInt(TUNE.poolCoins) * 10n ** BigInt(DEC_A), rb: BigInt(TUNE.poolSol) * 10n ** BigInt(DEC_B), supply: 0n, sig: { vol: 0, drift: 0, anchor: 0n } };
  pool.supply = 62_000_000_000n;
  const P0 = Number(pool.rb) / Number(pool.ra); // lamports per raw coin unit, the price it drifts around
  // the price it leans toward wanders over hours, the way a real chart trends, then comes home
  // smooth seeded noise: knots every span seconds, eased between, so it never repeats or looks drawn
  const knot = (span, i) => rng('calm-anchor', span, i)() * 2 - 1;
  const vnoise = (sec, span) => { const x = sec / span, i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return knot(span, i) * (1 - u) + knot(span, i + 1) * u; };
  const anchorAt = (sec) => P0 * Math.exp(TUNE.wander * (0.62 * vnoise(sec, 7_200) + 0.26 * vnoise(sec, 2_400) + 0.12 * vnoise(sec, 700)));
  let p = pool;
  const trades = []; // newest last
  const hourly = new Map();
  const slotOf = (ms) => BigInt(Math.floor(ms / SLOT_MS));
  const price = () => Number(p.rb) / Number(p.ra);

  // a made-up wallet per trader: regulars come back, panickers and dip buyers are their own
  const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const walletOf = (e) => {
    let h = hash32(e.kind === 'noise' ? `w${Math.floor(rng(hash32(`${e.at}`))() * 900)}` : `${e.kind}${Math.floor(e.at / 600)}${Math.floor(e.at)}`);
    let w = '';
    for (let i = 0; i < 8; i++) { w += B58[h % 58]; h = Math.imul(h ^ (h >>> 13), 2654435761) >>> 0; }
    // a demo wallet reads as one: demo…a1k, never a plausible address
    return `demo${w.slice(0, 3).toLowerCase()}`;
  };
  function apply(e) {
    const ms = e.at * 1000;
    const slot = slotOf(ms);
    let dir, amt;
    if (e.kind === 'panic') { dir = 'a2b'; amt = BigInt(Math.floor(Number(p.ra) * e.share)); }
    else if (e.kind === 'dip') { dir = 'b2a'; amt = BigInt(Math.floor(Number(p.rb) * e.back)); }
    else if (e.kind === 'flip') { dir = e.dir; amt = dir === 'b2a' ? BigInt(Math.floor(e.sol * 1e9)) : BigInt(Math.floor((e.sol * 1e9) / price())); }
    else {
      // noise leans against the price's drift so it wanders but comes home
      const dev = Math.log(price() / anchorAt(e.at));
      dir = e.buyBias < 0.5 + e.mood - Math.max(-0.3, Math.min(0.3, dev * TUNE.lean)) ? 'b2a' : 'a2b';
      amt = dir === 'b2a' ? BigInt(Math.floor(e.sol * 1e9)) : BigInt(Math.floor((e.sol * 1e9) / price()));
    }
    if (amt <= 0n) return;
    const res = swap(rule, p, dir, amt, 0n, slot);
    if (!res) return;
    const px = price();
    p = res.pool;
    const solIn = dir === 'b2a' ? Number(amt) / 1e9 : (Number(amt) * px) / 1e9;
    const feeSol = dir === 'b2a' ? Number(res.feeAmt) / 1e9 : (Number(res.feeAmt) * px) / 1e9;
    const coins = dir === 'a2b' ? Number(amt) / 1e6 : Number(res.out) / 1e6;
    const tr = { t: ms, dir, sol: solIn, coins, supplyPct: (coins / SUPPLY_A) * 100, fee: res.fee, feeSol, panic: res.fee >= PANIC_PPM, id: `${e.at.toFixed(3)}`, px: price() * 1e-3, wallet: walletOf(e) };
    trades.push(tr);
    const h = Math.floor(e.at / 3600);
    const hb = hourly.get(h) || { h, vol: 0, fees: 0, panicFees: 0, n: 0 };
    hb.vol += solIn; hb.fees += feeSol; if (tr.panic && tr.dir === 'a2b') hb.panicFees += feeSol; hb.n++;
    hourly.set(h, hb);
    return tr;
  }

  // replay the last day
  const s0 = Math.floor(now / 1000) - DAY_S;
  let cursorBlock = Math.floor(s0 / BLOCK_S);
  let queue = [];
  const EP = Math.floor(now / 1_800_000) * 1800 - 3600; // 60 to 90 minutes before the page opened
  const epEv = episode(EP);
  const fill = () => {
    const b0 = cursorBlock * BLOCK_S;
    queue.push(...blockEvents(cursorBlock).filter((e) => e.at >= s0), ...epEv.filter((e) => e.at >= b0 && e.at < b0 + BLOCK_S && e.at >= s0));
    cursorBlock++;
  };
  while (cursorBlock * BLOCK_S <= now / 1000) fill();
  queue.sort((a, b2) => a.at - b2.at);
  while (queue.length && queue[0].at * 1000 <= now) apply(queue.shift());

  function advance(to = Date.now()) {
    let grew = false;
    while (cursorBlock * BLOCK_S <= to / 1000 + BLOCK_S) { fill(); grew = true; }
    if (grew) queue.sort((a, b2) => a.at - b2.at);
    const out = [];
    while (queue.length && queue[0].at * 1000 <= to) { const tr = apply(queue.shift()); if (tr) out.push(tr); }
    if (trades.length > 40_000) trades.splice(0, trades.length - 30_000);
    for (const tr of out) onTrade?.(tr);
    return out;
  }

  const api = {
    mode: 'demo',
    rule, ruleBytes,
    version: live.v,
    versions: vs,
    get pool() { return p; },
    trades,
    advance,
    slotNow: () => slotOf(Date.now()),
    price, // lamports per raw coin unit
    priceSolPerCoin: () => (price() * 1e6) / 1e9,
    feesNow() {
      const s = decay(rule.halfLife, p.sig, slotOf(Date.now()));
      return { sell: feeOf(rule, s.vol, s.drift, 'a2b'), buy: feeOf(rule, s.vol, s.drift, 'b2a'), vol: s.vol };
    },
    // the same swap the program would run, against the pool as it stands
    quote: (dir, amt, from = p, slot = slotOf(Date.now())) => swap(rule, from, dir, amt, 0n, slot),
    tvlSol: () => (Number(p.rb) / 1e9) * 2,
    stats() {
      const since = Date.now() - DAY_S * 1000;
      let vol = 0, fees = 0, panicFees = 0, n = 0, panics = 0;
      for (let i = trades.length - 1; i >= 0 && trades[i].t >= since; i--) {
        const t = trades[i]; vol += t.sol; fees += t.feeSol; n++; if (t.panic && t.dir === 'a2b') { panicFees += t.feeSol; panics++; }
      }
      const tvl = api.tvlSol();
      return { tvl, vol, fees, panicFees, n, panics, apr: (fees * 365) / tvl * 100, version: live.v };
    },
    hourly() {
      const h1 = Math.floor(Date.now() / 3600_000);
      return Array.from({ length: 24 }, (_, i) => hourly.get(h1 - 23 + i) || { h: h1 - 23 + i, vol: 0, fees: 0, panicFees: 0, n: 0 });
    },
  };
  return api;
}

export const units = { DEC_A, DEC_B, SUPPLY_A };
