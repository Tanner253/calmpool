// Simulate pump.fun curve buys and sells for the Eidos coin against mainnet (simulateTransaction with
// signature checks off: nothing is signed or sent), and compare each result with client/pumpcurve.mjs.
//   EIDOS_CLUSTER=mainnet node tools/pump-sim.mjs [buyer] [seller]
import { readFileSync } from 'node:fs';
import { Connection, PublicKey, Transaction, VersionedTransaction, ComputeBudgetProgram } from '@solana/web3.js';
import * as P from '../client/pumpcurve.mjs';
import { createAtaIdempotent, TOKEN_2022_PROGRAM_ID } from '../client/eidos.mjs';

const url = readFileSync(new URL('../keys/rpc.mainnet.txt', import.meta.url), 'utf8').split(/\s+/).find((x) => /^https:/.test(x));
const conn = new Connection(url, 'confirmed');
const dep = JSON.parse(readFileSync(new URL('../data/deployment.mainnet.json', import.meta.url), 'utf8'));
const mint = new PublicKey(dep.mintA.endsWith('pump') ? dep.mintA : dep.mintB);
const tokenProgram = TOKEN_2022_PROGRAM_ID;

export async function readState() {
  const [g, c, f, m] = await conn.getMultipleAccountsInfo([P.PDA.global(), P.PDA.curve(mint), P.PDA.feeConfig(), mint], 'confirmed');
  const mintSupply = m.data.readBigUInt64LE(36);
  return P.curveState({ globalData: g.data, curveData: c.data, feeConfigData: f?.data, mintSupply });
}

async function simulate(user, ixs, watch) {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ...ixs);
  tx.feePayer = user;
  tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash;
  const v = new VersionedTransaction(tx.compileMessage());
  const pre = await conn.getMultipleAccountsInfo(watch, 'confirmed');
  const sim = await conn.simulateTransaction(v, { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed', accounts: { encoding: 'base64', addresses: watch.map(String) } });
  return { err: sim.value.err, logs: sim.value.logs, units: sim.value.unitsConsumed, pre, post: sim.value.accounts };
}
const tokAmt = (info) => (info ? Buffer.from(info.data[0] ?? info.data, info.data[0] ? 'base64' : undefined).readBigUInt64LE(64) : 0n);
const lamports = (info) => BigInt(info?.lamports ?? 0);

const s = await readState();
const fees = P.curveFeeBps(s);
console.log(`curve: complete=${s.curve.complete} mayhem=${s.curve.mayhem} cashback=${s.curve.cashback} fees protocol ${fees.protocol} + creator ${fees.creator} bps; ${s.feeRecipients.length} fee recipients, ${s.buybackRecipients.length} buyback`);
const pick = (l) => l[Math.floor(Math.random() * l.length)];
const base = { mint, tokenProgram, creator: s.creator, cashback: s.cashback };

const buyer = new PublicKey(process.argv[2] || s.feeRecipients[0].toBase58());
const ata = P.PDA.userAta(buyer, mint, tokenProgram);
for (const solIn of [1_000_003n, 10_000_000n, 37_777_777n, 120_000_001n]) {
  const st = await readState(); // fresh, so a trade in between cannot skew the comparison
  const want = P.quoteBuy(st, solIn);
  const b = await simulate(buyer, [createAtaIdempotent(buyer, buyer, mint, tokenProgram), P.buyIx({ ...base, user: buyer, feeRecipient: pick(st.feeRecipients), buybackRecipient: pick(st.buybackRecipients), solIn, minOut: 1n })], [ata, buyer]);
  const got = b.post ? tokAmt(b.post[0]) - (b.pre[0] ? b.pre[0].data.readBigUInt64LE(64) : 0n) : null;
  const spent = b.post ? lamports(b.pre[1]) - lamports(b.post[1]) : null;
  console.log(`buy ${solIn} lamports: err=${JSON.stringify(b.err)} units=${b.units} quoted ${want} got ${got} ${got === want ? 'EXACT' : `(diff ${got - want})`}; wallet spent ${spent}`);
  if (b.err) console.log(b.logs.slice(-8).join('\n'));
}

if (process.argv[3]) {
  const seller = new PublicKey(process.argv[3]);
  const sAta = P.PDA.userAta(seller, mint, tokenProgram);
  const held = (await conn.getAccountInfo(sAta, 'confirmed'))?.data.readBigUInt64LE(64) ?? 0n;
  const amount = held < 100_000_000_000n ? held / 2n : 100_000_000_000n;
  const wantSol = P.quoteSell(s, amount);
  const r = await simulate(seller, [P.sellIx({ ...base, user: seller, feeRecipient: pick(s.feeRecipients), buybackRecipient: pick(s.buybackRecipients), amount, minOut: wantSol })], [sAta, seller]);
  const gotSol = r.post ? lamports(r.post[1]) - lamports(r.pre[1]) : null;
  console.log(`sell ${amount} units: err=${JSON.stringify(r.err)} units=${r.units} quoted ${wantSol} lamports, wallet changed by ${gotSol} (includes the 5,000-lamport fee only when sent)`);
  if (r.err) console.log(r.logs.slice(-12).join('\n'));
}
