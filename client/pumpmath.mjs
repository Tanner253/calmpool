// pump.fun's bonding curve: account decoding, fees and quotes, with no dependencies (the page's quote
// code imports this; client/pumpcurve.mjs adds addresses, instructions and the allowlist check).
//
// Layouts, fee rules and arithmetic follow pump.fun's public IDL and reference SDK
// (@pump-fun/pump-sdk 4.3.1: src/idl/pump.json, src/fees.ts, src/bondingCurve.ts). Every rate comes
// from chain: the Global account, the curve and pump's FeeConfig. Quotes were checked against mainnet
// simulations (tools/pump-sim.mjs): exact to the unit for buys of 0.001 to 0.12 SOL and for sells.
// Account keys decode as 32-byte Uint8Arrays.

const ONE_BILLION_SUPPLY = 1_000_000_000_000_000n;
export const DISC = {
  buyExactSolIn: [56, 252, 116, 8, 158, 223, 205, 95],
  sell: [51, 230, 133, 164, 1, 127, 131, 173],
  global: [167, 232, 232, 177, 200, 108, 114, 127],
  curve: [23, 183, 248, 55, 96, 216, 172, 96],
  feeConfig: [143, 52, 146, 187, 219, 123, 76, 155],
};
export const isZeroKey = (k) => k.every((x) => x === 0);

/* Borsh, by the IDL's field order; fields an older account lacks read as defaults. */
function reader(bytes, disc) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 8 || disc.some((x, i) => b[i] !== x)) throw new Error('not the expected pump.fun account');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 8;
  const has = (n) => o + n <= b.length;
  return {
    u8: () => (has(1) ? b[o++] : 0),
    bool: () => (has(1) ? b[o++] === 1 : false),
    u32: () => { if (!has(4)) return 0; const v = dv.getUint32(o, true); o += 4; return v; },
    u64: () => { if (!has(8)) return 0n; const v = dv.getBigUint64(o, true); o += 8; return v; },
    u128: () => { if (!has(16)) return 0n; const v = dv.getBigUint64(o, true) | (dv.getBigUint64(o + 8, true) << 64n); o += 16; return v; },
    key: () => { if (!has(32)) return new Uint8Array(32); const v = b.slice(o, o + 32); o += 32; return v; },
  };
}
const keys = (r, n) => Array.from({ length: n }, () => r.key());

export function decodeGlobal(bytes) {
  const r = reader(bytes, DISC.global);
  const g = {};
  g.initialized = r.bool(); g.authority = r.key(); g.feeRecipient = r.key();
  g.initialVirtualTokenReserves = r.u64(); g.initialVirtualSolReserves = r.u64(); g.initialRealTokenReserves = r.u64();
  g.tokenTotalSupply = r.u64(); g.feeBasisPoints = r.u64(); g.withdrawAuthority = r.key(); g.enableMigrate = r.bool();
  g.poolMigrationFee = r.u64(); g.creatorFeeBasisPoints = r.u64(); g.feeRecipients = keys(r, 7);
  g.setCreatorAuthority = r.key(); g.adminSetCreatorAuthority = r.key(); g.createV2Enabled = r.bool(); g.whitelistPda = r.key();
  g.reservedFeeRecipient = r.key(); g.mayhemModeEnabled = r.bool(); g.reservedFeeRecipients = keys(r, 7);
  g.isCashbackEnabled = r.bool(); g.buybackFeeRecipients = keys(r, 8); g.buybackBasisPoints = r.u64();
  g.initialVirtualQuoteReserves = r.u64(); g.whitelistedQuoteMints = keys(r, 1); g.creatorFeeConfigurable = r.bool();
  return g;
}

export function decodeCurve(bytes) {
  const r = reader(bytes, DISC.curve);
  const c = {};
  c.vTok = r.u64(); c.vSol = r.u64(); c.rTok = r.u64(); c.rSol = r.u64(); c.supply = r.u64(); c.complete = r.bool();
  c.creator = r.key(); c.mayhem = r.bool(); c.cashback = r.bool(); c.quoteMint = r.key(); c.creatorFeeBps = r.u64();
  // pump.fun Holder Rewards (pump-public-docs HOLDER_REWARDS_README): the creator fee goes to holders.
  // Older, shorter accounts read as false.
  c.canEditCreatorFee = r.bool(); c.holderReward = r.bool();
  return c;
}

export function decodeFeeConfig(bytes) {
  const r = reader(bytes, DISC.feeConfig);
  const fees = () => ({ lp: r.u64(), protocol: r.u64(), creator: r.u64() });
  const tiers = () => Array.from({ length: r.u32() }, () => ({ threshold: r.u128(), fees: fees() }));
  const f = { bump: r.u8(), admin: r.key() };
  f.flat = fees(); f.tiers = tiers(); f.stableTiers = tiers(); f.exoticFlat = fees();
  return f;
}

/** { global, curve, feeConfig, mintSupply } from the three accounts' bytes (feeConfig may be null). */
export const curveStateOf = ({ globalData, curveData, feeConfigData, mintSupply = ONE_BILLION_SUPPLY }) => ({
  global: decodeGlobal(globalData), curve: decodeCurve(curveData), feeConfig: feeConfigData ? decodeFeeConfig(feeConfigData) : null, mintSupply,
});

/** The protocol and creator rates the curve charges now, in basis points (pump's computeFeesBps). */
export function curveFeeBps({ global, feeConfig, curve, mintSupply = ONE_BILLION_SUPPLY }) {
  let protocol, creator;
  if (feeConfig && feeConfig.tiers.length) {
    const supply = curve.mayhem ? mintSupply : ONE_BILLION_SUPPLY;
    const mcap = curve.vTok > 0n ? (curve.vSol * supply) / curve.vTok : 0n;
    let t = feeConfig.tiers[0];
    if (mcap >= t.threshold) for (const x of feeConfig.tiers.slice().reverse()) if (mcap >= x.threshold) { t = x; break; }
    ({ protocol, creator } = t.fees);
  } else {
    protocol = global.feeBasisPoints; creator = global.creatorFeeBasisPoints;
  }
  if (global.creatorFeeConfigurable && curve.creatorFeeBps > 0n) creator = curve.creatorFeeBps;
  if (isZeroKey(curve.creator)) creator = 0n;
  return { protocol, creator, total: protocol + creator };
}
const feeOf = (amount, bps) => (amount * bps + 9_999n) / 10_000n;

/** Coin units out for exactly `solIn` lamports spent (buy_exact_sol_in), or 0n when it cannot buy. */
export function quoteBuy(state, solIn) {
  const { curve } = state;
  if (curve.complete || curve.vTok === 0n || solIn <= 1n) return 0n;
  const { protocol, creator, total } = curveFeeBps(state);
  // what reaches the curve: the largest amount whose two fees, each rounded up, fit in solIn - 1
  let input = ((solIn - 1n) * 10_000n) / (total + 10_000n);
  while (input > 0n && input + feeOf(input, protocol) + feeOf(input, creator) > solIn - 1n) input -= 1n;
  const out = (input * curve.vTok) / (curve.vSol + input);
  return out < curve.rTok ? out : curve.rTok;
}

/** Lamports out for selling `tokIn` coin units, after fees, or 0n. */
export function quoteSell(state, tokIn) {
  const { curve } = state;
  if (curve.complete || curve.vTok === 0n || tokIn <= 0n) return 0n;
  const sol = (tokIn * curve.vSol) / (curve.vTok + tokIn);
  const { protocol, creator } = curveFeeBps(state);
  const out = sol - feeOf(sol, protocol) - feeOf(sol, creator);
  return out > 0n ? out : 0n;
}

/**
 * The best way to trade `amount` between two venues, each a function from input to output (BigInt,
 * 0n when it cannot fill): all through one, all through the other, or the split where their marginal
 * prices meet (both outputs are concave in their input, so a ternary search finds it). A split is
 * kept only if it beats the better single venue by more than `minGainBps`, and each leg is at least
 * `minLegBps` of the trade; otherwise the better single venue wins (fewer accounts, one fewer thing
 * to fail). Returns { a, b, outA, outB, out, single: { a, b } }.
 */
export function bestSplit(amount, quoteA, quoteB, { minGainBps = 5n, minLegBps = 100n } = {}) {
  const outA = quoteA(amount), outB = quoteB(amount);
  const single = outA >= outB ? { a: amount, b: 0n, outA, outB: 0n, out: outA } : { a: 0n, b: amount, outA: 0n, outB, out: outB };
  const f = (x) => { const qa = x > 0n ? quoteA(x) : 0n, qb = amount - x > 0n ? quoteB(amount - x) : 0n; return { qa, qb, t: qa + qb }; };
  let lo = 0n, hi = amount;
  for (let i = 0; i < 200 && hi - lo > 2n; i++) {
    const m1 = lo + (hi - lo) / 3n, m2 = hi - (hi - lo) / 3n;
    if (f(m1).t < f(m2).t) lo = m1; else hi = m2;
  }
  let best = null;
  for (let x = lo; x <= hi; x++) { const r = f(x); if (!best || r.t > best.t) best = { ...r, x }; }
  const minLeg = (amount * minLegBps) / 10_000n;
  const split = { a: best.x, b: amount - best.x, outA: best.qa, outB: best.qb, out: best.t };
  const worth = split.a >= minLeg && split.b >= minLeg && split.outA > 0n && split.outB > 0n && split.out * 10_000n > single.out * (10_000n + minGainBps);
  return { ...(worth ? split : single), single: { a: outA, b: outB } };
}
