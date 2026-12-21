// Adversarial checks of every instruction on a local validator: wrong owners, wrong mints, swapped
// and duplicated accounts, missing signers, overflow amounts, re-initialisation, pre-funded PDAs.
// Run after loop/setup.mjs on the local cluster:  EIDOS_CLUSTER=local node tests/program-adversarial.mjs
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from '@solana/spl-token';
import { Keypair, PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js';
import { connection, keypair, upgradeKey, send, deployment, readPool } from '../loop/lib/chain.mjs';
import {
  PROGRAM_ID, TOKEN_PROGRAM_ID, poolAddress, vaultAddress, lpAddress, ataAddress, programDataAddress,
  initPoolIx, swapIx, addLiquidityIx, removeLiquidityIx, proposeIx, activateIx, cancelIx,
} from '../client/eidos.mjs';
import { encode } from '../client/math.mjs';

if ((process.env.EIDOS_CLUSTER || 'devnet') !== 'local') throw new Error('adversarial tests run on the local validator only (EIDOS_CLUSTER=local)');
const conn = connection();
const dep = deployment();
const auth = keypair('authority');
const creator = upgradeKey();
const faucet = keypair('faucet');
const stranger = Keypair.generate();
await conn.confirmTransaction(await conn.requestAirdrop(stranger.publicKey, 5e9), 'confirmed');
const { mintAKey: mintA, mintBKey: mintB, poolKey: pool } = dep;

let pass = 0, fail = 0;
const check = (ok, what) => { ok ? pass++ : fail++; console.log(ok ? '  ok  ' : '  FAIL', what); };
async function rejects(p, codes, what) {
  try { await p; check(false, `${what}: succeeded, should fail`); }
  catch (e) {
    const m = String(e?.message || e) + String(e?.transactionMessage || '') + JSON.stringify(e?.logs || e?.transactionLogs || '');
    const hit = [].concat(codes).find((c) => m.includes(c));
    check(Boolean(hit), `${what} -> rejected (${hit ?? m.split('\n')[0].slice(0, 90)})`);
  }
}
const withKeys = (ix, edit) => new TransactionInstruction({ programId: ix.programId, keys: edit(ix.keys.map((k) => ({ ...k }))), data: ix.data });
const WRONG = '0x1778', UNAUTH = '0x1772', BADIX = '0x1770', SWAPREJ = '0x1775';
const GENOME = encode({ rebate: 0, feeMin: 3000, feeMax: 3000, halfLife: 150, vol: [0, 1, 2, 3].map((x) => ({ x, y: 3000 })), drift: [0, 1, 2, 3].map((x) => ({ x, y: 0 })) });
const CERT = new Uint8Array(32).fill(7);
const NEXT = new Uint8Array(32).fill(9);

console.log('InitPool');
const mintC = await createMint(conn, auth, faucet.publicKey, null, 9);
const mintD = await createMint(conn, auth, faucet.publicKey, null, 6);
const init = (signer, extra = {}) => initPoolIx({ creator: signer.publicKey, authority: auth.publicKey, mintA: mintC, mintB: mintD, timelock: 10n, genome: GENOME, cert: CERT, ...extra });
await rejects(send(conn, [init(stranger)], [stranger]), UNAUTH, 'open a pool without the upgrade authority');
await rejects(send(conn, [init(auth)], [auth]), UNAUTH, 'open a pool with the genome-authority key');
await rejects(send(conn, [withKeys(init(creator), (k) => { k[10].pubkey = programDataAddress(new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111')); return k; })], [creator]), WRONG, 'open a pool with a forged program-data account');
await rejects(send(conn, [withKeys(init(creator), (k) => { k[0].isSigner = false; return k; })], [stranger]), ['Unauthorized', UNAUTH, 'signature'], 'open a pool with the upgrade authority not signing');
await rejects(send(conn, [initPoolIx({ creator: creator.publicKey, authority: auth.publicKey, mintA: mintC, mintB: mintC, timelock: 10n, genome: GENOME, cert: CERT, next: NEXT })], [creator]), WRONG, 'open a pool of a mint with itself');
await rejects(send(conn, [init(creator, { timelock: 0n })], [creator]), '0x1779', 'open a pool with a zero timelock');
// Squatting: pre-fund every address the pool will use (rent-exempt minimum for an empty account), then open it anyway.
const poolCD = poolAddress(mintC, mintD);
const squat = [poolCD, vaultAddress(poolCD, mintC), vaultAddress(poolCD, mintD), lpAddress(poolCD)];
await send(conn, squat.map((to) => SystemProgram.transfer({ fromPubkey: stranger.publicKey, toPubkey: to, lamports: 1_000_000 })), [stranger]); // the smallest amount the runtime accepts for a new account
await send(conn, [init(creator)], [creator]);
check(Boolean(await readPool(conn, poolCD)), 'a pool opens even after its addresses were pre-funded by a stranger');
await rejects(send(conn, [init(creator)], [creator]), [WRONG, 'already in use', '0x0'], 'open the same pool twice');

console.log('Swap');
const user = auth.publicKey;
await mintTo(conn, auth, mintA, ataAddress(user, mintA), faucet, 10n * 10n ** 9n);
const sw = (extra = {}) => swapIx({ user, mintA, mintB, dir: 'a2b', amountIn: 1_000_000n, minOut: 0n, ...extra });
await rejects(send(conn, [withKeys(sw(), (k) => { [k[2], k[3]] = [k[3], k[2]]; return k; })], [auth]), WRONG, 'swap with the vaults swapped');
await rejects(send(conn, [withKeys(sw(), (k) => { k[3] = { ...k[2] }; return k; })], [auth]), WRONG, 'swap with one vault passed twice');
await rejects(send(conn, [withKeys(sw(), (k) => { k[1].pubkey = mintA; return k; })], [auth]), WRONG, 'swap against an account the program does not own');
await rejects(send(conn, [withKeys(sw(), (k) => { k[1].pubkey = poolCD; return k; })], [auth]), WRONG, "swap against another pool with this pool's vaults");
await rejects(send(conn, [withKeys(sw(), (k) => { k[1].isWritable = false; return k; })], [auth]), WRONG, 'swap with the pool read-only');
await rejects(send(conn, [withKeys(sw(), (k) => { k[6].pubkey = SystemProgram.programId; return k; })], [auth]), WRONG, 'swap with a fake token program');
await rejects(send(conn, [withKeys(sw(), (k) => { k[0].isSigner = false; return k; })], [stranger]), ['unauthorized signer', 'missing required signature'], 'swap without the owner signing');
await rejects(send(conn, [withKeys(swapIx({ user: stranger.publicKey, mintA, mintB, dir: 'a2b', amountIn: 1_000_000n, minOut: 0n }), (k) => { k[4].pubkey = ataAddress(user, mintA); return k; })], [stranger]), ['0x4', 'owner does not match', 'InvalidAccountData'], "swap spending someone else's tokens");
await rejects(send(conn, [sw({ amountIn: 2n ** 64n - 1n })], [auth]), [SWAPREJ, '0x1'], 'swap u64::MAX in');
await rejects(send(conn, [sw({ minOut: 2n ** 64n - 1n })], [auth]), SWAPREJ, 'swap with an unreachable minimum out');
await rejects(send(conn, [sw({ amountIn: 0n })], [auth]), SWAPREJ, 'swap zero in');
await rejects(send(conn, [new TransactionInstruction({ programId: PROGRAM_ID, keys: sw().keys, data: Buffer.from([1, 1, 2, 3]) })], [auth]), BADIX, 'swap with short data');
await rejects(send(conn, [new TransactionInstruction({ programId: PROGRAM_ID, keys: sw().keys, data: Buffer.concat([sw().data.subarray(0, 17), Buffer.from([9])]) })], [auth]), BADIX, 'swap with a bad direction byte');
await rejects(send(conn, [new TransactionInstruction({ programId: PROGRAM_ID, keys: sw().keys, data: Buffer.from([42]) })], [auth]), BADIX, 'unknown instruction');
await rejects(send(conn, [new TransactionInstruction({ programId: PROGRAM_ID, keys: sw().keys.slice(0, 3), data: sw().data })], [auth]), ['NotEnoughAccountKeys', 'not enough account keys', 'insufficient account keys'], 'swap with missing accounts');

console.log('Liquidity');
await rejects(send(conn, [withKeys(addLiquidityIx({ user, mintA, mintB, maxA: 1000n, maxB: 1000n }), (k) => { k[4].pubkey = mintA; return k; })], [auth]), WRONG, 'add liquidity with a wrong LP mint');
await rejects(send(conn, [addLiquidityIx({ user, mintA, mintB, maxA: 2n ** 64n - 1n, maxB: 2n ** 64n - 1n })], [auth]), ['0x1776', '0x1'], 'add u64::MAX liquidity');
await rejects(send(conn, [removeLiquidityIx({ user, mintA, mintB, shares: 2n ** 64n - 1n })], [auth]), ['0x1777', '0x1'], 'remove more shares than exist');
await rejects(send(conn, [withKeys(removeLiquidityIx({ user, mintA, mintB, shares: 1n }), (k) => { k[0].pubkey = stranger.publicKey; k[5].pubkey = ataAddress(stranger.publicKey, mintA); k[6].pubkey = ataAddress(stranger.publicKey, mintB); return k; })], [stranger]), ['0x4', 'owner does not match', 'InvalidAccountData', '0x1'], "burn someone else's LP shares");

console.log('Governance');
const st = await readPool(conn, pool);
await rejects(send(conn, [proposeIx({ authority: stranger.publicKey, pool, genome: GENOME, cert: CERT, next: NEXT })], [stranger]), UNAUTH, 'propose by a stranger');
await rejects(send(conn, [proposeIx({ authority: creator.publicKey, pool, genome: GENOME, cert: CERT, next: NEXT })], [creator]), UNAUTH, 'propose by the upgrade authority (it holds no genome power)');
await rejects(send(conn, [withKeys(proposeIx({ authority: auth.publicKey, pool, genome: GENOME, cert: CERT, next: NEXT }), (k) => { k[0].isSigner = false; return k; })], [stranger]), UNAUTH, 'propose naming the authority without its signature');
await rejects(send(conn, [new TransactionInstruction({ programId: PROGRAM_ID, keys: proposeIx({ authority: auth.publicKey, pool, genome: GENOME, cert: CERT, next: NEXT }).keys, data: Buffer.concat([Buffer.from([4]), Buffer.from(GENOME)]) })], [auth]), BADIX, 'propose without a certificate hash');
await rejects(send(conn, [activateIx({ authority: stranger.publicKey, pool })], [stranger]), [UNAUTH, '0x1774'], 'activate by a stranger');
await rejects(send(conn, [cancelIx({ authority: stranger.publicKey, pool })], [stranger]), UNAUTH, 'cancel by a stranger');
const st2 = await readPool(conn, pool);
check(st2.genomeHex === st.genomeHex && st2.generation === st.generation, 'the live genome is unchanged after every rejected attempt');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
