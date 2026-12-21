// Simulate PumpSwap buys and sells of a graduated pump.fun coin against mainnet (simulateTransaction
// with signature checks off: nothing is signed or sent) and compare each with client/pumpswapmath.mjs.
// Each transaction is built as the site builds a PumpSwap leg and passes the site's allowlist first.
//   node tools/pumpswap-sim.mjs <graduated coin mint> [buy lamports] [--fixture FILE]
// --fixture writes the accounts each side was quoted from and what the simulation returned, for the
// offline test (tests/pumpswap.mjs) to recompute exactly.
import { PublicKey, Transaction, VersionedTransaction, ComputeBudgetProgram, SystemProgram, TransactionInstruction } from '@solana/web3.js';
import { connection } from '../loop/lib/chain.mjs';
import { AMM_PDA, ammState, ammBuyIx, ammSellIx, WSOL_MINT } from '../client/pumpswap.mjs';
import { ammBuy, ammSell, ammFeeBps } from '../client/pumpswapmath.mjs';
import { decodeCurve } from '../client/pumpmath.mjs';
import { createAtaIdempotent, ataAddress, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '../client/eidos.mjs';
import { checkEidosTx } from '../site-src/allowlist.mjs';

const conn = connection('mainnet');
const mint = new PublicKey(process.argv[2]);
const buyLamports = BigInt(/^\d+$/.test(process.argv[3] || '') ? process.argv[3] : 50_000_000);
const fixtureAt = process.argv.indexOf('--fixture');
const fixture = fixtureAt > 0 ? process.argv[fixtureAt + 1] : null;
const PUMP = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P');
const tokAmt = (a) => (a ? Buffer.from(a.data[0], 'base64').readBigUInt64LE(64) : 0n);

export async function readAmm(m = mint) {
  const poolKey = AMM_PDA.canonicalPool(m);
  const curveKey = PublicKey.findProgramAddressSync([Buffer.from('bonding-curve'), m.toBuffer()], PUMP)[0];
  const [p, g, f, mi, c] = await conn.getMultipleAccountsInfo([poolKey, AMM_PDA.global(), AMM_PDA.feeConfig(), m, curveKey], 'confirmed');
  if (!p) return { complete: c ? decodeCurve(c.data).complete : null, st: null, tokenProgram: mi?.owner };
  const [bv, qv] = await conn.getMultipleAccountsInfo([new PublicKey(p.data.subarray(139, 171)), new PublicKey(p.data.subarray(171, 203))], 'confirmed');
  const st = ammState({ mint: m, poolKey, poolData: p.data, globalData: g.data, feeConfigData: f?.data, baseReserve: bv.data.readBigUInt64LE(64), quoteVault: qv.data.readBigUInt64LE(64), mintSupply: mi.data.readBigUInt64LE(36) });
  if (st) st.raw = { pool: poolKey.toBase58(), poolData: p.data.toString('base64'), globalData: g.data.toString('base64'), feeConfigData: f ? f.data.toString('base64') : null, baseReserve: String(st.baseReserve), quoteVault: String(st.quoteVault), mintSupply: String(st.mintSupply) };
  return { complete: c ? decodeCurve(c.data).complete : null, st, tokenProgram: mi.owner };
}

async function simulate(payer, ixs, watch) {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = payer;
  tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash;
  const sim = await conn.simulateTransaction(new VersionedTransaction(tx.compileMessage()), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed', accounts: { encoding: 'base64', addresses: watch.map(String) } });
  return { tx, err: sim.value.err, logs: sim.value.logs, post: sim.value.accounts, units: sim.value.unitsConsumed };
}

/** A wallet that has traded the pool lately (for its SOL) and one that holds the coin. */
export async function wallets(st) {
  const sigs = await conn.getSignaturesForAddress(st.poolKey, { limit: 25 });
  let buyer = null;
  for (const s of sigs.filter((x) => !x.err)) {
    const t = await conn.getTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }).catch(() => null); // newer transaction versions: skipped
    const k = (t?.transaction.message.staticAccountKeys || [])[0];
    if (k && (await conn.getBalance(k)) > Number(buyLamports) + 50_000_000) { buyer = k; break; }
  }
  const big = await conn.getTokenLargestAccounts(mint);
  let seller = null, held = 0n;
  for (const a of big.value) {
    const info = await conn.getParsedAccountInfo(a.address);
    const owner = new PublicKey(info.value.data.parsed.info.owner);
    if (PublicKey.isOnCurve(owner.toBytes()) && (await conn.getBalance(owner)) > 10_000_000) { seller = owner; held = BigInt(info.value.data.parsed.info.tokenAmount.amount); break; }
  }
  // no recent trader with the SOL: the holder, if it has enough
  if (!buyer && seller && (await conn.getBalance(seller)) > Number(buyLamports) + 50_000_000) buyer = seller;
  return { buyer, seller, held };
}

const wrapIxs = (user, lamports) => {
  const wa = ataAddress(user, WSOL_MINT);
  const t = Buffer.alloc(12); t.writeUInt32LE(2, 0); t.writeBigUInt64LE(lamports, 4);
  return [new TransactionInstruction({ programId: SystemProgram.programId, keys: [{ pubkey: user, isSigner: true, isWritable: true }, { pubkey: wa, isSigner: false, isWritable: true }], data: t }),
    new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wa, isSigner: false, isWritable: true }], data: Buffer.from([17]) })];
};
const closeIx = (user) => new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: ataAddress(user, WSOL_MINT), isSigner: false, isWritable: true }, { pubkey: user, isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }], data: Buffer.from([9]) });

// the same pool state before and after a simulation: the quote and the simulation saw one state
const sameState = (a, b) => a && b && a.baseReserve === b.baseReserve && a.quoteVault === b.quoteVault;
async function steady(fn) {
  for (let i = 0; i < 6; i++) {
    const a = (await readAmm()).st;
    const r = await fn(a);
    const b = (await readAmm()).st;
    if (sameState(a, b)) return r;
  }
  throw new Error('the pool kept trading during every attempt');
}

export async function run() {
  const { complete, st, tokenProgram } = await readAmm();
  if (!st) throw new Error(`no canonical PumpSwap pool to trade (curve complete: ${complete})`);
  const fb = ammFeeBps(st);
  console.log(`curve complete: ${complete}; canonical pool ${st.poolKey.toBase58()}; fees lp ${fb.lp} + protocol ${fb.protocol} + creator ${fb.creator} = ${fb.total} bps`);
  const { buyer, seller, held } = await wallets(st);
  const results = [];
  const expectFor = (user) => ({ user, programId: new PublicKey('11111111111111111111111111111112'), mintA: mint, mintB: WSOL_MINT, progA: tokenProgram, progB: TOKEN_PROGRAM_ID,
    amm: { mint, baseTokenProgram: tokenProgram, pool: st.poolKey, baseVault: st.baseVault, quoteVaultKey: st.quoteVaultKey, buybackAccounts: st.buybackAccounts } });
  const leg = (user) => ({ user, mint, baseTokenProgram: tokenProgram, pool: st.poolKey, baseVault: st.baseVault, quoteVaultKey: st.quoteVaultKey, buybackAccount: st.buybackAccounts[0] });
  const budget = [ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 })];
  if (buyer) await steady(async (st) => {
    const want = ammBuy(st, buyLamports);
    const coinAta = ataAddress(buyer, mint, tokenProgram);
    const setup = [createAtaIdempotent(buyer, buyer, mint, tokenProgram), createAtaIdempotent(buyer, buyer, WSOL_MINT, TOKEN_PROGRAM_ID), ...wrapIxs(buyer, buyLamports)];
    const buy = ammBuyIx({ ...leg(buyer), solIn: buyLamports, minOut: (want * 99n) / 100n });
    const pre = tokAmt((await conn.getAccountInfo(coinAta, 'confirmed')) && { data: [(await conn.getAccountInfo(coinAta)).data.toString('base64')] });
    const full = await simulate(buyer, [...budget, ...setup, buy, closeIx(buyer)], [coinAta]);
    const checked = checkEidosTx(full.tx, expectFor(buyer));
    const got = tokAmt(full.post?.[0]) - pre;
    results.splice(0, results.length, ...results.filter((x) => x.side !== 'buy'));
    results.push({ side: 'buy', in: String(buyLamports), quoted: String(want), simulated: String(got), exact: got === want, err: full.err, units: full.units, allowlist: checked.kind, state: st.raw });
    if (full.err) console.log(full.logs?.slice(-8).join('\n'));
  });
  if (seller && held > 0n) await steady(async (st) => {
    const amount = held / 20n > 0n ? held / 20n : held;
    const want = ammSell(st, amount);
    const wa = ataAddress(seller, WSOL_MINT);
    const waInfo = await conn.getAccountInfo(wa, 'confirmed');
    const pre = waInfo ? waInfo.data.readBigUInt64LE(64) : 0n;
    const sell = ammSellIx({ ...leg(seller), amount, minOut: (want * 99n) / 100n });
    // the exact build (closed back to the wallet) for the allowlist and the program, then the same
    // trade left unclosed to read what landed in the wrapped-SOL account
    const full = await simulate(seller, [...budget, createAtaIdempotent(seller, seller, WSOL_MINT, TOKEN_PROGRAM_ID), sell, closeIx(seller)], []);
    const checked = checkEidosTx(full.tx, expectFor(seller));
    const open = await simulate(seller, [...budget, createAtaIdempotent(seller, seller, WSOL_MINT, TOKEN_PROGRAM_ID), sell], [wa]);
    const got = tokAmt(open.post?.[0]) - pre;
    results.splice(0, results.length, ...results.filter((x) => x.side !== 'sell'));
    results.push({ side: 'sell', in: String(amount), quoted: String(want), simulated: String(got), exact: got === want, err: full.err, units: full.units, allowlist: checked.kind, state: st.raw });
    if (full.err) console.log(full.logs?.slice(-8).join('\n'));
  });
  return results;
}

if (process.argv[1] && process.argv[1].endsWith('pumpswap-sim.mjs')) {
  const r = await run();
  for (const { state, ...x } of r) console.log(JSON.stringify(x));
  if (fixture) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(fixture, `${JSON.stringify({ mint: mint.toBase58(), takenAt: new Date().toISOString(), trades: r }, null, 1)}\n`);
    console.log(`fixture: ${fixture}`);
  }
  if (r.length < 2 || r.some((x) => !x.exact || x.err)) process.exitCode = 1;
}
