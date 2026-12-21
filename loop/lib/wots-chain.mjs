// The loop's chain of one-time WOTS+ keys for quantum-safe governance (loop/lib/wots.mjs is the scheme).
// One master secret, kept outside the repository like the upgrade key, derives every key:
//   ~/.calm-cold/wots.<cluster>.json   (or CALM_WOTS_KEY), never printed, never committed.
// The pool's key account holds the hash of the key in use and how many have been used (k). Key k
// signs one proposal, which names key k+1. A one-time key must never sign two different messages,
// so every message is written to ~/.calm-cold/wots.<cluster>.used.json before it is signed; a
// retry signs the same message again, and a key that signed a message that never landed is spent
// by landing that message and cancelling it, before the next key signs anything new.
// A pool without a key account (a program from before one-time keys) proposes as it always did.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes, createHash } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { cluster } from './net.mjs';
import * as W from './wots.mjs';
import { pqAddress, pqInitIx, pqWriteIxs, proposeIx, cancelIx } from '../../client/eidos.mjs';

export const masterPath = (c = cluster()) => process.env.CALM_WOTS_KEY || join(homedir(), '.calm-cold', `wots.${c}.json`);
const usedPath = (c = cluster()) => `${masterPath(c).replace(/\.json$/, '')}.used.json`;
const hex = (b) => Buffer.from(b).toString('hex');
const write = (f, v) => { writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 1), { mode: 0o600 }); renameSync(`${f}.tmp`, f); };

export function loadMaster(c = cluster()) {
  const p = masterPath(c);
  return existsSync(p) ? Buffer.from(JSON.parse(readFileSync(p, 'utf8')).master, 'hex') : null;
}
/** Make the master secret (refuses to replace one). Returns the first key's hash, which PqInit commits. */
export function keygen(c = cluster()) {
  const p = masterPath(c);
  if (existsSync(p)) throw new Error(`a one-time key chain already exists for ${c}; not replacing it`);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, JSON.stringify({ v: 1, cluster: c, master: hex(randomBytes(32)) }), { mode: 0o600 });
  return hex(W.keyAt(loadMaster(c), 0).key);
}

/** The pool's key account: null when there is none; else the key hash in use and how many were used. */
export async function readPq(conn, pool, programId) {
  const a = await conn.getAccountInfo(pqAddress(pool, programId), 'confirmed');
  if (!a || !a.owner.equals(programId) || a.data.length < 48 || a.data.subarray(0, 8).toString() !== 'CALMPQ01') return null;
  return { uses: a.data.readUInt32LE(12), key: hex(a.data.subarray(16, 48)) };
}

/**
 * Another Eidos pool's key chain (loop/lib/multipool.mjs). Its master is derived from the loop's, so one
 * secret still backs every pool, but no one-time key is ever shared between pools; and it keeps its own
 * record of signed messages. The $EIDOS pool keeps the loop's master itself.
 */
export function poolChain(pool, c = cluster()) {
  const m = loadMaster(c);
  if (!m) return null;
  const pk = new PublicKey(pool);
  return {
    master: createHash('sha256').update('CALM-WOTS-POOL').update(m).update(pk.toBytes()).digest(),
    used: `${masterPath(c).replace(/\.json$/, '')}.used.${pk.toBase58()}.json`,
  };
}

export const initIx = ({ authority, pool, programId, master }) => pqInitIx({ authority, pool, key: W.keyAt(master, 0).key, programId });

/**
 * Propose `genome` with certificate hash `cert` as generation `gen` (the pool's generation + 1).
 * `send(ixs)` lands one transaction signed by the authority. Returns the propose transaction.
 */
export async function propose(conn, { pool, programId, authority, genome, cert, gen, send, log = () => {}, chain = null }) {
  pool = new PublicKey(pool); programId = new PublicKey(programId);
  const pq = await readPq(conn, pool, programId);
  if (!pq) return send([proposeIx({ authority, pool, genome, cert, programId })]);
  const c = cluster();
  const master = chain ? chain.master : loadMaster(c);
  const usedFile = chain ? chain.used : usedPath(c);
  if (!master) throw new Error(`the pool needs a one-time key signature, and there is no key chain at ${masterPath(c)}`);
  const msgOf = (k, g, gm, ct) => W.proposalMessage({ programId: programId.toBytes(), pool: pool.toBytes(), gen: g, genome: gm, cert: ct, nextKey: W.keyAt(master, k + 1).key });
  const land = async (k, g, gm, ct) => {
    const m = msgOf(k, g, gm, ct);
    const used = existsSync(usedFile) ? JSON.parse(readFileSync(usedFile, 'utf8')) : {};
    const prior = used[k];
    if (prior && prior.msg !== hex(m)) throw Object.assign(new Error(`one-time key ${k} already signed another message`), { prior });
    if (!prior) { used[k] = { msg: hex(m), gen: g, genome: hex(gm), cert: hex(ct), at: new Date().toISOString() }; write(usedFile, used); }
    const sig = W.sign(master, k, m);
    for (const ix of pqWriteIxs({ authority, pool, sig, programId })) await send([ix]);
    return send([proposeIx({ authority, pool, genome: gm, cert: ct, next: W.keyAt(master, k + 1).key, programId })]);
  };
  for (;;) {
    const { uses: k, key } = await readPq(conn, pool, programId);
    if (hex(W.keyAt(master, k).key) !== key) throw new Error(`the pool's one-time key ${k} is not the one this key chain derives`);
    try {
      const tx = await land(k, gen, genome, cert);
      log(`one-time key ${k} signed generation ${gen}; key ${k + 1} committed`);
      return tx;
    } catch (e) {
      if (!e.prior) throw e;
      // Key k signed a message that never landed. Spend it on that message, then cancel it.
      const p = e.prior;
      if (p.gen !== gen) throw new Error(`one-time key ${k} signed generation ${p.gen}, which can no longer land; the owner must decide (see docs/pq-governance.md)`);
      log(`one-time key ${k} signed an earlier proposal that never landed: landing it and cancelling it to spend the key`);
      await land(k, p.gen, Buffer.from(p.genome, 'hex'), Buffer.from(p.cert, 'hex'));
      await send([cancelIx({ authority, pool, programId })]);
    }
  }
}

