// The launch order on a local validator, with the exact mainnet build (launch/calm_program.so) and the
// console's own instructions: open the pool → seed at a pump.fun-like price with all the dev buy's coins
// (0.25 SOL a side) → burn the team's shares (tools/console/shares.mjs, as console step 4b) → someone else
// adds and withdraws → a later creator-fee addition, burned too → LOCK (console step 6) → the pool still
// trades, takes and returns liquidity, and no new pool or upgrade is possible.
//   1. a validator on 127.0.0.1:8899 (WSL: solana-test-validator --reset)
//   2. node tests/launch-local.mjs        (deploys the program itself through WSL's solana CLI)
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, ComputeBudgetProgram, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { createMint, mintTo, getOrCreateAssociatedTokenAccount, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { initPoolIx, addLiquidityIx, removeLiquidityIx, swapIx, poolAddress, lpAddress, ataAddress, createAtaIdempotent, TOKEN_PROGRAM_ID } from '../client/eidos.mjs';
import { decodePool } from '../client/state.mjs';
import { addLiquidity, removeLiquidity } from '../client/math.mjs';
import { setAuthority, programDataAddress, readProgramData } from '../tools/console/loader.mjs';
import { burnSharesIxs, shareFacts, MIN_LIQ } from '../tools/console/shares.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RPC = 'http://127.0.0.1:8899';
const WSOL = new PublicKey('So11111111111111111111111111111111111111112');
const COMMIT = JSON.parse(readFileSync(join(ROOT, 'launch', 'commitment.json'), 'utf8'));
const conn = new Connection(RPC, 'confirmed');
let pass = 0, fail = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}`); if (c) pass++; else fail++; };
const send = async (ixs, payer, signers = []) => {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ...ixs);
  tx.feePayer = payer.publicKey; tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash; tx.sign(payer, ...signers);
  const s = await conn.sendRawTransaction(tx.serialize()); await conn.confirmTransaction(s, 'confirmed'); return s;
};
const fails = async (ixs, payer) => { try { await send(ixs, payer); return false; } catch { return true; } };
const airdrop = async (k, sol) => conn.confirmTransaction(await conn.requestAirdrop(k, sol * LAMPORTS_PER_SOL), 'confirmed');
const tok = async (a) => { try { return BigInt((await conn.getTokenAccountBalance(a, 'confirmed')).value.amount); } catch { return 0n; } };
// a withdrawal pays SOL into the wrapped-SOL account, so it opens that account first (the site's wallet code does the same)
const removeIxs = (args) => [createAtaIdempotent(args.user, args.user, new PublicKey('So11111111111111111111111111111111111111112')), removeLiquidityIx(args)];
const isqrt = (n) => { if (n < 2n) return n; let x = n, y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + n / x) / 2n; } return x; };

// ── the program, deployed with the launch wallet as its upgrade authority ──
const tmp = join(ROOT, 'data', 'cache', 'launch-local');
mkdirSync(tmp, { recursive: true });
const owner = Keypair.generate(), programKp = Keypair.generate();
writeFileSync(join(tmp, 'owner.json'), JSON.stringify(Array.from(owner.secretKey)));
writeFileSync(join(tmp, 'program.json'), JSON.stringify(Array.from(programKp.secretKey)));
await airdrop(owner.publicKey, 20);
const wsl = (p) => `/mnt/${p[0].toLowerCase()}${p.slice(2).replace(/\\/g, '/')}`;
const so = join(ROOT, COMMIT.program.file);
const dep = spawnSync('wsl', ['-d', 'eidos', '-e', 'bash', '-lc', `export PATH=$HOME/.local/share/solana/install/active_release/bin:$PATH; solana program deploy --url ${RPC} --keypair ${wsl(join(tmp, 'owner.json'))} --program-id ${wsl(join(tmp, 'program.json'))} ${wsl(so)}`], { encoding: 'utf8' });
if (dep.status !== 0) throw new Error(`deploy failed: ${(dep.stderr || dep.stdout).slice(-400)}`);
const programId = programKp.publicKey;
const pd0 = readProgramData((await conn.getAccountInfo(programDataAddress(programId), 'confirmed')).data);
let end = pd0.image.length; while (end > 0 && pd0.image[end - 1] === 0) end--;
ok(createHash('sha256').update(pd0.image.subarray(0, end)).digest('hex') === COMMIT.program.executableHash && pd0.authority === owner.publicKey.toBase58(), 'the launch build is deployed, the launch wallet its upgrade authority');

try {
  // ── the coin, as pump.fun makes it (Token-2022, 6 decimals, 1B supply); the dev buy's coins in the launch wallet ──
  const mint = await createMint(conn, owner, owner.publicKey, null, 6, Keypair.generate(), { commitment: 'confirmed' }, TOKEN_2022_PROGRAM_ID);
  const progA = TOKEN_2022_PROGRAM_ID, progB = TOKEN_PROGRAM_ID;
  const ownerCoin = (await getOrCreateAssociatedTokenAccount(conn, owner, mint, owner.publicKey, false, 'confirmed', {}, progA)).address;
  // pump.fun's curve: 30 virtual SOL, 1,073M virtual coins. A 0.25 SOL dev buy (after its fee) gets about 8.868M coins.
  const vSol = 30_000_000_000n + 250_000_000n, vTok = 1_073_000_000_000_000n - (1_073_000_000_000_000n * 250_000_000n) / 30_250_000_000n;
  const devCoins = 1_073_000_000_000_000n - vTok;
  await mintTo(conn, owner, mint, ownerCoin, owner, devCoins, [], { commitment: 'confirmed' }, progA);
  const pumpPrice = (Number(vSol) / 1e9) / (Number(vTok) / 1e6); // SOL per coin, spot

  // ── console step 3: open the pool on the committed rule ──
  const loopKey = Keypair.generate();
  const cert = Buffer.from(COMMIT.certificate.sha256, 'hex'), genome = Buffer.from(COMMIT.rule.hex, 'hex');
  await send([initPoolIx({ creator: owner.publicKey, authority: loopKey.publicKey, mintA: mint, mintB: WSOL, timelock: 2250, genome, cert, programId, progA, progB })], owner);
  const POOL = poolAddress(mint, WSOL, programId), LP = lpAddress(POOL, programId);
  const pool = async () => decodePool((await conn.getAccountInfo(POOL, 'confirmed')).data).pool;
  const minted = async () => BigInt((await conn.getTokenSupply(LP, 'confirmed')).value.amount);
  ok((await pool()).supply === 0n, 'the pool is open, empty');

  // ── console step 4: all the dev buy's coins, SOL prefilled from pump.fun's price (toPrecision(6), as the console) ──
  const a = devCoins;
  const bSol = Number((Number(a) / 1e6 * pumpPrice).toPrecision(6));
  const b = BigInt(Math.round(bSol * 1e9));
  const gap = ((Number(b) / 1e9) / (Number(a) / 1e6) / pumpPrice - 1) * 100;
  ok(Math.abs(gap) < 0.01, `step 4 prefill: ${Number(a) / 1e6} coins and ${bSol} SOL, ${gap.toFixed(5)}% from pump.fun's price (warning at 2%)`);
  const first = isqrt(a * b) - MIN_LIQ, minShares = (first * 99n) / 100n;
  const wsolAta = (k) => ataAddress(k, WSOL);
  const wrapAdd = (user, maxA, maxB, min) => [
    createAtaIdempotent(user, user, WSOL), SystemProgram.transfer({ fromPubkey: user, toPubkey: wsolAta(user), lamports: maxB }),
    new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wsolAta(user), isSigner: false, isWritable: true }], data: Buffer.from([17]) }),
    createAtaIdempotent(user, user, LP), addLiquidityIx({ user, mintA: mint, mintB: WSOL, maxA, maxB, minShares: min, programId, progA, progB }),
    new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wsolAta(user), isSigner: false, isWritable: true }, { pubkey: user, isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }], data: Buffer.from([9]) }),
  ];
  await send(wrapAdd(owner.publicKey, a, b, minShares), owner);
  let p = await pool();
  const seedShares = await tok(ataAddress(owner.publicKey, LP));
  ok(p.ra === a && p.rb === b && p.supply === isqrt(a * b) && seedShares === p.supply - MIN_LIQ, `seed: ${p.ra} coin units, ${p.rb} lamports; ${seedShares} shares to the wallet, ${MIN_LIQ} locked in the pool`);

  // ── console step 4b: burn every share the wallet holds, one transaction ──
  const solBefore = await conn.getBalance(owner.publicKey, 'confirmed');
  const lpDec = (await conn.getTokenAccountBalance(ataAddress(owner.publicKey, LP), 'confirmed')).value.decimals;
  await send(burnSharesIxs({ owner: owner.publicKey, lpMint: LP, amount: seedShares, decimals: lpDec }), owner);
  p = await pool();
  let f = shareFacts({ supply: p.supply, minted: await minted() });
  ok(p.supply === isqrt(a * b) && (await minted()) === 0n, "burn: the share token's supply is 0, the pool's own count unchanged");
  ok(f.permanentPct === 100 && f.burned === seedShares, `burn: ${f.permanentPct}% of the pool can never be withdrawn`);
  ok(!(await conn.getAccountInfo(ataAddress(owner.publicKey, LP), 'confirmed')) && (await conn.getBalance(owner.publicKey, 'confirmed')) > solBefore, "burn: the wallet's share account is closed and its rent came back");
  ok(await fails([removeLiquidityIx({ user: owner.publicKey, mintA: mint, mintB: WSOL, shares: 1n, programId, progA, progB })], owner), 'the team wallet can no longer withdraw anything');

  // ── someone else adds, a trade happens, they withdraw: exactly their part ──
  const alice = Keypair.generate(), bob = Keypair.generate();
  await airdrop(alice.publicKey, 5); await airdrop(bob.publicKey, 5);
  const buy = (user, lamports) => [createAtaIdempotent(user, user, WSOL), SystemProgram.transfer({ fromPubkey: user, toPubkey: wsolAta(user), lamports }),
    new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wsolAta(user), isSigner: false, isWritable: true }], data: Buffer.from([17]) }),
    createAtaIdempotent(user, user, mint, progA), swapIx({ user, mintA: mint, mintB: WSOL, dir: 'b2a', amountIn: lamports, minOut: 1n, programId, progA, progB })];
  await send(buy(alice.publicKey, 100_000_000n), alice);
  const aliceCoin = await tok(ataAddress(alice.publicKey, mint, progA));
  p = await pool();
  const q = addLiquidity(p, aliceCoin, 2_000_000_000n);
  await send(wrapAdd(alice.publicKey, aliceCoin, 2_000_000_000n, q.shares), alice);
  const aliceShares = await tok(ataAddress(alice.publicKey, LP));
  p = await pool();
  f = shareFacts({ supply: p.supply, minted: await minted(), held: aliceShares });
  ok(aliceShares === q.shares && Math.abs(f.permanentPct + f.heldPct - 100) < 0.0001, `another wallet adds: ${aliceShares} shares (exact quote), ${f.heldPct}% of the pool; burned and locked now ${f.permanentPct}%`);
  await send(buy(bob.publicKey, 300_000_000n), bob);
  p = await pool();
  const r = removeLiquidity(p, aliceShares);
  const [c0, s0] = [await tok(ataAddress(alice.publicKey, mint, progA)), await tok(wsolAta(alice.publicKey))];
  await send(removeIxs({ user: alice.publicKey, mintA: mint, mintB: WSOL, shares: aliceShares, programId, progA, progB }), alice);
  const [c1, s1] = [await tok(ataAddress(alice.publicKey, mint, progA)), await tok(wsolAta(alice.publicKey))];
  ok(c1 - c0 === r.aOut && s1 - s0 === r.bOut, `it withdraws exactly its part, counted over every share including the burned ones (${r.aOut} coin units, ${r.bOut} lamports)`);
  p = await pool();
  ok(p.supply === isqrt(a * b) && shareFacts({ supply: p.supply, minted: await minted() }).permanentPct === 100, 'after it leaves, the burned part is the whole pool again');

  // ── a later creator-fee addition while someone else is in: add, then burn; the percentage is burned over the total ──
  await send(wrapAdd(alice.publicKey, (await tok(ataAddress(alice.publicKey, mint, progA))) / 2n, 1_000_000_000n, 1n), alice);
  const aliceIn = await tok(ataAddress(alice.publicKey, LP));
  p = await pool();
  const g = addLiquidity(p, 4_000_000_000_000n, 30_000_000n);
  await mintTo(conn, owner, mint, ownerCoin, owner, 4_000_000_000_000n, [], { commitment: 'confirmed' }, progA); // the half bought with creator fees
  await send(wrapAdd(owner.publicKey, 4_000_000_000_000n, 30_000_000n, g.shares), owner);
  const grown = await tok(ataAddress(owner.publicKey, LP));
  await send(burnSharesIxs({ owner: owner.publicKey, lpMint: LP, amount: grown, decimals: lpDec }), owner);
  p = await pool();
  f = shareFacts({ supply: p.supply, minted: await minted(), held: aliceIn });
  const want = Number(((p.supply - aliceIn) * 10_000_000n) / p.supply) / 100_000;
  ok(grown === g.shares && f.permanentPct === want && f.permanentPct + f.heldPct <= 100 && f.permanentPct + f.heldPct > 99.9999, `a later addition, burned: ${f.permanentPct}% burned or locked, the other wallet ${f.heldPct}%`);

  // ── console step 6: LOCK ──
  await send([setAuthority({ account: programDataAddress(programId), authority: owner.publicKey, newAuthority: null })], owner);
  const pd1 = readProgramData((await conn.getAccountInfo(programDataAddress(programId), 'confirmed')).data);
  ok(pd1.authority === null, 'lock: the program has no upgrade authority');
  await send(buy(bob.publicKey, 50_000_000n), bob);
  const before = await pool();
  await send(wrapAdd(bob.publicKey, (await tok(ataAddress(bob.publicKey, mint, progA))) / 2n, 500_000_000n, 1n), bob);
  const bobShares = await tok(ataAddress(bob.publicKey, LP));
  await send(removeIxs({ user: bob.publicKey, mintA: mint, mintB: WSOL, shares: bobShares, programId, progA, progB }), bob);
  await send(removeIxs({ user: alice.publicKey, mintA: mint, mintB: WSOL, shares: aliceIn, programId, progA, progB }), alice);
  ok(bobShares > 0n && (await pool()).supply === before.supply - aliceIn, 'after the lock: buys, adds and withdraws all work');
  const mint2 = await createMint(conn, owner, owner.publicKey, null, 6, Keypair.generate(), { commitment: 'confirmed' }, TOKEN_2022_PROGRAM_ID);
  ok(await fails([initPoolIx({ creator: owner.publicKey, authority: loopKey.publicKey, mintA: mint2, mintB: WSOL, timelock: 2250, genome, cert, programId, progA, progB })], owner), 'after the lock: nobody can open another pool');
  const up = spawnSync('wsl', ['-d', 'eidos', '-e', 'bash', '-lc', `export PATH=$HOME/.local/share/solana/install/active_release/bin:$PATH; solana program deploy --url ${RPC} --keypair ${wsl(join(tmp, 'owner.json'))} --program-id ${programId.toBase58()} ${wsl(so)} 2>&1`], { encoding: 'utf8' });
  ok(up.status !== 0, 'after the lock: the program cannot be upgraded');
} finally {
  rmSync(tmp, { recursive: true, force: true }); // local keys only
}
console.log(`launch local: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
