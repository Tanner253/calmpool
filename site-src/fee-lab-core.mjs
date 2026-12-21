// The Fee Lab's market preparation, apart from the page so the tests can run it: the pool data from
// /api/fee-lab, through engine/market.mjs (the loop's own builder), into the simulator's text.
import { toSimInput, marketText } from '../engine/market.mjs';

export const WIN = 360; // the simulator's window, in minutes (engine/sim/src/lib.rs)

/** The market for the simulator: the pool's minutes, trimmed to the most recent 6-hour windows (an
 *  even number when there are two or more, so calm and volatile windows split evenly), and its trade
 *  sizes. A pool younger than 12 hours gets one window. */
export function prepare(data, feeRef) {
  const p = data.pool;
  if (!(p.tvlUsd > 0) || !(p.quoteUsd > 0) || data.candles.length < 2) return { error: 'not enough market data for this pool yet' };
  const [input] = toSimInput([{
    id: 'pool', name: p.name, dex: p.dex, address: p.address, base: p.baseSymbol, quote: p.quoteSymbol,
    feeRef, tvlUsd: p.tvlUsd, quoteUsd: p.quoteUsd, candles: data.candles, trades: data.trades,
  }]);
  let n = Math.floor(input.minutes.length / WIN);
  if (n > 1 && n % 2) n -= 1;
  if (n < 1) return { error: `not enough history yet: the replay needs 6 hours of trading, this pool has ${Math.floor(input.minutes.length / 60)}` };
  input.minutes = input.minutes.slice(-n * WIN);
  return { market: marketText([input]), windows: n, trades: data.trades.length };
}


// What each venue charges, when GeckoTerminal does not say: an assumption the person can change.
// The venue defaults the Lab used before it read fees from chain: kept only to label old share links
// that were built on one (their signature can't say where the fee came from; site-src/fee-lab.mjs).
export const OLD_VENUE_FEE = { 'pump-fun': 12500, pumpswap: 2500, raydium: 2500, 'raydium-clmm': 2500, meteora: 2000, orca: 3000 };
export const VENUE_NAME = { 'pump-fun': 'pump.fun bonding curve', pumpswap: 'PumpSwap', raydium: 'Raydium', 'raydium-clmm': 'Raydium CLMM', meteora: 'Meteora', orca: 'Orca' };
const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX'];
export const roman = (n) => ROMAN[n] ?? String(n);
export const pct = (ppm) => `${(ppm / 10000).toFixed(ppm % 1000 === 0 ? (ppm % 10000 === 0 ? 0 : 1) : 2)}%`;

/** The pool's own fee, read from chain by /api/fee-lab (loop/lib/pool-fees.mjs), or null: no assumed fees. */
export function defaultFee(pool) {
  return Number.isInteger(pool?.feePpm) && pool.feePpm >= 1 && pool.feePpm <= 100000 ? pool.feePpm : null;
}

/** The live generation from /data/lineage.json: { gen, genome, spm }. */
export function liveGenOf(j) {
  const g = (j?.generations || []).filter((x) => x?.genome).sort((a, b) => b.gen - a.gen)[0];
  if (!g) throw new Error('no live generation');
  const spm = g.slotMs ? Math.round(60000 / g.slotMs) : g.clock?.slotsPerMin || 150;
  return { gen: g.gen, genome: g.genome, spm: Math.min(6000, Math.max(60, spm)) };
}

/** One request to the simulator (its WebAssembly exports): what `calm-sim <mode> <split> …` prints. */
export function simRun(x, mode, split, spm, hexes, market) {
  const req = new TextEncoder().encode(`${mode} ${split} ${spm}\n${hexes.join('\n')}\n---\n${market}`);
  const p = x.alloc(req.length);
  new Uint8Array(x.memory.buffer, p, req.length).set(req);
  const code = x.run(p, req.length);
  const out = new TextDecoder().decode(new Uint8Array(x.memory.buffer, x.out_ptr(), x.out_len()));
  if (code !== 0) throw new Error(out.replace(/^error: /, '').trim());
  return out.trim().split('\n').map((l) => JSON.parse(l));
}

/** A rule's net for LPs, per $10,000 a day, from one simulator row (as the page shows it). */
export const netOf = (row, windows) => { const p = row.pools?.[0]; if (!p) throw new Error(row.error || 'no score'); return windows === 1 ? p.windows[0] : p.score; };

/**
 * The headline of a result, as the share link carries it: the live generation against the pool's own
 * flat fee, LP net per $10,000 a day in cents, over the replayed hours, to the data's time.
 * flatHex: the genome hex of a flat fee (engine/genome.mjs hexOf(flat(fee))).
 */
export function headline(x, data, gen, flatHex) {
  const fee = defaultFee(data.pool);
  if (!fee) return null;
  const prep = prepare(data, fee);
  if (prep.error) return null;
  const out = simRun(x, 'score', 'all', gen.spm, [gen.genome, flatHex(fee)], prep.market);
  return { gen: gen.gen, fee, eNet: Math.round(netOf(out[0], prep.windows) * 100), fNet: Math.round(netOf(out[1], prep.windows) * 100), hours: prep.windows * 6, t: data.fetchedAt, chain: true };
}

/**
 * The share link's result field: gen.fee.eNet.fNet.hours.t, then .c when the fee was read from chain
 * (every link made since the Lab read fees from chain; older links have no .c), then the signature.
 */
export const shareFields = (h) => [h.gen, h.fee, h.eNet, h.fNet, h.hours, h.t, ...(h.chain ? ['c'] : [])].join('.');
export function parseShare(r) {
  const m = /^(\d{1,4})\.(\d{1,6})\.(-?\d{1,9})\.(-?\d{1,9})\.(\d{1,3})\.(\d{9,11})(\.c)?\.([A-Za-z0-9_-]{16})$/.exec(String(r || ''));
  return m ? { gen: +m[1], fee: +m[2], eNet: +m[3], fNet: +m[4], hours: +m[5], t: +m[6], chain: Boolean(m[7]), sig: m[8], fields: m.slice(1, 7).join('.') + (m[7] || '') } : null;
}
