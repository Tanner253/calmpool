// Shallow seed-pool scorer for calm's launch rule (launch/RULE.md).
// A real memecoin day is replayed through a pool holding S SOL a side, at measured mainnet slot speed.
// The external price follows the real minute candles; arbitrage trades the pool back to it when it pays
// after the fee (as engine/sim). User trades keep their real sizes in SOL (each archive's own trades) and
// arrive with the day's real turnover, as a share of the pool's own depth (routing in proportion to depth),
// times a busy factor. Every fee is the program's own math (client/math.mjs: decay, feeOf, swap).
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function load(calm) {
  const M = await import(pathToFileURL(join(calm, 'client/math.mjs')).href);
  // more archived market days (same jsonl format as data/archive): CALM_EXTRA_ARCHIVE, else a sibling checkout's
  const E = process.env.CALM_EXTRA_ARCHIVE || join(calm, '..', 'eidos', 'data', 'archive');
  const C = join(calm, 'data/archive');
  const read = (dirs) => {
    const candles = new Map(), trades = new Map(); let meta = null;
    for (const dir of dirs) if (existsSync(dir)) for (const f of readdirSync(dir).filter((x) => x.endsWith('.jsonl')).sort())
      for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
        if (!line.trim()) continue;
        const r = JSON.parse(line);
        if (r.k === 'c') candles.set(r.t, r); else if (r.k === 't') trades.set(r.id, r); else if (r.k === 'm' && (!meta || r.at >= meta.at)) meta = r;
      }
    return { candles, trades, meta };
  };
  const build = (id, dirs) => {
    const { candles, trades, meta } = read(dirs);
    const cs = [...candles.values()].sort((a, b) => a.t - b.t);
    const minutes = []; let last = cs[0].c;
    for (let t = cs[0].t; t <= cs.at(-1).t; t += 60) {
      const c = candles.get(t);
      if (c) { minutes.push({ o: c.o, h: c.h, l: c.l, c: c.c, v: c.v }); last = c.c; } else minutes.push({ o: last, h: last, l: last, c: last, v: 0 });
    }
    const tvlQuote = meta.tvlUsd / meta.quoteUsd; // SOL
    const sizesSol = [...trades.values()].map((x) => x.usd / meta.quoteUsd).filter((x) => x > 0 && isFinite(x)).sort((a, b) => a - b);
    return { id, name: meta.name, feeRef: meta.feeRef, minutes: minutes.map((m) => ({ ...m, turn: m.v / tvlQuote })), sizesSol, tvlQuote };
  };
  const sets = [
    build('claudia', [join(E, 'claudia-sol'), join(E, 'm-Fe7bpDYCs74GqiCUF14HwgUMToPKV1d9mDYVX5BTohFr'), join(C, 'claudia-sol')]),
    build('bonk', [join(E, 'm-5zpyutJu9ee6jFymDGoK7F6S5Kczqtc9FomP3ueKuyA9')]),
    build('young', [join(E, 'm-A7bp4uTYS12oNeRq2xuGghLDk4qbJF4N4BWdvo5JcSbm')]),
  ];
  const extra = { trump: build('trump', [join(C, 'trump-usdc'), join(E, 'trump-usdc')]) };
  return { M, sets, extra };
}

const NOISE_SHARE = 0.5, M_MAX = 2.5, ARB_MIN = 1e-8, MAXN = 60, WIN = 360;

function splitmix(seed) {
  let s = BigInt.asUintN(64, seed);
  const next = () => { s = BigInt.asUintN(64, s + 0x9E3779B97F4A7C15n); let z = s; z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n); z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94D049BB133111EBn); return z ^ (z >> 31n); };
  return { next, unit: () => Number(next() >> 11n) / 2 ** 53 };
}

/** The events of every 6-hour window of a dataset, for a pool of S SOL a side. Deterministic. */
export function events(d, pi, S, { spm, busy = 1, salt = 0xCA1E0000n }) {
  const ticks = [0, Math.round(spm / 4), Math.round(spm / 2), Math.round((3 * spm) / 4)];
  const win = Math.min(WIN, d.minutes.length);
  const n = Math.max(1, Math.floor(d.minutes.length / win)), ws = [];
  for (let w = 0; w < n; w++) {
    const start = w * win, p0 = d.minutes[start].o, ev = [];
    for (let k = 0; k < win; k++) {
      const m = d.minutes[start + k], base = k * spm;
      const path = m.c >= m.o ? [m.o, m.l, m.h, m.c] : [m.o, m.h, m.l, m.c];
      path.forEach((p, i) => ev.push({ slot: base + ticks[i], arb: p / p0, minute: k }));
      const budget = m.turn * 2 * S * NOISE_SHARE * M_MAX * busy; // SOL this minute
      if (budget > 0 && d.sizesSol.length) {
        const rng = splitmix((BigInt(pi) << 40n) ^ BigInt(start + k) ^ (BigInt(Math.round(S * 1000)) << 20n) ^ salt);
        const tr = []; let sum = 0;
        while (sum < budget && tr.length < MAXN) { const s = Math.min(d.sizesSol[Number(rng.next() % BigInt(d.sizesSol.length))], Math.max(budget - sum, 1e-6)); sum += s; tr.push(s); }
        const scale = sum < budget ? budget / sum : 1;
        for (const s of tr) ev.push({ slot: base + Number(rng.next() % BigInt(spm)), sol: s * scale, buy: (rng.next() & 1n) === 1n, u: rng.unit(), minute: k });
      }
    }
    ev.sort((a, b) => a.slot - b.slot);
    ws.push({ start, ev, p0, win });
  }
  return ws;
}

/** Replay one rule on prepared windows. Returns the user fills and the LP result. */
export function replay(M, g, d, ws, S, spm) {
  const R0 = BigInt(Math.round(S * 1e9));
  const fills = []; let lpSum = 0, lpN = 0;
  for (const w of ws) {
    let pool = { ra: R0, rb: R0, supply: R0, sig: { vol: 0, drift: 0, anchor: 0n } };
    let cur = 1;
    for (const e of w.ev) {
      const now = BigInt(e.slot);
      const gm = w.start + e.minute, back = Math.max(0, gm - 10);
      if (e.arb !== undefined) {
        const p = e.arb; cur = p;
        const s = M.decay(g.halfLife, pool.sig, now);
        const x = Number(pool.ra), y = Number(pool.rb);
        const dir = p > y / x ? 'b2a' : 'a2b';
        const f = M.feeOf(g, s.vol, s.drift, dir) / 1e6;
        let amt, profit;
        if (dir === 'b2a') { const ee = Math.sqrt(p * x * y * (1 - f)) - y; if (ee <= 0) continue; amt = ee / (1 - f); profit = (x * ee) / (y + ee) * p - amt; }
        else { const ee = Math.sqrt((x * y * (1 - f)) / p) - x; if (ee <= 0) continue; amt = ee / (1 - f); profit = (y * ee) / (x + ee) - amt * p; }
        if (profit <= ARB_MIN * (x * p + y) || amt < 1) continue;
        const r = M.swap(g, pool, dir, BigInt(Math.floor(amt)), 0n, now);
        if (r) pool = r.pool;
      } else {
        const dir = e.buy ? 'b2a' : 'a2b';
        const quote = e.sol * 1e9; // lamports of SOL value
        const amt = e.buy ? quote : quote / cur;
        if (amt < 1) continue;
        const r = M.swap(g, pool, dir, BigInt(Math.floor(amt)), 0n, now);
        if (!r) continue;
        const depth = (Number(pool.ra) * cur + Number(pool.rb)) / 2;
        const [prem, imp] = e.buy ? [(amt / Number(r.out)) / cur - 1, amt / depth] : [1 - Number(r.out) / (amt * cur), (amt * cur) / depth];
        const m = Math.min(Math.exp(1 - (prem - imp) / (d.feeRef / 1e6)), M_MAX);
        if (e.u * M_MAX >= m) continue; // the trader walks away (engine/sim's willingness)
        pool = r.pool;
        fills.push({ fee: r.fee, sell: !e.buy, sol: e.sol, r10: d.minutes[gm].o / d.minutes[back].o - 1 });
      }
    }
    const pEnd = d.minutes[w.start + w.win - 1].c / w.p0;
    const val = Number(pool.ra) * pEnd + Number(pool.rb), hold = Number(R0) * pEnd + Number(R0);
    lpSum += (val / hold - 1) * (1440 / w.win); lpN++;
  }
  return { fills, lpBpsDay: (lpSum / lpN) * 1e4 };
}

const pct = (a, p) => (a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : NaN);
export function stats(fills) {
  const a = fills.map((f) => f.fee).sort((x, y) => x - y);
  const calm = fills.filter((f) => Math.abs(f.r10) < 0.02).map((f) => f.fee).sort((x, y) => x - y);
  const dump = fills.filter((f) => f.sell && f.r10 <= -0.05).map((f) => f.fee).sort((x, y) => x - y);
  const small = fills.filter((f) => f.sol < 0.4).map((f) => f.fee).sort((x, y) => x - y);
  const large = fills.filter((f) => f.sol >= 0.4).map((f) => f.fee).sort((x, y) => x - y);
  return {
    n: a.length, median: pct(a, 0.5), p90: pct(a, 0.9), over1: a.length ? a.filter((x) => x > 10000).length / a.length : NaN,
    calmMedian: pct(calm, 0.5), calmN: calm.length, dumpSellMedian: pct(dump, 0.5), dumpN: dump.length,
    smallMedian: pct(small, 0.5), largeMedian: pct(large, 0.5),
  };
}
