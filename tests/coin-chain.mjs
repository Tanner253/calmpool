// A chain in memory for the fee replay's tests (coin-replay.mjs, coin-tape.mjs): real transactions from
// tests/fixtures/coin-tapes.json, or a made-up pool whose whole life is known, answered the way the upstream's
// getTransactionsForAddress does (newest first, limit, slot range, smallest coin amount moved, page token).
import { readFileSync } from 'node:fs';
import { unb58 } from '../site-src/venue-legs.mjs';

const AMM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
const FIX = JSON.parse(readFileSync(new URL('./fixtures/coin-tapes.json', import.meta.url), 'utf8'));
export const COINS = FIX.coins, ODD = FIX.odd; // ODD: single trades PumpSwap charged in unusual ways
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const b58 = (b) => { // plain digits: this file encodes thousands of events
  const d = [];
  for (let c of b) { for (let i = 0; i < d.length; i++) { c += d[i] << 8; d[i] = c % 58; c = (c / 58) | 0; } while (c) { d.push(c % 58); c = (c / 58) | 0; } }
  let z = 0; while (b[z] === 0) z++;
  return '1'.repeat(z) + d.reverse().map((x) => B58[x]).join('');
};
const balance = (owner, mint, amount) => [{ owner, mint, uiTokenAmount: { amount: String(amount) } }];
export const txOf = ([slot, transactionIndex, blockTime, sig, pre, post, events], { mint, pool }) => ({ slot, transactionIndex, blockTime, transaction: { signatures: [sig], message: { accountKeys: [AMM] } },
  meta: { err: null, preTokenBalances: balance(pool, mint, pre), postTokenBalances: balance(pool, mint, post), innerInstructions: [{ index: 0, instructions: events.map((data) => ({ programIdIndex: 0, data })) }] } });
export const real = (name) => { const c = COINS[name]; return { mint: c.mint, pool: c.pool, txs: c.txs.map((t) => txOf(t, c)) }; };

const movedBy = (t) => { const d = BigInt(t.meta.postTokenBalances[0].uiTokenAmount.amount) - BigInt(t.meta.preTokenBalances[0].uiTokenAmount.amount); return d < 0n ? -d : d; };
/** The upstream over txs (oldest first). log gets each call's { slot, amount, limit, rows }; older: the pool has more history than txs.
 *  vault: what names the pool's SOL vault, so the transactions that moved no coin too. */
export const upstreamOf = (txs, log = [], older = false) => ({ slot, amount = 0, limit, vault = false }) => {
  const d = txs.filter((t) => (!slot || (t.slot >= slot.gte && t.slot <= slot.lte)) && (vault || (movedBy(t) > 0n && movedBy(t) >= BigInt(amount)))).reverse();
  log.push({ slot, amount, limit, ...(vault ? { vault } : {}), rows: Math.min(limit, d.length) });
  return { data: d.slice(0, limit), paginationToken: older || d.length > limit ? 'more' : null };
};

/** A seeded source of numbers in [0, 1). */
export const seeded = (n) => () => { n = (n + 0x6d2b79f5) | 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const TAG = [228, 69, 165, 46, 81, 203, 154, 29], BUY = [103, 244, 82, 31, 44, 245, 119, 119], SELL = [62, 47, 55, 10, 165, 3, 220, 42], CREATE = [177, 49, 12, 210, 160, 118, 167, 116];
const event = (disc, len, put) => { const b = new Uint8Array(16 + len), dv = new DataView(b.buffer); b.set(TAG); b.set(disc, 8); put((o, v) => dv.setBigUint64(16 + o, BigInt(v), true), (o, k) => b.set(k, 16 + o)); return b58(b); };
/**
 * A made-up pool from its first transaction on: { txs, trades }, trades its whole history as [slot, i, sell, amount in,
 * reserve in]. next(k, pool): { gap: slots since the last one, sell, share: of the reserve on that side, or coin: what a
 * sell gives } or
 * { gap, add: share of liquidity added (below 0: taken out) } or { gap, gift: lamports someone sent to the SOL vault }; tip:
 * the same, inside a trade's own transaction. kind of each trade is a real PumpSwap event.
 */
export function madeUp({ mint, pool, n, next, start = 484_000_000, base = 206_900_000_000_000n, quote = 85_000_000_000n, bps = [20, 5], born = true }) {
  const key = unb58(pool), txs = [], trades = [];
  let slot = start, i = 0;
  const add = (pre, post, events) => { txs.push(txOf([slot, i, 1_797_000_000 + Math.floor((slot - start) * 0.22), b58(Uint8Array.from({ length: 64 }, (_, k) => (k < 4 ? [1 + (txs.length >> 16), txs.length >> 8, txs.length, 7][k] & 255 : (txs.length * 31 + k * 17) & 255))), pre, post, events], { mint, pool })); };
  if (born) add(0n, base, [event(CREATE, 260, (_, k) => k(165, key))]);
  let had = 0n; // the pool's SOL as the last transaction left it
  const seal = () => { const m = txs.at(-1).meta, W = 'So11111111111111111111111111111111111111112'; m.preTokenBalances = m.preTokenBalances.concat(balance(pool, W, had)); m.postTokenBalances = m.postTokenBalances.concat(balance(pool, W, quote)); had = quote; };
  if (born) seal(); else had = quote;
  const part = (v, share) => { const x = (v * BigInt(Math.round(share * 1e9))) / 1_000_000_000n; return x > 0n ? x : 1n; };
  for (let k = 0; k < n; k++) {
    const t = next(k, { base, quote });
    if (t.gap) { slot += t.gap; i = 0; } else i++;
    if (t.add) { const b2 = base + BigInt(Math.trunc(Number(base) * t.add)); add(base, b2, []); quote = (quote * b2) / base; base = b2; seal(); continue; }
    if (t.gift) { add(base, base, []); quote += BigInt(t.gift); seal(); continue; }
    if (t.tip) quote += BigInt(t.tip);
    const time = 1_797_000_000 + Math.floor((slot - start) * 0.22), t0 = { base, quote };
    let ev;
    if (t.sell) {
      const coin = t.coin ?? part(base, t.share), out = (quote * coin) / (base + coin), lp = (out * BigInt(bps[0]) + 9999n) / 10_000n, pr = (out * BigInt(bps[1]) + 9999n) / 10_000n;
      ev = event(SELL, 176, (u, key32) => { u(0, time); u(8, coin); u(40, base); u(48, quote); u(56, out); u(64, bps[0]); u(72, lp); u(80, bps[1]); u(88, pr); u(96, out - lp); u(104, out - lp - pr); key32(112, key); });
      base += coin; quote = quote - out + lp; trades.push({ slot, i, sell: true, amt: coin, res: t0.base });
    } else {
      const sol = part(quote, t.share), net = (sol * 10_000n) / BigInt(10_000 + bps[0] + bps[1]), lp = (net * BigInt(bps[0]) + 9999n) / 10_000n, pr = sol - net - lp > 0n ? sol - net - lp : 0n, coin = (base * net) / (quote + net);
      ev = event(BUY, 176, (u, key32) => { u(0, time); u(8, coin); u(40, base); u(48, quote); u(56, net); u(64, bps[0]); u(72, lp); u(80, bps[1]); u(88, pr); u(96, net + lp); u(104, net); key32(112, key); });
      base -= coin; quote += net + lp; trades.push({ slot, i, sell: false, amt: net + lp + pr, res: t0.quote });
    }
    add(t0.base, base, [ev]);
    seal();
  }
  return { mint, pool, txs, trades };
}
