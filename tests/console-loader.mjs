// Encodings of the upgradeable-loader instructions the launch console sends (bincode, u32 tag first).
// The full flow (deploy, pool, liquidity, lock, close) is rehearsed on a local validator; this pins the bytes.
import { Keypair, PublicKey } from '@solana/web3.js';
import { write, setAuthority, closeBuffer, closeProgram, deploy, createBuffer, programDataAddress, LOADER, BUFFER_HEADER, WRITE_CHUNK, BUFFER_WITH_AUTHORITY, bufferIsBuild, imageHash, buffersOf } from '../tools/console/loader.mjs';
import bs58 from 'bs58';
import { createHash } from 'node:crypto';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const k = () => Keypair.generate().publicKey;
const [buf, auth, payer, prog, rcpt] = [k(), k(), k(), k(), k()];

const w = write({ buffer: buf, authority: auth, offset: 1800, bytes: new Uint8Array([7, 8, 9]) });
ok(w.data.readUInt32LE(0) === 1 && w.data.readUInt32LE(4) === 1800 && w.data.readBigUInt64LE(8) === 3n && w.data.subarray(16).equals(Buffer.from([7, 8, 9])), 'write data');
ok(w.keys[1].isSigner && w.keys[0].isWritable && w.programId.equals(LOADER), 'write keys');
const sa = setAuthority({ account: buf, authority: auth, newAuthority: payer });
ok(sa.data.length === 4 && sa.data.readUInt32LE(0) === 4 && sa.keys.length === 3, 'set authority');
const lock = setAuthority({ account: programDataAddress(prog), authority: auth, newAuthority: null });
ok(lock.keys.length === 2, 'lock has no new authority');
ok(closeBuffer({ buffer: buf, authority: auth, recipient: rcpt }).data.readUInt32LE(0) === 5, 'close buffer');
const cp = closeProgram({ program: prog, authority: auth, recipient: rcpt });
ok(cp.keys.length === 4 && cp.keys[0].pubkey.equals(programDataAddress(prog)) && cp.keys[3].pubkey.equals(prog), 'close program');
const [create, dep] = deploy({ payer, program: prog, buffer: buf, authority: auth, programLamports: 1, maxDataLen: 72752 });
ok(dep.data.readUInt32LE(0) === 2 && dep.data.readBigUInt64LE(4) === 72752n && dep.keys.length === 8 && dep.keys[7].isSigner, 'deploy');
ok(create.data.readBigUInt64LE(12) === 36n && new PublicKey(create.data.subarray(20, 52)).equals(LOADER), 'program account 36 bytes, owned by the loader');
const [cb, init] = createBuffer({ payer, buffer: buf, authority: auth, lamports: 1, dataLen: 100 });
ok(cb.data.readBigUInt64LE(12) === BigInt(BUFFER_HEADER + 100) && init.data.readUInt32LE(0) === 0, 'create buffer');
ok(WRITE_CHUNK <= 900, 'chunk fits a transaction with compute-budget instructions');

// finding an earlier upload: the filter bytes, and which buffers count as this build
ok(bs58.encode(Uint8Array.from([1, 0, 0, 0, 1])) === BUFFER_WITH_AUTHORITY, 'buffer filter is tag 1 then Some');
const img = Buffer.concat([Buffer.from('calm-program-image'), Buffer.alloc(40)]); // trailing zeros are trimmed
const H = createHash('sha256').update(Buffer.from('calm-program-image')).digest('hex');
ok((await imageHash(img)) === H, 'image hash trims trailing zeros');
const bufData = (tagv, some, who, image) => { const d = Buffer.alloc(BUFFER_HEADER + image.length); d.writeUInt32LE(tagv, 0); d[4] = some; who.toBuffer().copy(d, 5); image.copy(d, BUFFER_HEADER); return d; };
const want = { authority: auth, hash: H, maxLen: img.length };
ok(await bufferIsBuild(bufData(1, 1, auth, img), want), 'a finished upload of the build is found');
ok(!(await bufferIsBuild(bufData(1, 1, payer, img), want)), 'another authority is refused');
ok(!(await bufferIsBuild(bufData(1, 0, auth, img), want)), 'a buffer with no authority is refused');
ok(!(await bufferIsBuild(bufData(3, 1, auth, img), want)), 'program data is not a buffer');
ok(!(await bufferIsBuild(bufData(1, 1, auth, Buffer.concat([Buffer.from('calm-program-imagX'), Buffer.alloc(40)])), want)), 'another build is refused');
ok(!(await bufferIsBuild(bufData(1, 1, auth, Buffer.concat([img, Buffer.alloc(1)])), want)), 'an upload larger than the deploy size is refused');
const fake = { getProgramAccounts: async (pid, cfg) => { ok(pid.equals(LOADER) && cfg.filters[0].memcmp.bytes === BUFFER_WITH_AUTHORITY && cfg.filters[1].memcmp.offset === 5 && cfg.filters[1].memcmp.bytes === auth.toBase58(), 'search asks the loader for this wallet\'s buffers'); return [{ pubkey: buf, account: { lamports: 7, data: bufData(1, 1, auth, Buffer.from('old')) } }, { pubkey: rcpt, account: { lamports: 9, data: bufData(1, 1, auth, img) } }]; } };
const found = await buffersOf(fake, auth, want);
ok(found.length === 2 && found[0].isBuild && found[0].address === rcpt.toBase58() && !found[1].isBuild, 'the build comes first, other uploads are listed as spare');
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
