// calm's devnet faucet (built to web/api/faucet.js, a Vercel function). Devnet only.
//
// It does two things for a wallet that asks: mints 2,000,000 test CALM (0.2% of supply, enough to
// try a panic sell) and sends 0.02 devnet SOL (enough to try a buy and pay fees). The test coin comes
// from the deployment baked in at build time, never from the request. The faucet key (a throwaway
// devnet keypair, mint authority of the test coin) comes from FAUCET_KEY and is never returned or logged.
//
// Limits: JSON POSTs from our own origins, one claim per wallet per 24 hours and a global daily cap
// (both read from chain), and a best-effort per-IP limit.
import { Connection, Keypair, PublicKey, Transaction, SystemProgram, TransactionInstruction, ComputeBudgetProgram } from '@solana/web3.js';

/* global __CALM_DEPLOYMENT__, __CALM_FAUCET_RPC__ */
const DEP = __CALM_DEPLOYMENT__;
const TOKEN = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const ATA = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const ORIGINS = new Set((process.env.CALM_ORIGINS || '').split(',').filter(Boolean));
const OWN = /^https:\/\/calm(-[a-z0-9-]+)?\.vercel\.app$/;
const DAILY_CAP = 40;
const DRIP = 20_000_000; // 0.02 devnet SOL
const COINS = 2_000_000n * 10n ** BigInt(DEP.decimalsA ?? 6);
const hits = new Map();

const ata = (owner, mint) => PublicKey.findProgramAddressSync([owner.toBytes(), TOKEN.toBytes(), mint.toBytes()], ATA)[0];
const createAta = (payer, owner, mint) => new TransactionInstruction({
  programId: ATA,
  keys: [
    { pubkey: payer, isSigner: true, isWritable: true },
    { pubkey: ata(owner, mint), isSigner: false, isWritable: true },
    { pubkey: owner, isSigner: false, isWritable: false },
    { pubkey: mint, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    { pubkey: TOKEN, isSigner: false, isWritable: false },
  ],
  data: Buffer.from([1]),
});
const mintTo = (mint, dest, authority, amount) => {
  const data = Buffer.alloc(9);
  data[0] = 7;
  data.writeBigUInt64LE(amount, 1);
  return new TransactionInstruction({ programId: TOKEN, keys: [{ pubkey: mint, isSigner: false, isWritable: true }, { pubkey: dest, isSigner: false, isWritable: true }, { pubkey: authority, isSigner: true, isWritable: false }], data });
};

function faucetKey() {
  try {
    const k = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(process.env.FAUCET_KEY || '')));
    return k.publicKey.toBase58() === DEP.faucet ? k : null;
  } catch { return null; }
}

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  const fail = (code, error) => res.status(code).json({ error });
  if (req.method !== 'POST') return fail(405, 'post only.');
  if (!/^application\/json(\s*;|$)/i.test(String(req.headers['content-type'] || ''))) return fail(415, 'send json.');
  const origin = req.headers.origin;
  if (!origin || !(ORIGINS.has(origin) || OWN.test(origin))) return fail(403, 'use the faucet from the calm site.');
  try {
    if (DEP.cluster !== 'devnet' || process.env.CALM_CLUSTER === 'mainnet') return fail(503, 'the faucet serves devnet only.');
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
    try { user = new PublicKey(String(body?.address || '')); } catch { return fail(400, 'not a solana address.'); }

    const conn = new Connection((process.env.CALM_RPC_URL || '').trim() || __CALM_FAUCET_RPC__, 'confirmed');
    if ((await conn.getGenesisHash()) !== DEVNET_GENESIS) return fail(503, 'the faucet serves devnet only.');
    const mint = new PublicKey(DEP.mintA);
    const [solFaucet, sigs, userSigs] = await Promise.all([
      conn.getBalance(faucet.publicKey, 'confirmed'),
      conn.getSignaturesForAddress(faucet.publicKey, { limit: DAILY_CAP + 20 }, 'confirmed'),
      conn.getSignaturesForAddress(user, { limit: 100 }, 'confirmed'),
    ]);
    const day = sigs.filter((s) => (s.blockTime ?? 0) * 1000 > now - 24 * 3600_000);
    if (day.length >= DAILY_CAP) return fail(429, 'the faucet is done for today. try tomorrow.');
    const mine = new Set(day.map((s) => s.signature));
    if (userSigs.some((s) => mine.has(s.signature))) return fail(429, 'this wallet already used the faucet today.');
    if (solFaucet < DRIP + 10_000_000) return fail(503, 'the faucet is out of devnet sol for now.');

    const tx = new Transaction();
    tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 60_000 }));
    tx.add(createAta(faucet.publicKey, user, mint), mintTo(mint, ata(user, mint), faucet.publicKey, COINS));
    tx.add(SystemProgram.transfer({ fromPubkey: faucet.publicKey, toPubkey: user, lamports: DRIP }));
    tx.feePayer = faucet.publicKey;
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
    tx.recentBlockhash = blockhash;
    tx.sign(faucet);
    const signature = await conn.sendRawTransaction(tx.serialize());
    await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed');
    return res.status(200).json({ signature, note: '2,000,000 test calm and 0.02 devnet sol' });
  } catch {
    return fail(502, 'the faucet could not reach devnet. try again in a minute.');
  }
}
