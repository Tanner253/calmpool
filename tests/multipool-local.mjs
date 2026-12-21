// Many pools on a local validator or devnet, end to end (after loop/setup.mjs and tools/wots-key.mjs --keygen --init):
//   EIDOS_CLUSTER=local CALM_WOTS_KEY=<scratch file> node tests/multipool-local.mjs [--market <mainnet pool>]
//   EIDOS_CLUSTER=devnet EIDOS_UPGRADE_KEY=<devnet upgrade key> node tests/multipool-local.mjs   (the real devnet key chain)
// A fresh test coin; tools/pool-open.mjs's init_pool, signed here by the local upgrade key; liquidity; then
// the loop's multi-pool step until a generation is proposed (or its challenger rejected) and activated.
// Checks the new pool starts from the $CALM pool's genome and certificate, gets its own one-time key
// account, swaps, and that nothing it does changes the $CALM pool.
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import { connection, keypair, upgradeKey, send, deployment, readPool, sleep } from '../loop/lib/chain.mjs';
import { plan } from '../loop/lib/pool-plan.mjs';
import { addToRegistry, advancePools, registry, readGen, poolDir } from '../loop/lib/multipool.mjs';
import { readPq, poolChain } from '../loop/lib/wots-chain.mjs';
import { difftest } from '../loop/lib/difftest.mjs';
import { addLiquidityIx, swapIx, createAtaIdempotent, lpAddress } from '../client/eidos.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const C = process.env.EIDOS_CLUSTER;
if (C === 'local' ? !process.env.CALM_WOTS_KEY : C !== 'devnet') throw new Error('local (with CALM_WOTS_KEY set to a scratch file) or devnet only');
const args = process.argv.slice(2);
const market = args.includes('--market') ? args[args.indexOf('--market') + 1] : 'Fe7bpDYCs74GqiCUF14HwgUMToPKV1d9mDYVX5BTohFr';
let pass = 0, fail = 0;
const ok = (c, what) => { if (c) pass++; else fail++; console.log(`${c ? 'ok  ' : 'FAIL'} ${what}`); };

const conn = connection(C);
const dep = deployment(C);
const authority = keypair('authority');
const faucet = keypair('faucet');
const eidos0 = await readPool(conn, dep.poolKey);
const snap = (s) => JSON.stringify({ g: s.generation, genome: s.genomeHex, cert: s.cert, p: s.pending?.genomeHex ?? null, ra: String(s.pool.ra), rb: String(s.pool.rb), sup: String(s.pool.supply) });

// a test coin, and the owner's init_pool for it
const mint = await createMint(conn, authority, faucet.publicKey, null, 6);
const p = await plan(conn, dep, mint.toBase58());
ok(!p.exists && p.entry.seed.genome === eidos0.genomeHex && p.entry.seed.cert === eidos0.cert, 'the plan starts from the $CALM pool\'s live genome and certificate');
const creator = upgradeKey(C);
ok(p.creator.equals(creator.publicKey), 'init_pool is signed by the program\'s upgrade authority');
try { await send(conn, [p.ix], [authority]); ok(false, 'init_pool signed by anyone else is refused'); } catch { ok(true, 'init_pool signed by anyone else is refused'); }
const initTx = await send(conn, [p.ix], [creator]);
const entry = { ...p.entry, symbol: 'TEST', name: 'Test coin', market: { address: market }, plannedAt: new Date().toISOString(), openedAt: new Date().toISOString(), initTx };
addToRegistry(entry);
const pool = new PublicKey(entry.pool);
let st = await readPool(conn, pool);
ok(st && st.genomeHex === eidos0.genomeHex && st.cert === eidos0.cert && st.authority === authority.publicKey.toBase58(), 'the new pool is open: same genome and certificate, the loop key as authority');

// liquidity and a swap
const mintB = new PublicKey(dep.mintB);
const ataB = await getOrCreateAssociatedTokenAccount(conn, authority, mintB, authority.publicKey);
if (ataB.amount < 10n ** 9n) await mintTo(conn, authority, mintB, ataB.address, faucet, 10n ** 9n); // the test quote token (the faucet is its mint authority)
const ataA = await getOrCreateAssociatedTokenAccount(conn, authority, mint, authority.publicKey);
await mintTo(conn, authority, mint, ataA.address, faucet, 5_000_000n * 10n ** 6n);
await send(conn, [createAtaIdempotent(authority.publicKey, authority.publicKey, lpAddress(pool)), addLiquidityIx({ user: authority.publicKey, mintA: mint, mintB, maxA: 1_000_000n * 10n ** 6n, maxB: 10n ** 9n })], [authority]);
await send(conn, [swapIx({ user: authority.publicKey, mintA: mint, mintB, dir: 'a2b', amountIn: 1000n * 10n ** 6n, minOut: 1n })], [authority]);
st = await readPool(conn, pool);
ok(st.swaps === 1n, 'liquidity added and a swap landed in the new pool');
ok(snap(await readPool(conn, dep.poolKey)) === snap(eidos0), 'the $CALM pool is unchanged');

// the loop's step until a generation is decided
const log = (m) => console.log(`  [loop] ${m}`);
const until = Date.now() + 3 * 3600_000;
let outcome = null;
for (const stop = Date.now() + 25 * 60_000; Date.now() < stop && !outcome;) {
  const r = await advancePools({ conn, authority, dep, log, until, difftest });
  const s = r[entry.pool];
  const lin = JSON.parse(readFileSync(join(poolDir(entry.pool), 'lineage.json'), 'utf8'));
  const attempts = existsSync(join(poolDir(entry.pool), 'attempts.json')) ? JSON.parse(readFileSync(join(poolDir(entry.pool), 'attempts.json'), 'utf8')) : [];
  if (lin.generations.length > 1) outcome = 'activated';
  else if (attempts.length) outcome = 'rejected';
  else if (s === 'error') outcome = 'error';
  else await sleep(s === 'timelock' ? 5000 : 1000);
}
ok(readGen(entry.pool, 0)?.cert?.hash === eidos0.cert, 'generation 0 published with the $CALM certificate');
ok(outcome === 'activated' || outcome === 'rejected', `the first generation was decided: ${outcome}`);
if (outcome === 'activated') {
  st = await readPool(conn, pool);
  const g1 = readGen(entry.pool, 1);
  ok(st.generation === 1 && st.genomeHex === g1.genome && st.cert === g1.cert.hash, 'generation 1 is live on chain and matches its published record');
  ok(existsSync(join(poolDir(entry.pool), 'certs', `${g1.cert.name}.lean`)), 'its certificate is published in the pool\'s own folder');
  const pq = await readPq(conn, pool, dep.programIdKey);
  ok(pq && pq.uses === 1, 'the new pool has its own one-time key account, one key used');
  const eq = await readPq(conn, dep.poolKey, dep.programIdKey);
  ok(eq && pq.key !== eq.key && poolChain(entry.pool) != null, 'its key chain is not the $CALM pool\'s');
}
ok(snap(await readPool(conn, dep.poolKey)) === snap(eidos0), 'the $CALM pool is still unchanged');
const idx = JSON.parse(readFileSync(join(poolDir(entry.pool), '..', '..', 'pools.json'), 'utf8'));
ok(idx.pools.some((x) => x.pool === entry.pool && x.mint === entry.mint), 'pools.json lists the new pool');
console.log(`\n${pass} passed, ${fail} failed (${registry().length} pools registered on ${C}; the new one: ${entry.pool})`);
process.exit(fail ? 1 : 0);
