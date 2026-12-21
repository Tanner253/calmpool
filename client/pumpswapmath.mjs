// PumpSwap (pump.fun's AMM, where a coin's liquidity moves when its bonding curve completes): account
// decoding, fees and quotes, with no dependencies (the page's quote code imports this;
// client/pumpswap.mjs adds addresses, instructions and the allowlist check).
//
// Layouts, fee rules and arithmetic follow pump.fun's public IDL and reference SDK
// (@pump-fun/pump-swap-sdk 2.2.0: src/idl/pump_amm.json, src/sdk/fees.ts, buy.ts, sell.ts, util.ts),
// for the v2 trades (buy_exact_quote_in_v2, sell_v2) on a pool quoted in wrapped SOL with no transfer
// fee. Every rate comes from chain: the pool, PumpSwap's GlobalConfig and pump-fees' FeeConfig for
// PumpSwap (the same account type as the curve's, client/pumpmath.mjs decodeFeeConfig).
import { decodeFeeConfig } from './pumpmath.mjs';

export const AMM_DISC = {
  pool: [241, 154, 109, 4, 17, 177, 109, 188],
  global: [149, 8, 156, 202, 160, 252, 176, 217],
  buyExactQuoteInV2: [194, 171, 28, 70, 104, 77, 91, 47],
  sellV2: [93, 246, 130, 60, 231, 233, 64, 178],
};
const TOTAL_SUPPLY = 1_000_000_000_000_000n; // pump-amm's market-cap basis for mayhem-mode pools
const isZero = (k) => k.every((x) => x === 0);

function reader(bytes, disc) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 8 || disc.some((x, i) => b[i] !== x)) throw new Error('not the expected PumpSwap account');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 8;
  const has = (n) => o + n <= b.length;
  return {
    u8: () => (has(1) ? b[o++] : 0),
    bool: () => (has(1) ? b[o++] === 1 : false),
    u16: () => { if (!has(2)) return 0; const v = dv.getUint16(o, true); o += 2; return v; },
    u64: () => { if (!has(8)) return 0n; const v = dv.getBigUint64(o, true); o += 8; return v; },
    i128: () => { if (!has(16)) return 0n; const lo = dv.getBigUint64(o, true), hi = dv.getBigInt64(o + 8, true); o += 16; return (hi << 64n) | lo; },
    key: () => { if (!has(32)) return new Uint8Array(32); const v = b.slice(o, o + 32); o += 32; return v; },
  };
}
const keys = (r, n) => Array.from({ length: n }, () => r.key());

export function decodeAmmPool(bytes) {
  const r = reader(bytes, AMM_DISC.pool);
  const p = {};
  p.bump = r.u8(); p.index = r.u16(); p.creator = r.key(); p.baseMint = r.key(); p.quoteMint = r.key(); p.lpMint = r.key();
  p.baseVault = r.key(); p.quoteVault = r.key(); p.lpSupply = r.u64(); p.coinCreator = r.key(); p.mayhem = r.bool(); p.cashback = r.bool();
  p.virtualQuote = r.i128(); p.creatorFeeBps = r.u64(); p.canEditCreatorFee = r.bool(); p.holderReward = r.bool();
  p.protocolFees = r.u64(); p.creatorFees = r.u64();
  return p;
}

export function decodeAmmGlobal(bytes) {
  const r = reader(bytes, AMM_DISC.global);
  const g = {};
  g.admin = r.key(); g.lpFeeBps = r.u64(); g.protocolFeeBps = r.u64(); g.disableFlags = r.u8(); g.protocolFeeRecipients = keys(r, 8);
  g.coinCreatorFeeBps = r.u64(); g.adminSetCoinCreatorAuthority = r.key(); g.whitelistPda = r.key(); g.reservedFeeRecipient = r.key();
  g.mayhemModeEnabled = r.bool(); g.reservedFeeRecipients = keys(r, 7); g.cashbackEnabled = r.bool(); g.buybackFeeRecipients = keys(r, 8);
  g.buybackBps = r.u64(); g.boostAuthority = r.key(); g.boostEnabled = r.bool(); g.creatorFeeConfigurable = r.bool(); g.maxConfigurableCreatorFeeBps = r.u64();
  return g;
}

/**
 * The state a quote needs. canonical: the pool is the coin's canonical pump pool (its creator is the
 * pump program's pool-authority PDA for the coin; client/pumpswap.mjs checks it), which selects the
 * market-cap fee tiers. Reserves are the two vault balances.
 */
export const ammStateOf = ({ poolData, globalData, feeConfigData, baseReserve, quoteVault, mintSupply, canonical }) => ({
  pool: decodeAmmPool(poolData), global: decodeAmmGlobal(globalData), feeConfig: feeConfigData ? decodeFeeConfig(feeConfigData) : null,
  baseReserve: BigInt(baseReserve), quoteVault: BigInt(quoteVault), mintSupply: BigInt(mintSupply), canonical: Boolean(canonical),
});

/** The pool's two vaults and its creator, as 32-byte keys, from its bytes (to read the vaults next). */
export function ammKeysOf(poolData) {
  const p = decodeAmmPool(poolData);
  return { baseVault: p.baseVault, quoteVault: p.quoteVault, creator: p.creator, baseMint: p.baseMint, quoteMint: p.quoteMint };
}
/** A token account's amount (SPL Token or Token-2022: the same offset). */
export const tokenAmountOf = (bytes) => { const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); return b.length >= 72 ? new DataView(b.buffer, b.byteOffset, b.byteLength).getBigUint64(64, true) : 0n; };
/** A mint's supply. */
export const mintSupplyOf = (bytes) => { const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); return b.length >= 44 ? new DataView(b.buffer, b.byteOffset, b.byteLength).getBigUint64(36, true) : 0n; };

/** The quote side's reserve the price uses: the vault plus the pool's virtual quote reserve. */
export const ammQuoteReserve = (s) => s.quoteVault + s.pool.virtualQuote;

/** Whether the v2 trades take this pool: every pool but a cashback coin's (pump-amm check_pool_supported). */
export const ammTradable = (s) => !s.pool.cashback && s.baseReserve > 0n && ammQuoteReserve(s) > 0n;

/** { lp, protocol, creator, total } in basis points, as pump-amm computes them now (fees.ts computeFeesBps). */
export function ammFeeBps(s) {
  let f;
  if (s.feeConfig) {
    const supply = s.pool.mayhem ? TOTAL_SUPPLY : s.mintSupply;
    const mcap = s.baseReserve > 0n ? (ammQuoteReserve(s) * supply) / s.baseReserve : 0n;
    const fc = s.feeConfig;
    if (!s.canonical) f = fc.flat;
    else {
      // a SOL-quoted canonical pool: the market-cap tiers (calculate_fee_tier)
      const tiers = fc.tiers;
      if (!tiers.length) throw new Error('PumpSwap fee tiers are empty');
      f = tiers[0].fees;
      if (mcap >= tiers[0].threshold) for (const t of tiers.slice().reverse()) if (mcap >= t.threshold) { f = t.fees; break; }
    }
    f = { lp: f.lp, protocol: f.protocol, creator: s.global.creatorFeeConfigurable && s.pool.creatorFeeBps > 0n ? s.pool.creatorFeeBps : f.creator };
  } else {
    f = { lp: s.global.lpFeeBps, protocol: s.global.protocolFeeBps, creator: s.global.coinCreatorFeeBps };
  }
  if (isZero(s.pool.coinCreator)) f = { ...f, creator: 0n };
  return { ...f, total: f.lp + f.protocol + f.creator };
}
const fee = (amount, bps) => (amount * bps + 9_999n) / 10_000n;

/** Coin units out for exactly `solIn` lamports spent (buy_exact_quote_in_v2), or 0n (buy.ts buyQuoteInput). */
export function ammBuy(s, solIn) {
  if (!ammTradable(s) || solIn <= 0n) return 0n;
  const f = ammFeeBps(s);
  let q = (solIn * 10_000n) / (10_000n + f.total);
  const lp = fee(q, f.lp), pr = fee(q, f.protocol), cr = fee(q, f.creator);
  if (q + lp + pr + cr > solIn) q -= q + lp + pr + cr - solIn;
  if (q <= 1n) return 0n;
  const input = q - 1n;
  const out = (s.baseReserve * input) / (ammQuoteReserve(s) + input);
  return out > 0n && out < s.baseReserve ? out : 0n;
}

/** Lamports out for selling `tokIn` coin units after fees (sell_v2), or 0n (sell.ts sellBaseInput). */
export function ammSell(s, tokIn) {
  if (!ammTradable(s) || tokIn <= 0n) return 0n;
  const f = ammFeeBps(s);
  const q = (ammQuoteReserve(s) * tokIn) / (s.baseReserve + tokIn);
  const lp = fee(q, f.lp), pr = fee(q, f.protocol), cr = fee(q, f.creator);
  // the program pays sells only from the vault less the fees v2 trades left in it
  if (s.quoteVault - s.pool.protocolFees - s.pool.creatorFees < q - lp) return 0n;
  const out = q - lp - pr - cr;
  return out > 0n ? out : 0n;
}

/** The spot rates before fees: coin per lamport (buying) and lamports per coin (selling). */
export const ammSpot = (s) => ({ coinPerSol: Number(s.baseReserve) / Number(ammQuoteReserve(s)), solPerCoin: Number(ammQuoteReserve(s)) / Number(s.baseReserve) });
