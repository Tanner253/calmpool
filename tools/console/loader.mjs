// Instructions of Solana's upgradeable BPF loader, written out (web3.js 1.x has none for it).
// Encoding: bincode, a little-endian u32 tag first.
import { PublicKey, TransactionInstruction, SystemProgram, SYSVAR_RENT_PUBKEY, SYSVAR_CLOCK_PUBKEY } from '@solana/web3.js';
import { Buffer } from 'buffer';

export const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
export const BUFFER_HEADER = 37; // u32 tag + Option<Pubkey>
export const PROGRAMDATA_HEADER = 45; // u32 tag + u64 slot + Option<Pubkey>
export const PROGRAM_LEN = 36; // u32 tag + Pubkey
export const WRITE_CHUNK = 900; // bytes per Write: fits one transaction with one signer and the compute-budget instructions

const tag = (t, extra = Buffer.alloc(0)) => { const b = Buffer.alloc(4); b.writeUInt32LE(t, 0); return Buffer.concat([b, extra]); };
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v, 0); return b; };
const u64 = (v) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v), 0); return b; };

export const programDataAddress = (program) => PublicKey.findProgramAddressSync([program.toBytes()], LOADER)[0];

/** Create a buffer account (paid by `payer`) and initialize it with `authority` as its write authority. */
export function createBuffer({ payer, buffer, authority, lamports, dataLen }) {
  return [
    SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: buffer, lamports, space: BUFFER_HEADER + dataLen, programId: LOADER }),
    new TransactionInstruction({ programId: LOADER, keys: [{ pubkey: buffer, isSigner: false, isWritable: true }, { pubkey: authority, isSigner: false, isWritable: false }], data: tag(0) }),
  ];
}

/** Write `bytes` at `offset` of the program image in the buffer. */
export function write({ buffer, authority, offset, bytes }) {
  return new TransactionInstruction({
    programId: LOADER,
    keys: [{ pubkey: buffer, isSigner: false, isWritable: true }, { pubkey: authority, isSigner: true, isWritable: false }],
    data: tag(1, Buffer.concat([u32(offset), u64(bytes.length), Buffer.from(bytes)])),
  });
}

/** Change a buffer's or a program's authority. newAuthority null makes a program immutable (not allowed for buffers). */
export function setAuthority({ account, authority, newAuthority }) {
  const keys = [{ pubkey: account, isSigner: false, isWritable: true }, { pubkey: authority, isSigner: true, isWritable: false }];
  if (newAuthority) keys.push({ pubkey: newAuthority, isSigner: false, isWritable: false });
  return new TransactionInstruction({ programId: LOADER, keys, data: tag(4) });
}

/** Close a buffer, sending its lamports to `recipient`. */
export function closeBuffer({ buffer, authority, recipient }) {
  return new TransactionInstruction({
    programId: LOADER,
    keys: [{ pubkey: buffer, isSigner: false, isWritable: true }, { pubkey: recipient, isSigner: false, isWritable: true }, { pubkey: authority, isSigner: true, isWritable: false }],
    data: tag(5),
  });
}

/** Close a deployed program's data account (upgrade authority signs), sending its lamports to `recipient`. */
export function closeProgram({ program, authority, recipient }) {
  return new TransactionInstruction({
    programId: LOADER,
    keys: [
      { pubkey: programDataAddress(program), isSigner: false, isWritable: true },
      { pubkey: recipient, isSigner: false, isWritable: true },
      { pubkey: authority, isSigner: true, isWritable: false },
      { pubkey: program, isSigner: false, isWritable: true },
    ],
    data: tag(5),
  });
}

/**
 * Create the program account and deploy the buffer into it. `payer` pays (and gets the buffer's
 * lamports back first); `authority` must be the buffer's authority and becomes the upgrade authority.
 */
export function deploy({ payer, program, buffer, authority, programLamports, maxDataLen }) {
  return [
    SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: program, lamports: programLamports, space: PROGRAM_LEN, programId: LOADER }),
    new TransactionInstruction({
      programId: LOADER,
      keys: [
        { pubkey: payer, isSigner: true, isWritable: true },
        { pubkey: programDataAddress(program), isSigner: false, isWritable: true },
        { pubkey: program, isSigner: false, isWritable: true },
        { pubkey: buffer, isSigner: false, isWritable: true },
        { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
        { pubkey: SYSVAR_CLOCK_PUBKEY, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: authority, isSigner: true, isWritable: false },
      ],
      data: tag(2, u64(maxDataLen)),
    }),
  ];
}

/** Read a ProgramData account: { slot, authority (base58 or null), image }. */
export function readProgramData(data) {
  const d = Buffer.from(data);
  if (d.readUInt32LE(0) !== 3) throw new Error('not a program data account');
  return { slot: Number(d.readBigUInt64LE(4)), authority: d[12] === 1 ? new PublicKey(d.subarray(13, 45)).toBase58() : null, image: d.subarray(PROGRAMDATA_HEADER) };
}

/** Grow a program's data account by `bytes` (the runtime takes at least 10,240 at a time). The checked
 *  form, which the upgrade authority signs; `checked: false` gives the older form some clusters still use. */
export function extendProgram({ program, authority, payer, bytes, checked = true }) {
  const pd = { pubkey: programDataAddress(program), isSigner: false, isWritable: true };
  const prog = { pubkey: program, isSigner: false, isWritable: true };
  const sys = { pubkey: SystemProgram.programId, isSigner: false, isWritable: false };
  const pay = { pubkey: payer, isSigner: true, isWritable: true };
  return checked
    ? new TransactionInstruction({ programId: LOADER, keys: [pd, prog, { pubkey: authority, isSigner: true, isWritable: false }, sys, pay], data: tag(9, u32(bytes)) })
    : new TransactionInstruction({ programId: LOADER, keys: [pd, prog, sys, pay], data: tag(6, u32(bytes)) });
}

/** Replace a deployed program's code with the buffer's (the upgrade authority signs); the buffer's lamports go to `spill`. */
export function upgrade({ program, buffer, authority, spill }) {
  return new TransactionInstruction({
    programId: LOADER,
    keys: [
      { pubkey: programDataAddress(program), isSigner: false, isWritable: true },
      { pubkey: program, isSigner: false, isWritable: true },
      { pubkey: buffer, isSigner: false, isWritable: true },
      { pubkey: spill, isSigner: false, isWritable: true },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_CLOCK_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: authority, isSigner: true, isWritable: false },
    ],
    data: tag(3),
  });
}

// A buffer starts 01 00 00 00 (Buffer) 01 (Some authority) then the authority's 32 bytes. Base58 of the
// first five bytes, for a getProgramAccounts filter: '2UzHM' would be the tag alone.
export const BUFFER_WITH_AUTHORITY = '7YXq9J';

/** sha256 (hex) of a program image with its trailing zero bytes trimmed, as the verify page hashes it. */
export async function imageHash(image) {
  let end = image.length;
  while (end > 0 && image[end - 1] === 0) end--;
  return Buffer.from(await globalThis.crypto.subtle.digest('SHA-256', image.subarray(0, end))).toString('hex');
}

/** Whether a buffer account's data is a finished upload of the build `hash`, held by `authority`, that
 *  deploys into at most `maxLen` bytes. */
export async function bufferIsBuild(data, { authority, hash, maxLen }) {
  const d = Buffer.from(data);
  if (d.length <= BUFFER_HEADER || d.readUInt32LE(0) !== 1 || d[4] !== 1) return false;
  if (!new PublicKey(d.subarray(5, 37)).equals(new PublicKey(authority))) return false;
  if (d.length - BUFFER_HEADER > maxLen) return false;
  return (await imageHash(d.subarray(BUFFER_HEADER))) === hash;
}

/** Every loader buffer whose authority is `authority`: [{ address, lamports, isBuild }], builds first. */
export async function buffersOf(conn, authority, { hash, maxLen }) {
  const list = await conn.getProgramAccounts(LOADER, {
    commitment: 'confirmed',
    filters: [{ memcmp: { offset: 0, bytes: BUFFER_WITH_AUTHORITY } }, { memcmp: { offset: 5, bytes: new PublicKey(authority).toBase58() } }],
  });
  const out = await Promise.all(list.map(async ({ pubkey, account }) => ({ address: pubkey.toBase58(), lamports: account.lamports, isBuild: await bufferIsBuild(account.data, { authority, hash, maxLen }) })));
  return out.sort((a, b) => Number(b.isBuild) - Number(a.isBuild));
}
