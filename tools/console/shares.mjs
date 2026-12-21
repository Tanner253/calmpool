// The pool's shares, for console step 4b (burn the team's shares) and tests/launch-local.mjs.
//
// The pool counts its shares in its own account (pool.supply). A token burn takes shares out of the share
// token's supply (minted) but not out of that count, so the burned part of the pool, and every fee that later
// accrues to it, stays in the pool for good: nobody can withdraw it, and every other holder keeps exactly the
// part they had. The first deposit's 1,000 shares were never minted, so they count as permanent too.
import { Buffer } from 'buffer';
import { TransactionInstruction } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, ataAddress } from '../../client/eidos.mjs';

export const MIN_LIQ = 1000n;

const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };

/** Burn `amount` shares from the owner's share account (BurnChecked) and, when that is every share it holds,
 *  close the account so its rent comes back. One transaction, one approval. */
export function burnSharesIxs({ owner, lpMint, amount, decimals, close = true }) {
  const ata = ataAddress(owner, lpMint);
  const ixs = [new TransactionInstruction({
    programId: TOKEN_PROGRAM_ID,
    keys: [{ pubkey: ata, isSigner: false, isWritable: true }, { pubkey: lpMint, isSigner: false, isWritable: true }, { pubkey: owner, isSigner: true, isWritable: false }],
    data: Buffer.concat([Buffer.from([15]), u64(amount), Buffer.from([decimals])]),
  })];
  if (close) ixs.push(new TransactionInstruction({
    programId: TOKEN_PROGRAM_ID,
    keys: [{ pubkey: ata, isSigner: false, isWritable: true }, { pubkey: owner, isSigner: false, isWritable: true }, { pubkey: owner, isSigner: true, isWritable: false }],
    data: Buffer.from([9]),
  }));
  return ixs;
}

/** Percent of the pool, floored to 5 decimals (never shown higher than it is). */
export const pctOf = (n, supply) => (supply > 0n ? Number((BigInt(n) * 10_000_000n) / supply) / 100_000 : 0);

/** supply: the pool's own share count; minted: the share token's supply; held: one wallet's shares.
 *  permanentPct: the part nobody can ever withdraw (burned shares plus the 1,000 locked). */
export function shareFacts({ supply, minted, held = 0n }) {
  const permanent = supply - minted;
  return { permanent, permanentPct: pctOf(permanent, supply), burned: permanent > MIN_LIQ ? permanent - MIN_LIQ : 0n, heldPct: pctOf(held, supply) };
}
