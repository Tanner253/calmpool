// The pump.fun leg of a split trade, read from the transaction itself (getTransaction, encoding
// 'json'), for the activity history. Pure: the swap box (site-src/lab.mjs) and the tests use it.
//   curveLeg: pump.fun's bonding curve, from its TradeEvent ("Program data" under the curve program)
//   ammLeg:   the coin's canonical PumpSwap pool once the curve has graduated, from its BuyEvent /
//             SellEvent, which PumpSwap emits as a self-CPI (an inner instruction to its own program,
//             tagged as an Anchor event); a "Program data" line under it is read the same way
// Each returns { buy, tok, sol, fee, venue } for this coin (or pool) and this wallet only, or null:
// tok the coin in or out, sol what the wallet paid or received in SOL, fee in lamports (part of sol).
const PUMP_PROGRAM = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
const AMM_PROGRAM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
const TRADE_EVENT = [189, 219, 127, 211, 78, 230, 97, 238]; // pump.fun's TradeEvent discriminator
const EVENT_IX_TAG = [228, 69, 165, 46, 81, 203, 154, 29]; // Anchor's emit_cpi tag (sha256("anchor:event")[..8], little-endian)
const BUY_EVENT = [103, 244, 82, 31, 44, 245, 119, 119];
const SELL_EVENT = [62, 47, 55, 10, 165, 3, 220, 42];

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export const b58 = (b) => { let n = 0n; for (const x of b) n = n * 256n + BigInt(x); let t = ''; while (n > 0n) { t = B58[Number(n % 58n)] + t; n /= 58n; } for (const x of b) { if (x) break; t = `1${t}`; } return t; };
const unb58 = (s) => {
  let n = 0n;
  for (const c of s) { const i = B58.indexOf(c); if (i < 0) return null; n = n * 58n + BigInt(i); }
  const out = [];
  while (n > 0n) { out.unshift(Number(n % 256n)); n /= 256n; }
  for (const c of s) { if (c !== '1') break; out.unshift(0); }
  return Uint8Array.from(out);
};
const unb64 = (s) => { try { return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); } catch { return null; } };
const starts = (b, tag, at = 0) => b.length >= at + tag.length && tag.every((x, i) => b[at + i] === x);

// "Program data" lines logged directly under the given program
function programData(tx, program) {
  const out = [], stack = [];
  for (const l of tx?.meta?.logMessages || []) {
    let m;
    if ((m = l.match(/^Program (\S+) invoke \[\d+\]$/))) { stack.push(m[1]); continue; }
    if (/^Program \S+ (success|failed)/.test(l)) { stack.pop(); continue; }
    if (l.startsWith('Program data: ') && stack.at(-1) === program) { const b = unb64(l.slice(14)); if (b) out.push(b); }
  }
  return out;
}
// inner instructions to the given program carrying an Anchor event (the tag stripped)
function cpiEvents(tx, program) {
  const msg = tx?.transaction?.message;
  if (!msg) return [];
  const keys = [...(msg.accountKeys || []), ...(tx.meta?.loadedAddresses?.writable || []), ...(tx.meta?.loadedAddresses?.readonly || [])].map(String);
  const out = [];
  for (const g of tx.meta?.innerInstructions || []) {
    for (const ix of g.instructions || []) {
      // getTransaction ('json') names the program by index; a simulation's parsed form by id
      if ((ix.programId ?? keys[ix.programIdIndex]) !== program) continue;
      const b = typeof ix.data === 'string' ? unb58(ix.data) : null;
      if (b && starts(b, EVENT_IX_TAG)) out.push(b.subarray(8));
    }
  }
  return out;
}

/** pump.fun's curve leg: what went into and came out of the curve. */
export function curveLeg(tx, who, coin) {
  if (!coin) return null;
  for (const b of programData(tx, PUMP_PROGRAM)) {
    if (b.length < 225 || !starts(b, TRADE_EVENT)) continue;
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), u = (o) => dv.getBigUint64(o, true);
    if (b58(b.subarray(8, 40)) !== coin || b58(b.subarray(57, 89)) !== who) continue;
    const buy = b[56] === 1, sol = u(40), tok = u(48), fee = u(169) + u(217);
    // a buy pays the curve's SOL plus both fees; a sell receives the curve's SOL less them
    return { venue: 'curve', buy, tok, solGross: sol, fee, sol: buy ? sol + fee : sol - fee };
  }
  return null;
}

// The price a trade left behind, for the pump.fun price series (/api/gt/pump): { t, price } in SOL per
// whole coin (the coin has 6 decimals, SOL 9), from any wallet's trade on this coin, or null.
/** pump.fun's curve: its virtual reserves after the trade (TradeEvent), the price the next trade starts at. */
export function curveTick(tx, coin) {
  if (!coin) return null;
  let last = null;
  for (const b of programData(tx, PUMP_PROGRAM)) {
    if (b.length < 225 || !starts(b, TRADE_EVENT) || b58(b.subarray(8, 40)) !== coin) continue;
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), u = (o) => dv.getBigUint64(o, true);
    const vSol = u(97), vTok = u(105), t = Number(dv.getBigInt64(89, true));
    if (vSol > 0n && vTok > 0n) last = { t, price: Number(vSol) / Number(vTok) / 1000 };
  }
  return last;
}
/**
 * Every trade a transaction made on PumpSwap's canonical pool, in order, from its Buy/Sell events:
 *   t      unix seconds        buy    true: SOL in, coin out
 *   sol    lamports the wallet paid in all (a buy), or the pool's output before fees (a sell)
 *   coin   coin units out (a buy) or in (a sell)
 *   fee    lamports taken: lp + protocol + creator, as charged       bps  the three rates charged, summed
 *   base, quote    the reserves the trade was priced on, before it   base2, quote2   the same, after it
 * quote is the vault plus the pool's virtual quote reserve (client/pumpswapmath.mjs ammQuoteReserve): the
 * event carries both, and only their sum prices the trade. The event has the reserves before the trade; a buy
 * moves base_amount_out out and quote_amount_in_with_lp_fee in, a sell base_amount_in in and quote_amount_out
 * less the lp fee (which stays) out. Protocol and creator fees leave the pool, so they do not count.
 */
export function ammTrades(tx, pool) {
  if (!pool) return [];
  const cpi = cpiEvents(tx, AMM_PROGRAM), out = [];
  for (const b of cpi.length ? cpi : programData(tx, AMM_PROGRAM)) {
    const buy = starts(b, BUY_EVENT), sell = starts(b, SELL_EVENT);
    if ((!buy && !sell) || b.length < 8 + 176) continue;
    const e = b.subarray(8), dv = new DataView(e.buffer, e.byteOffset, e.byteLength), u = (o) => (o + 8 <= e.length ? dv.getBigUint64(o, true) : 0n);
    if (b58(e.subarray(112, 144)) !== pool) continue;
    // after the creator fee (344) a buy has its volume tracking and the instruction's name (a string); then both
    // have cashback and buyback (four u64), the virtual quote reserve (an i128) and the coin's supply
    const at = buy ? 429 + (e.length >= 397 ? dv.getUint32(393, true) : 0) : 384, whole = e.length >= at + 25;
    const virtualQuote = whole ? (dv.getBigInt64(at + 8, true) << 64n) | u(at) : null, virtual = virtualQuote ?? 0n;
    const coin = u(8), base = u(40), quote = u(48) + virtual, fees = u(72) + u(88) + u(344);
    const base2 = buy ? base - coin : base + coin, quote2 = buy ? quote + u(96) : quote - u(56) + u(72);
    if (base <= 0n || quote <= 0n || base2 <= 0n || quote2 <= 0n) continue;
    const rates = { lp: Number(u(64)), protocol: Number(u(80)), creator: Number(u(336)) };
    out.push({ t: Number(dv.getBigInt64(0, true)), buy, sol: buy ? u(96) + u(88) + u(344) : u(56), coin, fee: fees, bps: rates.lp + rates.protocol + rates.creator, base, quote, base2, quote2,
      vault: quote2 - virtual, virtualQuote, supply: whole ? u(at + 17) : null, rates });
  }
  return out;
}
/** What the transaction's last trade left in PumpSwap's canonical pool: its price, and the reserves behind it. */
export function ammTick(tx, pool) {
  const k = ammTrades(tx, pool).at(-1);
  return k ? { t: k.t, price: Number(k.quote2) / Number(k.base2) / 1000, base: k.base2, quote: k.vault, virtualQuote: k.virtualQuote, supply: k.supply, fees: k.virtualQuote == null ? null : k.rates } : null;
}

/** The PumpSwap leg on this coin's canonical pool: what went into and came out of it. */
export function ammLeg(tx, who, pool) {
  if (!pool) return null;
  for (const b of [...cpiEvents(tx, AMM_PROGRAM), ...programData(tx, AMM_PROGRAM)]) {
    const buy = starts(b, BUY_EVENT), sell = starts(b, SELL_EVENT);
    if ((!buy && !sell) || b.length < 8 + 176) continue;
    const e = b.subarray(8), dv = new DataView(e.buffer, e.byteOffset, e.byteLength), u = (o) => dv.getBigUint64(o, true);
    if (b58(e.subarray(112, 144)) !== pool || b58(e.subarray(144, 176)) !== who) continue;
    // buy: base_amount_out; quote_amount_in is what the wallet paid, fees included, and
    //   user_quote_amount_in what reached the pool's price after lp, protocol and creator fees
    // sell: base_amount_in; quote_amount_out is the pool's output before fees, and
    //   user_quote_amount_out what the wallet received after them
    // (checked against mainnet simulations: tests/pumpswap.mjs)
    const tok = u(8), gross = u(56), net = u(104);
    return buy ? { venue: 'pumpswap', buy: true, tok, sol: gross, fee: gross - net } : { venue: 'pumpswap', buy: false, tok, sol: net, fee: gross - net };
  }
  return null;
}
