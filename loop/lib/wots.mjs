// Quantum-safe genome governance: the one-time hash-based signature the program checks on every
// proposal (program/src/lib.rs, core/src/wots.rs, proofs/Eidos/Wots.lean). This file is the
// reference signer and verifier; the three implementations are compared by tools/wots-difftest.mjs.
//
// WOTS+ (Winternitz one-time signatures, the SPHINCS+ form with tweakable hashes), over SHA-256:
//   n = 32 bytes, w = 16, len1 = 64 message digits, len2 = 3 checksum digits, len = 67 chains.
//   F(seed, i, j, x)  = SHA-256("CALM-WOTS-F" ‖ seed ‖ i ‖ j ‖ x)            one chain step (i, j: one byte)
//   key K             = SHA-256("CALM-WOTS-PK" ‖ seed ‖ end_0 ‖ … ‖ end_66)   what the program stores
//   digest m          = SHA-256("CALM-WOTS-MSG" ‖ seed ‖ message)
//   digits            = the 64 nibbles of m (high first), then the checksum c = Σ(15 − d) as 3 nibbles
//   signature         = seed ‖ s_0 ‖ … ‖ s_66 (2,176 bytes); s_i = chain d_i steps from the secret
//   verify            = run each s_i the remaining 15 − d_i steps; hash the ends with the seed; equals K
// Each key signs once: the message itself commits the next key, so the chain moves forward one key
// per generation. Secrets come from one master seed and the key's index k, so the signer keeps only
// the master seed (outside the repository) and the program's counter says which k is next.
import { createHash } from 'node:crypto';

export const N = 32, W = 16, LEN1 = 64, LEN2 = 3, LEN = 67, SIG_LEN = 32 + LEN * 32;
const te = new TextEncoder();
const TAG = { F: te.encode('CALM-WOTS-F'), PK: te.encode('CALM-WOTS-PK'), MSG: te.encode('CALM-WOTS-MSG'), SK: te.encode('CALM-WOTS-SK'), SEED: te.encode('CALM-WOTS-SEED') };
export const sha256 = (...parts) => { const h = createHash('sha256'); for (const p of parts) h.update(p); return new Uint8Array(h.digest()); };
const u8 = (v) => Uint8Array.of(v);
const u32le = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); return b; };

const F = (seed, i, j, x) => sha256(TAG.F, seed, u8(i), u8(j), x);
function chain(seed, i, x, start, steps) {
  let y = x;
  for (let j = start; j < start + steps; j++) y = F(seed, i, j, y);
  return y;
}
/** The 67 base-16 digits: message nibbles, then the checksum. */
export function digits(seed, message) {
  const m = sha256(TAG.MSG, seed, message);
  const d = [];
  for (const b of m) d.push(b >> 4, b & 15);
  const c = d.reduce((t, x) => t + (W - 1 - x), 0);
  d.push((c >> 8) & 15, (c >> 4) & 15, c & 15);
  return d;
}

/** Key k from a master seed: its public seed, its 67 secrets, and its committed hash K. */
export function keyAt(master, k) {
  const seed = sha256(TAG.SEED, master, u32le(k));
  const sk = Array.from({ length: LEN }, (_, i) => sha256(TAG.SK, master, u32le(k), u8(i)));
  const ends = sk.map((x, i) => chain(seed, i, x, 0, W - 1));
  return { k, seed, sk, key: sha256(TAG.PK, seed, ...ends) };
}

export function sign(master, k, message) {
  const { seed, sk } = keyAt(master, k);
  const d = digits(seed, message);
  const out = new Uint8Array(SIG_LEN);
  out.set(seed, 0);
  d.forEach((di, i) => out.set(chain(seed, i, sk[i], 0, di), 32 + i * 32));
  return out;
}

/** The key K this signature and message lead to (equal to the committed K when the signature is valid). */
export function recoverKey(sig, message) {
  if (sig.length !== SIG_LEN) return null;
  const seed = sig.subarray(0, 32);
  const d = digits(seed, message);
  const ends = d.map((di, i) => chain(seed, i, sig.subarray(32 + i * 32, 64 + i * 32), di, W - 1 - di));
  return sha256(TAG.PK, seed, ...ends);
}
export const verify = (key, sig, message) => { const r = recoverKey(sig, message); return Boolean(r) && r.every((b, i) => b === key[i]); };

/** How many hashes verification costs for this signature (chain steps + digest + key). */
export const verifyHashes = (sig, message) => digits(sig.subarray(0, 32), message).reduce((t, d) => t + (W - 1 - d), 0) + 2;

/** The message a proposal signs: the program builds the same bytes (program/src/lib.rs, pq_message). */
export function proposalMessage({ programId, pool, gen, genome, cert, nextKey }) {
  return Uint8Array.from([...te.encode('calm-pq-gov-v01'), ...programId, ...pool, ...u32le(gen), ...genome, ...cert, ...nextKey]);
}
