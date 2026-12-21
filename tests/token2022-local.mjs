// Token-2022 on a local validator: a coin made the way pump.fun makes them (a Token-2022 mint with a
// metadata pointer and on-mint metadata, no mint or freeze authority) paired with SOL.
//   - the pool opens, its coin vault is a Token-2022 account, its SOL vault and share mint are SPL Token
//   - mints with extensions that could take or block the pool's tokens are refused
//   - the Token-2022 program account cannot be left out or swapped for another program
//   - an existing SPL Token pool still works, with or without the extra account
//   - then the site's own wallet code buys, sells, deposits and withdraws on it, and on an SPL Token
//     coin/SOL pool opened the same way (tests/wsol-local.mjs on each)
// Run after loop/setup.mjs on the local cluster:  EIDOS_CLUSTER=local node tests/token2022-local.mjs
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ExtensionType, getMintLen, createInitializeMintInstruction, createInitializeMetadataPointerInstruction,
  createInitializeTransferFeeConfigInstruction, createInitializePermanentDelegateInstruction,
  createInitializeTransferHookInstruction, createInitializeNonTransferableMintInstruction,
  createInitializeMintCloseAuthorityInstruction, createInitializeInterestBearingMintInstruction,
  createInitializeDefaultAccountStateInstruction, AccountState, createMintToInstruction,
  createSetAuthorityInstruction, AuthorityType, createSyncNativeInstruction, tokenMetadataInitializeWithRentTransfer, mintTo, createMint,
} from '@solana/spl-token';
import { Keypair, PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js';
import { connection, keypair, upgradeKey, send, deployment } from '../loop/lib/chain.mjs';
import {
  TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID as T22, poolAddress, vaultAddress, lpAddress, ataAddress,
  createAtaIdempotent, initPoolIx, swapIx, addLiquidityIx,
} from '../client/eidos.mjs';
import { encode } from '../client/math.mjs';

if ((process.env.EIDOS_CLUSTER || 'devnet') !== 'local') throw new Error('runs on the local validator only (EIDOS_CLUSTER=local)');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WSOL = new PublicKey('So11111111111111111111111111111111111111112');
const conn = connection();
const dep = deployment();
const auth = keypair('authority');
const creator = upgradeKey();
const maker = Keypair.generate(); // the coin's creator and first liquidity provider
await conn.confirmTransaction(await conn.requestAirdrop(maker.publicKey, 20e9), 'confirmed');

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
const WRONG = '0x1778';
const GENOME = encode({ rebate: 0, feeMin: 3000, feeMax: 3000, halfLife: 150, vol: [0, 1, 2, 3].map((x) => ({ x, y: 3000 })), drift: [0, 1, 2, 3].map((x) => ({ x, y: 0 })) });
const CERT = new Uint8Array(32).fill(7);

/** A Token-2022 mint with the given extensions (each: [type, init instruction for the mint]). */
async function t22Mint(exts = [], { decimals = 6, freeze = null } = {}) {
  const mint = Keypair.generate();
  const m = mint.publicKey;
  const space = getMintLen(exts.map(([t]) => t));
  const lamports = await conn.getMinimumBalanceForRentExemption(space);
  await send(conn, [
    SystemProgram.createAccount({ fromPubkey: maker.publicKey, newAccountPubkey: m, space, lamports, programId: T22 }),
    ...exts.map(([, ix]) => ix(m)),
    createInitializeMintInstruction(m, decimals, maker.publicKey, freeze, T22),
  ], [maker, mint]);
  return m;
}

console.log('A pump.fun-style coin');
const coin = await t22Mint([[ExtensionType.MetadataPointer, (m) => createInitializeMetadataPointerInstruction(m, maker.publicKey, m, T22)]]);
await tokenMetadataInitializeWithRentTransfer(conn, maker, coin, maker.publicKey, maker, 'Test Coin', 'TEST', 'https://example.invalid/test.json', [], { commitment: 'confirmed' }, T22);
const coinAta = ataAddress(maker.publicKey, coin, T22);
await send(conn, [
  createAtaIdempotent(maker.publicKey, maker.publicKey, coin, T22),
  createMintToInstruction(coin, coinAta, maker.publicKey, 1_000_000_000n * 10n ** 6n, [], T22),
  createSetAuthorityInstruction(coin, maker.publicKey, AuthorityType.MintTokens, null, [], T22),
], [maker]);
const info = await conn.getAccountInfo(coin, 'confirmed');
const types = []; for (let o = 166; o + 4 <= info.data.length;) { const t = info.data.readUInt16LE(o); if (!t) break; types.push(t); o += 4 + info.data.readUInt16LE(o + 2); }
check(info.owner.equals(T22) && types.join() === '18,19', `the coin is Token-2022 with extensions ${types.join(', ')} (metadata pointer, metadata), like a pump.fun coin`);

console.log('Refused mints');
const other = Keypair.generate().publicKey;
const bad = [
  ['transfer fee', ExtensionType.TransferFeeConfig, (m) => createInitializeTransferFeeConfigInstruction(m, maker.publicKey, maker.publicKey, 100, 1_000_000n, T22)],
  ['permanent delegate', ExtensionType.PermanentDelegate, (m) => createInitializePermanentDelegateInstruction(m, other, T22)],
  ['transfer hook', ExtensionType.TransferHook, (m) => createInitializeTransferHookInstruction(m, maker.publicKey, other, T22)],
  ['non-transferable', ExtensionType.NonTransferable, (m) => createInitializeNonTransferableMintInstruction(m, T22)],
  ['close authority', ExtensionType.MintCloseAuthority, (m) => createInitializeMintCloseAuthorityInstruction(m, maker.publicKey, T22)],
  ['interest-bearing', ExtensionType.InterestBearingConfig, (m) => createInitializeInterestBearingMintInstruction(m, maker.publicKey, 500, T22)],
  ['default frozen accounts', ExtensionType.DefaultAccountState, (m) => createInitializeDefaultAccountStateInstruction(m, AccountState.Frozen, T22), { freeze: maker.publicKey }],
];
for (const [name, type, ix, opt] of bad) {
  const m = await t22Mint([[type, ix]], opt);
  await rejects(send(conn, [initPoolIx({ creator: creator.publicKey, authority: auth.publicKey, mintA: m, mintB: WSOL, timelock: 10n, genome: GENOME, cert: CERT, progA: T22 })], [creator]), WRONG, `open a pool of a Token-2022 coin with a ${name}`);
}
const init = () => initPoolIx({ creator: creator.publicKey, authority: auth.publicKey, mintA: coin, mintB: WSOL, timelock: 10n, genome: GENOME, cert: CERT, progA: T22 });
await rejects(send(conn, [withKeys(init(), (k) => k.slice(0, -1))], [creator]), WRONG, 'open the coin pool without the Token-2022 program account');
await rejects(send(conn, [withKeys(init(), (k) => { k[k.length - 1].pubkey = TOKEN_PROGRAM_ID; return k; })], [creator]), WRONG, 'open the coin pool with SPL Token in the Token-2022 slot');
await rejects(send(conn, [withKeys(init(), (k) => { k[8].pubkey = T22; return k; })], [creator]), WRONG, 'open the coin pool with Token-2022 in the SPL Token slot');

console.log('The coin/SOL pool');
await send(conn, [init()], [creator]);
const pool = poolAddress(coin, WSOL), lp = lpAddress(pool);
const [vA, vB, lpInfo] = await conn.getMultipleAccountsInfo([vaultAddress(pool, coin), vaultAddress(pool, WSOL), lp], 'confirmed');
check(vA?.owner.equals(T22) && vB?.owner.equals(TOKEN_PROGRAM_ID) && lpInfo?.owner.equals(TOKEN_PROGRAM_ID), 'coin vault is a Token-2022 account; SOL vault and share mint are SPL Token');

// first liquidity: 100M coins and 5 SOL
const wsolAta = ataAddress(maker.publicKey, WSOL);
async function seed(mint, prog, lpMint) {
  await send(conn, [
    createAtaIdempotent(maker.publicKey, maker.publicKey, WSOL),
    SystemProgram.transfer({ fromPubkey: maker.publicKey, toPubkey: wsolAta, lamports: 5e9 }),
    createSyncNativeInstruction(wsolAta),
    createAtaIdempotent(maker.publicKey, maker.publicKey, lpMint),
    addLiquidityIx({ user: maker.publicKey, mintA: mint, mintB: WSOL, maxA: 100_000_000n * 10n ** 6n, maxB: 5_000_000_000n, minShares: 1n, progA: prog }),
  ], [maker]);
  return BigInt((await conn.getTokenAccountBalance(ataAddress(maker.publicKey, lpMint), 'confirmed')).value.amount);
}
check((await seed(coin, T22, lp)) > 0n, 'first liquidity: shares minted for coins held in a Token-2022 account');

const sw = () => swapIx({ user: maker.publicKey, mintA: coin, mintB: WSOL, dir: 'a2b', amountIn: 1_000_000n * 10n ** 6n, minOut: 0n, progA: T22 });
await rejects(send(conn, [withKeys(sw(), (k) => k.slice(0, -1))], [maker]), WRONG, 'swap without the Token-2022 program account');
await rejects(send(conn, [withKeys(sw(), (k) => { k[k.length - 1].pubkey = SystemProgram.programId; return k; })], [maker]), WRONG, 'swap with another program in the Token-2022 slot');
await rejects(send(conn, [withKeys(sw(), (k) => { k[4].pubkey = ataAddress(maker.publicKey, coin); return k; })], [maker]), ['0x', 'invalid account', 'not exist', 'AccountNotFound', 'owner'], 'swap from an SPL Token address of the Token-2022 coin');
const before = BigInt((await conn.getTokenAccountBalance(wsolAta, 'confirmed')).value.amount);
await send(conn, [sw()], [maker]);
check(BigInt((await conn.getTokenAccountBalance(wsolAta, 'confirmed')).value.amount) > before, 'sell coins for SOL straight through the program');

console.log('The SPL Token pool still works');
const user = auth.publicKey;
const mA = new PublicKey(dep.mintA), mB = new PublicKey(dep.mintB);
await mintTo(conn, auth, mA, ataAddress(user, mA), keypair('faucet'), 10n ** 9n);
const csw = () => swapIx({ user, mintA: mA, mintB: mB, dir: 'a2b', amountIn: 1_000_000n, minOut: 0n });
await send(conn, [csw()], [auth]);
check(true, 'SPL Token pool: swap as before (no extra account)');
await send(conn, [withKeys(csw(), (k) => [...k, { pubkey: T22, isSigner: false, isWritable: false }])], [auth]);
check(true, 'SPL Token pool: swap with the Token-2022 account appended');

// an SPL Token coin against SOL, opened and seeded the same way
const plain = await createMint(conn, maker, maker.publicKey, null, 6);
await send(conn, [createAtaIdempotent(maker.publicKey, maker.publicKey, plain), createMintToInstruction(plain, ataAddress(maker.publicKey, plain), maker.publicKey, 1_000_000_000n * 10n ** 6n)], [maker]);
await send(conn, [initPoolIx({ creator: creator.publicKey, authority: auth.publicKey, mintA: plain, mintB: WSOL, timelock: 10n, genome: GENOME, cert: CERT })], [creator]);
const plainPool = poolAddress(plain, WSOL);
check((await seed(plain, TOKEN_PROGRAM_ID, lpAddress(plainPool))) > 0n, 'SPL Token coin/SOL pool: opened and seeded');

// the site's wallet code on each coin/SOL pool, as the mainnet site would build it
for (const [name, mint, prog, pl] of [['Token-2022', coin, T22, pool], ['SPL Token', plain, TOKEN_PROGRAM_ID, plainPool]]) {
  const rec = {
    cluster: 'local', programId: dep.programId, pool: pl.toBase58(), mintA: mint.toBase58(), mintB: WSOL.toBase58(), decimalsA: 6, decimalsB: 9,
    tokenProgramA: prog.toBase58(), tokenProgramB: TOKEN_PROGRAM_ID.toBase58(),
    vaultA: vaultAddress(pl, mint).toBase58(), vaultB: vaultAddress(pl, WSOL).toBase58(), lpMint: lpAddress(pl).toBase58(), authority: auth.publicKey.toBase58(), timelockSlots: 10,
  };
  const file = join(ROOT, 'data', `deployment.local.${pl.toBase58().slice(0, 8)}.json`);
  writeFileSync(file, JSON.stringify(rec, null, 1));
  console.log(`\nThe site's wallet on the ${name} coin/SOL pool`);
  const r = spawnSync('node', ['tests/wsol-local.mjs', file], { cwd: ROOT, stdio: 'inherit' });
  check(r.status === 0, `site wallet: buy, sell, deposit and withdraw on the ${name} coin/SOL pool`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
