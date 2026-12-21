// Liquidity end to end on devnet, through the site's own wallet code (site-src/wallet.mjs built as the devnet
// site is): a wallet that never held the coin gets the no-coin code; add; position; withdraw half with the
// coin account closed first (the withdrawal must open it again); withdraw the rest. Every amount must equal
// the exact quote in client/math.mjs, the wrapped-SOL account must be gone after each step, and SOL comes
// back as native SOL. Spends a little devnet SOL from keys/faucet.json (the faucet, mint authority of the
// test coin), and sends what is left back to it.
//   node tests/lp-devnet.mjs
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { ataAddress, createAtaIdempotent, lpAddress } from '../client/eidos.mjs';
import { decodePool } from '../client/state.mjs';
import { addLiquidity, removeLiquidity, sharesPart } from '../client/math.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RPC = readFileSync(join(ROOT, 'keys', 'rpc.devnet.txt'), 'utf8').split('\n').map((s) => s.trim()).find((s) => /^https:\/\//.test(s)) || 'https://api.devnet.solana.com';
const dep = { ...JSON.parse(readFileSync(join(ROOT, 'web', 'data', 'deployment.json'), 'utf8')) };
if (dep.cluster !== 'devnet') throw new Error('web/data/deployment.json is not the devnet record');
const out = join(ROOT, 'data', 'cache', 'wallet-devnet-node.mjs');
mkdirSync(dirname(out), { recursive: true });
await build({ entryPoints: [join(ROOT, 'site-src', 'wallet.mjs')], outfile: out, bundle: true, format: 'esm', platform: 'node', target: ['node20'], define: { __EIDOS_DEPLOYMENT__: JSON.stringify(dep), __DEV__: 'true' }, logLevel: 'warning', banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" } });
const W = await import(pathToFileURL(out).href + `?t=${Date.now()}`);

const conn = new Connection(RPC, 'confirmed');
const faucet = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(ROOT, 'keys', 'faucet.json'), 'utf8'))));
const TOKEN = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const mintA = new PublicKey(dep.mintA), POOL = new PublicKey(dep.pool), LP = lpAddress(POOL, new PublicKey(dep.programId)), WSOL = new PublicKey(dep.mintB);
const send = async (ixs, payer, signers = []) => { const tx = new Transaction().add(...ixs); tx.feePayer = payer.publicKey; tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash; tx.sign(payer, ...signers); const s = await conn.sendRawTransaction(tx.serialize()); await conn.confirmTransaction(s, 'confirmed'); return s; };
const tokIx = (data, keys) => new TransactionInstruction({ programId: TOKEN, keys, data: Buffer.from(data) });
const u64le = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return [...b]; };
const tok = async (a) => { try { return BigInt((await conn.getTokenAccountBalance(a, 'confirmed')).value.amount); } catch { return null; } };
const poolNow = async () => decodePool((await conn.getAccountInfo(POOL, 'confirmed')).data).pool;
let pass = 0, fail = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}`); if (c) pass++; else fail++; };
const txs = {};

// the test wallet's key is kept in data/cache until the end, so its devnet SOL can be recovered if a step stops
const kp = Keypair.generate();
writeFileSync(join(ROOT, 'data', 'cache', 'lp-devnet-wallet.json'), JSON.stringify(Array.from(kp.secretKey)));
const user = kp.publicKey;
const wallet = { kind: 'test key', burner: false, publicKey: user.toBase58(), async sign(tx) { tx.partialSign(kp); return tx; } };
const run = async (action) => W.signAndSend({ rpc: RPC, wallet, prepared: await W.prepareAction({ rpc: RPC, wallet, action }) });
const coinAta = ataAddress(user, mintA), lpAta = ataAddress(user, LP), wsolAta = ataAddress(user, WSOL);

try {
  // 1. a wallet that never held the coin: a plain code, not "not enough SOL"
  const stranger = { ...wallet, publicKey: Keypair.generate().publicKey.toBase58() };
  const codeOf = async (action, w) => { try { await W.prepareAction({ rpc: RPC, wallet: w, action }); return 'none'; } catch (e) { return e.code; } };
  ok((await codeOf({ kind: 'add', maxA: 1000n, maxB: 1000n, minShares: 1n }, stranger)) === 'no-coin', 'add from a wallet with no coin account: code no-coin');
  ok((await codeOf({ kind: 'remove', shares: 1000n, minA: 0n, minB: 0n }, stranger)) === 'no-shares', 'withdraw from a wallet with no shares: code no-shares');
  ok((await codeOf({ kind: 'swap', dir: 'a2b', amountIn: 1000n, minOut: 1n }, stranger)) === 'no-coin', 'sell from a wallet with no coin account: code no-coin');

  // fund: 0.03 devnet SOL and 2,000,000 test coins, as the site's faucet does
  await send([SystemProgram.transfer({ fromPubkey: faucet.publicKey, toPubkey: user, lamports: 30_000_000 }), createAtaIdempotent(faucet.publicKey, user, mintA, TOKEN), tokIx([7, ...u64le(2_000_000_000_000n)], [{ pubkey: mintA, isSigner: false, isWritable: true }, { pubkey: coinAta, isSigner: false, isWritable: true }, { pubkey: faucet.publicKey, isSigner: true, isWritable: false }])], faucet);

  // 2. add 0.005 SOL and the matching coin (about half the faucet's coins at the pool's price), quoted exactly
  let p = await poolNow();
  const maxB = 5_000_000n, coins = (maxB * p.ra) / p.rb, maxA = coins + coins / 100n;
  const q = addLiquidity(p, maxA, maxB);
  const [solBefore, coinBefore] = [await conn.getBalance(user, 'confirmed'), await tok(coinAta)];
  txs.add = await run({ kind: 'add', maxA, maxB, minShares: (q.shares * 98n) / 100n });
  const shares = await tok(lpAta);
  ok(shares === q.shares, `add: ${shares} shares, exactly the quote`);
  ok(coinBefore - (await tok(coinAta)) === q.aIn, `add: paid ${q.aIn} coin units, exactly the quote`);
  ok(!(await conn.getAccountInfo(wsolAta, 'confirmed')), 'add: the wrapped-SOL account is closed again');
  const solPaid = solBefore - (await conn.getBalance(user, 'confirmed'));
  const lpRent = await conn.getMinimumBalanceForRentExemption(165);
  ok(BigInt(solPaid) >= q.bIn && BigInt(solPaid) <= q.bIn + BigInt(lpRent) + 20_000n, `add: SOL out ${solPaid} = ${q.bIn} to the pool + the share account's rent + fees`);

  // 3. position: the shares, from the history on chain
  const pos = await W.position(RPC, user.toBase58());
  ok(pos.shares === shares && pos.complete === true && pos.adds === 1 && pos.basisA === q.aIn && pos.basisB === q.bIn, 'position: shares, basis and complete=true from the on-chain history');

  // 4. close the coin account (send its coins back to the faucet first): the withdrawal must open it again
  const left = await tok(coinAta);
  const faucetAta = ataAddress(faucet.publicKey, mintA);
  await send([createAtaIdempotent(user, faucet.publicKey, mintA, TOKEN), tokIx([3, ...u64le(left)], [{ pubkey: coinAta, isSigner: false, isWritable: true }, { pubkey: faucetAta, isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }]), tokIx([9], [{ pubkey: coinAta, isSigner: false, isWritable: true }, { pubkey: user, isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }])], kp);
  ok((await tok(coinAta)) === null, 'the coin account is closed before the withdrawal');

  // 5. withdraw half: exact quote, the coin account opened, SOL back as native SOL
  p = await poolNow();
  const half = sharesPart(shares, 50);
  const r1 = removeLiquidity(p, half, 0n, 0n);
  const sol1 = await conn.getBalance(user, 'confirmed');
  txs.remove = await run({ kind: 'remove', shares: half, minA: (r1.aOut * 98n) / 100n, minB: (r1.bOut * 98n) / 100n });
  ok((await tok(coinAta)) === r1.aOut, `withdraw 50%: the coin account opened again and got ${r1.aOut}, exactly the quote`);
  ok(!(await conn.getAccountInfo(wsolAta, 'confirmed')), 'withdraw 50%: the wrapped-SOL account is closed (SOL is native)');
  const solGot = (await conn.getBalance(user, 'confirmed')) - sol1;
  const ataRent = await conn.getMinimumBalanceForRentExemption(165);
  ok(BigInt(solGot) <= r1.bOut && BigInt(solGot) >= r1.bOut - BigInt(ataRent) - 20_000n, `withdraw 50%: SOL in ${solGot} = ${r1.bOut} from the pool − the coin account's rent − fees`);
  ok((await tok(lpAta)) === shares - half, 'withdraw 50%: half the shares left');

  // 6. withdraw the rest
  p = await poolNow();
  const rest = await tok(lpAta);
  const r2 = removeLiquidity(p, rest, 0n, 0n);
  const coin2 = await tok(coinAta);
  txs.removeAll = await run({ kind: 'remove', shares: rest, minA: (r2.aOut * 98n) / 100n, minB: (r2.bOut * 98n) / 100n });
  ok((await tok(lpAta)) === 0n && (await tok(coinAta)) - coin2 === r2.aOut, 'withdraw all: no shares left, coin exactly the quote');
  const pos2 = await W.position(RPC, user.toBase58());
  ok(pos2.shares === 0n, 'position after withdrawing all: no shares');
} finally {
  // send the test wallet's coins and SOL back to the faucet
  try {
    const ixs = [];
    const c = await tok(coinAta);
    if (c !== null) { if (c > 0n) ixs.push(createAtaIdempotent(user, faucet.publicKey, mintA, TOKEN), tokIx([3, ...u64le(c)], [{ pubkey: coinAta, isSigner: false, isWritable: true }, { pubkey: ataAddress(faucet.publicKey, mintA), isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }])); ixs.push(tokIx([9], [{ pubkey: coinAta, isSigner: false, isWritable: true }, { pubkey: user, isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }])); }
    const l = await tok(lpAta);
    if (l === 0n) ixs.push(tokIx([9], [{ pubkey: lpAta, isSigner: false, isWritable: true }, { pubkey: user, isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }]));
    if (ixs.length) await send(ixs, kp);
    const bal = await conn.getBalance(user, 'confirmed');
    if (bal > 5000) await send([SystemProgram.transfer({ fromPubkey: user, toPubkey: faucet.publicKey, lamports: bal - 5000 })], kp);
    console.log('returned the test wallet\'s coins and SOL to the faucet');
  } catch (e) { console.log(`returning the test wallet's SOL failed (${String(e.message).split('\n')[0]}); its key is in data/cache/lp-devnet-wallet.json`); }
}
console.log('transactions (devnet):', JSON.stringify(txs));
console.log(`lp devnet: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
