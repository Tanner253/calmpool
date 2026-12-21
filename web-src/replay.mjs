// calm's demo market as a replay of a real one: every swap a real memecoin pool took (web/data/replay.json,
// built by tools/replay/build.mjs from public mainnet transactions), in order and at its real size, run
// through calm's launch fee rule and pool math (client/math.mjs, the code the program and the proofs agree
// on), from the real pool's reserves at the replay's start. Each trade carries what calm would have charged
// beside what it really paid. Nothing here touches the chain or sends anything.
//
// The clock: the page opens at the replay's `open` moment (shortly after its sharpest red move), with the
// 24 hours before it as history; the trades after `open` then arrive in real time until the data ends.
// A trade's `t` is when it shows on this page; `realT` is when it really happened (UTC ms).
// It offers the same surface as sim.mjs's createSim, so the pages take either.
import { decode, swap, feeOf, decay, fromHex } from '../client/math.mjs';

export const PANIC_PPM = 10_000; // a trade that pays 1% or more is a panic (as sim.mjs)
const SLOT_S = 0.4;
const DAY_MS = 86_400_000;

export async function loadReplay(url = '/data/replay.json') {
  const r = await fetch(url, { cache: 'force-cache' });
  if (!r.ok) throw new Error(`replay data: ${r.status}`);
  return r.json();
}

/**
 * data: replay.json. now: the page's clock at open. Returns the market source the pages read.
 * Trades are [dtSec, dSlot, dir (0 buy, 1 sell), amountIn (raw units of what was paid in), wallet index, sig index]
 * with dtSec and dSlot from the previous trade.
 */
export function createReplay(data, { now = Date.now(), onTrade } = {}) {
  const rule = decode(fromHex(data.rule.hex));
  const ruleBytes = fromHex(data.rule.hex);
  const DEC_A = data.coin.decimals, DEC_B = 9;
  const SUPPLY_A = data.coin.supply; // whole coins
  const REAL_PPM = data.real.feePpm, REAL_LP_PPM = data.real.lpFeePpm;
  const open = Date.parse(data.window.open);
  const shift = now - open; // page ms = real ms + shift
  let p = { ra: BigInt(data.seed.ra), rb: BigInt(data.seed.rb), supply: BigInt(data.seed.supply), sig: { vol: 0, drift: 0, anchor: BigInt(data.seed.slot) } };
  const price = () => Number(p.rb) / Number(p.ra); // lamports per raw coin unit
  const trades = []; // newest last
  const hourly = new Map();
  let k = 0, tSec = Date.parse(data.seed.time) / 1000, slot = data.seed.slot;
  let lastSlot = slot, lastSec = tSec;

  function apply(row) {
    const [dt, ds, d, amt, wi, si] = row;
    tSec += dt; slot += ds; lastSlot = slot; lastSec = tSec;
    const dir = d === 1 ? 'a2b' : 'b2a';
    const amtIn = BigInt(amt);
    const px = price();
    const res = swap(rule, p, dir, amtIn, 0n, BigInt(slot));
    if (!res) return null;
    p = res.pool;
    // a sell's size in sol is what it fetched, plus its fee at the price it got: for a trade big enough to
    // move the pool a lot, valuing the coins at the price before it would overstate it
    const got = dir === 'a2b' ? Number(res.out) / 1e9 : 0, net = Number(amtIn - res.feeAmt);
    const feeSol = dir === 'b2a' ? Number(res.feeAmt) / 1e9 : net > 0 ? (got * Number(res.feeAmt)) / net : (Number(res.feeAmt) * px) / 1e9;
    const sol = dir === 'b2a' ? Number(amtIn) / 1e9 : got + feeSol;
    const coins = dir === 'a2b' ? Number(amtIn) / 10 ** DEC_A : Number(res.out) / 10 ** DEC_A;
    const realT = tSec * 1000;
    const tr = {
      t: realT + shift, realT, dir, sol, coins, supplyPct: (coins / SUPPLY_A) * 100,
      fee: res.fee, feeSol, panic: res.fee >= PANIC_PPM,
      realFee: REAL_PPM, realFeeSol: (sol * REAL_PPM) / 1e6, realLpFeeSol: (sol * REAL_LP_PPM) / 1e6,
      id: `${slot}.${k}`, px: price() * 10 ** (DEC_A - DEC_B), slot,
      wallet: `demo${data.wallets[wi]}`, realSig: data.sigs?.[si] ?? null,
    };
    trades.push(tr);
    const h = Math.floor(tr.t / 3600_000);
    const hb = hourly.get(h) || { h, vol: 0, fees: 0, panicFees: 0, realFees: 0, n: 0 };
    hb.vol += sol; hb.fees += feeSol; hb.realFees += tr.realFeeSol; if (tr.panic && dir === 'a2b') hb.panicFees += feeSol; hb.n++;
    hourly.set(h, hb);
    return tr;
  }
  const nextRealMs = () => (k < data.trades.length ? (tSec + data.trades[k][0]) * 1000 : Infinity);
  // everything up to the open moment is history
  while (nextRealMs() <= open) apply(data.trades[k++]);

  function advance(to = Date.now()) {
    const out = [];
    while (k < data.trades.length && nextRealMs() + shift <= to) { const tr = apply(data.trades[k++]); if (tr) out.push(tr); }
    if (trades.length > 60_000) trades.splice(0, trades.length - 50_000);
    for (const tr of out) onTrade?.(tr);
    return out;
  }
  // the slot the replay's clock stands at: the last trade's slot, plus the time since it
  const slotNow = () => BigInt(lastSlot + Math.max(0, Math.floor((Date.now() - shift - lastSec * 1000) / 1000 / SLOT_S)));

  const api = {
    mode: 'replay',
    replay: { coin: data.coin, window: data.window, real: data.real, label: data.label, done: () => k >= data.trades.length },
    rule, ruleBytes,
    version: 1,
    versions: [{ id: 'v1', v: 1, parent: null, t: open + shift - 30 * DAY_MS, rule, score: null, status: 'live', lane: 0 }],
    get pool() { return p; },
    trades,
    advance,
    slotNow,
    price,
    priceSolPerCoin: () => price() * 10 ** (DEC_A - DEC_B),
    solUsd: () => data.real.solUsd,
    feesNow() {
      const s = decay(rule.halfLife, p.sig, slotNow());
      return { sell: feeOf(rule, s.vol, s.drift, 'a2b'), buy: feeOf(rule, s.vol, s.drift, 'b2a'), vol: s.vol };
    },
    quote: (dir, amt, from = p, at = slotNow()) => swap(rule, from, dir, amt, 0n, at),
    tvlSol: () => (Number(p.rb) / 1e9) * 2,
    stats() {
      const since = Date.now() - DAY_MS;
      let vol = 0, fees = 0, panicFees = 0, n = 0, panics = 0, realFees = 0, realLpFees = 0;
      for (let i = trades.length - 1; i >= 0 && trades[i].t >= since; i--) {
        const t = trades[i]; vol += t.sol; fees += t.feeSol; realFees += t.realFeeSol; realLpFees += t.realLpFeeSol; n++;
        if (t.panic && t.dir === 'a2b') { panicFees += t.feeSol; panics++; }
      }
      const tvl = api.tvlSol();
      return { tvl, vol, fees, panicFees, n, panics, apr: (fees * 365) / tvl * 100, version: 1, realFees, realLpFees, realApr: (realLpFees * 365) / tvl * 100 };
    },
    hourly() {
      const h1 = Math.floor(Date.now() / 3600_000);
      return Array.from({ length: 24 }, (_, i) => hourly.get(h1 - 23 + i) || { h: h1 - 23 + i, vol: 0, fees: 0, panicFees: 0, realFees: 0, n: 0 });
    },
  };
  return api;
}
