// Post-quantum signed generations: what the loop signs and how anyone checks it. Shared by the loop
// (loop/lib/pq-sign.mjs signs), the backfill tool and the verify page (which checks in the browser).
//
// Every record the loop publishes (a proposal, a live generation, a rejected challenger) gets a short
// statement: the cluster, program, pool, generation, genome and certificate hash it is about. The
// statement's canonical JSON is signed twice, with two NIST post-quantum signature standards:
//   ML-DSA-65 (FIPS 204, lattice-based) and SLH-DSA-SHA2-128s (FIPS 205, hash-based: its security
//   rests only on SHA-256, the conservative second scheme).
// Both use the FIPS context string below, so a signature made for Eidos cannot be replayed elsewhere.
// This signs the loop's records. Wallets, swaps and the program's own authority are Ed25519, like
// everything else on Solana; this does not change that.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { sha256 } from '@noble/hashes/sha2.js';

export const PQ_VERSION = 1;
export const PQ_CONTEXT = 'eidos-pq-v1';
export const SCHEMES = {
  mlDsa65: { name: 'ML-DSA-65', standard: 'FIPS 204', impl: ml_dsa65 },
  slhDsa: { name: 'SLH-DSA-SHA2-128s', standard: 'FIPS 205', impl: slh_dsa_sha2_128s },
};
const enc = new TextEncoder();
const CTX = enc.encode(PQ_CONTEXT);

export const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export const fromHex = (h) => Uint8Array.from(String(h).match(/../g) || [], (x) => parseInt(x, 16));
export const toB64 = (b) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
export const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const sha256Hex = (bytes) => toHex(sha256(bytes));

/** JSON with sorted keys and no spaces: the exact bytes that are signed. */
export function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
}
export const messageOf = (statement) => enc.encode(canonical(statement));

/** A key's fingerprint: SHA-256 of the public key bytes. */
export const fingerprint = (pubHex) => sha256Hex(fromHex(pubHex));

const base = (kind, chain, gen) => ({ v: PQ_VERSION, kind, cluster: chain.cluster, program: chain.programId, pool: chain.pool, gen: Number(gen) });
const certOf = (c) => (c ? { name: c.name, sha256: c.hash } : null);

/** A live generation: its genome, its certificate and the transactions that put it on chain. */
export function generationStatement(rec, signedAt) {
  const ch = rec.chain || {};
  return {
    ...base('generation', ch, rec.gen), parentGen: rec.parentGen == null ? null : Number(rec.parentGen), genome: rec.genome, cert: certOf(rec.cert),
    proposeTx: ch.proposeTx ?? null, activateTx: ch.activateTx ?? null, activeSlot: ch.activeSlot ?? null, activatedAt: rec.activatedAt ?? null, signedAt,
  };
}
/** A proposal, signed before the propose transaction is sent. */
export function proposalStatement(chain, inf, signedAt) {
  const r = inf.record || {};
  return { ...base('proposal', chain, inf.gen), parentGen: r.parentGen == null ? null : Number(r.parentGen), genome: inf.genomeHex, cert: certOf(r.cert), time: r.time ?? null, signedAt };
}
/** A challenger the held-out gate rejected: nothing changed on chain, and this says so. */
export function rejectionStatement(chain, a, signedAt) {
  const s = (x) => (typeof x === 'number' ? x : x?.score ?? null);
  return {
    ...base('rejection', chain, a.gen), defender: a.defender ?? null, genome: a.genome ?? null, reason: a.reason ?? null,
    heldOut: { challenger: s(a.heldOut?.challenger), defender: s(a.heldOut?.defender) }, at: a.at ?? null, signedAt,
  };
}

/** Both signatures over one statement. Keys: { mlDsa65: secretKey, slhDsa: secretKey }. */
export function signStatement(secret, statement) {
  const msg = messageOf(statement);
  return {
    statement,
    sha256: sha256Hex(msg),
    sig: {
      mlDsa65: toB64(ml_dsa65.sign(msg, secret.mlDsa65, { context: CTX })),
      slhDsa: toB64(slh_dsa_sha2_128s.sign(msg, secret.slhDsa, { context: CTX })),
    },
  };
}

/** Check both signatures against the public keys ({ mlDsa65: {publicKey}, slhDsa: {publicKey} }, hex). */
export function verifySigned(keys, signed) {
  const msg = messageOf(signed.statement);
  const one = (id) => {
    try { return SCHEMES[id].impl.verify(fromB64(signed.sig[id]), msg, fromHex(keys[id].publicKey), { context: CTX }); } catch { return false; }
  };
  return { mlDsa65: one('mlDsa65'), slhDsa: one('slhDsa'), digest: sha256Hex(msg) === signed.sha256 };
}

/** Does a signed statement say what the published record says? (The signature alone only shows the key signed something.) */
export function matchesRecord(statement, rec) {
  if (!rec) return false;
  const same = (a, b) => String(a ?? '') === String(b ?? '');
  if (statement.kind === 'rejection') return same(statement.gen, rec.gen) && same(statement.genome, rec.genome) && same(statement.at, rec.at);
  return same(statement.gen, rec.gen) && same(statement.genome, rec.genome) && same(statement.cert?.sha256, rec.cert?.hash);
}

export const fileOf = (kind, gen, i) => `${kind}-${String(gen).padStart(4, '0')}${kind === 'rejection' ? `-${String(i ?? 1).padStart(2, '0')}` : ''}.json`;
