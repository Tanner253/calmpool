// One-time pool creation on devnet (or a local validator with EIDOS_CLUSTER=local).
// Creates two test mints (mint authority: the faucet key), certifies generation 0, creates the
// pool, deposits the first liquidity and writes data/deployment.<cluster>.json (public keys only).
import { writeFileSync, mkdirSync } from 'node:fs';
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import { connection, keypair, upgradeKey, send, cluster, deploymentPath, readPool } from './lib/chain.mjs';
import { buildCert } from './lib/cert.mjs';
import { encode } from '../client/math.mjs';
import { PROGRAM_ID, poolAddress, vaultAddress, lpAddress, initPoolIx, addLiquidityIx, createAtaIdempotent, ataAddress } from '../client/eidos.mjs';
import { DATA } from './lib/paths.mjs';

const TIMELOCK = BigInt(process.env.EIDOS_TIMELOCK || 750); // slots, about five minutes on devnet

/** Generation 0: the textbook pool. A flat 0.30% fee, no signals used. */
export const GEN0 = {
  rebate: 0, feeMin: 3000, feeMax: 3000, halfLife: 150,
  vol: [{ x: 0, y: 3000 }, { x: 1, y: 3000 }, { x: 2, y: 3000 }, { x: 3, y: 3000 }],
  drift: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }],
};

async function solPrice() {
  try {
    const r = await fetch('https://api.coinbase.com/v2/prices/SOL-USD/spot');
    const j = await r.json();
    return Number(j.data.amount);
  } catch {
    return 150;
  }
}

async function main() {
  const c = cluster();
  if (c === 'mainnet') throw new Error('on mainnet the pool is opened from the launch console (launch/MAINNET.md)');
  const conn = connection(c);
  const authority = keypair('authority');
  const faucet = keypair('faucet');
  const log = (...a) => console.log(`[setup:${c}]`, ...a);
  if (c === 'local') {
    for (const k of [authority, faucet, keypair('mirror')]) {
      const sig = await conn.requestAirdrop(k.publicKey, 100e9);
      await conn.confirmTransaction(sig, 'confirmed');
    }
  }
  log('authority', authority.publicKey.toBase58(), 'balance', (await conn.getBalance(authority.publicKey)) / 1e9, 'SOL');

  const mintA = await createMint(conn, authority, faucet.publicKey, null, 9);
  const mintB = await createMint(conn, authority, faucet.publicKey, null, 6);
  log('mint A (9 dp)', mintA.toBase58(), 'mint B (6 dp)', mintB.toBase58());

  const price = await solPrice();
  const amountA = 2_000n * 10n ** 9n;
  const amountB = BigInt(Math.round(2_000 * price * 1e6));
  log('SOL/USD', price, 'seeding', amountA, amountB);

  const ataA = await getOrCreateAssociatedTokenAccount(conn, authority, mintA, authority.publicKey);
  const ataB = await getOrCreateAssociatedTokenAccount(conn, authority, mintB, authority.publicKey);
  await mintTo(conn, authority, mintA, ataA.address, faucet, amountA);
  await mintTo(conn, authority, mintB, ataB.address, faucet, amountB);

  const genome = encode(GEN0);
  const cert = buildCert(0, genome);
  if (!cert.ok) throw new Error('generation 0 certificate failed:\n' + cert.log);
  log('generation 0 certificate', cert.name, cert.hash, `${cert.seconds}s`);

  const certBytes = Uint8Array.from(Buffer.from(cert.hash, 'hex'));
  const creator = upgradeKey(c);
  if (c === 'local') await conn.confirmTransaction(await conn.requestAirdrop(creator.publicKey, 10e9), 'confirmed');
  const sigInit = await send(conn, [initPoolIx({ creator: creator.publicKey, authority: authority.publicKey, mintA, mintB, timelock: TIMELOCK, genome, cert: certBytes })], [creator]);
  log('init', sigInit);
  const pool = poolAddress(mintA, mintB);
  const lp = lpAddress(pool);
  const sigAdd = await send(
    conn,
    [createAtaIdempotent(authority.publicKey, authority.publicKey, lp), addLiquidityIx({ user: authority.publicKey, mintA, mintB, maxA: amountA, maxB: amountB })],
    [authority],
  );
  log('first deposit', sigAdd);

  const st = await readPool(conn, pool);
  const dep = {
    cluster: c,
    programId: PROGRAM_ID.toBase58(),
    pool: pool.toBase58(),
    mintA: mintA.toBase58(),
    mintB: mintB.toBase58(),
    decimalsA: 9,
    decimalsB: 6,
    vaultA: vaultAddress(pool, mintA).toBase58(),
    vaultB: vaultAddress(pool, mintB).toBase58(),
    lpMint: lp.toBase58(),
    authority: authority.publicKey.toBase58(),
    faucet: faucet.publicKey.toBase58(),
    mirror: keypair('mirror').publicKey.toBase58(),
    timelockSlots: Number(TIMELOCK),
    seedPrice: price,
    createdAt: new Date().toISOString(),
    initTx: sigInit,
    depositTx: sigAdd,
    gen0Cert: cert.hash,
  };
  mkdirSync(DATA, { recursive: true });
  writeFileSync(deploymentPath(c), JSON.stringify(dep, null, 2));
  log('pool', pool.toBase58(), 'reserves', st.pool.ra, st.pool.rb, 'supply', st.pool.supply, 'generation', st.generation, 'cert', st.cert);
}

main().catch((e) => { console.error(e); process.exit(1); });
