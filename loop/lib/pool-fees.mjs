// Each pool's own fee for the Fee Lab and its board, read from chain (read only): what its traders
// pay, in ppm.
// GeckoTerminal does not publish most Solana pools' fees, and venue defaults are wrong for most busy
// pools (Orca and Raydium CLMM tiers run from 0.01% to 2%), so the board reads the pool itself:
//   Orca Whirlpool    fee_rate (hundredths of a basis point) on the pool account; a pool whose
//                     fee-tier seed differs from its tick spacing has an adaptive fee: base shown.
//   Raydium CLMM      trade_fee_rate on the pool's amm_config account (ppm).
//   Meteora DLMM      base fee from the lb_pair's parameters: base_factor x bin_step x 10^power
//                     (1e-8 units); its variable fee comes on top, so the base is shown as dynamic.
//   PumpSwap          LP + protocol + coin-creator basis points, as the pool's latest swap events
//                     report them (pump's fees vary by coin and over time; the events are what
//                     traders actually paid).
//   Raydium AMM v4    swap_fee_numerator / swap_fee_denominator on the pool account (25/10000).
//   pump.fun curve    protocol + creator basis points from pump's Global and FeeConfig accounts and
//                     the curve, by pump's own rules (client/pumpmath.mjs, as the home page's quotes);
//                     a curve that has completed has moved to its AMM pool and is not read.
// The replay credits the whole fee to LPs; real pools pass a share to the venue (Orca 13%, Raydium
// 12%, Meteora 10%, PumpSwap the protocol and creator parts), so this favours the flat fee a little.
// Every decode checks its layout against a field that must agree (owner, seeds, ranges): a pool that
// does not pass is reported as unreadable, and the board passes it over rather than assume a fee.

import { curveStateOf, curveFeeBps } from '../../client/pumpmath.mjs';

export const PROGRAMS = {
  orca: 'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc',
  'raydium-clmm': 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK',
  meteora: 'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo',
  pumpswap: 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA',
  raydium: '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8',
  'pump-fun': '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P',
};
const PUMP_FEES = 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ';

/** Raydium AMM v4: the swap fee on the pool account (752 bytes; its trade fee must agree). */
export function raydiumV4Fee(d) {
  if (!d || d.length !== 752) return null;
  const num = d.readBigUInt64LE(176), den = d.readBigUInt64LE(184), tNum = d.readBigUInt64LE(144), tDen = d.readBigUInt64LE(152);
  if (den === 0n || tDen === 0n || num * tDen !== tNum * den) return null;
  const ppm = Number((num * 1_000_000n) / den);
  return ppm >= 1 && ppm <= 100000 ? { ppm, dynamic: false } : null;
}

/** The pump.fun curve's fee now, from its three accounts' bytes (client/pumpmath.mjs). */
export function pumpCurveFee(curveData, feeConfigData, globalData) {
  const st = curveStateOf({ globalData: new Uint8Array(globalData), curveData: new Uint8Array(curveData), feeConfigData: feeConfigData ? new Uint8Array(feeConfigData) : null });
  if (st.curve.complete) return { error: 'the bonding curve has completed: its coin trades on its AMM pool now' };
  const ppm = Number(curveFeeBps(st).total) * 100;
  return ppm >= 1 && ppm <= 100000 ? { ppm, dynamic: false } : null;
}
const EVENT_TAG = 'e445a52e51cb9a1d'; // Anchor's event-CPI instruction tag
const sane = (ppm) => Number.isInteger(ppm) && ppm >= 1 && ppm <= 100_000; // 0.0001% to 10%

/** Whirlpool: { ppm, dynamic } or null. */
export function whirlpoolFee(d) {
  if (!d || d.length < 49) return null;
  const tickSpacing = d.readUInt16LE(41), seed = d.readUInt16LE(43), ppm = d.readUInt16LE(45);
  if (!tickSpacing || !sane(ppm)) return null;
  return { ppm, dynamic: seed !== tickSpacing };
}
/** Raydium CLMM pool: its amm_config account's address bytes (offset 9). */
export const clmmConfigOf = (d) => (d && d.length >= 41 ? d.subarray(9, 41) : null);
/** Raydium CLMM amm_config: { ppm } or null. */
export function clmmConfigFee(d) {
  if (!d || d.length < 53) return null;
  const ppm = d.readUInt32LE(47), tickSpacing = d.readUInt16LE(51);
  return sane(ppm) && tickSpacing > 0 ? { ppm, dynamic: false } : null;
}
/** Meteora DLMM lb_pair: { ppm (the base fee), dynamic: true } or null. */
export function dlmmFee(d) {
  if (!d || d.length < 82) return null;
  const baseFactor = d.readUInt16LE(8), power = d[34], seed = d.readUInt16LE(73), binStep = d.readUInt16LE(80);
  if (!binStep || seed !== binStep || power > 4) return null;
  const ppm = (baseFactor * binStep * 10 ** power) / 100;
  return sane(ppm) ? { ppm: Math.round(ppm), dynamic: true } : null;
}
/** A PumpSwap buy or sell event's fee for this pool (data after the tag and the event's own 8 bytes). */
export function pumpEventFee(e, poolBytes) {
  if (!e || e.length < 352 || !e.subarray(112, 144).equals(poolBytes)) return null;
  const bps = [64, 80, 336].map((o) => e.readBigUInt64LE(o));
  if (bps.some((b) => b > 1000n)) return null;
  const ppm = Number(bps[0] + bps[1] + bps[2]) * 100;
  return sane(ppm) ? { ppm, dynamic: false, parts: bps.map(Number) } : null;
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function b58(s) {
  let n = 0n;
  for (const c of s) { const i = B58.indexOf(c); if (i < 0) throw new Error('not base58'); n = n * 58n + BigInt(i); }
  const out = [];
  while (n > 0n) { out.unshift(Number(n & 255n)); n >>= 8n; }
  for (const c of s) { if (c !== '1') break; out.unshift(0); }
  return Buffer.from(out);
}

/** A transaction as the RPC's JSON (any version up to 1), or null. */
async function rawTx(conn, sig) {
  const cfg = { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 1 };
  try {
    if (typeof conn._rpcRequest === 'function') { const r = await conn._rpcRequest('getTransaction', [sig, cfg]); return r?.result || null; }
    const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0 });
    return tx && { meta: tx.meta, transaction: { message: { accountKeys: (tx.transaction.message.staticAccountKeys || tx.transaction.message.accountKeys).map((k) => k.toBase58()) } } };
  } catch { return null; }
}

/**
 * The pool's fee from chain: { ppm, dynamic, source } or { error }.
 * conn: a @solana/web3.js Connection; PublicKey: its class.
 */
export async function readFee(conn, PublicKey, address, dex) {
  const program = PROGRAMS[dex];
  if (!program) return { error: 'a venue whose fee the board can\'t read' };
  try {
    const key = new PublicKey(address);
    const ai = await conn.getAccountInfo(key);
    if (!ai) return { error: 'pool account not found' };
    if (ai.owner.toBase58() !== program) return { error: 'not a pool type the board can read' };
    if (dex === 'orca') { const f = whirlpoolFee(ai.data); return f ? { ...f, source: 'Whirlpool fee rate' } : { error: 'fee not readable' }; }
    if (dex === 'raydium') { const f = raydiumV4Fee(ai.data); return f ? { ...f, source: 'Raydium AMM swap fee' } : { error: 'fee not readable' }; }
    if (dex === 'pump-fun') {
      const prog = new PublicKey(program);
      const g = PublicKey.findProgramAddressSync([Buffer.from('global')], prog)[0];
      const fc = PublicKey.findProgramAddressSync([Buffer.from('fee_config'), prog.toBuffer()], new PublicKey(PUMP_FEES))[0];
      const [fa, ga] = await conn.getMultipleAccountsInfo([fc, g]);
      if (!ga || ga.owner.toBase58() !== program) return { error: 'pump.fun Global account not readable' };
      const f = pumpCurveFee(ai.data, fa && fa.owner.toBase58() === PUMP_FEES ? fa.data : null, ga.data);
      return f?.error ? f : f ? { ...f, source: 'pump.fun fee config' } : { error: 'fee not readable' };
    }
    if (dex === 'meteora') { const f = dlmmFee(ai.data); return f ? { ...f, source: 'DLMM base fee' } : { error: 'fee not readable' }; }
    if (dex === 'raydium-clmm') {
      const cfg = clmmConfigOf(ai.data), c = cfg && (await conn.getAccountInfo(new PublicKey(cfg)));
      if (!c || c.owner.toBase58() !== program) return { error: 'fee config not readable' };
      const f = clmmConfigFee(c.data);
      return f ? { ...f, source: 'CLMM config trade fee' } : { error: 'fee not readable' };
    }
    // PumpSwap: the latest swap events for this pool
    const sigs = (await conn.getSignaturesForAddress(key, { limit: 20 })).filter((s) => !s.err).slice(0, 12);
    for (const s of sigs) {
      // raw JSON, so a version-1 transaction (which web3.js 1.x refuses) reads too; one that fails is skipped
      const tx = await rawTx(conn, s.signature);
      if (!tx?.meta) continue;
      const m = tx.transaction.message, la = tx.meta.loadedAddresses || {};
      const keys = [...m.accountKeys.map(String), ...(la.writable || []).map(String), ...(la.readonly || []).map(String)];
      for (const g of tx.meta.innerInstructions || []) for (const ix of g.instructions) {
        if (keys[ix.programIdIndex] !== program) continue;
        const d = b58(ix.data);
        if (d.subarray(0, 8).toString('hex') !== EVENT_TAG) continue;
        const f = pumpEventFee(d.subarray(16), key.toBuffer());
        if (f) return { ppm: f.ppm, dynamic: false, source: 'PumpSwap swap events' };
      }
    }
    return { error: 'no recent swap event to read the fee from' };
  } catch (e) {
    return { error: `fee not readable (${String(e.message || e).split('\n')[0].replace(/https?:\/\/\S+/g, '<rpc>').slice(0, 60)})` };
  }
}
