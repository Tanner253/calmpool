// Solana helpers for the loop: keys, connection, sending, reading the pool.
import { loopKeyPath } from './keys.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Connection, Keypair, PublicKey, Transaction, ComputeBudgetProgram } from '@solana/web3.js';
import { decodePool } from '../../client/state.mjs';
import { KEYS, DATA } from './paths.mjs';
import { cluster, mainnetRpcs } from './net.mjs';

export { cluster };

// Endpoints in order of preference; on a 429, a 5xx or a network error the next one is used.
// Devnet: EIDOS_RPC (comma-separated) replaces the two public, keyless defaults.
// Mainnet: the paid endpoint from EIDOS_RPC_MAINNET or keys/rpc.mainnet.txt, then the public one.
export const RPCS = {
  local: ['http://127.0.0.1:8899'],
  devnet: (process.env.EIDOS_RPC || 'https://api.devnet.solana.com,https://solana-devnet.api.onfinality.io/public').split(',').map((u) => u.trim()).filter(Boolean),
  get mainnet() { return mainnetRpcs(); },
};

/** fetch that walks the endpoint list: a failed or rate-limited call goes to the next endpoint. */
function failoverFetch(urls) {
  let at = 0;
  return async (_url, init) => {
    let last, hint = 0;
    for (let i = 0; i < urls.length * 2; i++) {
      const u = urls[(at + i) % urls.length];
      try {
        const r = await fetch(u, init);
        if (r.status !== 429 && r.status < 500) { at = (at + i) % urls.length; return r; }
        // a 429's Retry-After (seconds), capped at 30 s, is the least wait before this list is tried again
        if (r.status === 429) hint = Math.max(hint, Math.min(30_000, (Number(r.headers.get('retry-after')) || 0) * 1000));
        last = new Error(`${r.status} from ${new URL(u).host}`); // host only: a paid URL carries its key
      } catch (e) {
        last = e;
      }
      // every endpoint failed this round: wait (1 s, 2 s, … or the server's Retry-After) before the next
      if (i + 1 >= urls.length) { await sleep(Math.max(hint, 1000 * (i + 2 - urls.length))); hint = 0; }
    }
    throw last;
  };
}

export function connection(c = cluster()) {
  const urls = RPCS[c];
  if (!urls?.length) throw new Error(`no RPC endpoint for ${c}`);
  return new Connection(urls[0], { commitment: 'confirmed', fetch: failoverFetch(urls), disableRetryOnRateLimit: true });
}

/** A keypair from keys/<name>.json (devnet: throwaway keys; mainnet: only the loop's own key). Never printed. */
export function keypair(name) {
  // on mainnet the loop signs with its own key, made by the launch console (loop/lib/keys.mjs)
  const p = name === 'authority' && cluster() === 'mainnet' ? loopKeyPath('mainnet') : join(KEYS, `${name}.json`);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, 'utf8'))));
}

/** The program's upgrade authority, needed only to open a pool. Kept apart from the loop's keys:
 * EIDOS_UPGRADE_KEY names its file; the local validator uses keys/upgrade-local.json. */
export function upgradeKey(c = cluster()) {
  const p = process.env.EIDOS_UPGRADE_KEY || (c === 'local' ? join(KEYS, 'upgrade-local.json') : null);
  if (!p || !existsSync(p)) throw new Error('opening a pool needs the upgrade authority: set EIDOS_UPGRADE_KEY');
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, 'utf8'))));
}

/** Pays for the faucet and mirror floats and their token accounts: keys/treasury.json, kept apart
 * from the genome authority so the loop's signing key holds only enough SOL for its own fees. */
export function treasury() {
  return existsSync(join(KEYS, 'treasury.json')) ? keypair('treasury') : keypair('authority');
}

export function deploymentPath(c = cluster()) {
  return join(DATA, `deployment.${c}.json`);
}

export function deployment(c = cluster()) {
  const p = deploymentPath(c);
  if (!existsSync(p)) return null;
  const d = JSON.parse(readFileSync(p, 'utf8'));
  for (const k of ['mintA', 'mintB', 'pool', 'programId']) d[k + 'Key'] = new PublicKey(d[k]);
  return d;
}

/**
 * Send instructions and wait for confirmation, safely retryable: each attempt is signed with a fresh
 * blockhash and is retried only once that blockhash has expired with the signature still unseen, so
 * an attempt can never land twice. Program errors are thrown at once (preflight or on chain).
 */
export async function send(conn, ixs, signers, { cu = 400_000 } = {}) {
  let last;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
      const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight });
      tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: cu }));
      for (const ix of ixs) tx.add(ix);
      tx.sign(...signers);
      const raw = tx.serialize();
      const sig = await conn.sendRawTransaction(raw, { skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 0 });
      for (;;) {
        const { value: [st] } = await conn.getSignatureStatuses([sig]);
        if (st?.err) { const e = new Error(`transaction ${sig} failed: ${JSON.stringify(st.err)}`); e.onChain = true; throw e; }
        if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return sig;
        if ((await conn.getBlockHeight('confirmed')) > lastValidBlockHeight) {
          const { value: [again] } = await conn.getSignatureStatuses([sig], { searchTransactionHistory: true });
          if (again?.err) { const e = new Error(`transaction ${sig} failed: ${JSON.stringify(again.err)}`); e.onChain = true; throw e; }
          if (again) return sig;
          break; // expired unseen: safe to try again with a new blockhash
        }
        await sleep(800);
        await conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
      }
      last = new Error('transaction expired before it landed');
    } catch (e) {
      const msg = String(e?.message || e);
      if (e?.onChain || /custom program error|InstructionError|insufficient|Simulation failed/i.test(msg)) throw e;
      last = e;
      await sleep(1500 * (attempt + 1));
    }
  }
  throw last;
}

export async function readPool(conn, pool) {
  const info = await conn.getAccountInfo(pool, 'confirmed');
  if (!info) return null;
  return decodePool(info.data);
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
