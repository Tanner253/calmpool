// A split trade's transaction as the activity history reads it, after graduation: an Eidos swap on
// the $EIDOS pool and a PumpSwap buy or sell of a graduated coin in one transaction from one wallet,
// simulated on mainnet (signature checks off: nothing is signed or sent). The two legs are different
// coins only because $EIDOS has not graduated; the history reads each leg on its own. The simulation's
// logs and inner instructions, shaped as getTransaction ('json') returns them, and what the PumpSwap
// leg moved (the wallet's coin and SOL changes) go to a fixture for tests/pumpswap.mjs.
//   node tools/pumpswap-split-sim.mjs <graduated coin mint> --fixture FILE
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PublicKey, Transaction, TransactionInstruction, SystemProgram, ComputeBudgetProgram, VersionedTransaction } from '@solana/web3.js';
import { connection } from '../loop/lib/chain.mjs';
import { swapIx, createAtaIdempotent, ataAddress, TOKEN_PROGRAM_ID } from '../client/eidos.mjs';
import { ammBuyIx, ammSellIx, WSOL_MINT } from '../client/pumpswap.mjs';
import { ammBuy, ammSell } from '../client/pumpswapmath.mjs';
import { wallets, readAmm } from './pumpswap-sim.mjs';

const ROOT = join(import.meta.dirname, '..');
const conn = connection('mainnet');
const coin = new PublicKey(process.argv[2]);
const fixture = process.argv.includes('--fixture') ? process.argv[process.argv.indexOf('--fixture') + 1] : null;
const DEP = JSON.parse(readFileSync(join(ROOT, 'site', 'data', 'deployment.json'), 'utf8'));
const prog = (p) => new PublicKey(p || TOKEN_PROGRAM_ID.toBase58());
const E = { programId: new PublicKey(DEP.programId), mintA: new PublicKey(DEP.mintA), mintB: new PublicKey(DEP.mintB), progA: prog(DEP.tokenProgramA), progB: prog(DEP.tokenProgramB) };
const eidosCoin = E.mintA.equals(WSOL_MINT) ? E.mintB : E.mintA, eidosCoinProg = E.mintA.equals(WSOL_MINT) ? E.progB : E.progA;
const buyEidos = E.mintA.equals(WSOL_MINT) ? 'a2b' : 'b2a';

const { st, tokenProgram } = await readAmm(coin);
if (!st) throw new Error('no canonical PumpSwap pool');
const { buyer, seller, held } = await wallets(st);
const out = [];
for (const [side, user] of [['buy', buyer], ['sell', seller]]) {
  if (!user) continue;
  for (let i = 0; i < 12; i++) {
    const cur = (await readAmm(coin)).st;
    const wa = ataAddress(user, WSOL_MINT), coinAta = ataAddress(user, coin, tokenProgram);
    const poolIn = 1_000_000n; // 0.001 SOL into the Eidos pool
    const ammIn = side === 'buy' ? 20_000_000n : held / 50n;
    const want = side === 'buy' ? ammBuy(cur, ammIn) : ammSell(cur, ammIn);
    const leg = { user, mint: coin, baseTokenProgram: tokenProgram, pool: cur.poolKey, baseVault: cur.baseVault, quoteVaultKey: cur.quoteVaultKey, buybackAccount: cur.buybackAccounts[0] };
    const wrap = poolIn + (side === 'buy' ? ammIn : 0n);
    const t = Buffer.alloc(12); t.writeUInt32LE(2, 0); t.writeBigUInt64LE(wrap, 4);
    const tx = new Transaction().add(
      ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }),
      createAtaIdempotent(user, user, eidosCoin, eidosCoinProg), createAtaIdempotent(user, user, coin, tokenProgram), createAtaIdempotent(user, user, WSOL_MINT),
      new TransactionInstruction({ programId: SystemProgram.programId, keys: [{ pubkey: user, isSigner: true, isWritable: true }, { pubkey: wa, isSigner: false, isWritable: true }], data: t }),
      new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wa, isSigner: false, isWritable: true }], data: Buffer.from([17]) }),
      swapIx({ user, ...E, dir: buyEidos, amountIn: poolIn, minOut: 0n }),
      side === 'buy' ? ammBuyIx({ ...leg, solIn: ammIn, minOut: 1n }) : ammSellIx({ ...leg, amount: ammIn, minOut: 1n }),
    );
    tx.feePayer = user;
    tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash;
    const msg = tx.compileMessage();
    const watch = [coinAta.toBase58(), wa.toBase58()];
    const preCoin = BigInt((await conn.getTokenAccountBalance(coinAta, 'confirmed').catch(() => ({ value: { amount: '0' } }))).value.amount);
    const preW = BigInt((await conn.getTokenAccountBalance(wa, 'confirmed').catch(() => ({ value: { amount: '0' } }))).value.amount);
    const sim = (await conn._rpcRequest('simulateTransaction', [Buffer.from(new VersionedTransaction(msg).serialize()).toString('base64'), { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed', innerInstructions: true, accounts: { encoding: 'base64', addresses: watch } }])).result.value;
    if (sim.err) { console.log(JSON.stringify(sim.err), (sim.logs || []).slice(-6).join('\n')); break; }
    const amt = (a) => (a ? Buffer.from(a.data[0], 'base64').readBigUInt64LE(64) : 0n);
    const dCoin = amt(sim.accounts[0]) - preCoin, dW = amt(sim.accounts[1]) - preW;
    // the PumpSwap leg alone moved the coin; wrapped SOL moved by the wrap, the pool leg and PumpSwap
    const ammSol = side === 'buy' ? -(dW - wrap + poolIn) : dW + poolIn - wrap;
    const after = (await readAmm(coin)).st;
    const exact = side === 'buy' ? dCoin === want : ammSol === want;
    if (!exact && (after.baseReserve !== cur.baseReserve || after.quoteVault !== cur.quoteVault)) continue;
    // the transaction as getTransaction ('json') returns it: the message's keys and the meta
    const shaped = { slot: 0, blockTime: 0, transaction: { message: { accountKeys: msg.accountKeys.map(String), header: msg.header, instructions: msg.instructions.map((ix) => ({ programIdIndex: ix.programIdIndex, accounts: ix.accounts, data: ix.data })) }, signatures: ['sim'] }, meta: { err: null, logMessages: sim.logs, innerInstructions: sim.innerInstructions, loadedAddresses: { writable: [], readonly: [] } } };
    out.push({ side, user: user.toBase58(), pool: cur.poolKey.toBase58(), ammIn: String(ammIn), quoted: String(want), coinMoved: String(side === 'buy' ? dCoin : -dCoin), ammSol: String(ammSol), exact, tx: shaped });
    console.log(JSON.stringify({ side, quoted: String(want), coinMoved: String(side === 'buy' ? dCoin : -dCoin), ammSol: String(ammSol), exact, units: sim.unitsConsumed, inner: (sim.innerInstructions || []).length }));
    break;
  }
}
if (fixture) { writeFileSync(fixture, `${JSON.stringify({ mint: coin.toBase58(), takenAt: new Date().toISOString(), splits: out }, null, 1)}\n`); console.log(`fixture: ${fixture}`); }
