// the shadow fee: calm's fee rule replayed over $calm's own PumpSwap trades (/api/gt/pump's tape). Pure:
// no page, no network. The maths is client/math.mjs, the integer code the program and the proofs agree on.
//
// How a PumpSwap trade becomes a calm trade:
//   - The price path is the real one. Each trade is quoted on the reserves PumpSwap priced it on (the coin
//     side, and the vault plus the virtual quote reserve on the SOL side), read from its own event. The replay
//     never lets a make-believe pool drift away from the market.
//   - The amount in is what the trade really put in: a buy's SOL with every fee in it, a sell's coins.
//   - The rule's memory is the only thing carried from trade to trade, as the program carries it: vol and
//     drift, each halved once per half-life of slots since the last trade. A trade pays the fee that memory
//     gives before it; then its own size is added, 20,000 x amount in / reserve on that side (1% of the pool
//     adds 200), up to 20,000. A buy pushes drift up, a sell pushes it down.
//   - The halving clock ticks on multiples of the half-life counted from slot 0, so a trade gets the same fee
//     from any window that holds its warm-up.
//   - The tape opens in the middle of a market, with the memory unknown. It starts empty, and every trade in
//     the first WARMUP half-lives (of the slowest rule here, so each version is judged on the same trades) only
//     fills it. A single trade adds at most 20,000, and 15 halvings take 20,000 to 0.
//
// What it is not: traders would act differently under another fee, and calm's pool has its own depth. It says
// what the rule would have asked for, trade by trade. It is never income.
import { decode, encode, fromHex, toHex, swap, decay, feeOf } from '../client/math.mjs';

// the shipped versions' rules, as they went on chain (site/data/gens; tests/shadow.mjs checks them)
export const SHIPPED = Object.freeze({
  1: '4547013b4c040000a0860100bc00000011000000bc01000023010000501a0000f1010000621b000054030000a08601000c00000063000000ae02000095000000e704000013010000db140000b3000000',
  2: '4547010d880300000d7f01007500000008000000dd010000970000003d1d0000f60100003d1d000054030000097f01001300000044000000b1020000ab000000d5060000bb000000931a000068010000',
  3: '45470101ac040000ce8201008d0000000f000000e3010000b900000025160000980200002516000059050000bd5f01000b00000055000000c30200001f010000ff0e0000d50000000c15000060000000',
  4: '4547010838020000a08601007f000000060000008d0200007b00000029260000460200002926000039060000a08601000900000071000000990200007f000000400d0000c0000000321e00008f020000',
});
export const WARMUP = 15; // half-lives
export const MIN_TRADES = 20; // fewer than this, after the warm-up, and the summary says nothing

/** The versions to offer: the shipped ones, plus the pool's live rule ({ version, rule }) when this build does not know it.
 *  live: the one to open on; known: the pool itself said it runs that one (else it is the last rule this build knows). */
export function rulesOf(live) {
  const m = new Map(Object.entries(SHIPPED).map(([v, hex]) => [Number(v), hex]));
  const bytes = live?.rule && Number.isInteger(live.version) && live.version > 0 ? encode(live.rule) : null;
  if (bytes && decode(bytes)) m.set(live.version, toHex(bytes));
  const top = live?.version && m.has(live.version) ? live.version : Math.max(...m.keys());
  return [...m].sort((a, b) => a[0] - b[0]).map(([v, h]) => ({ v, hex: h, rule: decode(fromHex(h)), live: v === top, known: v === top && v === live?.version }));
}
/** The warm-up in slots, the same for every version compared. */
export const warmupSlots = (rules) => WARMUP * Math.max(...rules.map((r) => r.rule.halfLife));

const SIG = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const whole = (v) => Number.isSafeInteger(v) && v >= 0;
/** The API's tape as objects, oldest first (pumpFee: the lamports PumpSwap charged). A row that is not a trade is left out. */
export function readTape(tape) {
  const f = tape?.fields, rows = tape?.rows;
  if (!Array.isArray(f) || !Array.isArray(rows)) return null;
  const at = Object.fromEntries(['t', 'slot', 'i', 'sig', 'sell', 'sol', 'coin', 'base', 'quote', 'fee', 'bps'].map((k) => [k, f.indexOf(k)]));
  if (Object.entries(at).some(([k, i]) => i < 0 && k !== 'i')) return null;
  const out = [];
  for (const r of rows) {
    if (!Array.isArray(r)) continue;
    const x = Object.fromEntries(Object.entries(at).map(([k, i]) => [k, r[i]]));
    if (typeof x.sig !== 'string' || !SIG.test(x.sig) || ![x.t, x.slot, x.sol, x.coin, x.base, x.quote, x.fee, x.bps].every(whole)) continue;
    if (!x.t || !x.sol || !x.coin || !x.base || !x.quote || x.fee >= x.sol) continue;
    const { fee, ...rest } = x;
    out.push({ ...rest, pumpFee: fee, sell: x.sell === 1 });
  }
  return out.sort((a, b) => a.slot - b.slot || (whole(a.i) && whole(b.i) ? a.i - b.i : 0));
}

const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const signalMove = (vol) => vol / 200; // the memory as a percent of the pool traded (1% adds 200)

/**
 * trades: readTape's. rule: a decoded rule. warm: slots of warm-up. sig: the memory to start from (tests).
 * Each trade gets { fee (calm's, ppm of what went in), feeSol (lamports), out, pumpOut, lower, warm, before, after }:
 *   lower   on the same reserves, the trade would have come out with more under calm's rule. It compares the
 *           amounts received, so it holds whichever side each venue takes its fee on
 *   before, after   the rule's memory around the trade ({ vol, drift, anchor })
 */
export function replay(trades, rule, { warm = 0, sig = null } = {}) {
  if (!trades.length) return [];
  const hl = BigInt(rule.halfLife), s0 = BigInt(trades[0].slot);
  let mem = sig || { vol: 0, drift: 0, anchor: s0 - (s0 % hl) };
  const end = trades[0].slot + warm;
  return trades.map((x) => {
    const now = BigInt(x.slot), dir = x.sell ? 'a2b' : 'b2a', amt = BigInt(x.sell ? x.coin : x.sol);
    const before = decay(rule.halfLife, mem, now);
    const r = swap(rule, { ra: BigInt(x.base), rb: BigInt(x.quote), supply: 0n, sig: mem }, dir, amt, 0n, now);
    // too small to come out with anything: the program would refuse it, so it leaves no mark
    if (!r) return { ...x, fee: feeOf(rule, before.vol, before.drift, dir), feeSol: 0, out: 0, pumpOut: x.sell ? x.sol - x.pumpFee : x.coin, lower: false, warm: x.slot < end, before, after: before };
    mem = r.pool.sig;
    const out = Number(r.out), feeIn = Number(r.feeAmt);
    // a sell's fee is taken in the coin; in SOL it is worth what the rest of the coins fetched, pro rata
    const feeSol = x.sell ? Math.round((out * feeIn) / Math.max(1, x.coin - feeIn)) : feeIn;
    const pumpOut = x.sell ? x.sol - x.pumpFee : x.coin;
    return { ...x, fee: r.fee, feeSol, out, pumpOut, lower: out > pumpOut, warm: x.slot < end, before, after: mem };
  });
}

/** The trade that left the most in the rule's memory as trade k arrived: what set its fee off. */
export function triggerOf(done, k, halfLife) {
  let best = -1, most = 0;
  for (let j = k - 1; j >= 0; j--) {
    const halvings = Number((done[k].before.anchor - done[j].after.anchor) / BigInt(halfLife));
    if (halvings > 30) break;
    const left = (done[j].after.vol - done[j].before.vol) / 2 ** halvings;
    if (left > most) { most = left; best = j; }
  }
  return best;
}

/** The summary over the trades after the warm-up. enough: false below MIN_TRADES. No sum of fees, ever. */
export function summarize(done, rule) {
  const idx = [];
  done.forEach((x, i) => { if (!x.warm) idx.push(i); });
  const on = idx.map((i) => done[i]);
  let top = -1;
  // several trades can hit the rule's cap: the peak is the one with the most in the memory
  for (const i of idx) if (top < 0 || done[i].fee > done[top].fee || (done[i].fee === done[top].fee && done[i].before.vol > done[top].before.vol)) top = i;
  return {
    n: on.length, enough: on.length >= MIN_TRADES, lower: on.filter((x) => x.lower).length,
    median: median(on.map((x) => x.fee)), pumpBps: median(on.map((x) => x.bps)),
    top, trigger: top < 0 ? -1 : triggerOf(done, top, rule.halfLife),
    from: on[0]?.t ?? null, to: on.at(-1)?.t ?? null,
  };
}

/** Seconds as "40s", "12m", "2.0h". */
export const spanText = (s) => (s < 60 ? `${Math.max(0, Math.round(s))}s` : s < 5400 ? `${Math.round(s / 60)}m` : `${(s / 3600).toFixed(1)}h`);
/** What to say before the figures when the tape is an old copy ('' while it is not). sec: seconds since it was received. */
export const oldTape = (body, sec, failed = false) => (body?.stale || failed ? `the tape could not be read just now, so this is the last good copy, ${spanText((body?.staleSec || 0) + sec)} old. ` : '');

/** What a small sell would pay at a slot after trade x: the living line between two trades. */
export function feeAt(rule, x, slot) {
  const s = decay(rule.halfLife, x.after, BigInt(slot));
  return feeOf(rule, s.vol, s.drift, 'a2b');
}

/** The link to one trade: #shadow=<signature>.v<version>. Anything else is not a link. */
export const linkOf = (sig, v) => `#shadow=${sig}.v${v}`;
export function readLink(hash) {
  const m = /^#shadow=([1-9A-HJ-NP-Za-km-z]{64,88})(?:\.v([1-9]\d{0,2}))?$/.exec(String(hash || ''));
  return m ? { sig: m[1], v: m[2] ? Number(m[2]) : null } : null;
}
