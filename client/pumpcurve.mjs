// pump.fun's bonding curve, for routing a swap between it and the calm pool.
//
// Layouts, PDAs, fee rules and arithmetic follow pump.fun's public IDL and reference SDK
// (@pump-fun/pump-sdk 4.3.1, src/idl/pump.json, src/fees.ts, src/bondingCurve.ts). Every rate is read
// from chain: the Global account, the curve and pump's FeeConfig. Nothing about fees is hardcoded.
//
//   buy:  buy_exact_sol_in(spendable_sol_in, min_tokens_out, track_volume, partial_fill)
//   sell: sell(amount, min_sol_output)
// both with the accounts the IDL lists, then two remaining accounts the program reads: the curve's
// v2 PDA and one of Global's buyback fee recipients (the reference SDK's own builders do the same).
//
// checkCurveIx() is the allowlist's half: it refuses any pump instruction that is not exactly one of
// these two, on the expected mint and its curve, for the signer's own token account.
import { Buffer } from 'buffer';
import { PublicKey, TransactionInstruction } from '@solana/web3.js';
import * as M from './pumpmath.mjs';

export const PUMP_PROGRAM_ID = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P');
export const PUMP_FEE_PROGRAM_ID = new PublicKey('pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ');
const ATA_PROGRAM_ID = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const SYSTEM_ID = new PublicKey('11111111111111111111111111111111');

const DISC = { buyExactSolIn: Buffer.from(M.DISC.buyExactSolIn), sell: Buffer.from(M.DISC.sell) };
export const { quoteBuy, quoteSell, curveFeeBps, bestSplit } = M;

const pda = (seeds, prog = PUMP_PROGRAM_ID) => PublicKey.findProgramAddressSync(seeds, prog)[0];
export const PDA = {
  global: () => pda([Buffer.from('global')]),
  curve: (mint) => pda([Buffer.from('bonding-curve'), mint.toBuffer()]),
  curveV2: (mint) => pda([Buffer.from('bonding-curve-v2'), mint.toBuffer()]),
  curveAta: (mint, tokenProgram) => pda([PDA.curve(mint).toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()], ATA_PROGRAM_ID),
  userAta: (user, mint, tokenProgram) => pda([user.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()], ATA_PROGRAM_ID),
  creatorVault: (creator) => pda([Buffer.from('creator-vault'), creator.toBuffer()]),
  eventAuthority: () => pda([Buffer.from('__event_authority')]),
  globalVolume: () => pda([Buffer.from('global_volume_accumulator')]),
  userVolume: (user) => pda([Buffer.from('user_volume_accumulator'), user.toBuffer()]),
  feeConfig: () => pda([Buffer.from('fee_config'), PUMP_PROGRAM_ID.toBuffer()], PUMP_FEE_PROGRAM_ID),
};

/* ── instructions ── */

const meta = (pubkey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner });
/** The accounts, in the IDL's order, then the two remaining ones. */
function accounts(kind, { user, mint, tokenProgram, creator, feeRecipient, buybackRecipient, cashback }) {
  const common = [meta(PDA.global()), meta(feeRecipient, true), meta(mint), meta(PDA.curve(mint), true), meta(PDA.curveAta(mint, tokenProgram), true), meta(PDA.userAta(user, mint, tokenProgram), true), meta(user, true, true), meta(SYSTEM_ID)];
  const tail = [meta(PDA.curveV2(mint)), meta(buybackRecipient, true)];
  if (kind === 'buy') {
    return [...common, meta(tokenProgram), meta(PDA.creatorVault(creator), true), meta(PDA.eventAuthority()), meta(PUMP_PROGRAM_ID),
      meta(PDA.globalVolume()), meta(PDA.userVolume(user), true), meta(PDA.feeConfig()), meta(PUMP_FEE_PROGRAM_ID), ...tail];
  }
  return [...common, meta(PDA.creatorVault(creator), true), meta(tokenProgram), meta(PDA.eventAuthority()), meta(PUMP_PROGRAM_ID),
    meta(PDA.feeConfig()), meta(PUMP_FEE_PROGRAM_ID), ...(cashback ? [meta(PDA.userVolume(user), true)] : []), ...tail];
}

/** Buy the coin with exactly `solIn` lamports, refusing less than `minOut` coin units. */
export function buyIx(p) {
  const d = Buffer.alloc(8 + 8 + 8 + 1 + 1);
  DISC.buyExactSolIn.copy(d, 0); d.writeBigUInt64LE(p.solIn, 8); d.writeBigUInt64LE(p.minOut, 16);
  d[24] = 0; // track_volume: false (no volume account is opened for you)
  d[25] = 0; // partial_fill: false
  return new TransactionInstruction({ programId: PUMP_PROGRAM_ID, keys: accounts('buy', p), data: d });
}

/** Sell `amount` coin units, refusing less than `minOut` lamports. */
export function sellIx(p) {
  const d = Buffer.alloc(8 + 8 + 8);
  DISC.sell.copy(d, 0); d.writeBigUInt64LE(p.amount, 8); d.writeBigUInt64LE(p.minOut, 16);
  return new TransactionInstruction({ programId: PUMP_PROGRAM_ID, keys: accounts('sell', p), data: d });
}

/**
 * The allowlist's check of one pump instruction. Throws unless it is exactly a buy_exact_sol_in or a
 * sell on `mint`'s own curve, for `user`, with every account where the IDL puts it: the fee
 * recipient one of Global's, the buyback recipient one of Global's, the creator vault the curve
 * creator's. Returns { side: 'buy', amountIn: lamports, minOut: coin } | { side: 'sell', amountIn: coin, minOut: lamports }.
 * expect: { user, mint, tokenProgram, creator, feeRecipients, buybackRecipients, cashback }
 */
export function checkCurveIx(ix, expect, fail) {
  const d = Buffer.from(ix.data);
  const disc = d.subarray(0, 8);
  let side;
  if (disc.equals(DISC.buyExactSolIn)) {
    if (d.length !== 26 || d[24] > 1 || d[25] > 1) fail('a malformed pump.fun buy');
    if (d[25] !== 0) fail('a pump.fun buy that may fill only in part');
    side = 'buy';
  } else if (disc.equals(DISC.sell)) {
    if (d.length !== 24) fail('a malformed pump.fun sell');
    side = 'sell';
  } else fail('a pump.fun instruction other than a buy or a sell');
  const has = (list, k) => list.some((x) => x.equals(k));
  const fr = ix.keys[1]?.pubkey, bb = ix.keys.at(-1)?.pubkey;
  if (!fr || !has(expect.feeRecipients, fr)) fail("pump.fun's fee recipient is not one the curve's Global account lists");
  if (!bb || !has(expect.buybackRecipients, bb)) fail("pump.fun's buyback recipient is not one the curve's Global account lists");
  const want = accounts(side, { ...expect, feeRecipient: fr, buybackRecipient: bb });
  if (ix.keys.length !== want.length || ix.keys.some((k, i) => !k.pubkey.equals(want[i].pubkey) || k.isSigner !== want[i].isSigner || (k.isWritable && !want[i].isWritable))) {
    fail('the pump.fun instruction names accounts other than this coin\'s curve and your own token account');
  }
  return { side, amountIn: d.readBigUInt64LE(8), minOut: d.readBigUInt64LE(16) };
}

/**
 * Everything a routed quote or build needs, from the three accounts' bytes: the decoded state (keys
 * as PublicKeys where an instruction uses them) and the recipients Global allows.
 */
export function curveState({ globalData, curveData, feeConfigData, mintSupply }) {
  const st = M.curveStateOf({ globalData, curveData, feeConfigData, ...(mintSupply != null ? { mintSupply } : {}) });
  const pk = (k) => new PublicKey(k);
  const nonzero = (l) => l.filter((k) => !M.isZeroKey(k)).map(pk);
  const g = st.global, c = st.curve;
  return {
    ...st,
    creator: pk(c.creator),
    cashback: c.cashback,
    feeRecipients: c.mayhem ? nonzero([g.reservedFeeRecipient, ...g.reservedFeeRecipients]) : nonzero([g.feeRecipient, ...g.feeRecipients]),
    buybackRecipients: nonzero(g.buybackFeeRecipients),
  };
}
