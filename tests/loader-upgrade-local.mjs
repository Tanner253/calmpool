// The launch console's upgrade path, without a browser: upload a build into a buffer, hand it to the
// upgrade authority, grow the program (checked ExtendProgram), upgrade, and check the code on chain.
// Local validator only (its program's upgrade authority is keys/upgrade-local.json):
//   EIDOS_CLUSTER=local node tests/loader-upgrade-local.mjs <path to .so>
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Keypair, PublicKey, SystemProgram } from '@solana/web3.js';
import { connection, send, upgradeKey } from '../loop/lib/chain.mjs';
import { BUFFER_HEADER, PROGRAMDATA_HEADER, WRITE_CHUNK, createBuffer, write, setAuthority, extendProgram, upgrade, programDataAddress, readProgramData } from '../tools/console/loader.mjs';
import { PROGRAM_ID } from '../client/eidos.mjs';

if (process.env.EIDOS_CLUSTER !== 'local') throw new Error('local validator only');
const conn = connection();
const auth = upgradeKey();
const so = readFileSync(process.argv[2]);
const helper = Keypair.generate(), buffer = Keypair.generate();
await conn.confirmTransaction(await conn.requestAirdrop(helper.publicKey, 2e9), 'confirmed');
await conn.confirmTransaction(await conn.requestAirdrop(auth.publicKey, 2e9), 'confirmed');
const rent = await conn.getMinimumBalanceForRentExemption(BUFFER_HEADER + so.length);
await send(conn, createBuffer({ payer: helper.publicKey, buffer: buffer.publicKey, authority: helper.publicKey, lamports: rent, dataLen: so.length }), [helper, buffer]);
for (let o = 0; o < so.length; o += WRITE_CHUNK) await send(conn, [write({ buffer: buffer.publicKey, authority: helper.publicKey, offset: o, bytes: so.subarray(o, o + WRITE_CHUNK) })], [helper], { cu: 10_000 });
await send(conn, [setAuthority({ account: buffer.publicKey, authority: helper.publicKey, newAuthority: auth.publicKey })], [helper]);
const before = await conn.getAccountInfo(programDataAddress(PROGRAM_ID), 'confirmed');
// the checked form where the cluster has it, else the older one (as the console does)
let form = 'checked';
try { await send(conn, [extendProgram({ program: PROGRAM_ID, authority: auth.publicKey, payer: auth.publicKey, bytes: 10_240 })], [auth]); }
catch (e) {
  if (!/invalid instruction data/i.test(String(e.message))) throw e;
  form = 'older';
  await send(conn, [extendProgram({ program: PROGRAM_ID, authority: auth.publicKey, payer: auth.publicKey, bytes: 10_240, checked: false })], [auth]);
}
const grown = await conn.getAccountInfo(programDataAddress(PROGRAM_ID), 'confirmed');
console.log(grown.data.length === before.data.length + 10_240 ? `  ok   extended by 10,240 bytes (${form} form)` : '  FAIL extend');
await new Promise((r) => setTimeout(r, 1500)); // not in the slot the program was extended in
await send(conn, [upgrade({ program: PROGRAM_ID, buffer: buffer.publicKey, authority: auth.publicKey, spill: auth.publicKey })], [auth]);
const after = readProgramData((await conn.getAccountInfo(programDataAddress(PROGRAM_ID), 'confirmed')).data);
const trim = (b) => { let e = b.length; while (e && b[e - 1] === 0) e--; return b.subarray(0, e); };
const h = (b) => createHash('sha256').update(trim(b)).digest('hex');
const ok = h(Buffer.from(after.image)) === h(so) && after.authority === auth.publicKey.toBase58() && !(await conn.getAccountInfo(buffer.publicKey));
console.log(ok ? '  ok   upgraded: the code on chain is the build, the authority is kept, the buffer is closed' : '  FAIL upgrade');
process.exit(ok ? 0 : 1);
