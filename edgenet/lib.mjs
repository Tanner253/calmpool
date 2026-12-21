// calm on Edgenet, Solana's public post-quantum test cluster: NOT MAINNET. Shared helpers.
//
// Keys, all fresh and only for Edgenet, kept outside the repository and never printed:
//   ~/.calm-cold/mldsa.edgenet.json        32-byte ML-DSA-44 seed (SIMD-0759 derivation below)
//   ~/.calm-cold/wots.edgenet.json         the WOTS+ master for this pool's one-time keys
//   ~/.calm-cold/wots.edgenet.used.json    every message a one-time key signed, written before signing
//   ~/.calm-cold/edgenet/{deployer,program}.json   throwaway Ed25519 keys for the CLI deploy only
// Nothing here touches keys/, the mainnet upgrade key or the mainnet WOTS chain.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';
import {
  address, createSolanaRpc, createTypedSigner, ML_DSA_44_SIGNATURE_SCHEME, pipe, createTransactionMessage,
  setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, setTransactionMessageConfig,
  appendTransactionMessageInstructions, signTransactionMessageWithSigners, getBase64EncodedWireTransaction,
  getSignatureFromTransaction, AccountRole,
} from '@solana/kit';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, '..');
export const RPC_URL = 'https://edgenet.solana.com';
export const GENESIS = 'wnK3YuJPu95kQmNkCsSNZVphQBANPDxqXVrwBQndFWk';
export const LABEL = 'Edgenet test cluster, not mainnet';
export const rpc = createSolanaRpc(RPC_URL);
export const COLD = join(homedir(), '.calm-cold');
export const RESULTS = join(HERE, 'results');
mkdirSync(RESULTS, { recursive: true });

const writeSecret = (f, v) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(`${f}.tmp`, JSON.stringify(v), { mode: 0o600 }); renameSync(`${f}.tmp`, f); };

/** The ML-DSA-44 key (made once): xi = sha256("solana-ml-dsa-44-key-derive-v1" || seed), KeyGen_internal(xi). */
export async function mldsa(file = join(COLD, 'mldsa.edgenet.json')) {
  if (!existsSync(file)) writeSecret(file, { v: 1, cluster: 'edgenet', seed: randomBytes(32).toString('hex') });
  const seed = Buffer.from(JSON.parse(readFileSync(file, 'utf8')).seed, 'hex');
  const xi = createHash('sha256').update('solana-ml-dsa-44-key-derive-v1').update(seed).digest();
  const { publicKey, secretKey } = ml_dsa44.keygen(new Uint8Array(xi));
  const signer = await createTypedSigner({ publicKey, scheme: ML_DSA_44_SIGNATURE_SCHEME, sign: (m, context) => ml_dsa44.sign(m, secretKey, { context }) });
  return { signer, publicKey, secretKey };
}
/** A one-off ML-DSA-44 key that is never stored (negative checks). `badContext`: sign without the address context. */
export async function mldsaThrowaway({ badContext = false } = {}) {
  const { publicKey, secretKey } = ml_dsa44.keygen();
  return createTypedSigner({ publicKey, scheme: ML_DSA_44_SIGNATURE_SCHEME, sign: (m, context) => (badContext ? ml_dsa44.sign(m, secretKey) : ml_dsa44.sign(m, secretKey, { context })) });
}

/** The WOTS master for this pool (made once). */
export function wotsMaster(file = join(COLD, 'wots.edgenet.json')) {
  if (!existsSync(file)) writeSecret(file, { v: 1, cluster: 'edgenet', master: randomBytes(32).toString('hex') });
  return Buffer.from(JSON.parse(readFileSync(file, 'utf8')).master, 'hex');
}
export const wotsUsedFile = join(COLD, 'wots.edgenet.used.json');

/** Addresses only (never keys): what earlier steps made, so each step can run on its own. */
const STATE = join(RESULTS, 'state.json');
export const state = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { label: LABEL });
export const saveState = (s) => writeFileSync(STATE, JSON.stringify(s, null, 1) + '\n');

/** A web3.js 1.x TransactionInstruction (calm's client builders) as a Kit instruction; `signer` rides on
 *  the account metas that must sign, so Kit's signers find it. */
export function kitIx(ix, signer) {
  return {
    programAddress: address(ix.programId.toBase58()),
    accounts: ix.keys.map((k) => {
      const a = address(k.pubkey.toBase58());
      const role = k.isSigner ? (k.isWritable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER) : (k.isWritable ? AccountRole.WRITABLE : AccountRole.READONLY);
      return k.isSigner && signer && a === signer.address ? { address: a, role, signer } : { address: a, role };
    }),
    data: new Uint8Array(ix.data),
  };
}

/**
 * One v2 transaction, paid and signed by `signer` alone. Measures wall time from send to `confirmed`.
 * Returns { id, size, cuLimit, ms, err, tx } where tx is getTransaction's base64 answer (also saved).
 */
export async function sendV2({ name, purpose, ixs, signer, cuLimit = 200_000, dataLimit = 4 * 1024 * 1024, expectFail = false }) {
  const { value: bh } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
  const msg = pipe(
    createTransactionMessage({ version: 2 }),
    (m) => setTransactionMessageFeePayerSigner(signer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    (m) => setTransactionMessageConfig({ computeUnitLimit: cuLimit, loadedAccountsDataSizeLimit: dataLimit }, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  const tx = await signTransactionMessageWithSigners(msg);
  const wire = getBase64EncodedWireTransaction(tx);
  const size = Buffer.from(wire, 'base64').length;
  const id = getSignatureFromTransaction(tx);
  // Edgenet's RPC stores no logMessages for landed transactions, so the program's log lines are taken from
  // simulateTransaction of this same signed transaction just before it is sent (labelled as such)
  const sim = await rpc.simulateTransaction(wire, { encoding: 'base64', commitment: 'confirmed', sigVerify: !expectFail }).send().then((x) => x.value).catch((e) => ({ logs: null, err: String(e.message).split('\n')[0] }));
  const simLogs = sim?.logs || null;
  const t0 = performance.now();
  let sendErr = null;
  try { await rpc.sendTransaction(wire, { encoding: 'base64', preflightCommitment: 'confirmed', skipPreflight: expectFail }).send(); }
  catch (e) { sendErr = e; }
  if (sendErr) return { name, purpose, id, size, cuLimit, ms: null, err: errOf(sendErr), landed: false, simLogs };
  let st = null;
  for (;;) {
    st = (await rpc.getSignatureStatuses([id]).send()).value[0];
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) break;
    if (performance.now() - t0 > 90_000) return { name, purpose, id, size, cuLimit, ms: null, err: 'not confirmed in 90 s', landed: false };
    await new Promise((r) => setTimeout(r, 100));
  }
  const ms = Math.round(performance.now() - t0);
  const got = await fetchTx(id);
  if (got) writeFileSync(join(RESULTS, `${name}.json`), JSON.stringify({ label: LABEL, purpose, id, size, cuLimit, confirmMs: ms, getTransaction: got, logsFromSimulationBeforeSend: simLogs }, (k, v) => (typeof v === 'bigint' ? String(v) : v), 1) + '\n');
  return { name, purpose, id, size, cuLimit, ms, err: st.err ? JSON.stringify(st.err, (k, v) => (typeof v === 'bigint' ? String(v) : v)) : null, landed: true, tx: got, simLogs };
}

export async function fetchTx(id) {
  for (let i = 0; i < 20; i++) {
    const t = await rpc.getTransaction(id, { maxSupportedTransactionVersion: 2, encoding: 'base64', commitment: 'confirmed' }).send().catch(() => null);
    if (t) return t;
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

function errOf(e) {
  const c = e?.context || e?.cause?.context || {};
  const logs = c.logs || e?.cause?.context?.logs;
  const inner = JSON.stringify(c.err ?? e?.cause?.context?.err ?? null, (k, v) => (typeof v === 'bigint' ? String(v) : v));
  return `${String(e?.message || e).split('\n')[0]}${inner && inner !== 'null' ? ` ${inner}` : ''}${logs ? ` | ${logs.filter((l) => /failed|Error|error/.test(l)).slice(-2).join(' | ')}` : ''}`;
}

/**
 * The signatures in a v2 transaction, read from its raw bytes as SIMD-0385/0759 lay them out:
 * version byte 130, then the message header's num_required_signatures, and at the end of the
 * transaction one typed signature per signer (scheme byte, then the scheme's fields). Rather than parse
 * the whole message, this decodes with Kit's transaction decoder and reads each signature's scheme byte.
 */
export function schemesOf(rawB64, decode) {
  const bytes = Buffer.from(rawB64, 'base64');
  const t = decode(bytes);
  const out = Object.entries(t.signatures).map(([addr, sig]) => ({ addr, scheme: sig ? sig[0] : null, len: sig ? sig.length : 0 }));
  return { version: bytes[0], signers: out };
}
