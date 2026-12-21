// End-to-end check of every instruction against a deployed pool. Compares each on-chain result
// with the JavaScript mirror of the Lean model. Usage: EIDOS_CLUSTER=local node loop/smoke.mjs
import { getAccount, mintTo } from '@solana/spl-token';
import { connection, keypair, send, deployment, readPool, sleep } from './lib/chain.mjs';
import { propose as wotsPropose, readPq } from './lib/wots-chain.mjs';
import { swapIx, proposeIx, activateIx, cancelIx, removeLiquidityIx, ataAddress, lpAddress } from '../client/eidos.mjs';
import { decode, encode, swap as quote } from '../client/math.mjs';
import { buildCert } from './lib/cert.mjs';

const conn = connection();
const dep = deployment();
const auth = keypair('authority');
const intruder = keypair('mirror');
const { mintAKey: mintA, mintBKey: mintB, poolKey: pool } = dep;
let pass = 0, fail = 0;
const check = (ok, what) => { ok ? pass++ : fail++; console.log(ok ? '  ok  ' : '  FAIL', what); };
const expectErr = async (p, code, what) => {
  try { await p; check(false, what + ' (succeeded, should fail)'); }
  catch (e) { const m = String(e?.message || e) + JSON.stringify(e?.logs || ''); check(m.includes(code), `${what} -> ${code}`); }
};

async function doSwap(dir, amountIn) {
  const before = await readPool(conn, pool);
  const g = decode(before.genome);
  const sig = await send(conn, [swapIx({ user: auth.publicKey, mintA, mintB, dir, amountIn, minOut: 0n })], [auth]);
  const tx = await conn.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
  const after = await readPool(conn, pool);
  const q = quote(g, before.pool, dir, amountIn, 0n, BigInt(tx.slot));
  const same = q && q.pool.ra === after.pool.ra && q.pool.rb === after.pool.rb && q.pool.sig.vol === after.pool.sig.vol && q.pool.sig.drift === after.pool.sig.drift;
  check(same, `swap ${dir} ${amountIn}: on-chain state equals the model (fee ${q?.fee} ppm, out ${q?.out})`);
  check(after.pool.ra * after.pool.rb >= before.pool.ra * before.pool.rb, '  k did not fall');
  return after;
}

console.log('pool', pool.toBase58());
const faucet = keypair('faucet');
await mintTo(conn, auth, mintA, ataAddress(auth.publicKey, mintA), faucet, 200n * 10n ** 9n);
await mintTo(conn, auth, mintB, ataAddress(auth.publicKey, mintB), faucet, 20_000n * 10n ** 6n);
await doSwap('a2b', 5_000_000_000n);
await doSwap('b2a', 300_000_000n);
await doSwap('a2b', 40_000_000_000n);
await doSwap('a2b', 1_000_000n);

// governance
const g1 = encode({ rebate: 40, feeMin: 500, feeMax: 40000, halfLife: 50,
  vol: [{ x: 0, y: 2000 }, { x: 100, y: 3000 }, { x: 600, y: 9000 }, { x: 3000, y: 30000 }],
  drift: [{ x: 0, y: 0 }, { x: 100, y: 1000 }, { x: 500, y: 6000 }, { x: 2000, y: 20000 }] });
const st0 = await readPool(conn, pool);
const pqd = await readPq(conn, pool, dep.programIdKey); // the pool's one-time key account, if it has one
const cert = buildCert(st0.generation + 1, g1);
check(cert.ok, `certificate ${cert.name} builds (${cert.seconds}s)`);
const certBytes = Uint8Array.from(Buffer.from(cert.hash, 'hex'));
const ONE = new Uint8Array(32).fill(1); // a next-key hash, for the pools with one-time keys
await expectErr(send(conn, [proposeIx({ authority: intruder.publicKey, pool, genome: g1, cert: certBytes, next: pqd ? ONE : undefined })], [intruder]), '0x1772', 'propose by a stranger');
const bad = g1.slice(); bad[4] = 0; bad[5] = 0; // fee_min 0, outside the envelope
await expectErr(send(conn, [proposeIx({ authority: auth.publicKey, pool, genome: bad, cert: certBytes, next: pqd ? ONE : undefined })], [auth]), pqd ? '0x177a' : '0x1771', 'propose an out-of-envelope genome');
await wotsPropose(conn, { pool, programId: dep.programId, authority: auth.publicKey, genome: g1, cert: certBytes, gen: st0.generation + 1, send: (ixs) => send(conn, ixs, [auth]) });
const st1 = await readPool(conn, pool);
check(st1.pending && st1.pending.eta === st1.pending.proposed + st1.timelock, `pending, eta = proposed + ${st1.timelock} slots`);
await expectErr(send(conn, [activateIx({ authority: auth.publicKey, pool })], [auth]), '0x1773', 'activate before the timelock');
await expectErr(send(conn, [activateIx({ authority: intruder.publicKey, pool })], [intruder]), '0x1772', 'activate by a stranger');
while ((await conn.getSlot('confirmed')) < Number(st1.pending.eta)) await sleep(400);
await send(conn, [activateIx({ authority: auth.publicKey, pool })], [auth]);
const st2 = await readPool(conn, pool);
check(st2.generation === st0.generation + 1 && st2.genomeHex === Buffer.from(g1).toString('hex') && st2.cert === cert.hash && !st2.pending, `generation ${st2.generation} active, certificate hash on chain matches the file`);
check(st2.history.at(-1).cert === cert.hash, 'history ring records the certificate');
await expectErr(send(conn, [cancelIx({ authority: auth.publicKey, pool })], [auth]), '0x1772', 'cancel with nothing pending');

await doSwap('b2a', 900_000_000n);
await doSwap('b2a', 900_000_000n);
await doSwap('a2b', 2_000_000_000n);

// withdraw a slice of liquidity
const lp = lpAddress(pool);
const lpAcc = await getAccount(conn, ataAddress(auth.publicKey, lp));
const shares = lpAcc.amount / 10n;
const before = await readPool(conn, pool);
await send(conn, [removeLiquidityIx({ user: auth.publicKey, mintA, mintB, shares })], [auth]);
const after = await readPool(conn, pool);
check(after.pool.supply === before.pool.supply - shares, `remove ${shares} shares`);
check(after.pool.ra * before.pool.supply >= before.pool.ra * after.pool.supply, '  reserves per share did not fall');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
