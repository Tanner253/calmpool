// The staking preview's devnet faucet: POST /api/stake/faucet { address } (built to web/api/stake/faucet.js).
// Devnet only. A wallet gets 10,000 test calm (calm-stake's devnet test mint, a Token-2022 coin worth
// nothing) and 0.003 devnet SOL (fees and a position's rent). The mint and the faucet's address come from
// web/data/stake.json at build time, never from the request. The faucet key (a throwaway devnet keypair:
// mint authority of the test mint plus a small SOL float, nothing else) comes from STAKE_FAUCET_KEY and
// is never returned or logged. RPC: CALM_DEVNET_RPC_URL, else the public devnet endpoint (genesis-checked).
// A refusal is { ok: false, code, error }: `error` is a sentence for the person, `code` is stable (used, cap,
// empty, busy, rpc, ...). Limits: JSON POSTs from the site's own origins, one claim per wallet per 24 hours and a daily cap (both
// read from chain), and a best-effort per-IP limit.
import { Connection, Keypair, PublicKey, Transaction, SystemProgram, TransactionInstruction, ComputeBudgetProgram } from '@solana/web3.js';
import { ataOf, ATA_PROGRAM_ID } from '../client/stake.mjs';

/* global __CALM_STAKE__ */
const DEP = (typeof __CALM_STAKE__ !== 'undefined' ? __CALM_STAKE__ : {}).devnet || null;
const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const PUBLIC_DEVNET = 'https://api.devnet.solana.com';
const twin = (o) => { try { const u = new URL(o); u.hostname = u.hostname.startsWith('www.') ? u.hostname.slice(4) : `www.${u.hostname}`; return u.origin; } catch { return null; } };
const SITE = (process.env.CALM_SITE_ORIGIN || '').trim().replace(/\/+$/, '');
const ORIGINS = new Set([SITE, SITE && twin(SITE), ...(process.env.CALM_ORIGINS || '').split(',').map((s) => s.trim())].filter(Boolean));
const OWN = /^https:\/\/calm(-[a-z0-9-]+)?\.vercel\.app$/;
export const DAILY_CAP = 90;
// 0.003 devnet SOL. Measured on devnet: a lock takes 628,300 of refundable rent and every transaction 5,000 in
// fees, and a wallet must keep 329,600, so a lock, a claim and an unstake need 972,900. This covers four open locks.
export const DRIP_LAMPORTS = 3_000_000;
export const DRIP_TOKENS = 10_000n * 1_000_000n; // 10,000 test calm (6 decimals)
// below this it stops: a drip, the token account's rent, the fee and the faucet's own rent
export const MIN_LAMPORTS = DRIP_LAMPORTS + 5_000_000;
const CONFIRM_MS = 6_000;
const EMPTY = [503, 'empty', 'the faucet is out of devnet sol for now.'];
const hits = new Map();

/** Why this wallet gets no drip now, as [status, code, message], or null. Signatures are newest first. */
export function refusal({ lamports, faucetSigs, userSigs, now }) {
  const day = faucetSigs.filter((s) => (s.blockTime ?? now / 1000) * 1000 > now - 24 * 3600_000);
  const mine = new Set(day.map((s) => s.signature));
  if (userSigs.some((s) => mine.has(s.signature) && !s.err)) return [429, 'used', 'this wallet already used the faucet today.'];
  if (lamports < MIN_LAMPORTS) return EMPTY;
  if (day.length >= DAILY_CAP) return [429, 'cap', 'the faucet is done for today. try tomorrow.'];
  return null;
}

export function dripIxs({ faucet, user, mint, tokenProgram }) {
  const dest = ataOf(user, mint, tokenProgram);
  const amount = Buffer.alloc(9); amount[0] = 7; amount.writeBigUInt64LE(DRIP_TOKENS, 1); // MintTo
  return [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 60_000 }),
    new TransactionInstruction({
      programId: ATA_PROGRAM_ID,
      keys: [
        { pubkey: faucet, isSigner: true, isWritable: true }, { pubkey: dest, isSigner: false, isWritable: true },
        { pubkey: user, isSigner: false, isWritable: false }, { pubkey: mint, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false }, { pubkey: tokenProgram, isSigner: false, isWritable: false },
      ],
      data: Buffer.from([1]), // CreateIdempotent
    }),
    new TransactionInstruction({ programId: tokenProgram, keys: [{ pubkey: mint, isSigner: false, isWritable: true }, { pubkey: dest, isSigner: false, isWritable: true }, { pubkey: faucet, isSigner: true, isWritable: false }], data: amount }),
    SystemProgram.transfer({ fromPubkey: faucet, toPubkey: user, lamports: DRIP_LAMPORTS }),
  ];
}

function faucetKey() {
  try {
    const k = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(process.env.STAKE_FAUCET_KEY || '')));
    return DEP?.faucet && k.publicKey.toBase58() === DEP.faucet ? k : null;
  } catch { return null; }
}

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  const fail = (status, code, error) => res.status(status).json({ ok: false, code, error });
  if (req.method !== 'POST') { res.setHeader('allow', 'POST'); return fail(405, 'method', 'post only.'); }
  if (!/^application\/json(\s*;|$)/i.test(String(req.headers['content-type'] || ''))) return fail(415, 'json', 'send json.');
  const origin = req.headers.origin;
  if (!origin || !(ORIGINS.has(origin) || OWN.test(origin))) return fail(403, 'origin', 'use the faucet from the calm site.');
  if (!DEP?.mint || !DEP.testMint) return fail(503, 'empty', 'the staking preview has no devnet test coin yet.');
  const faucet = faucetKey();
  if (!faucet) return fail(503, 'empty', 'the faucet is not set up.');
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const now = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.at(-1) > 10 * 60_000) hits.delete(k);
  const recent = (hits.get(ip) || []).filter((t) => now - t < 10 * 60_000);
  if (recent.length >= 3) return fail(429, 'busy', 'slow down: three tries per ten minutes.');
  hits.set(ip, [...recent, now]);
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch { return fail(400, 'json', 'send json.'); } }
  let user;
  try { user = new PublicKey(String(body?.address || '')); if (user.toBase58() !== String(body.address)) throw 0; } catch { return fail(400, 'address', 'not a solana address.'); }
  try {
    const conn = new Connection((process.env.CALM_DEVNET_RPC_URL || '').trim() || PUBLIC_DEVNET, 'confirmed');
    if ((await conn.getGenesisHash()) !== DEVNET_GENESIS) return fail(503, 'rpc', 'the faucet serves devnet only.');
    const [solFaucet, sigs, userSigs] = await Promise.all([
      conn.getBalance(faucet.publicKey, 'confirmed'),
      conn.getSignaturesForAddress(faucet.publicKey, { limit: DAILY_CAP + 20 }, 'confirmed'),
      conn.getSignaturesForAddress(user, { limit: 100 }, 'confirmed'),
    ]);
    const no = refusal({ lamports: solFaucet, faucetSigs: sigs, userSigs, now });
    if (no) return fail(...no);
    const tx = new Transaction().add(...dripIxs({ faucet: faucet.publicKey, user, mint: new PublicKey(DEP.mint), tokenProgram: new PublicKey(DEP.tokenProgram) }));
    tx.feePayer = faucet.publicKey;
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
    tx.recentBlockhash = blockhash;
    tx.sign(faucet);
    let signature;
    try { signature = await conn.sendRawTransaction(tx.serialize()); } catch (e) {
      // two people can race for the last drip: say it is empty, not that devnet is down
      if ((await conn.getBalance(faucet.publicKey, 'confirmed')) < MIN_LAMPORTS) return fail(...EMPTY);
      throw e;
    }
    // Sent. If devnet is slow to confirm, the drip may still land, so this is not a failure: answer without waiting on.
    const done = await Promise.race([
      conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed').catch(() => null),
      new Promise((r) => { setTimeout(r, CONFIRM_MS, null); }),
    ]);
    if (done?.value?.err) return fail(502, 'rpc', 'the faucet transfer failed on devnet. try again in a minute.');
    return res.status(200).json({ ok: true, signature, confirmed: Boolean(done), tokens: '10000', sol: '0.003', note: '10,000 test calm (devnet, worth nothing) and 0.003 devnet sol' });
  } catch {
    return fail(502, 'rpc', 'the faucet could not reach devnet. try again in a minute.');
  }
}
