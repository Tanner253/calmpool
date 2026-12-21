// Instruction builders for the calm program (@solana/web3.js 1.x).
import { PublicKey, TransactionInstruction, SystemProgram } from '@solana/web3.js';

export const PROGRAM_ID = new PublicKey('CaLMqgZqCf94ceNuf9zY41qzvwiV37W3gj9Ejc5agMfw');
export const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
export const TOKEN_2022_PROGRAM_ID = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
export const ATA_PROGRAM_ID = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');

const enc = new TextEncoder();
const u64 = (v) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v), true); return b; };
const cat = (...parts) => { const n = parts.reduce((s, p) => s + p.length, 0); const o = new Uint8Array(n); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; };
const toBuf = (u8) => (typeof Buffer !== 'undefined' ? Buffer.from(u8) : u8);

export const poolAddress = (mintA, mintB, programId = PROGRAM_ID) =>
  PublicKey.findProgramAddressSync([enc.encode('pool'), mintA.toBytes(), mintB.toBytes()], programId)[0];
export const vaultAddress = (pool, mint, programId = PROGRAM_ID) =>
  PublicKey.findProgramAddressSync([enc.encode('vault'), pool.toBytes(), mint.toBytes()], programId)[0];
export const lpAddress = (pool, programId = PROGRAM_ID) =>
  PublicKey.findProgramAddressSync([enc.encode('lp'), pool.toBytes()], programId)[0];
/** The associated token account of `owner` for `mint`; `tokenProgram` is the mint's token program. */
export const ataAddress = (owner, mint, tokenProgram = TOKEN_PROGRAM_ID) =>
  PublicKey.findProgramAddressSync([owner.toBytes(), tokenProgram.toBytes(), mint.toBytes()], ATA_PROGRAM_ID)[0];

/** Create an associated token account if it does not exist (ATA program, CreateIdempotent). */
export function createAtaIdempotent(payer, owner, mint, tokenProgram = TOKEN_PROGRAM_ID) {
  return new TransactionInstruction({
    programId: ATA_PROGRAM_ID,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: ataAddress(owner, mint, tokenProgram), isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: tokenProgram, isSigner: false, isWritable: false },
    ],
    data: toBuf(new Uint8Array([1])),
  });
}

// Each pool token is an SPL Token or a Token-2022 mint (progA, progB: its token program, from the
// deployment record or the mint account's owner). The pool-share mint is always SPL Token. When
// either side is Token-2022, every pool instruction names the Token-2022 program as its last account.
const t22 = (progA, progB) => (progA.equals(TOKEN_2022_PROGRAM_ID) || progB.equals(TOKEN_2022_PROGRAM_ID)
  ? [{ pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false }] : []);

export const UPGRADEABLE_LOADER_ID = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
export const programDataAddress = (programId = PROGRAM_ID) => PublicKey.findProgramAddressSync([programId.toBytes()], UPGRADEABLE_LOADER_ID)[0];

/** creator: the program's upgrade authority (signs and pays). authority: the genome authority stored in the pool. */
export function initPoolIx({ creator, authority, mintA, mintB, timelock, genome, cert, programId = PROGRAM_ID, progA = TOKEN_PROGRAM_ID, progB = TOKEN_PROGRAM_ID }) {
  const pool = poolAddress(mintA, mintB, programId);
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: creator, isSigner: true, isWritable: true },
      { pubkey: authority, isSigner: false, isWritable: false },
      { pubkey: pool, isSigner: false, isWritable: true },
      { pubkey: mintA, isSigner: false, isWritable: false },
      { pubkey: mintB, isSigner: false, isWritable: false },
      { pubkey: vaultAddress(pool, mintA, programId), isSigner: false, isWritable: true },
      { pubkey: vaultAddress(pool, mintB, programId), isSigner: false, isWritable: true },
      { pubkey: lpAddress(pool, programId), isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: programDataAddress(programId), isSigner: false, isWritable: false },
      ...t22(progA, progB),
    ],
    data: toBuf(cat([0], u64(timelock), genome, cert)),
  });
}

/** dir: 'a2b' or 'b2a'. Token accounts default to the user's associated accounts. */
export function swapIx({ user, mintA, mintB, dir, amountIn, minOut, programId = PROGRAM_ID, progA = TOKEN_PROGRAM_ID, progB = TOKEN_PROGRAM_ID }) {
  const pool = poolAddress(mintA, mintB, programId);
  const a = ataAddress(user, mintA, progA), b = ataAddress(user, mintB, progB);
  const [src, dst] = dir === 'a2b' ? [a, b] : [b, a];
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: user, isSigner: true, isWritable: false },
      { pubkey: pool, isSigner: false, isWritable: true },
      { pubkey: vaultAddress(pool, mintA, programId), isSigner: false, isWritable: true },
      { pubkey: vaultAddress(pool, mintB, programId), isSigner: false, isWritable: true },
      { pubkey: src, isSigner: false, isWritable: true },
      { pubkey: dst, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ...t22(progA, progB),
    ],
    data: toBuf(cat([1], u64(amountIn), u64(minOut), [dir === 'a2b' ? 1 : 0])),
  });
}

function liqKeys(user, mintA, mintB, programId, progA, progB) {
  const pool = poolAddress(mintA, mintB, programId);
  const lp = lpAddress(pool, programId);
  return [
    { pubkey: user, isSigner: true, isWritable: false },
    { pubkey: pool, isSigner: false, isWritable: true },
    { pubkey: vaultAddress(pool, mintA, programId), isSigner: false, isWritable: true },
    { pubkey: vaultAddress(pool, mintB, programId), isSigner: false, isWritable: true },
    { pubkey: lp, isSigner: false, isWritable: true },
    { pubkey: ataAddress(user, mintA, progA), isSigner: false, isWritable: true },
    { pubkey: ataAddress(user, mintB, progB), isSigner: false, isWritable: true },
    { pubkey: ataAddress(user, lp), isSigner: false, isWritable: true },
    { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ...t22(progA, progB),
  ];
}

export function addLiquidityIx({ user, mintA, mintB, maxA, maxB, minShares = 0n, programId = PROGRAM_ID, progA = TOKEN_PROGRAM_ID, progB = TOKEN_PROGRAM_ID }) {
  return new TransactionInstruction({ programId, keys: liqKeys(user, mintA, mintB, programId, progA, progB), data: toBuf(cat([2], u64(maxA), u64(maxB), u64(minShares))) });
}

export function removeLiquidityIx({ user, mintA, mintB, shares, minA = 0n, minB = 0n, programId = PROGRAM_ID, progA = TOKEN_PROGRAM_ID, progB = TOKEN_PROGRAM_ID }) {
  return new TransactionInstruction({ programId, keys: liqKeys(user, mintA, mintB, programId, progA, progB), data: toBuf(cat([3], u64(shares), u64(minA), u64(minB))) });
}

function govKeys(authority, pool) {
  return [
    { pubkey: authority, isSigner: true, isWritable: false },
    { pubkey: pool, isSigner: false, isWritable: true },
  ];
}

// Quantum-safe governance: the pool's one-time key account, set up once with the first key's hash.
// A proposal's WOTS+ signature (2,176 bytes) is staged there with pqWriteIx, then checked by propose,
// which also names the next key's hash.
export const pqAddress = (pool, programId = PROGRAM_ID) =>
  PublicKey.findProgramAddressSync([new TextEncoder().encode('pq'), new PublicKey(pool).toBytes()], programId)[0];
const pqKeys = (authority, pool, programId) => [...govKeys(authority, pool), { pubkey: pqAddress(pool, programId), isSigner: false, isWritable: true }];
export const pqInitIx = ({ authority, pool, key, programId = PROGRAM_ID }) =>
  new TransactionInstruction({
    programId,
    keys: [
      { pubkey: authority, isSigner: true, isWritable: true },
      { pubkey: pool, isSigner: false, isWritable: true },
      { pubkey: pqAddress(pool, programId), isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: toBuf(cat([7], key)),
  });
export const pqWriteIx = ({ authority, pool, offset, bytes, programId = PROGRAM_ID }) =>
  new TransactionInstruction({ programId, keys: pqKeys(authority, pool, programId), data: toBuf(cat([8, offset & 255, offset >> 8], bytes)) });
/** The pqWriteIx chunks that stage a whole signature (each fits a transaction with propose's signer). */
export const pqWriteIxs = ({ authority, pool, sig, chunk = 900, programId = PROGRAM_ID }) => {
  const out = [];
  for (let o = 0; o < sig.length; o += chunk) out.push(pqWriteIx({ authority, pool, offset: o, bytes: sig.subarray(o, o + chunk), programId }));
  return out;
};
/** With `next`, the quantum-safe form (the signature staged first). Without it, the form the program
 *  took before it had one-time keys: still what a pool without a key account runs until it is upgraded. */
export const proposeIx = ({ authority, pool, genome, cert, next, programId = PROGRAM_ID }) =>
  next
    ? new TransactionInstruction({ programId, keys: pqKeys(authority, pool, programId), data: toBuf(cat([4], genome, cert, next)) })
    : new TransactionInstruction({ programId, keys: govKeys(authority, pool), data: toBuf(cat([4], genome, cert)) });
export const activateIx = ({ authority, pool, programId = PROGRAM_ID }) =>
  new TransactionInstruction({ programId, keys: govKeys(authority, pool), data: toBuf(new Uint8Array([5])) });
export const cancelIx = ({ authority, pool, programId = PROGRAM_ID }) =>
  new TransactionInstruction({ programId, keys: govKeys(authority, pool), data: toBuf(new Uint8Array([6])) });
