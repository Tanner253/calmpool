// Devnet check: a small buy, then a panic-sized sell (2% of supply), on the calm pool. Each swap is
// predicted with the client math first (client/math.mjs, the Lean mirror) and must match the chain
// to the unit: coin and SOL moved, and the fee charged.
//   EIDOS_CLUSTER=devnet EIDOS_RPC=<devnet rpc> CALM_UPGRADE_KEY=keys/upgrade.json node tools/calm-swap-test.mjs
import { readFileSync } from 'node:fs';
import { Keypair, PublicKey, SystemProgram } from '@solana/web3.js';
import { createSyncNativeInstruction, getAssociatedTokenAddressSync, NATIVE_MINT } from '@solana/spl-token';
import { connection, send, readPool } from '../loop/lib/chain.mjs';
import { swapIx, createAtaIdempotent } from '../client/eidos.mjs';
import { decode, swap, feeOf, decay } from '../client/math.mjs';

const dep = JSON.parse(readFileSync(new URL('../data/deployment.devnet.json', import.meta.url), 'utf8'));
const conn = connection('devnet');
const user = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env.CALM_UPGRADE_KEY, 'utf8'))));
const mintA = new PublicKey(dep.mintA), mintB = new PublicKey(dep.mintB), pool = new PublicKey(dep.pool);
const pct = (ppm) => `${(ppm / 10000).toFixed(2)}%`;
let fail = 0;

async function one(label, dir, amountIn, pre = []) {
  const before = await readPool(conn, pool);
  const g = decode(before.genome);
  const slot = BigInt(await conn.getSlot('confirmed'));
  const sNow = decay(g.halfLife, before.pool.sig, slot);
  const feeBefore = feeOf(g, sNow.vol, sNow.drift, 'a2b');
  const sig = await send(conn, [...pre, swapIx({ user: user.publicKey, mintA, mintB, dir, amountIn, minOut: 1n })], [user]);
  const tx = await conn.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
  const after = await readPool(conn, pool);
  // predict at the slot the swap landed in
  const p = swap(g, before.pool, dir, amountIn, 1n, BigInt(tx.slot));
  const moved = dir === 'a2b' ? before.pool.rb - after.pool.rb : before.pool.ra - after.pool.ra;
  const feeCharged = (dir === 'a2b' ? after.feesA - before.feesA : after.feesB - before.feesB);
  const ok = p && p.out === moved && p.feeAmt === feeCharged && p.pool.ra === after.pool.ra && p.pool.rb === after.pool.rb;
  if (!ok) fail++;
  const s2 = decay(g.halfLife, after.pool.sig, BigInt(tx.slot));
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: fee paid ${pct(p?.fee ?? 0)} (fee before ${pct(feeBefore)}, after ${pct(feeOf(g, s2.vol, s2.drift, 'a2b'))}); out ${moved} predicted ${p?.out}; fee ${feeCharged} predicted ${p?.feeAmt}; tx ${sig.slice(0, 10)}…`);
  return sig;
}

const wsol = getAssociatedTokenAddressSync(NATIVE_MINT, user.publicKey);
const buyLamports = 20_000_000n; // 0.02 SOL
await one('buy 0.02 SOL of CALM', 'b2a', buyLamports, [createAtaIdempotent(user.publicKey, user.publicKey, NATIVE_MINT), SystemProgram.transfer({ fromPubkey: user.publicKey, toPubkey: wsol, lamports: buyLamports }), createSyncNativeInstruction(wsol)]);
const panic = BigInt(dep.supplyA) / 50n; // 2% of supply
await one('panic sell 2% of supply', 'a2b', panic);
await one('small sell right after', 'a2b', BigInt(dep.supplyA) / 100000n);
console.log(fail ? `${fail} failed` : 'all swaps matched the client math to the unit');
process.exit(fail ? 1 : 0);
