// The wallet bundle (built to site/assets/wallet.js, loaded only when someone trades).
//
// What the site asks of a wallet, and nothing else:
//   - connect, only when you click a wallet's button (never silently, never on page load)
//   - disconnect, when you click Disconnect
//   - signTransaction on one swap, deposit or withdrawal at a time, on the network the site was built
//     for (solana:devnet or solana:mainnet), after you confirm a plain-words preview on the page. The
//     transaction is checked against a strict allowlist (allowlist.mjs) before the wallet sees it and
//     again after it signs; we send it ourselves to the site's RPC.
// On devnet only: a burner, a throwaway key kept in this browser's localStorage. It signs only after
// the same preview, and holds nothing of value. A mainnet build has no burner.
import { ownLogs } from './logs.mjs';
import { Buffer } from 'buffer';
import { Connection, PublicKey, Transaction, Keypair, ComputeBudgetProgram, TransactionInstruction, VersionedTransaction } from '@solana/web3.js';
import { swapIx, addLiquidityIx, removeLiquidityIx, createAtaIdempotent, ataAddress, poolAddress, lpAddress, vaultAddress, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '../client/eidos.mjs';
import { checkEidosTx, sameAct, COMPUTE_BUDGET_ID, WSOL_MINT, LIMITS } from './allowlist.mjs';
import { PDA as PUMP_PDA, curveState, buyIx as curveBuyIx, sellIx as curveSellIx } from '../client/pumpcurve.mjs';
import { AMM_PDA, ammState, ammBuyIx, ammSellIx } from '../client/pumpswap.mjs';
import { ammKeysOf, tokenAmountOf, mintSupplyOf } from '../client/pumpswapmath.mjs';

if (!globalThis.Buffer) globalThis.Buffer = Buffer;

/* global __EIDOS_DEPLOYMENT__ */
const DEP = __EIDOS_DEPLOYMENT__; // baked in at build time: the page cannot change what is allowed
/* global __EIDOS_PUMP__ */
const PUMP = typeof __EIDOS_PUMP__ !== 'undefined' ? __EIDOS_PUMP__ : null; // the coin's pump.fun curve (mainnet)
// each token's program: SPL Token, or Token-2022 when the record says so (pump.fun coins are Token-2022)
const progOfRecord = (p) => (p === TOKEN_2022_PROGRAM_ID.toBase58() ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID);
const EXPECT = {
  programId: new PublicKey(DEP.programId), mintA: new PublicKey(DEP.mintA), mintB: new PublicKey(DEP.mintB),
  progA: progOfRecord(DEP.tokenProgramA), progB: progOfRecord(DEP.tokenProgramB),
};
const progOf = (m) => (m.equals(EXPECT.mintA) ? EXPECT.progA : m.equals(EXPECT.mintB) ? EXPECT.progB : TOKEN_PROGRAM_ID);
const ataOf = (user, m) => ataAddress(user, m, progOf(m));
const POOL = poolAddress(EXPECT.mintA, EXPECT.mintB, EXPECT.programId);
const LP = lpAddress(POOL, EXPECT.programId);
const SYSTEM_ID = new PublicKey('11111111111111111111111111111111');
const MAINNET = DEP.cluster === 'mainnet';
const NET = MAINNET ? 'Solana mainnet' : 'Solana devnet';
const CHAIN = MAINNET ? 'solana:mainnet' : 'solana:devnet';
const BURNER = 'calm.devnet.burner.v1';
const CU_LIMIT = 80_000;
const CU_LIMIT_SOL = 120_000; // wrapping and unwrapping SOL adds a transfer, a sync and a close
// Mainnet priority fee, micro-lamports per compute unit: about the 75th percentile of what recent slots
// charged to write these accounts (getRecentPrioritizationFees), never below PRIORITY_FLOOR and never above
// the allowlist's cap. At the cap a 320,000-unit route pays 0.00032 SOL. Devnet pays none.
const PRIORITY_FLOOR = 50_000;
async function priorityFor(conn, accounts) {
  if (!MAINNET) return 0;
  try {
    const fees = (await conn.getRecentPrioritizationFees({ lockedWritableAccounts: accounts.slice(0, 128) })).map((x) => Number(x.prioritizationFee) || 0).sort((a, b) => a - b);
    const p75 = fees.length ? fees[Math.min(fees.length - 1, Math.floor(fees.length * 0.75))] : 0;
    return Math.min(LIMITS.maxMicroLamports, Math.max(PRIORITY_FLOOR, p75));
  } catch {
    return PRIORITY_FLOOR;
  }
}
/** The compute-unit price goes right after the limits (the allowlist reads the budget instructions first). */
async function addPriority(tx, conn, accounts) {
  const fee = await priorityFor(conn, accounts.map((a) => new PublicKey(a)));
  if (fee) tx.instructions.splice(2, 0, ComputeBudgetProgram.setComputeUnitPrice({ microLamports: fee }));
  return fee;
}
const poolWritable = (X) => { const pl = poolAddress(X.mintA, X.mintB, X.programId); return [pl, vaultAddress(pl, X.mintA, X.programId), vaultAddress(pl, X.mintB, X.programId)]; };
const SYMBOL = (m) => (m.equals(EXPECT.mintA) ? DEP.symbolA || 'test A' : m.equals(EXPECT.mintB) ? DEP.symbolB || 'test B' : 'pool share');
// the pool's SOL side, when it has one (mainnet: your coin against SOL); null on devnet's two test tokens
const WSOL = EXPECT.mintA.equals(WSOL_MINT) || EXPECT.mintB.equals(WSOL_MINT) ? WSOL_MINT : null;
// set explicitly, as Phantom recommends. An SPL Token pool loads well under 512 KiB; the Token-2022
// program alone is 1.38 MB on mainnet (2026-12), so a pool with a Token-2022 side gets 4 MiB, leaving
// room for its upgrades (the limit costs 8 compute units per 32 KiB: about 1,000 units)
const LOADED_BYTES = EXPECT.progA.equals(TOKEN_2022_PROGRAM_ID) || EXPECT.progB.equals(TOKEN_2022_PROGRAM_ID) ? 4 << 20 : 512 * 1024;

/* global __EIDOS_POOLS__ */
// The other calm pools (loop/lib/multipool.mjs): the owner opens each one, and the build bakes their
// records in, as it bakes in the $CALM pool's. A page can choose one of them by address, never add one;
// every check below runs unchanged against the chosen pool's program, mints and token programs.
const OTHER = typeof __EIDOS_POOLS__ !== 'undefined' && Array.isArray(__EIDOS_POOLS__) ? __EIDOS_POOLS__ : [];
/** What a pool's transactions must name: the $CALM pool (no pool given), or one of the build's pools. */
export function poolExpect(pool) {
  if (pool == null || String(pool) === POOL.toBase58()) return EXPECT;
  const rec = OTHER.find((p) => p.pool === String(pool));
  if (!rec) throw new Error('Refused to sign: not one of the calm pools this site was built with');
  const e = { programId: EXPECT.programId, mintA: new PublicKey(rec.mint), mintB: new PublicKey(rec.mintB), progA: progOfRecord(rec.tokenProgramA), progB: progOfRecord(rec.tokenProgramB) };
  if (!poolAddress(e.mintA, e.mintB, e.programId).equals(new PublicKey(rec.pool))) throw new Error('Refused to sign: the pool record does not match its address');
  e.symbolA = rec.symbol || 'coin';
  e.symbolB = rec.symbolB || 'SOL';
  return e;
}
const strip = ({ symbolA, symbolB, ...e }) => e; // what checkEidosTx takes
const progIn = (X, m) => (m.equals(X.mintA) ? X.progA : m.equals(X.mintB) ? X.progB : TOKEN_PROGRAM_ID);
const wsolOf = (X) => (X.mintA.equals(WSOL_MINT) || X.mintB.equals(WSOL_MINT) ? WSOL_MINT : null);
const symbolIn = (X, m) => (X === EXPECT ? SYMBOL(m) : m.equals(X.mintA) ? X.symbolA : m.equals(X.mintB) ? X.symbolB : 'pool share');
const loadedOf = (X) => (X.progA.equals(TOKEN_2022_PROGRAM_ID) || X.progB.equals(TOKEN_2022_PROGRAM_ID) ? 4 << 20 : 512 * 1024);

// Every error the wallet code throws carries a code the page can branch on (e.code), and a plain sentence:
//   no-coin         the wallet has no account for the coin it must pay in (it never held any)
//   no-shares       the wallet holds no pool shares to withdraw
//   not-enough-tokens   it holds the coin (or shares), but less than the amount
//   not-enough-sol  not enough SOL for the amount, rent and the network fee
//   slippage        the price moved past the minimum the quote allowed
//   declined        you declined in the wallet
//   wrong-network   the wallet signed for another network
//   wrong-accounts  the pool refused the accounts (a stale page)
//   refused         the site's own allowlist refused to sign or send
//   other           anything else (the first line of the error)
const coded = (code, message) => Object.assign(new Error(message), { code });
const ERRORS = {
  '0x1775': ['slippage', 'The pool rejected the swap: the output fell below your minimum (the price moved). Try again.'],
  '0x1776': ['slippage', 'The pool rejected the deposit: the price moved, or the amount is too small. Try again.'],
  '0x1777': ['slippage', 'The pool rejected the withdrawal: the price moved, or the amount is too small. Try again.'],
  '0x1': ['not-enough-tokens', MAINNET ? 'Not enough tokens in this wallet for that amount.' : 'Not enough test tokens in this wallet. Use "Get test tokens" first.'],
  '0x1778': ['wrong-accounts', 'Wrong accounts for this pool.'],
};

export function friendly(e) {
  if (e?.code && typeof e.code === 'string') return e;
  const msg = String(e?.message || e);
  if (/^Refused to (sign|send)/.test(msg)) return coded('refused', msg);
  for (const [hex, [code, text]] of Object.entries(ERRORS)) if (msg.includes(`custom program error: ${hex}`) || msg.includes(`"Custom":${parseInt(hex, 16)}`)) return coded(code, text);
  if (/insufficient (funds|lamports)|AccountNotFound|Attempt to debit an account but found no record of a prior credit/i.test(msg)) return coded('not-enough-sol', MAINNET ? 'This wallet does not hold enough SOL for this and the network fee.' : 'This wallet has no devnet SOL for the network fee. Use "Get test tokens", which also sends a little devnet SOL.');
  if (/User rejected|rejected the request|declined|cancel/i.test(msg)) return coded('declined', 'You declined in the wallet. Nothing was signed.');
  if (/Blockhash not found/i.test(msg)) return coded('wrong-network', `The wallet signed for another network. Switch it to ${NET} and try again.`);
  return coded('other', msg.split('\n')[0].slice(0, 240));
}

/* ── wallets ─────────────────────────────────────────────────────────── */

/** Connect a Wallet Standard wallet. Called only from a click on that wallet's button. */
export async function connectStandard(w) {
  const res = await w.features['standard:connect'].connect();
  const account = (res?.accounts || w.accounts || []).find((a) => (a.chains || [CHAIN]).includes(CHAIN)) || (res?.accounts || w.accounts || [])[0];
  if (!account) throw new Error(`${w.name} did not share an account.`);
  const feature = w.features['solana:signTransaction'];
  return {
    kind: w.name,
    burner: false,
    publicKey: new PublicKey(account.address ?? account.publicKey).toBase58(),
    async sign(tx) {
      const bytes = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
      const [out] = await feature.signTransaction({ account, transaction: new Uint8Array(bytes), chain: CHAIN });
      return Transaction.from(Buffer.from(out.signedTransaction));
    },
    async disconnect() { await w.features['standard:disconnect']?.disconnect?.().catch?.(() => {}); },
  };
}

export const hasBurner = () => Boolean(localStorage.getItem(BURNER));

export function connectBurner() {
  if (MAINNET) throw new Error('There is no burner on mainnet. Use your own wallet.');
  let raw = localStorage.getItem(BURNER);
  if (!raw) { raw = JSON.stringify(Array.from(Keypair.generate().secretKey)); localStorage.setItem(BURNER, raw); }
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
  return {
    kind: 'Devnet burner',
    burner: true,
    publicKey: kp.publicKey.toBase58(),
    async sign(tx) { tx.partialSign(kp); return tx; },
    async disconnect() {},
  };
}

/** Delete the burner key from this browser. Anything it held on devnet is lost with it. */
export function forgetBurner() { localStorage.removeItem(BURNER); }

/* ── reading ─────────────────────────────────────────────────────────── */

export async function balances(rpc, owner, pool = null) {
  const conn = new Connection(rpc, 'confirmed');
  const user = new PublicKey(owner);
  const X = poolExpect(pool), WSOL = wsolOf(X);
  const tok = async (mint) => {
    try { return Number((await conn.getTokenAccountBalance(ataAddress(user, mint, progIn(X, mint)), 'confirmed')).value.uiAmountString || 0); }
    catch { return 0; }
  };
  const [sol, a, b] = await Promise.all([conn.getBalance(user, 'confirmed'), tok(X.mintA), tok(X.mintB)]);
  // the SOL side: what you can pay is your SOL (plus any wrapped SOL), less a little for fees and rent
  const spend = Math.max(0, sol / 1e9 - 0.005);
  return { sol: sol / 1e9, a: WSOL && X.mintA.equals(WSOL) ? a + spend : a, b: WSOL && X.mintB.equals(WSOL) ? b + spend : b };
}

/* ── one swap ────────────────────────────────────────────────────────── */

const loadedLimit = (bytes) => {
  const d = Buffer.alloc(5);
  d[0] = 4;
  d.writeUInt32LE(bytes, 1);
  return new TransactionInstruction({ programId: COMPUTE_BUDGET_ID, keys: [], data: d });
};


/**
 * Build one swap, deposit or withdrawal, check it against the allowlist and simulate it on devnet.
 * Nothing is signed yet: the page shows the plain-words preview and asks you to confirm first.
 *   action: { kind: 'swap', dir, amountIn, minOut } | { kind: 'add', maxA, maxB, minShares } | { kind: 'remove', shares, minA, minB }
 */
export async function prepareAction({ rpc, wallet, action, pool = null }) {
  const conn = new Connection(rpc, 'confirmed');
  const user = new PublicKey(wallet.publicKey);
  const X = poolExpect(pool);
  const { mintA, mintB, programId, progA, progB } = X;
  const WSOL = wsolOf(X);
  const LP = lpAddress(poolAddress(mintA, mintB, programId), programId);
  const progOf = (m) => progIn(X, m), ataOf = (u, m) => ataAddress(u, m, progOf(m)), SYMBOL = (m) => symbolIn(X, m);
  const act = Object.fromEntries(Object.entries(action).map(([k, v]) => [k, typeof v === 'number' || typeof v === 'bigint' ? BigInt(v) : v]));
  const tx = new Transaction();
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: WSOL ? CU_LIMIT_SOL : CU_LIMIT }), loadedLimit(loadedOf(X)));
  const opens = [];
  const need = act.kind === 'swap' ? [act.dir === 'a2b' ? mintB : mintA] : act.kind === 'add' ? [LP] : [mintA, mintB];
  // SOL is paid from a wrapped-SOL account of your own, opened in the same transaction if need be
  const wsolPaid = !WSOL ? 0n : act.kind === 'swap' ? ((act.dir === 'a2b' ? mintA : mintB).equals(WSOL) ? act.amountIn : 0n) : act.kind === 'add' ? (mintA.equals(WSOL) ? act.maxA : act.maxB) : 0n;
  if (WSOL && !need.some((m) => m.equals(WSOL))) need.push(WSOL);
  // the token accounts this action pays from must exist: a wallet that never held the coin (or shares) gets a
  // plain answer here, not a simulation error that reads like a lack of SOL
  const pays = act.kind === 'swap' ? [act.dir === 'a2b' ? mintA : mintB] : act.kind === 'add' ? [mintA, mintB] : [LP];
  const payFrom = pays.filter((m) => !(WSOL && m.equals(WSOL)));
  const have = await conn.getMultipleAccountsInfo(payFrom.map((m) => ataOf(user, m)), 'confirmed');
  const missing = payFrom.find((m, i) => !have[i]);
  if (missing) throw missing.equals(LP) ? coded('no-shares', 'This wallet holds no pool shares yet.') : coded('no-coin', `This wallet holds no ${SYMBOL(missing)} yet. ${act.kind === 'add' ? 'Buy some first, then add.' : 'Buy some first.'}`);
  const infos = await conn.getMultipleAccountsInfo(need.map((m) => ataOf(user, m)), 'confirmed');
  need.forEach((m, i) => { if (!infos[i]) { tx.add(createAtaIdempotent(user, user, m, progOf(m))); if (!m.equals(WSOL_MINT)) opens.push(SYMBOL(m)); } });
  if (wsolPaid > 0n) {
    const wa = ataAddress(user, WSOL);
    const t = Buffer.alloc(12); t.writeUInt32LE(2, 0); t.writeBigUInt64LE(wsolPaid, 4);
    tx.add(new TransactionInstruction({ programId: SYSTEM_ID, keys: [{ pubkey: user, isSigner: true, isWritable: true }, { pubkey: wa, isSigner: false, isWritable: true }], data: t }));
    tx.add(new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wa, isSigner: false, isWritable: true }], data: Buffer.from([17]) }));
  }
  if (act.kind === 'swap') tx.add(swapIx({ user, mintA, mintB, dir: act.dir, amountIn: act.amountIn, minOut: act.minOut, programId, progA, progB }));
  else if (act.kind === 'add') tx.add(addLiquidityIx({ user, mintA, mintB, maxA: act.maxA, maxB: act.maxB, minShares: act.minShares, programId, progA, progB }));
  else if (act.kind === 'remove') tx.add(removeLiquidityIx({ user, mintA, mintB, shares: act.shares, minA: act.minA, minB: act.minB, programId, progA, progB }));
  else throw new Error('Refused to sign: unknown action');
  if (WSOL) { // unwrap: the wrapped-SOL account closes and everything in it comes back to your wallet as SOL
    const wa = ataAddress(user, WSOL);
    tx.add(new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wa, isSigner: false, isWritable: true }, { pubkey: user, isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }], data: Buffer.from([9]) }));
  }
  const priority = await addPriority(tx, conn, poolWritable(X));
  tx.feePayer = user;
  const latest = await conn.getLatestBlockhash('confirmed');
  tx.recentBlockhash = latest.blockhash;
  const checked = checkEidosTx(tx, { user, ...strip(X) });
  if (!sameAct(checked, act)) throw new Error('Refused to sign: the transaction does not match the quote');
  try {
    const sim = await conn.simulateTransaction(new VersionedTransaction(tx.compileMessage()), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
    if (sim.value.err) throw Object.assign(new Error(`simulation failed: ${JSON.stringify(sim.value.err)}`), { logs: sim.value.logs });
  } catch (e) {
    const logs = e?.logs;
    if (logs) e.message = `${e.message}\n${logs.join('\n')}`;
    throw friendly(e);
  }
  const units = WSOL ? CU_LIMIT_SOL : CU_LIMIT;
  return { tx, latest, pool: X === EXPECT ? null : String(pool), act: checked, expect: { user, ...strip(X) }, swap: checked, opens, needsAccount: opens.length > 0, feeLamports: 5000 + Math.ceil((units * priority) / 1e6), wraps: Boolean(WSOL) };
}

/* ── a routed swap: the calm pool and pump.fun's bonding curve ──────────────────────────────── */

// a routed trade loads about 12.5 MiB of accounts: pump.fun's program data alone is 10 MiB, its fee
// program 0.9, Token-2022 1.3 (measured on mainnet); the allowlist allows up to 16
const ROUTE_LOADED_BYTES = 14 << 20;
const CU_CURVE = 130_000; // a curve buy used 87k in mainnet simulations (opening your coin account included), a sell 58k

/** pump.fun's accounts for this coin, read now: the curve, its fee config and Global. */
export async function curveNow(rpc) {
  if (!PUMP) throw new Error('Refused to sign: this site does not route through pump.fun');
  const conn = new Connection(rpc, 'confirmed');
  const mint = new PublicKey(PUMP.coin);
  const [c, f, g, m] = await conn.getMultipleAccountsInfo([new PublicKey(PUMP.curve), new PublicKey(PUMP.feeConfig), PUMP_PDA.global(), mint], 'confirmed');
  if (!c || !g) throw new Error("Could not read pump.fun's curve just now. Try again.");
  return curveState({ globalData: g.data, curveData: c.data, feeConfigData: f?.data, mintSupply: m?.data?.length >= 44 ? Buffer.from(m.data).readBigUInt64LE(36) : undefined });
}

/** The coin's canonical PumpSwap pool, read now (once the curve has completed); null if it cannot trade. */
export async function ammNow(rpc) {
  if (!PUMP) throw new Error('Refused to sign: this site does not route through pump.fun');
  const conn = new Connection(rpc, 'confirmed');
  const mint = new PublicKey(PUMP.coin), poolKey = AMM_PDA.canonicalPool(mint);
  const [p, g, f, m] = await conn.getMultipleAccountsInfo([poolKey, AMM_PDA.global(), AMM_PDA.feeConfig(), mint], 'confirmed');
  if (!p || !g || !m) return null;
  const k = ammKeysOf(p.data);
  const [bv, qv] = await conn.getMultipleAccountsInfo([new PublicKey(k.baseVault), new PublicKey(k.quoteVault)], 'confirmed');
  if (!bv || !qv) return null;
  return ammState({ mint, poolKey, poolData: p.data, globalData: g.data, feeConfigData: f?.data, baseReserve: tokenAmountOf(bv.data), quoteVault: tokenAmountOf(qv.data), mintSupply: mintSupplyOf(m.data) });
}
const CU_AMM = 120_000; // a PumpSwap v2 buy used 82k in mainnet simulations (opening its accounts included), a sell 69k

/**
 * A routed swap through the calm pool and the coin's canonical PumpSwap pool (once its curve has
 * completed): one wrapped-SOL account for both legs, wrapped before them for a buy and closed back
 * to the wallet after them either way.
 */
async function prepareAmmRoute({ rpc, wallet, route }) {
  const conn = new Connection(rpc, 'confirmed');
  const user = new PublicKey(wallet.publicKey);
  const { mintA, mintB, programId, progA, progB } = EXPECT;
  const coin = new PublicKey(PUMP.coin);
  if (!WSOL || !(coin.equals(mintA) || coin.equals(mintB))) throw new Error('Refused to sign: PumpSwap is not for this pool\'s coin');
  const [cv] = await conn.getMultipleAccountsInfo([new PublicKey(PUMP.curve)], 'confirmed');
  if (cv && !curveState({ globalData: (await conn.getAccountInfo(PUMP_PDA.global(), 'confirmed')).data, curveData: cv.data }).curve.complete) {
    throw new Error("PumpSwap is not this coin's venue yet: pump.fun's curve is still trading. Get a new quote.");
  }
  const st = await ammNow(rpc);
  if (!st) throw new Error("PumpSwap cannot fill this: the coin's PumpSwap pool was not found or cannot trade. Swap through the calm pool alone.");
  const baseTokenProgram = progOf(coin);
  const ammExpect = { mint: coin, baseTokenProgram, pool: st.poolKey, baseVault: st.baseVault, quoteVaultKey: st.quoteVaultKey, buybackAccounts: st.buybackAccounts };
  if (!st.buybackAccounts.length) throw new Error("PumpSwap cannot fill this: its GlobalConfig lists no buyback account. Swap through the calm pool alone.");
  const want = { kind: 'route', dir: route.dir, pool: route.pool ? { amountIn: BigInt(route.pool.amountIn), minOut: BigInt(route.pool.minOut) } : null, amm: { amountIn: BigInt(route.amm.amountIn), minOut: BigInt(route.amm.minOut) } };
  const buying = route.dir === (coin.equals(mintA) ? 'b2a' : 'a2b');
  const units = (route.pool ? CU_LIMIT_SOL : 20_000) + CU_AMM;
  const tx = new Transaction();
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units }), loadedLimit(ROUTE_LOADED_BYTES));
  const opens = [];
  const need = [coin, WSOL];
  const infos = await conn.getMultipleAccountsInfo(need.map((m) => ataOf(user, m)), 'confirmed');
  need.forEach((m, i) => { if (!infos[i]) { tx.add(createAtaIdempotent(user, user, m, progOf(m))); if (!m.equals(WSOL_MINT)) opens.push(SYMBOL(m)); } });
  const wa = ataAddress(user, WSOL);
  if (buying) {
    const t = Buffer.alloc(12); t.writeUInt32LE(2, 0); t.writeBigUInt64LE((want.pool?.amountIn ?? 0n) + want.amm.amountIn, 4);
    tx.add(new TransactionInstruction({ programId: SYSTEM_ID, keys: [{ pubkey: user, isSigner: true, isWritable: true }, { pubkey: wa, isSigner: false, isWritable: true }], data: t }));
    tx.add(new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wa, isSigner: false, isWritable: true }], data: Buffer.from([17]) }));
  }
  if (route.pool) tx.add(swapIx({ user, mintA, mintB, dir: route.dir, amountIn: want.pool.amountIn, minOut: want.pool.minOut, programId, progA, progB }));
  const pick = (l) => l[Math.floor(Math.random() * l.length)];
  const leg = { user, mint: coin, baseTokenProgram, pool: st.poolKey, baseVault: st.baseVault, quoteVaultKey: st.quoteVaultKey, buybackAccount: pick(st.buybackAccounts) };
  tx.add(buying ? ammBuyIx({ ...leg, solIn: want.amm.amountIn, minOut: want.amm.minOut }) : ammSellIx({ ...leg, amount: want.amm.amountIn, minOut: want.amm.minOut }));
  tx.add(new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wa, isSigner: false, isWritable: true }, { pubkey: user, isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }], data: Buffer.from([9]) }));
  const priority = await addPriority(tx, conn, [...(route.pool ? poolWritable(EXPECT) : []), st.poolKey, st.baseVault, st.quoteVaultKey]);
  tx.feePayer = user;
  const latest = await conn.getLatestBlockhash('confirmed');
  tx.recentBlockhash = latest.blockhash;
  const expect = { user, ...EXPECT, amm: ammExpect };
  const checked = checkEidosTx(tx, expect);
  if (!sameAct(checked, want)) throw new Error('Refused to sign: the transaction does not match the quote');
  try {
    const sim = await conn.simulateTransaction(new VersionedTransaction(tx.compileMessage()), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
    if (sim.value.err) throw Object.assign(new Error(`simulation failed: ${JSON.stringify(sim.value.err)}`), { logs: sim.value.logs });
  } catch (e) {
    const logs = e?.logs;
    if (logs) e.message = `${e.message}\n${logs.join('\n')}`;
    throw friendly(e);
  }
  const total = { amountIn: (want.pool?.amountIn ?? 0n) + want.amm.amountIn, minOut: (want.pool?.minOut ?? 0n) + want.amm.minOut };
  return { tx, latest, act: checked, expect, swap: total, route: want, opens, needsAccount: opens.length > 0, feeLamports: 5000 + Math.ceil((units * priority) / 1e6), wraps: true };
}

/**
 * Build a routed swap, check it against the allowlist and simulate it. Nothing is signed yet.
 *   route: { dir, pool: { amountIn, minOut } | null, curve: { amountIn, minOut } | null }
 *   or, once the curve has completed: { dir, pool: … | null, amm: { amountIn, minOut } } (PumpSwap)
 * dir is the calm pool's direction (b2a or a2b) for the trade; the curve leg goes the same way.
 * A route with no curve leg is an ordinary calm swap (prepareAction).
 */
export async function prepareRoute({ rpc, wallet, route }) {
  if (route.amm) { if (!PUMP) throw new Error('Refused to sign: this site does not route through pump.fun'); return prepareAmmRoute({ rpc, wallet, route }); }
  if (!route.curve) return prepareAction({ rpc, wallet, action: { kind: 'swap', dir: route.dir, amountIn: route.pool.amountIn, minOut: route.pool.minOut } });
  const conn = new Connection(rpc, 'confirmed');
  const user = new PublicKey(wallet.publicKey);
  const { mintA, mintB, programId, progA, progB } = EXPECT;
  const coin = new PublicKey(PUMP.coin);
  if (!WSOL || !(coin.equals(mintA) || coin.equals(mintB))) throw new Error('Refused to sign: the curve is not for this pool\'s coin');
  const st = await curveNow(rpc);
  if (st.curve.complete) throw new Error("pump.fun's curve for this coin has completed (it graduated), so it cannot fill this. Get a new quote: it routes through PumpSwap or the calm pool.");
  const tokenProgram = progOf(coin);
  const curveExpect = { mint: coin, tokenProgram, creator: st.creator, feeRecipients: st.feeRecipients, buybackRecipients: st.buybackRecipients, cashback: st.cashback };
  const want = { kind: 'route', dir: route.dir, pool: route.pool ? { amountIn: BigInt(route.pool.amountIn), minOut: BigInt(route.pool.minOut) } : null, curve: { amountIn: BigInt(route.curve.amountIn), minOut: BigInt(route.curve.minOut) } };
  const buying = route.dir === (coin.equals(mintA) ? 'b2a' : 'a2b'); // paying SOL for the coin
  const units = (route.pool ? CU_LIMIT_SOL : 20_000) + CU_CURVE;
  const tx = new Transaction();
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units }), loadedLimit(ROUTE_LOADED_BYTES));
  const opens = [];
  const need = [coin, ...(route.pool ? [WSOL] : [])];
  const infos = await conn.getMultipleAccountsInfo(need.map((m) => ataOf(user, m)), 'confirmed');
  need.forEach((m, i) => { if (!infos[i]) { tx.add(createAtaIdempotent(user, user, m, progOf(m))); if (!m.equals(WSOL_MINT)) opens.push(SYMBOL(m)); } });
  if (route.pool) {
    const wa = ataAddress(user, WSOL);
    if (buying) {
      const t = Buffer.alloc(12); t.writeUInt32LE(2, 0); t.writeBigUInt64LE(want.pool.amountIn, 4);
      tx.add(new TransactionInstruction({ programId: SYSTEM_ID, keys: [{ pubkey: user, isSigner: true, isWritable: true }, { pubkey: wa, isSigner: false, isWritable: true }], data: t }));
      tx.add(new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wa, isSigner: false, isWritable: true }], data: Buffer.from([17]) }));
    }
    tx.add(swapIx({ user, mintA, mintB, dir: route.dir, amountIn: want.pool.amountIn, minOut: want.pool.minOut, programId, progA, progB }));
  }
  const pick = (l) => l[Math.floor(Math.random() * l.length)];
  const leg = { user, mint: coin, tokenProgram, creator: st.creator, cashback: st.cashback, feeRecipient: pick(st.feeRecipients), buybackRecipient: pick(st.buybackRecipients) };
  tx.add(buying ? curveBuyIx({ ...leg, solIn: want.curve.amountIn, minOut: want.curve.minOut }) : curveSellIx({ ...leg, amount: want.curve.amountIn, minOut: want.curve.minOut }));
  if (route.pool) {
    const wa = ataAddress(user, WSOL);
    tx.add(new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wa, isSigner: false, isWritable: true }, { pubkey: user, isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }], data: Buffer.from([9]) }));
  }
  const priority = await addPriority(tx, conn, [...(route.pool ? poolWritable(EXPECT) : []), PUMP.curve]);
  tx.feePayer = user;
  const latest = await conn.getLatestBlockhash('confirmed');
  tx.recentBlockhash = latest.blockhash;
  const expect = { user, ...EXPECT, curve: curveExpect };
  const checked = checkEidosTx(tx, expect);
  if (!sameAct(checked, want)) throw new Error('Refused to sign: the transaction does not match the quote');
  try {
    const sim = await conn.simulateTransaction(new VersionedTransaction(tx.compileMessage()), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
    if (sim.value.err) throw Object.assign(new Error(`simulation failed: ${JSON.stringify(sim.value.err)}`), { logs: sim.value.logs });
  } catch (e) {
    const logs = e?.logs;
    if (logs) e.message = `${e.message}\n${logs.join('\n')}`;
    throw friendly(e);
  }
  const total = { amountIn: (want.pool?.amountIn ?? 0n) + want.curve.amountIn, minOut: (want.pool?.minOut ?? 0n) + want.curve.minOut };
  return { tx, latest, act: checked, expect, swap: total, route: want, opens, needsAccount: opens.length > 0, feeLamports: 5000 + Math.ceil((units * priority) / 1e6), wraps: Boolean(route.pool) };
}

/** One swap (kept for callers that only swap). */
export const prepareSwap = ({ rpc, wallet, dir, amountIn, minOut }) => prepareAction({ rpc, wallet, action: { kind: 'swap', dir, amountIn, minOut } });

// Confirmation by polling signature status, not a websocket subscription: on mainnet the page talks
// only to its own HTTPS relay (/api/rpc), which cannot carry websockets. Gives up when the blockhash
// has expired with the transaction not seen (it can then never land), or after two minutes.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function confirmByPolling(conn, sig, lastValidBlockHeight) {
  const until = Date.now() + 120_000;
  for (let i = 0; Date.now() < until; i++) {
    const { value: [st] } = await conn.getSignatureStatuses([sig]);
    if (st?.err) return { err: st.err };
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return { err: null };
    if (!st && lastValidBlockHeight != null && i % 4 === 3 && (await conn.getBlockHeight('confirmed')) > lastValidBlockHeight) {
      throw new Error('The transaction expired before it landed, so nothing changed. Try again.');
    }
    await sleep(i < 10 ? 800 : 1500);
  }
  throw new Error(`No confirmation after two minutes. Check the transaction on the explorer before trying again: ${sig}`);
}

/** Ask the wallet to sign the prepared transaction, check what it returns, then send it to devnet. */
export async function signAndSend({ rpc, wallet, prepared, onSent }) {
  const conn = new Connection(rpc, 'confirmed');
  const user = new PublicKey(wallet.publicKey);
  try {
    const signed = await wallet.sign(prepared.tx);
    let back;
    // the pool, program and mints from the build, as always; a curve leg's recipients and creator as
    // read from pump.fun's accounts when the transaction was built, for this coin and no other
    const curve = prepared.expect?.curve ?? null, amm = prepared.expect?.amm ?? null;
    // the pool from the build's own records again (poolExpect), never from what the page passed along
    const X = poolExpect(prepared.pool ?? null);
    if (curve && X !== EXPECT) throw new Error('Refused to send: only the $CALM pool routes through a curve. Nothing was sent.');
    if (curve && (!PUMP || !curve.mint.equals(new PublicKey(PUMP.coin)) || !curve.tokenProgram.equals(progOf(curve.mint)))) throw new Error('Refused to send: the curve is not this coin\'s. Nothing was sent.');
    if (amm && X !== EXPECT) throw new Error('Refused to send: only the $CALM pool routes through PumpSwap. Nothing was sent.');
    if (amm && (!PUMP || !amm.mint.equals(new PublicKey(PUMP.coin)) || !amm.baseTokenProgram.equals(progOf(amm.mint)) || !amm.pool.equals(AMM_PDA.canonicalPool(amm.mint)))) throw new Error('Refused to send: the PumpSwap pool is not this coin\'s. Nothing was sent.');
    try { back = checkEidosTx(signed, { user, ...strip(X), curve, amm }, { fromWallet: true }); }
    catch (e) { throw new Error(`Refused to send: the wallet returned a different transaction (${e.message.replace('Refused to sign: ', '')}). Nothing was sent.`); }
    if (!sameAct(back, prepared.act)) throw new Error('Refused to send: the wallet changed the transaction. Nothing was sent.');
    if (!signed.verifySignatures()) throw new Error('Refused to send: the signature does not verify');
    const sig = await conn.sendRawTransaction(signed.serialize(), { skipPreflight: false, preflightCommitment: 'confirmed' });
    onSent?.(sig);
    const { lastValidBlockHeight } = prepared.latest;
    const r = await confirmByPolling(conn, sig, signed.recentBlockhash === prepared.latest.blockhash ? lastValidBlockHeight : null);
    if (r.err) throw new Error(`transaction failed: ${JSON.stringify(r.err)}`);
    return sig;
  } catch (e) {
    const logs = e?.logs || e?.transactionLogs;
    if (logs) e.message = `${e.message}\n${logs.join('\n')}`;
    throw friendly(e);
  }
}

/* ── earning: your position and the pool's recent fees ───────────────── */

const logsOf = async (conn, address, limit) => {
  const sigs = (await conn.getSignaturesForAddress(address, { limit }, 'confirmed')).filter((x) => !x.err);
  if (!sigs.length) return [];
  const txs = [];
  for (let i = 0; i < sigs.length; i += 5) { // small sequential batches: the public devnet RPC rate-limits big ones
    txs.push(...await conn.getTransactions(sigs.slice(i, i + 5).map((x) => x.signature), { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }));
  }
  return txs.map((t, i) => ({ sig: sigs[i].signature, time: t?.blockTime ?? sigs[i].blockTime, logs: t?.meta?.logMessages || [] })).reverse(); // oldest first
};
const field = (line, k) => { const m = line.match(new RegExp(`\\b${k}=(\\d+)`)); return m ? BigInt(m[1]) : 0n; };

/**
 * Your pool shares, and what you put in: deposits and withdrawals read from your share account's own
 * history on chain (the program logs the exact amounts). Withdrawals reduce the basis pro rata.
 * inv: sqrt(a·b) of each deposit (a float: an integer root would drop up to a unit, ppm on a small
 * deposit), summed over the shares still held (reduced pro rata like the basis); adds: deposits counted.
 * The pool is constant-product and keeps every fee in its reserves, so a share's sqrt(ra·rb)/supply
 * grows only by fees (and by rounding, which favours the pool); a deposit's sqrt(a·b) fixes that level
 * for its shares at the moment it was made. Read-only: nothing here signs or sends.
 */
export async function position(rpc, owner, pool = null) {
  const conn = new Connection(rpc, 'confirmed');
  const X = poolExpect(pool);
  const ata = ataAddress(new PublicKey(owner), X === EXPECT ? LP : lpAddress(poolAddress(X.mintA, X.mintB, X.programId), X.programId));
  let shares = 0n;
  try { shares = BigInt((await conn.getTokenAccountBalance(ata, 'confirmed')).value.amount); } catch { return { shares: 0n, basisA: 0n, basisB: 0n, inv: 0, adds: 0, events: 0, complete: true }; }
  let sh = 0n, basisA = 0n, basisB = 0n, inv = 0, adds = 0, events = 0;
  for (const t of await logsOf(conn, ata, 100)) {
    for (const l of ownLogs(t.logs, DEP.programId)) {
      if (l.startsWith('calm:add ')) { const a = field(l, 'a'), b = field(l, 'b'); sh += field(l, 'shares'); basisA += a; basisB += b; inv += Math.sqrt(Number(a) * Number(b)); adds++; events++; }
      else if (l.startsWith('calm:remove ')) {
        const r = field(l, 'shares');
        if (sh > 0n) { basisA -= basisA * r / sh; basisB -= basisB * r / sh; inv -= (inv * Number(r)) / Number(sh); sh -= r; }
        events++;
      }
    }
  }
  return { shares, basisA, basisB, inv, adds, events, complete: sh === shares };
}
