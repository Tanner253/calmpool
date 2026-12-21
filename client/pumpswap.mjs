// PumpSwap, for routing a swap between it and the calm pool once the coin's pump.fun curve has
// completed and its liquidity has moved to its canonical PumpSwap pool.
//
// Layouts, PDAs and accounts follow pump.fun's public IDL and reference SDK (@pump-fun/pump-swap-sdk
// 2.2.0: src/idl/pump_amm.json, src/sdk/pda.ts, offlinePumpAmm.ts tradeV2Accounts):
//   buy:  buy_exact_quote_in_v2(spendable_quote_in, min_base_amount_out)
//   sell: sell_v2(base_amount_in, min_quote_amount_out)
// on the coin's canonical pool only: index 0, created by the pump program's pool-authority PDA for
// the coin, quoted in wrapped SOL. Both trade from and to the signer's own wrapped-SOL account.
//
// checkAmmIx() is the allowlist's half: it refuses any PumpSwap instruction that is not exactly one of
// these two, on that pool, for the signer's own token accounts, with a buyback recipient's account
// that PumpSwap's GlobalConfig lists.
import { Buffer } from 'buffer';
import { PublicKey, TransactionInstruction } from '@solana/web3.js';
import * as M from './pumpswapmath.mjs';

export const PUMP_PROGRAM_ID = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P');
export const AMM_PROGRAM_ID = new PublicKey('pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA');
export const PUMP_FEE_PROGRAM_ID = new PublicKey('pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ');
const ATA_PROGRAM_ID = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const SYSTEM_ID = new PublicKey('11111111111111111111111111111111');
export const WSOL_MINT = new PublicKey('So11111111111111111111111111111111111111112');
const DISC = { buy: Buffer.from(M.AMM_DISC.buyExactQuoteInV2), sell: Buffer.from(M.AMM_DISC.sellV2) };

const pda = (seeds, prog) => PublicKey.findProgramAddressSync(seeds, prog)[0];
const ata = (owner, mint, prog) => pda([owner.toBuffer(), prog.toBuffer(), mint.toBuffer()], ATA_PROGRAM_ID);
export const AMM_PDA = {
  global: () => pda([Buffer.from('global_config')], AMM_PROGRAM_ID),
  eventAuthority: () => pda([Buffer.from('__event_authority')], AMM_PROGRAM_ID),
  feeConfig: () => pda([Buffer.from('fee_config'), AMM_PROGRAM_ID.toBuffer()], PUMP_FEE_PROGRAM_ID),
  userVolume: (user) => pda([Buffer.from('user_volume_accumulator'), user.toBuffer()], AMM_PROGRAM_ID),
  poolAuthority: (mint) => pda([Buffer.from('pool-authority'), mint.toBuffer()], PUMP_PROGRAM_ID),
  /** the coin's canonical pool: index 0, the pump program's pool authority, quoted in wrapped SOL */
  canonicalPool: (mint) => {
    const idx = Buffer.alloc(2); // index 0, little-endian
    return pda([Buffer.from('pool'), idx, AMM_PDA.poolAuthority(mint).toBuffer(), mint.toBuffer(), WSOL_MINT.toBuffer()], AMM_PROGRAM_ID);
  },
};

/**
 * Everything a routed quote or build needs, from the accounts' bytes, or null when the pool is not
 * the coin's canonical SOL pool or cannot trade by the v2 instructions. mint: the coin (PublicKey).
 */
export function ammState({ mint, poolKey, poolData, globalData, feeConfigData, baseReserve, quoteVault, mintSupply }) {
  if (!poolData || !globalData) return null;
  const s = M.ammStateOf({ poolData, globalData, feeConfigData, baseReserve, quoteVault, mintSupply, canonical: true });
  const pk = (k) => new PublicKey(k);
  const p = s.pool;
  // the canonical pool only: its address, creator, coin and quote are what the PDAs say
  if (!pk(p.baseMint).equals(mint) || !pk(p.quoteMint).equals(WSOL_MINT) || !pk(p.creator).equals(AMM_PDA.poolAuthority(mint))) return null;
  if (poolKey && !new PublicKey(poolKey).equals(AMM_PDA.canonicalPool(mint))) return null;
  if (!M.ammTradable(s)) return null;
  const nonzero = (l) => l.filter((k) => !k.every((x) => x === 0)).map(pk);
  return {
    ...s,
    poolKey: AMM_PDA.canonicalPool(mint),
    baseVault: pk(p.baseVault), quoteVault: s.quoteVault, quoteVaultKey: pk(p.quoteVault),
    // the buyback recipients' own wrapped-SOL accounts: the only buyback account v2 takes
    buybackAccounts: nonzero(s.global.buybackFeeRecipients).map((r) => ata(r, WSOL_MINT, TOKEN_PROGRAM_ID)),
  };
}

const meta = (pubkey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner });
/** The v2 accounts, in the IDL's order (the same for a buy and a sell). */
function accounts({ user, mint, baseTokenProgram, pool, baseVault, quoteVaultKey, buybackAccount }) {
  return [
    meta(pool, true), meta(user, true, true), meta(AMM_PDA.global()), meta(mint), meta(WSOL_MINT),
    meta(ata(user, mint, baseTokenProgram), true), meta(ata(user, WSOL_MINT, TOKEN_PROGRAM_ID), true),
    meta(baseVault, true), meta(quoteVaultKey, true), meta(baseTokenProgram), meta(TOKEN_PROGRAM_ID), meta(SYSTEM_ID),
    meta(AMM_PDA.userVolume(user), true), meta(AMM_PDA.feeConfig()), meta(buybackAccount, true), meta(AMM_PDA.eventAuthority()), meta(AMM_PROGRAM_ID),
  ];
}
const data = (disc, a, b) => { const d = Buffer.alloc(24); disc.copy(d, 0); d.writeBigUInt64LE(a, 8); d.writeBigUInt64LE(b, 16); return d; };

/** Buy the coin with exactly `solIn` lamports of the signer's wrapped SOL, refusing less than `minOut`. */
export const ammBuyIx = (p) => new TransactionInstruction({ programId: AMM_PROGRAM_ID, keys: accounts(p), data: data(DISC.buy, p.solIn, p.minOut) });
/** Sell `amount` coin units for wrapped SOL, refusing less than `minOut` lamports. */
export const ammSellIx = (p) => new TransactionInstruction({ programId: AMM_PROGRAM_ID, keys: accounts(p), data: data(DISC.sell, p.amount, p.minOut) });

/**
 * The allowlist's check of one PumpSwap instruction. Throws unless it is exactly a
 * buy_exact_quote_in_v2 or a sell_v2 on `mint`'s canonical pool, for `user`'s own accounts, every
 * account where the IDL puts it, the buyback account one GlobalConfig's recipients own. Returns
 * { side: 'buy', amountIn: lamports, minOut: coin } | { side: 'sell', amountIn: coin, minOut: lamports }.
 * expect: { user, mint, baseTokenProgram, pool, baseVault, quoteVaultKey, buybackAccounts }
 */
export function checkAmmIx(ix, expect, fail) {
  const d = Buffer.from(ix.data);
  if (d.length !== 24) fail('a malformed PumpSwap instruction');
  const disc = d.subarray(0, 8);
  const side = disc.equals(DISC.buy) ? 'buy' : disc.equals(DISC.sell) ? 'sell' : fail('a PumpSwap instruction other than a buy or a sell');
  if (!expect.pool.equals(AMM_PDA.canonicalPool(expect.mint))) fail("the PumpSwap pool is not this coin's canonical pool");
  const bb = ix.keys[14]?.pubkey;
  if (!bb || !expect.buybackAccounts.some((k) => k.equals(bb))) fail("PumpSwap's buyback account is not one its GlobalConfig lists");
  const want = accounts({ ...expect, buybackAccount: bb });
  if (ix.keys.length !== want.length || ix.keys.some((k, i) => !k.pubkey.equals(want[i].pubkey) || k.isSigner !== want[i].isSigner || (k.isWritable && !want[i].isWritable))) {
    fail("the PumpSwap instruction names accounts other than this coin's pool and your own token accounts");
  }
  return { side, amountIn: d.readBigUInt64LE(8), minOut: d.readBigUInt64LE(16) };
}
