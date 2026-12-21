// The staking preview's devnet faucet: POST /api/stake/faucet { address } (built to web/api/stake/faucet.js).
// Devnet only. A wallet gets 10,000 test calm (calm-stake's devnet test mint, a Token-2022 coin worth
// nothing) and 0.01 devnet SOL (fees and a position's rent). The mint and the faucet's address come from
// web/data/stake.json at build time, never from the request. The faucet key (a throwaway devnet keypair:
// mint authority of the test mint plus a small SOL float, nothing else) comes from STAKE_FAUCET_KEY and
// is never returned or logged. RPC: CALM_DEVNET_RPC_URL, else the public devnet endpoint (genesis-checked).
// Limits: JSON POSTs from the site's own origins, one claim per wallet per 24 hours and a daily cap (both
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
export const DAILY_CAP = 30;
export const DRIP_LAMPORTS = 10_000_000; // 0.01 devnet SOL
export const DRIP_TOKENS = 10_000n * 1_000_000n; // 10,000 test calm (6 decimals)
const hits = new Map();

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
  const fail = (code, error) => res.status(code).json({ ok: false, error });
  if (req.method !== 'POST') { res.setHeader('allow', 'POST'); return fail(405, 'post only.'); }
  if (!/^application\/json(\s*;|$)/i.test(String(req.headers['content-type'] || ''))) return fail(415, 'send json.');
  const origin = req.headers.origin;
  if (!origin || !(ORIGINS.has(origin) || OWN.test(origin))) return fail(403, 'use the faucet from the calm site.');
  if (!DEP?.mint || !DEP.testMint) return fail(503, 'the staking preview has no devnet test coin yet.');
  const faucet = faucetKey();
  if (!faucet) return fail(503, 'the faucet is not set up.');
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const now = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.at(-1) > 10 * 60_000) hits.delete(k);
  const recent = (hits.get(ip) || []).filter((t) => now - t < 10 * 60_000);
  if (recent.length >= 3) return fail(429, 'slow down: three tries per ten minutes.');
  hits.set(ip, [...recent, now]);
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch { return fail(400, 'send json.'); } }
  let user;
  try { user = new PublicKey(String(body?.address || '')); if (user.toBase58() !== String(body.address)) throw 0; } catch { return fail(400, 'not a solana address.'); }
  try {
    const conn = new Connection((process.env.CALM_DEVNET_RPC_URL || '').trim() || PUBLIC_DEVNET, 'confirmed');
    if ((await conn.getGenesisHash()) !== DEVNET_GENESIS) return fail(503, 'the faucet serves devnet only.');
    const [solFaucet, sigs, userSigs] = await Promise.all([
      conn.getBalance(faucet.publicKey, 'confirmed'),
      conn.getSignaturesForAddress(faucet.publicKey, { limit: DAILY_CAP + 20 }, 'confirmed'),
      conn.getSignaturesForAddress(user, { limit: 100 }, 'confirmed'),
    ]);
    const day = sigs.filter((s) => (s.blockTime ?? 0) * 1000 > now - 24 * 3600_000);
    if (day.length >= DAILY_CAP) return fail(429, 'the faucet is done for today. try tomorrow.');
    const mine = new Set(day.map((s) => s.signature));
    if (userSigs.some((s) => mine.has(s.signature))) return fail(429, 'this wallet already used the faucet today.');
    if (solFaucet < DRIP_LAMPORTS + 5_000_000) return fail(503, 'the faucet is out of devnet sol for now.');
    const tx = new Transaction().add(...dripIxs({ faucet: faucet.publicKey, user, mint: new PublicKey(DEP.mint), tokenProgram: new PublicKey(DEP.tokenProgram) }));
    tx.feePayer = faucet.publicKey;
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
    tx.recentBlockhash = blockhash;
    tx.sign(faucet);
    const signature = await conn.sendRawTransaction(tx.serialize());
    await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed');
    return res.status(200).json({ ok: true, signature, tokens: '10000', sol: '0.01', note: '10,000 test calm (devnet, worth nothing) and 0.01 devnet sol' });
  } catch {
    return fail(502, 'the faucet could not reach devnet. try again in a minute.');
  }
}
