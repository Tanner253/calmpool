// After graduation: the coin's canonical PumpSwap pool as the router's second venue.
//   node tests/pumpswap.mjs
// 1. The math (client/pumpswapmath.mjs) recomputes, to the unit, what mainnet's own simulation of a
//    PumpSwap buy and sell returned (tests/fixtures/pumpswap-asom.json, taken by
//    tools/pumpswap-sim.mjs from a graduated coin's accounts; nothing was sent).
// 2. The router switches to PumpSwap only once the curve has completed, and falls back to the
//    calm pool alone when no PumpSwap pool can be read.
// 3. The allowlist accepts exactly one PumpSwap v2 trade on the coin's canonical pool, built as the
//    wallet code builds it, and refuses everything around it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Keypair, PublicKey, Transaction, TransactionInstruction, SystemProgram, ComputeBudgetProgram } from '@solana/web3.js';
import { ammStateOf, ammBuy, ammSell, ammFeeBps } from '../client/pumpswapmath.mjs';
import { AMM_PDA, ammBuyIx, ammSellIx, WSOL_MINT } from '../client/pumpswap.mjs';
import { fromHex } from '../client/math.mjs';
import { swapIx, createAtaIdempotent, ataAddress, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '../client/eidos.mjs';
import { market, swapQuote } from '../site-src/router.mjs';
import { checkEidosTx, sameAct } from '../site-src/allowlist.mjs';

const ROOT = join(import.meta.dirname, '..');
let pass = 0, fail = 0;
const check = (c, m) => { c ? pass++ : fail++; console.log(c ? '  ok  ' : '  FAIL', m); };
const b = (s) => Uint8Array.from(Buffer.from(s, 'base64'));

// ── 1. the math against mainnet's simulation ──
const fx = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'pumpswap-asom.json'), 'utf8'));
const stOf = (raw) => ammStateOf({ poolData: b(raw.poolData), globalData: b(raw.globalData), feeConfigData: raw.feeConfigData ? b(raw.feeConfigData) : null, baseReserve: raw.baseReserve, quoteVault: raw.quoteVault, mintSupply: raw.mintSupply, canonical: true });
for (const t of fx.trades) {
  const st = stOf(t.state);
  const out = t.side === 'buy' ? ammBuy(st, BigInt(t.in)) : ammSell(st, BigInt(t.in));
  check(String(out) === t.simulated && !t.err, `${t.side} ${t.in}: the math gives ${out}, mainnet's simulation ${t.simulated}`);
}
{
  const st = stOf(fx.trades[0].state), f = ammFeeBps(st);
  check(f.lp === 20n && f.protocol === 5n && f.creator === 95n && f.total === 120n, `fees read from chain: lp ${f.lp} + protocol ${f.protocol} + creator ${f.creator} = ${f.total} bps`);
}

// ── 2. the router ──
const g1 = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'rule-a.json'), 'utf8'));
const pool = { genome: fromHex(g1.genome), pool: { ra: 2_174_799_216_731n, rb: 402_763_837n, supply: 29_578_242_830n, sig: { vol: 1198, drift: 1198, anchor: 483_242_086n } } };
const amm = stOf(fx.trades[0].state);
const curveDone = { curve: { complete: true } }, curveLive = null;
{
  const m = market({ pool, slot: 483_260_000, curve: curveDone, amm, coinSide: 'a' });
  check(m.venue === 'pumpswap' && m.graduated && !m.curve, 'curve complete and a PumpSwap pool: PumpSwap is the second venue');
  const q = swapQuote(m, 'buy', 5_000_000_000n, 100);
  const sum = (q.legs.pool?.out ?? 0n) + (q.legs.curve?.out ?? 0n);
  check(q.venue === 'pumpswap' && q.fees.pumpswapBps === 120 && q.fees.curveBps === null && q.fees.otherBps === 120, `quote: venue pumpswap, PumpSwap's fee 120 bps from chain (not the curve's)`);
  check(q.out === sum && q.legs.curve && q.legs.curve.out === ammBuy(amm, q.legs.curve.amountIn), `a 5 SOL buy routes through PumpSwap by its own math (${q.legs.pool ? 'split' : 'PumpSwap only'})`);
  const only = swapQuote(m, 'buy', 5_000_000_000n, 100, { eidosOnly: true });
  check(!only || !only.legs.curve, 'calm pool only stays in the pool');
  const s = swapQuote(m, 'sell', 1_000_000_000_000n, 100);
  check(s && s.out === (s.legs.pool?.out ?? 0n) + (s.legs.curve?.out ?? 0n) && (!s.legs.curve || s.legs.curve.out === ammSell(amm, s.legs.curve.amountIn)), 'a sell routes by the same split');
}
{
  const m = market({ pool, slot: 483_260_000, curve: curveDone, amm: null, coinSide: 'a' });
  const q = swapQuote(m, 'buy', 100_000_000n, 100);
  check(m.venue === null && m.graduated && q.venue === null && !q.legs.curve && q.legs.pool && q.fees.otherBps === null, 'curve complete, no PumpSwap pool: the calm pool alone, flagged graduated');
}
{
  const m = market({ pool, slot: 483_260_000, curve: curveLive, amm, coinSide: 'a' });
  check(m.venue === null && !m.graduated && !m.amm, 'no curve read: PumpSwap is not used either');
}

// ── 3. the allowlist ──
const programId = new PublicKey('Eidos5mwBX8xoyTt6swyHkVfzrrSKh73yCvWTeJ8j2ip');
const user = Keypair.generate().publicKey, coin = Keypair.generate().publicKey, T22 = TOKEN_2022_PROGRAM_ID, WSOL = WSOL_MINT;
const poolKey = AMM_PDA.canonicalPool(coin);
const baseVault = Keypair.generate().publicKey, quoteVaultKey = Keypair.generate().publicKey;
const buybackAccounts = [Keypair.generate().publicKey, Keypair.generate().publicKey];
const ammX = { mint: coin, baseTokenProgram: T22, pool: poolKey, baseVault, quoteVaultKey, buybackAccounts };
const ex = { user, programId, mintA: coin, mintB: WSOL, progA: T22, amm: ammX };
const BH = '11111111111111111111111111111111';
const tx = (...ixs) => { const t = new Transaction(); t.add(...ixs); t.feePayer = user; t.recentBlockhash = BH; return t; };
const wa = ataAddress(user, WSOL);
const cuR = () => ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 });
const pay = (n) => SystemProgram.transfer({ fromPubkey: user, toPubkey: wa, lamports: n });
const sync = () => new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wa, isSigner: false, isWritable: true }], data: Buffer.from([17]) });
const close = () => new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wa, isSigner: false, isWritable: true }, { pubkey: user, isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }], data: Buffer.from([9]) });
const ataCoin = () => createAtaIdempotent(user, user, coin, T22), ataW = () => createAtaIdempotent(user, user, WSOL);
const poolBuy = (n = 1000n) => swapIx({ user, mintA: coin, mintB: WSOL, dir: 'b2a', amountIn: n, minOut: 900n, programId, progA: T22 });
const poolSell = () => swapIx({ user, mintA: coin, mintB: WSOL, dir: 'a2b', amountIn: 5000n, minOut: 40n, programId, progA: T22 });
const leg = { user, mint: coin, baseTokenProgram: T22, pool: poolKey, baseVault, quoteVaultKey, buybackAccount: buybackAccounts[1] };
const aBuy = (o = {}) => ammBuyIx({ ...leg, solIn: 2000n, minOut: 1500n, ...o });
const aSell = (o = {}) => ammSellIx({ ...leg, amount: 3000n, minOut: 30n, ...o });
const mutate = (ix, f) => new TransactionInstruction({ programId: ix.programId, keys: f(ix.keys.map((k) => ({ ...k }))), data: ix.data });
const ok = (t, what, f, e = ex) => { try { const r = checkEidosTx(t, e); check(f(r), `accepts ${what}`); } catch (err) { check(false, `accepts ${what}: ${err.message}`); } };
const no = (t, what, e = ex) => { try { checkEidosTx(t, e); check(false, `refuses ${what}`); } catch (err) { check(/^Refused/.test(err.message), `refuses ${what} (${err.message.replace('Refused to sign: ', '')})`); } };
const isRoute = (r, poolIn, aIn, aMin) => r.kind === 'route' && (poolIn == null ? r.pool === null : r.pool?.amountIn === poolIn) && r.amm?.amountIn === aIn && r.amm?.minOut === aMin;

ok(tx(cuR(), ataCoin(), ataW(), pay(2000), sync(), aBuy(), close()), 'PumpSwap: all through PumpSwap (a buy)', (r) => isRoute(r, null, 2000n, 1500n) && r.dir === 'b2a');
ok(tx(cuR(), ataCoin(), ataW(), pay(3000), sync(), poolBuy(), aBuy(), close()), 'PumpSwap: a split buy, pool and PumpSwap', (r) => isRoute(r, 1000n, 2000n, 1500n));
ok(tx(cuR(), ataW(), aSell(), close()), 'PumpSwap: all through PumpSwap (a sell)', (r) => isRoute(r, null, 3000n, 30n) && r.dir === 'a2b');
ok(tx(cuR(), ataW(), poolSell(), aSell(), close()), 'PumpSwap: a split sell', (r) => r.kind === 'route' && r.pool?.amountIn === 5000n && r.amm.amountIn === 3000n);
{
  // what the wallet code compares the checked transaction with (wallet.mjs prepareAmmRoute's want)
  const r = checkEidosTx(tx(cuR(), ataCoin(), ataW(), pay(3000), sync(), poolBuy(), aBuy(), close()), ex);
  const want = { kind: 'route', dir: 'b2a', pool: { amountIn: 1000n, minOut: 900n }, amm: { amountIn: 2000n, minOut: 1500n } };
  check(sameAct(r, want), 'the checked split reads back as the quote the wallet code built it from');
  check(!sameAct(r, { ...want, amm: { amountIn: 2000n, minOut: 1499n } }), 'a changed PumpSwap minimum reads back changed');
}
no(tx(cuR(), ataCoin(), ataW(), pay(2000), sync(), aBuy(), close()), 'PumpSwap: a trade when the build does not route', { user, programId, mintA: coin, mintB: WSOL, progA: T22 });
no(tx(cuR(), ataCoin(), ataW(), pay(2000), sync(), aBuy({ pool: Keypair.generate().publicKey }), close()), 'PumpSwap: a pool that is not the coin\'s canonical pool');
{
  // the canonical pool of another coin, on a build for this coin
  const c2 = Keypair.generate().publicKey;
  no(tx(cuR(), ataCoin(), ataW(), pay(2000), sync(), aBuy({ mint: c2, pool: AMM_PDA.canonicalPool(c2) }), close()), "PumpSwap: another coin's canonical pool");
  no(tx(cuR(), ataCoin(), ataW(), pay(2000), sync(), aBuy(), close()), "PumpSwap: a build whose coin is not the pool's", { ...ex, amm: { ...ammX, mint: c2 } });
}
no(tx(cuR(), ataCoin(), ataW(), pay(2000), sync(), aBuy({ buybackAccount: Keypair.generate().publicKey }), close()), 'PumpSwap: a buyback account GlobalConfig does not list');
no(tx(cuR(), ataCoin(), ataW(), pay(2000), sync(), aBuy({ baseVault: Keypair.generate().publicKey }), close()), "PumpSwap: a base vault that is not the pool's");
no(tx(cuR(), ataCoin(), ataW(), pay(2000), sync(), aBuy({ quoteVaultKey: Keypair.generate().publicKey }), close()), "PumpSwap: a quote vault that is not the pool's");
no(tx(cuR(), ataCoin(), ataW(), pay(2000), sync(), aBuy({ baseTokenProgram: TOKEN_PROGRAM_ID }), close()), "PumpSwap: a token program that is not the coin's");
no(tx(cuR(), ataCoin(), ataW(), pay(2001), sync(), aBuy(), close()), 'PumpSwap: wrapping more SOL than the trade spends');
no(tx(cuR(), ataCoin(), ataW(), pay(1999), sync(), aBuy(), close()), 'PumpSwap: wrapping less SOL than the trade spends');
no(tx(cuR(), ataCoin(), ataW(), pay(2000), sync(), aBuy()), 'PumpSwap: a buy that leaves wrapped SOL open');
no(tx(cuR(), ataW(), aSell()), 'PumpSwap: a sell that leaves wrapped SOL open');
no(tx(cuR(), ataW(), pay(10), sync(), aSell(), close()), 'PumpSwap: a sell that wraps SOL');
no(tx(cuR(), ataCoin(), ataW(), pay(4000), sync(), aBuy(), aBuy(), close()), 'PumpSwap: two PumpSwap trades');
no(tx(cuR(), ataCoin(), ataW(), pay(3000), sync(), poolBuy(), aSell(), close()), 'PumpSwap: a pool buy beside a PumpSwap sell');
no(tx(cuR(), ataCoin(), ataW(), pay(2000), sync(), close(), aBuy()), 'PumpSwap: a trade after the close');
no(tx(cuR(), ataCoin(), ataW(), pay(2000), sync(), aBuy(), close(), SystemProgram.transfer({ fromPubkey: user, toPubkey: Keypair.generate().publicKey, lamports: 1 })), 'PumpSwap: a trade plus a SOL transfer');
no(tx(cuR(), ataCoin(), ataW(), pay(2000), sync(), mutate(aBuy(), (k) => { k[2].isWritable = true; return k; }), close()), 'PumpSwap: a read-only account marked writable');
no(tx(cuR(), ataCoin(), ataW(), pay(2000), sync(), mutate(aBuy(), (k) => k.slice(0, 16)), close()), 'PumpSwap: an account missing');
no(tx(cuR(), ataCoin(), ataW(), pay(2000), sync(), new TransactionInstruction({ programId: aBuy().programId, keys: aBuy().keys, data: Buffer.concat([Buffer.from([102, 6, 61, 18, 1, 218, 235, 234]), aBuy().data.subarray(8)]) }), close()), 'PumpSwap: an instruction other than buy_exact_quote_in_v2 / sell_v2');
{
  // a curve trade and a PumpSwap trade in one transaction
  const PC = await import('../client/pumpcurve.mjs');
  const creator = Keypair.generate().publicKey, feeRecipients = [Keypair.generate().publicKey], buybackRecipients = [Keypair.generate().publicKey];
  const curve = { mint: coin, tokenProgram: T22, creator, feeRecipients, buybackRecipients, cashback: false };
  const cBuy = PC.buyIx({ user, mint: coin, tokenProgram: T22, creator, feeRecipient: feeRecipients[0], buybackRecipient: buybackRecipients[0], cashback: false, solIn: 1000n, minOut: 1n });
  no(tx(cuR(), ataCoin(), ataW(), pay(2000), sync(), aBuy(), cBuy, close()), 'a curve trade and a PumpSwap trade together', { ...ex, curve });
}

// ── 4. the activity history: the PumpSwap leg of a split trade ──
{
  const { ammLeg, curveLeg } = await import('../site-src/venue-legs.mjs');
  const { eventsFromTx } = await import('../site-src/pool-events.mjs');
  const { PROGRAM_ID } = await import('../client/eidos.mjs');
  // the recorded mainnet split (its pool and vaults), read against this program's id
  // (the record the split was recorded against, kept with the fixture: site/data/deployment.json is the loop's)
  const dep = { ...JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'pumpswap-split-deployment.json'), 'utf8')), programId: PROGRAM_ID.toBase58() };
  const sx = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'pumpswap-split.json'), 'utf8'));
  for (const x of sx.splits) {
    const l = ammLeg(x.tx, x.user, x.pool);
    const sw = eventsFromTx(x.tx, 'sim', 0, dep).find((e) => e.eventType === 'swap' && e.maker === x.user);
    check(Boolean(sw), `split ${x.side}: the calm leg is read from the same transaction`);
    check(l && l.venue === 'pumpswap' && l.buy === (x.side === 'buy') && String(l.tok) === x.coinMoved && String(l.sol) === x.ammSol,
      `split ${x.side}: PumpSwap leg ${l?.tok} coin / ${l?.sol} lamports, as the simulation moved (${x.coinMoved} / ${x.ammSol})`);
    check(l && l.fee > 0n && l.fee * 10_000n <= l.sol * 125n && l.fee * 10_000n >= l.sol * 110n, `split ${x.side}: the PumpSwap fee ${l?.fee} lamports is its 1.2% (lp + protocol + creator)`);
    check(ammLeg(x.tx, x.user, AMM_PDA.canonicalPool(Keypair.generate().publicKey).toBase58()) === null && ammLeg(x.tx, Keypair.generate().publicKey.toBase58(), x.pool) === null, `split ${x.side}: another pool or another wallet reads nothing`);
    check(curveLeg(x.tx, x.user, sx.mint) === null, `split ${x.side}: no curve leg is read from a PumpSwap trade`);
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
