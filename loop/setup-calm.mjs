// calm on devnet, once: a test coin shaped like a pump.fun coin (6 decimals, 1B supply) paired with
// devnet SOL, a pool that opens on version 1 (the fee rule calm launches with), and its first
// liquidity. Devnet only; the upgrade key pays and opens the pool, keys/authority.json holds the
// fee-rule authority. Writes data/deployment.devnet.json and web/data/deployment.json (public keys only).
//   CALM_UPGRADE_KEY=keys/upgrade.json node loop/setup-calm.mjs
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createMint, getOrCreateAssociatedTokenAccount, mintTo, createSyncNativeInstruction, NATIVE_MINT } from '@solana/spl-token';
import { SystemProgram, Keypair } from '@solana/web3.js';
import { connection, keypair, send, readPool } from './lib/chain.mjs';
import { buildCert } from './lib/cert.mjs';
import { fromHex, decode, valid } from '../client/math.mjs';
import { PROGRAM_ID, poolAddress, vaultAddress, lpAddress, initPoolIx, addLiquidityIx, createAtaIdempotent, TOKEN_PROGRAM_ID } from '../client/eidos.mjs';
import { DATA } from './lib/paths.mjs';
import { seedOf } from '../client/v1.mjs';
import { cluster } from './lib/net.mjs';

const TIMELOCK = BigInt(process.env.CALM_TIMELOCK || 750); // slots: about 3 minutes on devnet
const SUPPLY = 1_000_000_000n * 10n ** 6n;
const SEED_COIN = 300_000_000n * 10n ** 6n; // 30% of supply into the pool
const SEED_SOL = BigInt(Math.round(Number(process.env.CALM_SEED_SOL || 1.5) * 1e9));

async function main() {
  const conn = connection('devnet');
  if ((await conn.getGenesisHash()) !== 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG') throw new Error('not devnet');
  const up = process.env.CALM_UPGRADE_KEY;
  if (!up || !existsSync(up)) throw new Error('set CALM_UPGRADE_KEY to the upgrade-authority keypair');
  const creator = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(up, 'utf8'))));
  const authority = keypair('authority');
  const faucet = keypair('faucet');
  const log = (...a) => console.log('[setup:calm]', ...a);
  log('creator balance', (await conn.getBalance(creator.publicKey)) / 1e9, 'SOL');

  const genome = fromHex(seedOf(cluster()).hex);
  if (!valid(decode(genome))) throw new Error('version 1 fee rule does not decode');
  const cert = buildCert(0, genome);
  if (!cert.ok) throw new Error('version 1 certificate failed:\n' + cert.log);
  log('version 1 certificate', cert.name, cert.hash, `${cert.seconds}s`);

  const mintA = await createMint(conn, creator, faucet.publicKey, null, 6);
  log('test coin', mintA.toBase58());
  const mintB = NATIVE_MINT;
  const ataA = await getOrCreateAssociatedTokenAccount(conn, creator, mintA, creator.publicKey);
  await mintTo(conn, creator, mintA, ataA.address, faucet, SUPPLY);
  const ataB = await getOrCreateAssociatedTokenAccount(conn, creator, mintB, creator.publicKey);
  await send(conn, [SystemProgram.transfer({ fromPubkey: creator.publicKey, toPubkey: ataB.address, lamports: SEED_SOL }), createSyncNativeInstruction(ataB.address)], [creator]);

  const certBytes = Uint8Array.from(Buffer.from(cert.hash, 'hex'));
  const sigInit = await send(conn, [initPoolIx({ creator: creator.publicKey, authority: authority.publicKey, mintA, mintB, timelock: TIMELOCK, genome, cert: certBytes })], [creator]);
  log('init', sigInit);
  const pool = poolAddress(mintA, mintB);
  const lp = lpAddress(pool);
  const sigAdd = await send(conn, [createAtaIdempotent(creator.publicKey, creator.publicKey, lp), addLiquidityIx({ user: creator.publicKey, mintA, mintB, maxA: SEED_COIN, maxB: SEED_SOL })], [creator]);
  log('first deposit', sigAdd);
  // the fee-rule authority pays its own proposal fees
  await send(conn, [SystemProgram.transfer({ fromPubkey: creator.publicKey, toPubkey: authority.publicKey, lamports: 100_000_000 })], [creator]);

  const st = await readPool(conn, pool);
  const dep = {
    cluster: 'devnet',
    programId: PROGRAM_ID.toBase58(),
    pool: pool.toBase58(),
    mintA: mintA.toBase58(),
    mintB: mintB.toBase58(),
    symbolA: 'CALM',
    symbolB: 'SOL',
    decimalsA: 6,
    decimalsB: 9,
    tokenProgramA: TOKEN_PROGRAM_ID.toBase58(),
    tokenProgramB: TOKEN_PROGRAM_ID.toBase58(),
    vaultA: vaultAddress(pool, mintA).toBase58(),
    vaultB: vaultAddress(pool, mintB).toBase58(),
    lpMint: lp.toBase58(),
    authority: authority.publicKey.toBase58(),
    faucet: faucet.publicKey.toBase58(),
    supplyA: SUPPLY.toString(),
    timelockSlots: Number(TIMELOCK),
    createdAt: new Date().toISOString(),
    initTx: sigInit,
    depositTx: sigAdd,
    gen0Cert: cert.hash,
    reserves: { a: st.pool.ra.toString(), b: st.pool.rb.toString() },
  };
  mkdirSync(DATA, { recursive: true });
  writeFileSync(join(DATA, 'deployment.devnet.json'), JSON.stringify(dep, null, 1) + '\n');
  mkdirSync(join(DATA, '..', 'web', 'data'), { recursive: true });
  writeFileSync(join(DATA, '..', 'web', 'data', 'deployment.json'), JSON.stringify(dep, null, 1) + '\n');
  log('pool', dep.pool, 'version', st.generation, 'reserves', dep.reserves);
}
main().catch((e) => { console.error(e.message || e); process.exit(1); });
