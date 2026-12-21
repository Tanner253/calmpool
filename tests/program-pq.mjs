// Quantum-safe governance on a local validator: PqInit, PqWrite and the WOTS+ check in Propose.
// Measures the compute units of a proposal, and tries the ways around it: no key yet, a stranger,
// a second init, a tampered or missing signature, a reused one-time key, another generation, a
// wrong account. Run after loop/setup.mjs on the local cluster:
//   EIDOS_CLUSTER=local node tests/program-pq.mjs [proposals]
import { Keypair, PublicKey, TransactionInstruction } from '@solana/web3.js';
import { randomBytes } from 'node:crypto';
import { connection, keypair, send, deployment, readPool } from '../loop/lib/chain.mjs';
import { PROGRAM_ID, pqAddress, pqInitIx, pqWriteIxs, proposeIx, cancelIx } from '../client/eidos.mjs';
import { encode } from '../client/math.mjs';
import * as W from '../loop/lib/wots.mjs';

if ((process.env.EIDOS_CLUSTER || 'devnet') !== 'local') throw new Error('runs on the local validator only (EIDOS_CLUSTER=local)');
const conn = connection();
const dep = deployment();
const auth = keypair('authority');
const stranger = Keypair.generate();
await conn.confirmTransaction(await conn.requestAirdrop(stranger.publicKey, 5e9), 'confirmed');
const pool = dep.poolKey;
const ROUNDS = Number(process.argv[2]) || 12;

let pass = 0, fail = 0;
const check = (ok, what) => { ok ? pass++ : fail++; console.log(ok ? '  ok  ' : '  FAIL', what); };
async function rejects(p, codes, what) {
  try { await p; check(false, `${what}: succeeded, should fail`); }
  catch (e) {
    const m = String(e?.message || e) + JSON.stringify(e?.logs || e?.transactionLogs || '');
    const hit = [].concat(codes).find((c) => m.includes(c));
    check(Boolean(hit), `${what} -> rejected (${hit ?? m.replace(/\s+/g, ' ').slice(0, 400)})`);
  }
}
const withKeys = (ix, edit) => new TransactionInstruction({ programId: ix.programId, keys: edit(ix.keys.map((k) => ({ ...k }))), data: ix.data });
const UNAUTH = '0x1772', BADIX = '0x1770', WRONG = '0x1778', PQSIG = '0x177a', PQNR = '0x177b';
const GENOME = encode({ rebate: 0, feeMin: 3000, feeMax: 3000, halfLife: 150, vol: [0, 1, 2, 3].map((x) => ({ x, y: 3000 })), drift: [0, 1, 2, 3].map((x) => ({ x, y: 0 })) });
const master = randomBytes(32);
const key = (k) => W.keyAt(master, k).key;
const programId = PROGRAM_ID.toBytes(), poolBytes = new PublicKey(pool).toBytes();

async function stage(sig, signer = auth) {
  for (const ix of pqWriteIxs({ authority: signer.publicKey, pool, sig })) await send(conn, [ix], [signer]);
}
const cuOf = async (sig) => (await conn.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 })).meta.computeUnitsConsumed;
let lastHashes = 0;
async function propose(k, { gen, cert = randomBytes(32), tamper, next = key(k + 1), signer = auth } = {}) {
  const st = await readPool(conn, pool);
  const m = W.proposalMessage({ programId, pool: poolBytes, gen: gen ?? st.generation + 1, genome: GENOME, cert, nextKey: next });
  const sig = Uint8Array.from(W.sign(master, k, m));
  if (tamper) sig[tamper % sig.length] ^= 1;
  lastHashes = W.verifyHashes(sig, m);
  await stage(sig, signer);
  return send(conn, [proposeIx({ authority: signer.publicKey, pool, genome: GENOME, cert, next })], [signer]);
}

console.log('Before PqInit');
await rejects(send(conn, [proposeIx({ authority: auth.publicKey, pool, genome: GENOME, cert: new Uint8Array(32), next: key(1) })], [auth]), [WRONG, PQNR], 'propose before any key is committed');

console.log('PqInit');
await rejects(send(conn, [pqInitIx({ authority: stranger.publicKey, pool, key: key(0) })], [stranger]), UNAUTH, 'init by a stranger');
await rejects(send(conn, [pqInitIx({ authority: auth.publicKey, pool, key: new Uint8Array(32) })], [auth]), BADIX, 'init with a zero key');
await rejects(send(conn, [withKeys(pqInitIx({ authority: auth.publicKey, pool, key: key(0) }), (k) => { k[2].pubkey = Keypair.generate().publicKey; return k; })], [auth]), [WRONG, 'signature'], 'init at an address that is not the pool\'s');
await send(conn, [pqInitIx({ authority: auth.publicKey, pool, key: key(0) })], [auth]);
const acct = await conn.getAccountInfo(pqAddress(pool), 'confirmed');
check(acct && Buffer.from(acct.data.subarray(16, 48)).equals(Buffer.from(key(0))), 'the first key hash is committed');
await rejects(send(conn, [pqInitIx({ authority: auth.publicKey, pool, key: key(5) })], [auth]), [WRONG, 'already in use'], 'a second init (reset the chain with Ed25519 alone)');

console.log('Propose');
const g0 = (await readPool(conn, pool)).generation;
await rejects(propose(0, { signer: stranger }), UNAUTH, 'stage and propose as a stranger');
await rejects(send(conn, [proposeIx({ authority: auth.publicKey, pool, genome: GENOME, cert: new Uint8Array(32), next: key(1) })], [auth]), PQSIG, 'propose with no signature staged');
await rejects(propose(0, { tamper: 1000 }), PQSIG, 'propose with one bit of the signature flipped');
await rejects(propose(0, { tamper: 5 }), PQSIG, 'propose with one bit of the seed flipped');
await rejects(propose(0, { gen: g0 + 2 }), PQSIG, 'propose with a signature for another generation');
await rejects(propose(1), PQSIG, 'propose signed with a key that is not the committed one');
await rejects(propose(0, { next: new Uint8Array(32) }), [PQSIG, BADIX], 'propose committing a zero next key');
await rejects(withKeysSend(), [WRONG, PQNR], 'propose with another program-owned account as the key account');
async function withKeysSend() {
  return send(conn, [withKeys(proposeIx({ authority: auth.publicKey, pool, genome: GENOME, cert: new Uint8Array(32), next: key(1) }), (k) => { k[2].pubkey = pool; return k; })], [auth]);
}
// A valid signature over the cert must not be replayable with another cert: sign one, propose another.
{
  const st = await readPool(conn, pool);
  const cert = randomBytes(32);
  const sig = W.sign(master, 0, W.proposalMessage({ programId, pool: poolBytes, gen: st.generation + 1, genome: GENOME, cert, nextKey: key(1) }));
  await stage(sig);
  await rejects(send(conn, [proposeIx({ authority: auth.publicKey, pool, genome: GENOME, cert: randomBytes(32), next: key(1) })], [auth]), PQSIG, 'propose a different certificate than the one signed');
}

const cus = [], pts = [];
for (let k = 0; k < ROUNDS; k++) {
  const sig = await propose(k);
  cus.push(await cuOf(sig));
  pts.push([lastHashes, cus.at(-1)]);
  const a = await conn.getAccountInfo(pqAddress(pool), 'confirmed');
  const ok = Buffer.from(a.data.subarray(16, 48)).equals(Buffer.from(key(k + 1))) && a.data.readUInt32LE(12) === k + 1 && a.data.subarray(56).every((b) => b === 0);
  if (k < 2 || !ok) check(ok, `proposal with key ${k}: the chain moves to key ${k + 1}, uses = ${k + 1}, the buffer is cleared`);
  if (k === 0) await rejects(propose(0), PQSIG, 'reuse key 0 after it was spent');
}
await send(conn, [cancelIx({ authority: auth.publicKey, pool })], [auth]);
const st = await readPool(conn, pool);
check(st.generation === g0, 'no generation changed: every proposal only scheduled a genome');

cus.sort((a, b) => a - b);
// compute units grow linearly with the hashes the check makes: fit it, then read off the worst
// signature (every message digit 0: 64×15 chain steps, plus the checksum's 30, plus 2 = 992 hashes)
const n = pts.length, mx = pts.reduce((s, p) => s + p[0], 0) / n, my = pts.reduce((s, p) => s + p[1], 0) / n;
const slope = pts.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) / pts.reduce((s, p) => s + (p[0] - mx) ** 2, 0);
const fit = (h) => Math.round(my + slope * (h - mx));
console.log(`\nfit: ${slope.toFixed(1)} CU per hash; ${fit(2)} at the fewest hashes, ${fit(992)} at the most (992)`);
const avg = Math.round(cus.reduce((s, x) => s + x, 0) / cus.length);
console.log(`\nPropose compute units over ${cus.length} proposals (whole transaction): min ${cus[0]}, average ${avg}, max ${cus.at(-1)}`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
