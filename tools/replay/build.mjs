// Build web/data/replay.json, the demo market's data: real $USELESS swaps on its Raydium CPMM pool (pulled by
// pull.mjs), in order and at their real size, with the pool's real reserves at the start. Then run them
// through calm's launch rule here, exactly as web-src/replay.mjs will in the page, and print the report.
//   node tools/replay/build.mjs <raw.json> <openISO> --sol-usd <price> [--out web/data/replay.json] [--coin pnut]
// --coin picks the coin's facts below ($USELESS by default).
// No number is filled in: a transaction whose vault changes don't read as one swap is counted and left out.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createReplay, PANIC_PPM } from '../../web-src/replay.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const [rawFile, openIso] = args;
const raw = JSON.parse(readFileSync(rawFile, 'utf8'));
const OUT = opt('--out', join(ROOT, 'web', 'data', 'replay.json'));
const solUsd = Number(opt('--sol-usd', 'NaN'));
const COINS = {
  useless: { coin: { symbol: 'USELESS', mint: 'Dz9mQ9NzkBcCsuGPFJ3r1bS4wgqKMHBPiVuniW8Mbonk', decimals: 6, supply: 999_076_651.840114 }, dex: 'Raydium CPMM', venue: 'Raydium',
    real: { feePpm: 2500, lpFeePpm: 2100, note: 'Raydium CPMM trade fee 0.25% of the amount in; 84% of it stays with LPs (protocol 12%, fund 4%)' } },
  pnut: { coin: { symbol: 'Pnut', mint: '2qEHjDLDLbuBgRYvsxhc5D6uDWAivNFZGan56P1tpump', decimals: 6, supply: 999_837_457.858353 }, dex: 'Raydium AMM v4', venue: 'Raydium',
    real: { feePpm: 2500, lpFeePpm: 2200, note: 'Raydium AMM v4 trade fee 0.25% of the amount in; 0.22% stays with LPs, 0.03% goes to RAY buybacks' } },
};
const C = COINS[opt('--coin', 'useless')];
const COMMIT = JSON.parse(readFileSync(join(ROOT, 'launch', 'commitment.json'), 'utf8'));

// ── classify each transaction by what it did to the two vaults ──
const kinds = { buy: 0, sell: 0, liquidityIn: 0, liquidityOut: 0, none: 0, partial: 0 };
const swaps = [];
let breaks = 0, prev = null;
for (const t of raw.txs) {
  if (t.solPre == null || t.solPost == null || t.coinPre == null || t.coinPost == null) { kinds.partial++; continue; }
  const dS = BigInt(t.solPost) - BigInt(t.solPre), dC = BigInt(t.coinPost) - BigInt(t.coinPre);
  if (prev && (BigInt(t.solPre) !== BigInt(prev.solPost) || BigInt(t.coinPre) !== BigInt(prev.coinPost))) breaks++;
  prev = t;
  if (dS > 0n && dC < 0n) { kinds.buy++; swaps.push({ ...t, dir: 0, amt: dS }); }
  else if (dC > 0n && dS < 0n) { kinds.sell++; swaps.push({ ...t, dir: 1, amt: dC }); }
  else if (dS === 0n && dC === 0n) kinds.none++;
  else if (dS >= 0n && dC >= 0n) kinds.liquidityIn++;
  else kinds.liquidityOut++;
}
if (!swaps.length) throw new Error('no swaps');

// ── the data file ──
const first = swaps[0];
const ra = BigInt(first.coinPre), rb = BigInt(first.solPre);
const isqrt = (n) => { let x = BigInt(Math.floor(Math.sqrt(Number(n)))); while (x * x > n) x--; while ((x + 1n) * (x + 1n) <= n) x++; return x; };
const walletIx = new Map(), wallets = [];
const tag = (signer) => {
  if (!walletIx.has(signer)) {
    // a short tag from a hash of the signer: the same trader keeps the same tag, but no address is published
    const h = createHash('sha256').update(`calm-replay:${signer}`).digest();
    const A = 'abcdefghijkmnopqrstuvwxyz23456789';
    walletIx.set(signer, wallets.length);
    wallets.push(Array.from(h.subarray(0, 4), (b) => A[b % A.length]).join(''));
  }
  return walletIx.get(signer);
};
let tS = first.time, sl = first.slot;
const rows = swaps.map((s) => {
  const r = [s.time - tS, s.slot - sl, s.dir, Number(s.amt), tag(s.signer), -1];
  if (!Number.isSafeInteger(r[3])) throw new Error('amount past 2^53');
  tS = s.time; sl = s.slot;
  return r;
});
const fmt = (ms) => new Date(ms).toISOString().replace(':00.000Z', 'Z');
const data = {
  v: 1,
  label: null, // set below, from the span
  coin: C.coin,
  pool: { dex: C.dex, address: raw.pool },
  window: { from: fmt(first.time * 1000), open: openIso, to: fmt(swaps.at(-1).time * 1000) },
  real: { ...C.real, solUsd: Number.isFinite(solUsd) ? solUsd : null },
  rule: { hex: COMMIT.rule.hex, version: 1, cert: COMMIT.certificate.sha256 },
  seed: { ra: ra.toString(), rb: rb.toString(), supply: isqrt(ra * rb).toString(), slot: first.slot, time: new Date(first.time * 1000).toISOString() },
  wallets,
  sigs: [],
  trades: rows,
  source: { pulledAt: raw.pulledAt, transactions: raw.txs.length, kinds, chainBreaks: breaks },
};
const day = (iso) => iso.slice(0, 10);
const span = day(data.window.from) === day(data.window.to) ? day(data.window.from) : `${day(data.window.from)} to ${day(data.window.to)}`;
data.label = `replay: real $${C.coin.symbol} trades (${C.venue}, ${span} UTC) run through calm's fee rule. not affiliated with $${C.coin.symbol}. not calm's own market.`;

// ── run it, the way the page will ──
const open = Date.parse(openIso);
const all = createReplay(data, { now: open });
const hist = all.trades.slice();
const live = all.advance(Infinity);
const every = [...hist, ...live];
// keep the signatures of the trades worth checking, so a visitor can look them up: the 300 panic trades
// (1% or more) that paid the most, and the 50 largest trades of all
const keep = new Set([
  ...every.map((t, i) => [t, i]).filter(([t]) => t.panic).sort((x, y) => y[0].feeSol - x[0].feeSol).slice(0, 300).map(([, i]) => i),
  ...every.map((t, i) => [t, i]).sort((x, y) => y[0].sol - x[0].sol).slice(0, 50).map(([, i]) => i),
]);
for (const i of [...keep].sort((x, y) => x - y)) { rows[i][5] = data.sigs.length; data.sigs.push(swaps[i].sig); }
writeFileSync(OUT, JSON.stringify(data));

// ── report ──
const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
const report = (name, ts) => {
  const fees = ts.map((t) => t.fee).sort((a, b) => a - b);
  const q = (p) => fees[Math.min(fees.length - 1, Math.floor(p * fees.length))];
  const sells = ts.filter((t) => t.dir === 'a2b');
  const panics = sells.filter((t) => t.panic);
  const big = panics.slice().sort((a, b) => b.feeSol - a.feeSol)[0];
  const largest = ts.slice().sort((a, b) => b.sol - a.sol)[0];
  const capped = ts.filter((t) => t.fee >= 99_000);
  return {
    name, from: new Date(ts[0].realT).toISOString(), to: new Date(ts.at(-1).realT).toISOString(), trades: ts.length, buys: ts.length - sells.length, sells: sells.length,
    volumeSol: +sum(ts, (t) => t.sol).toFixed(2),
    calmFeesSol: +sum(ts, (t) => t.feeSol).toFixed(3), realFeesSol: +sum(ts, (t) => t.realFeeSol).toFixed(3), realLpFeesSol: +sum(ts, (t) => t.realLpFeeSol).toFixed(3),
    calmAvgPpm: Math.round((sum(ts, (t) => t.feeSol) / sum(ts, (t) => t.sol)) * 1e6), medianPpm: q(0.5), p90Ppm: q(0.9), p99Ppm: q(0.99),
    over1pct: panics.length, over1pctShare: +((panics.length / ts.length) * 100).toFixed(2), paidByPanicSol: +sum(panics, (t) => t.feeSol).toFixed(3),
    largestTrade: { realTime: new Date(largest.realT).toISOString(), dir: largest.dir, sol: +largest.sol.toFixed(2), coins: Math.round(largest.coins), feePpm: largest.fee, calmFeeSol: +largest.feeSol.toFixed(4), raydiumFeeSol: +largest.realFeeSol.toFixed(4), sig: swaps[every.indexOf(largest)].sig },
    atCap: { trades: capped.length, buys: capped.filter((t) => t.dir === 'b2a').length, calmFeesSol: +sum(capped, (t) => t.feeSol).toFixed(3) },
    biggestPanic: big && { realTime: new Date(big.realT).toISOString(), sol: +big.sol.toFixed(3), coins: Math.round(big.coins), feePpm: big.fee, calmFeeSol: +big.feeSol.toFixed(4), raydiumFeeSol: +big.realFeeSol.toFixed(4), sig: swaps[every.indexOf(big)].sig },
  };
};
// price tracking: calm's pool against the real one after each trade
let maxDev = 0, at = null;
for (let i = 0; i < every.length; i++) {
  const realPx = Number(swaps[i].solPost) / Number(swaps[i].coinPost) * 1e-3;
  const dev = Math.abs(every[i].px / realPx - 1);
  if (dev > maxDev) { maxDev = dev; at = new Date(every[i].realT).toISOString(); }
}
const endReal = Number(swaps.at(-1).solPost) / Number(swaps.at(-1).coinPost) * 1e-3;
const out = {
  file: OUT, bytes: JSON.stringify(data).length, source: data.source, label: data.label,
  history24h: report('24h before open (the page opens on this)', hist),
  liveTail: live.length ? report('after open (arrives live)', live) : null,
  tracking: { maxDeviationPct: +(maxDev * 100).toFixed(2), at, endCalmPx: every.at(-1).px, endRealPx: endReal, endDeviationPct: +((every.at(-1).px / endReal - 1) * 100).toFixed(2) },
  sigsKept: data.sigs.length,
};
console.log(JSON.stringify(out, null, 1));
writeFileSync(opt('--report', join(ROOT, 'tools', 'replay', 'report.json')), JSON.stringify(out, null, 1) + '\n');
