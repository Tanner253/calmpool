// The only transactions the calm site will ever ask a wallet to sign: one swap, one deposit or one
// withdrawal on the calm pool.
//
// checkEidosTx() is run on the transaction before the wallet sees it, and again on what the wallet
// returns, before anything is sent. It refuses anything that is not, exactly:
//   - ComputeBudget: setComputeUnitLimit, setComputeUnitPrice (capped), setLoadedAccountsDataSizeLimit
//   - Associated Token Account "create idempotent" for the signer's own account of either pool token or
//     the pool's share token, paid by the signer
//   - one calm swap, deposit (add liquidity) or withdrawal (remove liquidity): the hardcoded program,
//   the pool of the two hardcoded mints, its vaults and share mint, the signer's own token
//     accounts for those mints, the SPL Token program, and the Token-2022 program last when the
//     deployment record says a side of the pool is a Token-2022 mint
//   - only when one side of the pool is SOL (wrapped SOL, the mainnet pool): before the calm
//     instruction, one System transfer from the signer into the signer's own wrapped-SOL account of
//     exactly the amount the calm instruction may take, and a SyncNative of that account; after it,
//     one CloseAccount of that account, back to the signer
//   - only when the build routes through pump.fun (expect.curve, on mainnet): at most one pump.fun
//     bonding-curve buy (buy_exact_sol_in) or sell, of the pool's own coin on its own curve, for your
//     own token account, every account where pump's IDL puts it (client/pumpcurve.mjs checkCurveIx),
//     the fee and buyback recipients ones the curve's Global account lists, the creator vault the
//     curve creator's; in the same direction as the calm swap when there is one. Its minimum out
//     is returned with the calm swap's, so the page can show both and refuse a changed one.
//   - only once the curve has completed and the build routes through PumpSwap instead (expect.amm,
//     on mainnet): at most one PumpSwap buy (buy_exact_quote_in_v2) or sell (sell_v2) on the coin's
//     canonical pool (index 0, created by pump.fun's pool authority for the coin, quoted in wrapped
//     SOL), for your own token accounts, every account where PumpSwap's IDL puts it
//     (client/pumpswap.mjs checkAmmIx), its buyback account one PumpSwap's GlobalConfig lists; in the
//     same direction as the calm swap when there is one. It trades your own wrapped SOL: a buy's
//     wrap is exactly what the pool and PumpSwap may take together, and the account is closed back
//     to you after both. Never beside a curve trade.
// and the fee payer must be the signer. No other transfers, approvals, delegations, authority changes
// or account closes can pass, because no other program or instruction is allowed at all.
//
// One exception, and only on what a wallet hands back after signing (fromWallet): Phantom and other
// wallets add Lighthouse instructions to mainnet transactions. Lighthouse is a guard program: each
// instruction asserts that an account ends up as the wallet's simulation showed, and fails the whole
// transaction otherwise. It cannot move tokens or SOL. Up to LIMITS.maxWalletGuards of them pass (Phantom added 7 to the first mainnet swap),
// signed by nobody but you, and the wallet may raise the compute limit to pay for them.
import { Buffer } from 'buffer';
import { PublicKey, Transaction, VersionedTransaction, TransactionMessage } from '@solana/web3.js';
import { poolAddress, vaultAddress, lpAddress, ataAddress, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ATA_PROGRAM_ID } from '../client/eidos.mjs';
import { PUMP_PROGRAM_ID, checkCurveIx } from '../client/pumpcurve.mjs';
import { AMM_PROGRAM_ID, checkAmmIx } from '../client/pumpswap.mjs';

export const COMPUTE_BUDGET_ID = new PublicKey('ComputeBudget111111111111111111111111111111');
const SYSTEM_ID = new PublicKey('11111111111111111111111111111111');
export const WSOL_MINT = new PublicKey('So11111111111111111111111111111111111111112');
export const LIGHTHOUSE_ID = new PublicKey('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95');
export const LIMITS = { maxUnits: 200_000, maxUnitsRouted: 320_000, maxUnitsFromWallet: 600_000, maxMicroLamports: 1_000_000, maxLoadedBytes: 4 << 20, maxLoadedBytesRouted: 16 << 20, maxInstructions: 6, maxInstructionsWithSol: 10, maxInstructionsRouted: 12, maxWalletGuards: 16 };

const same = (a, b) => a.equals(b);
const fail = (why) => { throw new Error(`Refused to sign: ${why}`); };

/** Instructions and fee payer of a legacy or v0 transaction (address lookup tables refused). */
function parts(tx) {
  if (tx instanceof Transaction) return { payer: tx.feePayer, ixs: tx.instructions };
  if (tx instanceof VersionedTransaction) {
    if (tx.message.addressTableLookups?.length) fail('address lookup tables are not used by calm');
    const m = TransactionMessage.decompile(tx.message);
    return { payer: m.payerKey, ixs: m.instructions };
  }
  return fail('unknown transaction type');
}

/**
 * Throws unless `tx` is exactly one calm swap, deposit or withdrawal signed by `user`, or a routed
 * swap (expect.curve set). Returns
 *   { kind: 'swap', dir, amountIn, minOut } | { kind: 'add', maxA, maxB, minShares } | { kind: 'remove', shares, minA, minB }
 *   | { kind: 'route', dir, pool: { amountIn, minOut } | null, curve: { amountIn, minOut } }
 *   | { kind: 'route', dir, pool: { amountIn, minOut } | null, amm: { amountIn, minOut } }
 * (a route's dir is the calm pool's direction for that trade, whichever venues carry it).
 * expect.curve: { mint, tokenProgram, creator, feeRecipients, buybackRecipients, cashback }, the
 * fixed parts from the build and the rest read from pump's accounts when the transaction is built.
 * expect.amm: { mint, baseTokenProgram, pool, baseVault, quoteVaultKey, buybackAccounts }, likewise
 * from the build (mint) and PumpSwap's accounts (client/pumpswap.mjs ammState).
 * expect: { user, programId, mintA, mintB, progA?, progB? } as PublicKeys (from the build, never from
 * the page); progA and progB are each token's program, SPL Token unless the record says Token-2022.
 */
export function checkEidosTx(tx, { user, programId, mintA, mintB, progA = TOKEN_PROGRAM_ID, progB = TOKEN_PROGRAM_ID, curve = null, amm = null }, { fromWallet = false } = {}) {
  const { payer, ixs: all } = parts(tx);
  if (!payer || !same(payer, user)) fail('the fee payer is not your wallet');
  const wsol = same(mintA, WSOL_MINT) || same(mintB, WSOL_MINT) ? WSOL_MINT : null;
  const wsolAta = wsol && ataAddress(user, wsol);
  const guards = fromWallet ? all.filter((ix) => same(ix.programId, LIGHTHOUSE_ID)) : [];
  if (guards.length > LIMITS.maxWalletGuards) fail('too many wallet guard instructions');
  if (guards.some((ix) => ix.keys.some((k) => k.isSigner && !same(k.pubkey, user)))) fail('a wallet guard instruction asks for another signature');
  const ixs = guards.length ? all.filter((ix) => !same(ix.programId, LIGHTHOUSE_ID)) : all;
  const curveRouted = ixs.some((ix) => same(ix.programId, PUMP_PROGRAM_ID));
  const ammRouted = ixs.some((ix) => same(ix.programId, AMM_PROGRAM_ID));
  const routed = curveRouted || ammRouted;
  if (curveRouted && !curve) fail('a pump.fun instruction, and this site does not route through pump.fun here');
  if (ammRouted && !amm) fail('a PumpSwap instruction, and this site does not route through PumpSwap here');
  if (curveRouted && ammRouted) fail('a trade on both pump.fun\'s curve and PumpSwap');
  if (curve && (!wsol || !(same(curve.mint, mintA) || same(curve.mint, mintB)) || same(curve.mint, wsol))) fail('the curve is not for this pool\'s coin');
  if (amm && (!wsol || !(same(amm.mint, mintA) || same(amm.mint, mintB)) || same(amm.mint, wsol) || !same(amm.baseTokenProgram, same(amm.mint, mintA) ? progA : progB))) fail('the PumpSwap pool is not for this pool\'s coin');
  const maxUnits = fromWallet ? LIMITS.maxUnitsFromWallet : routed ? LIMITS.maxUnitsRouted : LIMITS.maxUnits;
  if (!ixs.length || ixs.length > (routed ? LIMITS.maxInstructionsRouted : wsol ? LIMITS.maxInstructionsWithSol : LIMITS.maxInstructions)) fail('unexpected number of instructions');
  const pool = poolAddress(mintA, mintB, programId);
  const lp = lpAddress(pool, programId);
  const vaults = [vaultAddress(pool, mintA, programId), vaultAddress(pool, mintB, programId)];
  for (const p of [progA, progB]) if (!same(p, TOKEN_PROGRAM_ID) && !same(p, TOKEN_2022_PROGRAM_ID)) fail('unknown token program');
  const progOf = (m) => (same(m, mintA) ? progA : same(m, mintB) ? progB : TOKEN_PROGRAM_ID);
  const ata = (m) => ataAddress(user, m, progOf(m));
  const tail = same(progA, TOKEN_2022_PROGRAM_ID) || same(progB, TOKEN_2022_PROGRAM_ID) ? [TOKEN_2022_PROGRAM_ID] : [];
  let act = null, leg = null, venue = null;
  let wrap = null, synced = false, closed = false;
  for (const ix of ixs) {
    const d = Buffer.from(ix.data);
    if (same(ix.programId, COMPUTE_BUDGET_ID)) {
      if (ix.keys.length) fail('compute budget instruction with accounts');
      if (d[0] === 2 && d.length === 5) { if (d.readUInt32LE(1) > maxUnits) fail('compute limit too high'); }
      else if (d[0] === 3 && d.length === 9) { if (d.readBigUInt64LE(1) > BigInt(LIMITS.maxMicroLamports)) fail('priority fee too high'); }
      else if (d[0] === 4 && d.length === 5) { if (d.readUInt32LE(1) > (routed ? LIMITS.maxLoadedBytesRouted : LIMITS.maxLoadedBytes)) fail('loaded-data limit too high'); }
      else fail('unknown compute budget instruction');
    } else if (same(ix.programId, ATA_PROGRAM_ID)) {
      if (d.length !== 1 || d[0] !== 1) fail('only "create idempotent" token accounts are allowed');
      const k = ix.keys;
      if (k.length !== 6) fail('token account instruction has the wrong accounts');
      const mint = k[3].pubkey;
      if (!same(mint, mintA) && !same(mint, mintB) && !same(mint, lp)) fail('token account for a mint other than the two pool tokens or the pool share');
      if (!same(k[0].pubkey, user) || !same(k[2].pubkey, user)) fail('token account for someone else, or paid by someone else');
      if (!same(k[1].pubkey, ata(mint)) || !same(k[4].pubkey, SYSTEM_ID) || !same(k[5].pubkey, progOf(mint))) fail('token account instruction has the wrong accounts');
    } else if (same(ix.programId, programId)) {
      if (act) fail('more than one calm instruction');
      if (d[0] === 1) {
        if (d.length !== 18 || d[17] > 1) fail('a malformed swap');
        const dir = d[17] === 1 ? 'a2b' : 'b2a';
        const [inMint, outMint] = dir === 'a2b' ? [mintA, mintB] : [mintB, mintA];
        const want = [user, pool, ...vaults, ata(inMint), ata(outMint), TOKEN_PROGRAM_ID, ...tail];
        if (ix.keys.length !== want.length || ix.keys.some((k, i) => !same(k.pubkey, want[i]))) fail('the swap names accounts other than the pool and your own token accounts');
        act = { kind: 'swap', dir, amountIn: d.readBigUInt64LE(1), minOut: d.readBigUInt64LE(9) };
      } else if (d[0] === 2 || d[0] === 3) {
        if (d.length !== 25) fail('a malformed deposit or withdrawal');
        const want = [user, pool, ...vaults, lp, ata(mintA), ata(mintB), ata(lp), TOKEN_PROGRAM_ID, ...tail];
        if (ix.keys.length !== want.length || ix.keys.some((k, i) => !same(k.pubkey, want[i]))) fail('the deposit or withdrawal names accounts other than the pool and your own token accounts');
        const [x, y, z] = [d.readBigUInt64LE(1), d.readBigUInt64LE(9), d.readBigUInt64LE(17)];
        act = d[0] === 2 ? { kind: 'add', maxA: x, maxB: y, minShares: z } : { kind: 'remove', shares: x, minA: y, minB: z };
      } else fail('an calm instruction other than a swap, deposit or withdrawal');
      if (!ix.keys[0].isSigner || ix.keys.slice(1).some((k) => k.isSigner)) fail('the instruction asks for an unexpected signature');
    } else if (curveRouted && same(ix.programId, PUMP_PROGRAM_ID)) {
      if (leg) fail('more than one pump.fun instruction');
      leg = checkCurveIx(ix, { user, ...curve }, fail); venue = 'curve';
      if (ix.keys.some((k) => k.isSigner && !same(k.pubkey, user))) fail('the pump.fun instruction asks for another signature');
    } else if (ammRouted && same(ix.programId, AMM_PROGRAM_ID)) {
      if (leg) fail('more than one PumpSwap instruction');
      if (closed) fail('a PumpSwap trade after the wrapped SOL was closed');
      leg = checkAmmIx(ix, { user, ...amm }, fail); venue = 'amm';
      if (ix.keys.some((k) => k.isSigner && !same(k.pubkey, user))) fail('the PumpSwap instruction asks for another signature');
    } else if (wsol && same(ix.programId, SYSTEM_ID)) {
      // wrapping SOL: one transfer from your wallet into your own wrapped-SOL account, before the swap
      if (wrap !== null || act || leg) fail('an unexpected SOL transfer');
      if (d.length !== 12 || d.readUInt32LE(0) !== 2) fail('a system instruction other than a transfer');
      const k = ix.keys;
      if (k.length !== 2 || !same(k[0].pubkey, user) || !same(k[1].pubkey, wsolAta) || k[1].isSigner) fail('a SOL transfer to an account other than your own wrapped-SOL account');
      wrap = d.readBigUInt64LE(4);
    } else if (wsol && same(ix.programId, TOKEN_PROGRAM_ID)) {
      const k = ix.keys;
      if (d.length === 1 && d[0] === 17) { // SyncNative: the wrapped-SOL account counts the SOL just sent
        if (wrap === null || synced || act || leg || k.length !== 1 || !same(k[0].pubkey, wsolAta)) fail('an unexpected wrapped-SOL sync');
        synced = true;
      } else if (d.length === 1 && d[0] === 9) { // CloseAccount: unwrap, everything back to your wallet
        if (!(act || venue === 'amm') || closed || k.length !== 3 || !same(k[0].pubkey, wsolAta) || !same(k[1].pubkey, user) || !same(k[2].pubkey, user)) fail('a token account close other than your own wrapped SOL, back to your wallet');
        closed = true;
      } else fail('a token instruction other than wrapping or unwrapping SOL');
    } else {
      fail(`an instruction for a program calm does not use (${ix.programId.toBase58()})`);
    }
  }
  if (leg && venue === 'amm') {
    // a routed swap through PumpSwap: its leg alone, or with one calm swap the same way round, both
    // on your own wrapped SOL, which is closed back to you after both
    if (act && act.kind !== 'swap') fail('a PumpSwap trade beside a deposit or withdrawal');
    const coinIsA = same(amm.mint, mintA);
    const dir = leg.side === 'buy' ? (coinIsA ? 'b2a' : 'a2b') : (coinIsA ? 'a2b' : 'b2a');
    if (act && act.dir !== dir) fail('the PumpSwap trade and the calm swap go opposite ways');
    if (!closed) fail('the wrapped SOL is not closed back to your wallet');
    if (leg.side === 'buy') {
      if (wrap === null || !synced) fail('the SOL for the PumpSwap buy is not wrapped');
      if (wrap !== (act ? act.amountIn : 0n) + leg.amountIn) fail('the SOL wrapped is not exactly what the pool and PumpSwap may take');
    } else if (wrap !== null) fail('SOL wrapped for a sell');
    return { kind: 'route', dir, pool: act ? { amountIn: act.amountIn, minOut: act.minOut } : null, amm: { amountIn: leg.amountIn, minOut: leg.minOut } };
  }
  if (leg) {
    // a routed swap: the curve leg alone, or with one calm swap the same way round
    if (act && act.kind !== 'swap') fail('a pump.fun trade beside a deposit or withdrawal');
    const coinIsA = same(curve.mint, mintA);
    const dir = leg.side === 'buy' ? (coinIsA ? 'b2a' : 'a2b') : (coinIsA ? 'a2b' : 'b2a'); // buying the coin pays SOL in
    if (act && act.dir !== dir) fail('the pump.fun trade and the calm swap go opposite ways');
    if (!act && (wrap !== null || closed)) fail('wrapped SOL with no calm swap to use it');
    if (act && wrap === null && leg.side === 'buy') fail('the calm swap pays SOL that is not wrapped for it');
    if (wrap !== null) {
      if (!synced) fail('the wrapped SOL is not synced');
      if (wrap !== act.amountIn) fail('the SOL wrapped is not exactly what the pool may take');
    }
    return { kind: 'route', dir, pool: act ? { amountIn: act.amountIn, minOut: act.minOut } : null, curve: { amountIn: leg.amountIn, minOut: leg.minOut } };
  }
  if (!act) fail('no swap, deposit or withdrawal in the transaction');
  if (wrap !== null) {
    if (!synced) fail('the wrapped SOL is not synced');
    const pays = act.kind === 'swap' ? (act.dir === 'a2b' ? mintA : mintB) : null;
    const may = act.kind === 'swap' ? (same(pays, wsol) ? act.amountIn : null) : act.kind === 'add' ? (same(mintA, wsol) ? act.maxA : act.maxB) : null;
    if (may === null || wrap !== may) fail('the SOL wrapped is not exactly what the pool may take');
  }
  return act;
}

/** Whether two results of checkEidosTx describe the same action, nested legs included. */
export function sameAct(a, b) {
  const flat = (o) => JSON.stringify(o, (_, v) => (typeof v === 'bigint' ? `${v}n` : v));
  return flat(a) === flat(b);
}

/** checkEidosTx, but only a swap passes. Returns { dir, amountIn, minOut }. */
export function checkSwapTx(tx, expect) {
  const r = checkEidosTx(tx, expect);
  if (r.kind !== 'swap') fail('an calm instruction other than a swap');
  return { dir: r.dir, amountIn: r.amountIn, minOut: r.minOut };
}
