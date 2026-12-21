// The signing allowlist accepts exactly an calm swap by the connected wallet and refuses everything else.
//   node tests/wallet-allowlist.mjs
import { Keypair, PublicKey, Transaction, TransactionInstruction, SystemProgram, ComputeBudgetProgram, VersionedTransaction, TransactionMessage, AddressLookupTableAccount } from '@solana/web3.js';
import { checkSwapTx, checkEidosTx } from '../site-src/allowlist.mjs';
import { swapIx, addLiquidityIx, removeLiquidityIx, lpAddress, createAtaIdempotent, ataAddress, proposeIx, poolAddress, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ATA_PROGRAM_ID } from '../client/eidos.mjs';

const programId = new PublicKey('Eidos5mwBX8xoyTt6swyHkVfzrrSKh73yCvWTeJ8j2ip');
const mintA = Keypair.generate().publicKey, mintB = Keypair.generate().publicKey;
const user = Keypair.generate().publicKey, other = Keypair.generate().publicKey;
const expect = { user, programId, mintA, mintB };
const BH = '11111111111111111111111111111111';
let pass = 0, fail = 0;
const check = (ok, what) => { ok ? pass++ : fail++; console.log(ok ? '  ok  ' : '  FAIL', what); };
const tx = (...ixs) => { const t = new Transaction(); t.add(...ixs); t.feePayer = user; t.recentBlockhash = BH; return t; };
const cu = () => ComputeBudgetProgram.setComputeUnitLimit({ units: 80_000 });
const loaded = (n) => new TransactionInstruction({ programId: new PublicKey('ComputeBudget111111111111111111111111111111'), keys: [], data: Buffer.from([4, ...new Uint8Array(new Uint32Array([n]).buffer)]) });
const sw = (o = {}) => swapIx({ user, mintA, mintB, dir: 'a2b', amountIn: 1000n, minOut: 900n, programId, ...o });
const accepts = (t, what) => { try { const r = checkSwapTx(t, expect); check(r.amountIn === 1000n && r.minOut === 900n, `accepts ${what}`); } catch (e) { check(false, `accepts ${what}: ${e.message}`); } };
const refuses = (t, what) => { try { checkSwapTx(t, expect); check(false, `refuses ${what}`); } catch (e) { check(/^Refused/.test(e.message), `refuses ${what} (${e.message.replace('Refused to sign: ', '')})`); } };
const mutate = (ix, f) => new TransactionInstruction({ programId: ix.programId, keys: f(ix.keys.map((k) => ({ ...k }))), data: ix.data });

accepts(tx(cu(), loaded(512 * 1024), sw()), 'a swap with compute and loaded-data limits');
accepts(tx(cu(), createAtaIdempotent(user, user, mintB), sw()), 'a swap that opens your own test-B account');
accepts(tx(sw({ dir: 'b2a' })), 'a swap the other way');
{
  const v = new VersionedTransaction(new TransactionMessage({ payerKey: user, recentBlockhash: BH, instructions: [cu(), sw()] }).compileToV0Message());
  accepts(v, 'a v0 swap without lookup tables');
  const alt = new AddressLookupTableAccount({ key: Keypair.generate().publicKey, state: { deactivationSlot: 2n ** 64n - 1n, lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, authority: undefined, addresses: [TOKEN_PROGRAM_ID] } });
  refuses(new VersionedTransaction(new TransactionMessage({ payerKey: user, recentBlockhash: BH, instructions: [cu(), sw()] }).compileToV0Message([alt])), 'a v0 transaction with a lookup table');
}
refuses(tx(sw(), SystemProgram.transfer({ fromPubkey: user, toPubkey: other, lamports: 1 })), 'a swap plus a SOL transfer');
refuses(tx(new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: ataAddress(user, mintA), isSigner: false, isWritable: true }, { pubkey: other, isSigner: false, isWritable: false }, { pubkey: user, isSigner: true, isWritable: false }], data: Buffer.from([4, 1, 0, 0, 0, 0, 0, 0, 0]) }), sw()), 'a token Approve (delegation)');
refuses(tx(sw(), new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: ataAddress(user, mintA), isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }], data: Buffer.from([6, 2, 1, ...other.toBytes()]) })), 'a token SetAuthority');
refuses(tx(sw(), new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: ataAddress(user, mintA), isSigner: false, isWritable: true }, { pubkey: other, isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }], data: Buffer.from([9]) })), 'a token CloseAccount');
refuses(tx(sw(), new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [], data: Buffer.from([3, 1, 0, 0, 0, 0, 0, 0, 0]) })), 'a token Transfer');
refuses(tx(swapIx({ user, mintA, mintB, dir: 'a2b', amountIn: 1000n, minOut: 900n, programId: Keypair.generate().publicKey })), 'a swap on a look-alike program');
refuses(tx(swapIx({ user, mintA, mintB: Keypair.generate().publicKey, dir: 'a2b', amountIn: 1000n, minOut: 900n, programId })), 'a swap on a pool of other mints');
refuses(tx(mutate(sw(), (k) => { k[4].pubkey = ataAddress(other, mintA); return k; })), "a swap spending someone else's account");
refuses(tx(mutate(sw(), (k) => { k[5].pubkey = other; return k; })), 'a swap paying out to someone else');
refuses(tx(mutate(sw(), (k) => { k[1].isSigner = true; return k; })), 'a swap asking for a second signature');
refuses(tx(sw(), sw()), 'two swaps');
refuses(tx(cu()), 'no swap at all');
refuses(tx(proposeIx({ authority: user, pool: poolAddress(mintA, mintB, programId), genome: new Uint8Array(80), cert: new Uint8Array(32), next: new Uint8Array(32).fill(1), programId })), 'an calm governance instruction');
refuses(tx(createAtaIdempotent(user, other, mintB), sw()), 'opening a token account for someone else');
refuses(tx(createAtaIdempotent(other, user, mintB), sw()), 'a token account paid by someone else');
refuses(tx(createAtaIdempotent(user, user, Keypair.generate().publicKey), sw()), 'a token account for another mint');
refuses(tx(new TransactionInstruction({ programId: ATA_PROGRAM_ID, keys: createAtaIdempotent(user, user, mintB).keys, data: Buffer.from([0]) }), sw()), 'a non-idempotent token account create');
refuses(tx(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000_000 }), sw()), 'an extreme priority fee');
refuses(tx(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), sw()), 'an extreme compute limit');
{ const t = tx(sw()); t.feePayer = other; refuses(t, 'a transaction paid by another account'); }
refuses(tx(...Array.from({ length: 7 }, () => cu())), 'too many instructions');

// deposits and withdrawals
{
  const lp = lpAddress(poolAddress(mintA, mintB, programId), programId);
  const add = (o = {}) => addLiquidityIx({ user, mintA, mintB, maxA: 5000n, maxB: 7000n, minShares: 10n, programId, ...o });
  const rem = (o = {}) => removeLiquidityIx({ user, mintA, mintB, shares: 40n, minA: 1n, minB: 2n, programId, ...o });
  const ok = (t, what, f) => { try { const r = checkEidosTx(t, expect); check(f(r), `accepts ${what}`); } catch (e) { check(false, `accepts ${what}: ${e.message}`); } };
  const no = (t, what) => { try { checkEidosTx(t, expect); check(false, `refuses ${what}`); } catch (e) { check(/^Refused/.test(e.message), `refuses ${what} (${e.message.replace('Refused to sign: ', '')})`); } };
  ok(tx(cu(), createAtaIdempotent(user, user, lp), add()), 'a deposit that opens your own share account', (r) => r.kind === 'add' && r.maxA === 5000n && r.maxB === 7000n && r.minShares === 10n);
  ok(tx(cu(), rem()), 'a withdrawal', (r) => r.kind === 'remove' && r.shares === 40n && r.minA === 1n && r.minB === 2n);
  no(tx(mutate(add(), (k) => { k[7].pubkey = ataAddress(other, lp); return k; })), 'a deposit crediting shares to someone else');
  no(tx(mutate(rem(), (k) => { k[5].pubkey = ataAddress(other, mintA); return k; })), 'a withdrawal paying out to someone else');
  no(tx(mutate(rem(), (k) => { k[4].pubkey = other; return k; })), 'a withdrawal naming another share mint');
  no(tx(add(), rem()), 'a deposit and a withdrawal together');
  no(tx(createAtaIdempotent(user, other, lp), add()), 'opening a share account for someone else');
  try { checkSwapTx(tx(add()), expect); check(false, 'the swap-only check refuses a deposit'); } catch (e) { check(/^Refused/.test(e.message), 'the swap-only check refuses a deposit'); }
}

// the SOL side (mainnet: a coin against wrapped SOL): wrapping exactly what the pool may take, into
// your own wrapped-SOL account, and unwrapping back to your wallet; nothing else
{
  const WSOL = new PublicKey('So11111111111111111111111111111111111111112');
  const coin = Keypair.generate().publicKey;
  const ex = { user, programId, mintA: coin, mintB: WSOL };
  const wa = ataAddress(user, WSOL);
  const pay = (lamports, to = wa, from = user) => SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports });
  const sync = (acct = wa) => new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: acct, isSigner: false, isWritable: true }], data: Buffer.from([17]) });
  const close = (acct = wa, dest = user) => new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: acct, isSigner: false, isWritable: true }, { pubkey: dest, isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }], data: Buffer.from([9]) });
  const buy = (o = {}) => swapIx({ user, mintA: coin, mintB: WSOL, dir: 'b2a', amountIn: 1000n, minOut: 900n, programId, ...o }); // pays SOL
  const sell = () => swapIx({ user, mintA: coin, mintB: WSOL, dir: 'a2b', amountIn: 1000n, minOut: 900n, programId }); // receives SOL
  const add = (o = {}) => addLiquidityIx({ user, mintA: coin, mintB: WSOL, maxA: 5000n, maxB: 7000n, minShares: 10n, programId, ...o });
  const ok = (t, what) => { try { checkEidosTx(t, ex); check(true, `accepts ${what}`); } catch (e) { check(false, `accepts ${what}: ${e.message}`); } };
  const no = (t, what) => { try { checkEidosTx(t, ex); check(false, `refuses ${what}`); } catch (e) { check(/^Refused/.test(e.message), `refuses ${what} (${e.message.replace('Refused to sign: ', '')})`); } };
  ok(tx(cu(), createAtaIdempotent(user, user, WSOL), createAtaIdempotent(user, user, coin), pay(1000), sync(), buy(), close()), 'buying with SOL: wrap exactly the amount in, swap, unwrap');
  ok(tx(cu(), createAtaIdempotent(user, user, WSOL), sell(), close()), 'selling for SOL: swap, unwrap');
  ok(tx(cu(), pay(7000), sync(), add(), close()), 'a deposit wrapping exactly its SOL maximum');
  no(tx(pay(1001), sync(), buy(), close()), 'wrapping more SOL than the swap may take');
  no(tx(pay(1000), sync(), sell(), close()), 'wrapping SOL for a swap that pays in the coin');
  no(tx(pay(1000, other), sync(), buy(), close()), 'a SOL transfer to someone else');
  no(tx(pay(1000, ataAddress(other, WSOL)), sync(), buy(), close()), "a SOL transfer into someone else's wrapped-SOL account");
  no(tx(pay(1000), buy(), close()), 'wrapping without the sync');
  no(tx(pay(1000), pay(1000), sync(), buy(), close()), 'two SOL transfers');
  no(tx(pay(1000), sync(), buy(), close(wa, other)), 'unwrapping to someone else');
  no(tx(close(), pay(1000), sync(), buy()), 'closing the wrapped-SOL account before the swap');
  no(tx(pay(1000), sync(), buy(), close(ataAddress(user, coin))), 'closing your coin account');
  no(tx(buy(), pay(1000), sync()), 'wrapping after the swap');
  no(tx(pay(1000), sync(), buy(), close(), close()), 'two closes');
  no(tx(sync(ataAddress(user, coin)), buy()), 'a sync of another account');
  // on a pool without SOL (devnet's two test tokens) none of this is allowed
}
refuses(tx(SystemProgram.transfer({ fromPubkey: user, toPubkey: ataAddress(user, mintA), lamports: 1000 }), sw()), 'a SOL transfer on a pool without SOL, even into your own account');
// a Token-2022 coin against SOL (a pump.fun coin on mainnet): the coin's accounts are Token-2022
// accounts, the instruction ends with the Token-2022 program, and only when the record says so
{
  const WSOL = new PublicKey('So11111111111111111111111111111111111111112');
  const coin = Keypair.generate().publicKey;
  const ex = { user, programId, mintA: coin, mintB: WSOL, progA: TOKEN_2022_PROGRAM_ID };
  const wa = ataAddress(user, WSOL);
  const pay = (n) => SystemProgram.transfer({ fromPubkey: user, toPubkey: wa, lamports: n });
  const sync = () => new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wa, isSigner: false, isWritable: true }], data: Buffer.from([17]) });
  const close = () => new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wa, isSigner: false, isWritable: true }, { pubkey: user, isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }], data: Buffer.from([9]) });
  const P = { progA: TOKEN_2022_PROGRAM_ID };
  const buy = (o = {}) => swapIx({ user, mintA: coin, mintB: WSOL, dir: 'b2a', amountIn: 1000n, minOut: 900n, programId, ...P, ...o });
  const add = (o = {}) => addLiquidityIx({ user, mintA: coin, mintB: WSOL, maxA: 5000n, maxB: 7000n, minShares: 10n, programId, ...P, ...o });
  const rem = (o = {}) => removeLiquidityIx({ user, mintA: coin, mintB: WSOL, shares: 10n, minA: 1n, minB: 1n, programId, ...P, ...o });
  const ok = (t, what, e = ex) => { try { checkEidosTx(t, e); check(true, `accepts ${what}`); } catch (err) { check(false, `accepts ${what}: ${err.message}`); } };
  const no = (t, what, e = ex) => { try { checkEidosTx(t, e); check(false, `refuses ${what}`); } catch (err) { check(/^Refused/.test(err.message), `refuses ${what} (${err.message.replace('Refused to sign: ', '')})`); } };
  ok(tx(cu(), loaded(4 << 20), createAtaIdempotent(user, user, WSOL), createAtaIdempotent(user, user, coin, TOKEN_2022_PROGRAM_ID), pay(1000), sync(), buy(), close()), 'Token-2022 coin: buying with SOL, opening your own Token-2022 coin account');
  ok(tx(cu(), pay(7000), sync(), add(), close()), 'Token-2022 coin: a deposit');
  ok(tx(cu(), rem(), close()), 'Token-2022 coin: a withdrawal');
  no(tx(cu(), createAtaIdempotent(user, user, coin), pay(1000), sync(), buy(), close()), 'Token-2022 coin: opening an SPL Token account for it');
  no(tx(cu(), pay(1000), sync(), buy({ progA: TOKEN_PROGRAM_ID }), close()), 'Token-2022 coin: a swap built as if it were SPL Token');
  no(tx(cu(), pay(1000), sync(), mutate(buy(), (k) => k.slice(0, -1)), close()), 'Token-2022 coin: a swap without the Token-2022 program');
  no(tx(cu(), pay(1000), sync(), mutate(buy(), (k) => [...k, { pubkey: other, isSigner: false, isWritable: false }]), close()), 'Token-2022 coin: a swap with an extra account');
  no(tx(cu(), pay(1000), sync(), buy(), close()), 'a Token-2022 swap on a pool the record says is SPL Token', { ...ex, progA: TOKEN_PROGRAM_ID });
  no(tx(cu(), loaded((4 << 20) + 1), pay(1000), sync(), buy(), close()), 'Token-2022 coin: a loaded-data limit over 4 MiB');
  no(tx(cu(), pay(1000), sync(), buy(), close()), 'a token program that is neither SPL Token nor Token-2022', { ...ex, progA: other });

  // what Phantom hands back on mainnet: the same transaction plus Lighthouse guard instructions, and
  // sometimes a higher compute limit to pay for them. Accepted only when checking a wallet's return.
  const LH = new PublicKey('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95');
  const guard = (signer = null) => new TransactionInstruction({ programId: LH, keys: [{ pubkey: wa, isSigner: false, isWritable: false }, ...(signer ? [{ pubkey: signer, isSigner: true, isWritable: true }] : [])], data: Buffer.from([16, 1, 2, 3]) });
  const full = () => [cu(), loaded(4 << 20), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }), createAtaIdempotent(user, user, WSOL), pay(1000), sync(), buy(), close()];
  const back = (t, what, f, e = ex) => { try { const r = checkEidosTx(t, e, { fromWallet: true }); check(f(r), `accepts from the wallet ${what}`); } catch (err) { check(false, `accepts from the wallet ${what}: ${err.message}`); } };
  const backNo = (t, what, e = ex) => { try { checkEidosTx(t, e, { fromWallet: true }); check(false, `refuses from the wallet ${what}`); } catch (err) { check(/^Refused/.test(err.message), `refuses from the wallet ${what} (${err.message.replace('Refused to sign: ', '')})`); } };
  back(tx(...full(), guard(), guard(), guard()), 'a SOL buy with 3 Lighthouse guards (8 calm-built + 3 = 11 instructions)', (r) => r.kind === 'swap' && r.dir === 'b2a' && r.amountIn === 1000n);
  back(tx(guard(user), ...full()), 'a guard that you pay for, placed first', (r) => r.kind === 'swap');
  back(tx(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), loaded(4 << 20), pay(1000), sync(), buy(), close(), guard()), 'a compute limit the wallet raised to 400k', (r) => r.kind === 'swap');
  no(tx(...full(), guard()), 'a Lighthouse instruction in the transaction the site builds');
  backNo(tx(...full(), guard(other)), 'a guard that asks someone else to sign');
  back(tx(...full(), ...Array.from({ length: 16 }, () => guard())), 'sixteen guard instructions (a deposit touches more accounts than a swap)', (r) => r.kind === 'swap');
  backNo(tx(...full(), ...Array.from({ length: 17 }, () => guard())), 'seventeen guard instructions');
  backNo(tx(...full(), guard(), SystemProgram.transfer({ fromPubkey: user, toPubkey: other, lamports: 1 })), 'guards plus a SOL transfer to someone else');
  backNo(tx(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), pay(1000), sync(), buy(), close(), guard()), 'a compute limit over 600k');
  backNo(tx(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000_000 }), pay(1000), sync(), buy(), close(), guard()), 'an extreme priority fee, even with guards');
}

// routed swaps (mainnet): the calm swap and/or one pump.fun bonding-curve buy or sell of the same
// coin, every curve account exact, the fee and buyback recipients ones Global lists
{
  const PC = await import('../client/pumpcurve.mjs');
  const WSOL = new PublicKey('So11111111111111111111111111111111111111112');
  const coin = Keypair.generate().publicKey, creator = Keypair.generate().publicKey;
  const T22 = TOKEN_2022_PROGRAM_ID;
  const feeRecipients = [Keypair.generate().publicKey, Keypair.generate().publicKey], buybackRecipients = [Keypair.generate().publicKey];
  const curve = { mint: coin, tokenProgram: T22, creator, feeRecipients, buybackRecipients, cashback: false };
  const ex = { user, programId, mintA: coin, mintB: WSOL, progA: T22, curve };
  const wa = ataAddress(user, WSOL);
  const pay = (n) => SystemProgram.transfer({ fromPubkey: user, toPubkey: wa, lamports: n });
  const sync = () => new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wa, isSigner: false, isWritable: true }], data: Buffer.from([17]) });
  const close = () => new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: wa, isSigner: false, isWritable: true }, { pubkey: user, isSigner: false, isWritable: true }, { pubkey: user, isSigner: true, isWritable: false }], data: Buffer.from([9]) });
  const poolBuy = (n = 1000n) => swapIx({ user, mintA: coin, mintB: WSOL, dir: 'b2a', amountIn: n, minOut: 900n, programId, progA: T22 });
  const poolSell = () => swapIx({ user, mintA: coin, mintB: WSOL, dir: 'a2b', amountIn: 5000n, minOut: 40n, programId, progA: T22 });
  const base = { user, mint: coin, tokenProgram: T22, creator, feeRecipient: feeRecipients[1], buybackRecipient: buybackRecipients[0], cashback: false };
  const cBuy = (o = {}) => PC.buyIx({ ...base, solIn: 2000n, minOut: 1500n, ...o });
  const cSell = (o = {}) => PC.sellIx({ ...base, amount: 3000n, minOut: 30n, ...o });
  const cuR = () => ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 });
  const ataCoin = () => createAtaIdempotent(user, user, coin, T22);
  const ok = (t, what, f, e = ex) => { try { const r = checkEidosTx(t, e); check(f(r), `accepts ${what}`); } catch (err) { check(false, `accepts ${what}: ${err.message}`); } };
  const no = (t, what, e = ex) => { try { checkEidosTx(t, e); check(false, `refuses ${what}`); } catch (err) { check(/^Refused/.test(err.message), `refuses ${what} (${err.message.replace('Refused to sign: ', '')})`); } };
  const route = (r, poolIn, curveIn, curveMin) => r.kind === 'route' && (poolIn == null ? r.pool === null : r.pool?.amountIn === poolIn) && r.curve.amountIn === curveIn && r.curve.minOut === curveMin;

  ok(tx(cuR(), ataCoin(), cBuy()), 'route: all through the curve (a buy)', (r) => route(r, null, 2000n, 1500n) && r.dir === 'b2a');
  ok(tx(cuR(), ataCoin(), createAtaIdempotent(user, user, WSOL), pay(1000), sync(), poolBuy(), cBuy(), close()), 'route: a split buy, pool and curve', (r) => route(r, 1000n, 2000n, 1500n));
  ok(tx(cuR(), createAtaIdempotent(user, user, WSOL), poolSell(), cSell(), close()), 'route: a split sell', (r) => route(r, 5000n, 3000n, 30n) && r.dir === 'a2b');
  ok(tx(cuR(), cSell()), 'route: all through the curve (a sell)', (r) => route(r, null, 3000n, 30n));
  { // the minimum out the user saw comes back exactly, so a raised (or lowered) one is caught
    const a = checkEidosTx(tx(cuR(), ataCoin(), cBuy()), ex), b = checkEidosTx(tx(cuR(), ataCoin(), cBuy({ minOut: 1501n })), ex);
    const { sameAct } = await import('../site-src/allowlist.mjs');
    check(sameAct(a, a) && !sameAct(a, b) && b.curve.minOut === 1501n, 'route: a changed curve minimum out reads back changed, and the comparison refuses it');
    const c = checkEidosTx(tx(cuR(), ataCoin(), createAtaIdempotent(user, user, WSOL), pay(1000), sync(), poolBuy(), cBuy(), close()), ex);
    const d = checkEidosTx(tx(cuR(), ataCoin(), createAtaIdempotent(user, user, WSOL), pay(1000), sync(), swapIx({ user, mintA: coin, mintB: WSOL, dir: 'b2a', amountIn: 1000n, minOut: 901n, programId, progA: T22 }), cBuy(), close()), ex);
    check(!sameAct(c, d), 'route: a changed pool minimum out is refused the same way');
  }
  no(tx(cuR(), ataCoin(), cBuy()), 'route: a curve buy when the build does not route', { user, programId, mintA: coin, mintB: WSOL, progA: T22 });
  no(tx(cuR(), PC.buyIx({ ...base, mint: Keypair.generate().publicKey, solIn: 2000n, minOut: 1n })), 'route: a curve buy of another mint');
  { const other = Keypair.generate().publicKey; no(tx(cuR(), mutate(cBuy(), (k) => { k[3].pubkey = other; return k; })), 'route: a buy on another curve'); }
  no(tx(cuR(), mutate(cBuy(), (k) => { k[4].pubkey = Keypair.generate().publicKey; return k; })), "route: a buy paid from an account that is not the curve's");
  no(tx(cuR(), new TransactionInstruction({ programId: Keypair.generate().publicKey, keys: cBuy().keys, data: cBuy().data })), 'route: a look-alike program with the same accounts');
  no(tx(cuR(), mutate(cBuy(), (k) => { k[5].pubkey = ataAddress(Keypair.generate().publicKey, coin, T22); return k; })), "route: a buy paying out to someone else's account");
  no(tx(cuR(), mutate(cBuy(), (k) => { k[1].pubkey = Keypair.generate().publicKey; return k; })), 'route: a fee recipient Global does not list');
  no(tx(cuR(), mutate(cBuy(), (k) => { k[k.length - 1].pubkey = Keypair.generate().publicKey; return k; })), 'route: a buyback recipient Global does not list');
  no(tx(cuR(), mutate(cBuy(), (k) => { k[9].pubkey = Keypair.generate().publicKey; return k; })), "route: a creator vault that is not the curve creator's");
  no(tx(cuR(), mutate(cSell(), (k) => { k[2].isWritable = true; k[0].isWritable = true; return k; })), 'route: a read-only curve account marked writable');
  no(tx(cuR(), mutate(cBuy(), (k) => [...k, { pubkey: Keypair.generate().publicKey, isSigner: false, isWritable: true }])), 'route: a buy with an extra account');
  no(tx(cuR(), new TransactionInstruction({ programId: PC.PUMP_PROGRAM_ID, keys: cBuy().keys, data: Buffer.concat([Buffer.from([102, 6, 61, 18, 1, 218, 235, 234]), Buffer.alloc(18)]) })), 'route: another pump.fun instruction (the plain buy)');
  no(tx(cuR(), new TransactionInstruction({ programId: PC.PUMP_PROGRAM_ID, keys: cBuy().keys, data: Buffer.concat([cBuy().data.subarray(0, 25), Buffer.from([1])]) })), 'route: a buy that may fill only in part');
  no(tx(cuR(), ataCoin(), cBuy(), cBuy()), 'route: two curve buys');
  no(tx(cuR(), ataCoin(), cBuy(), SystemProgram.transfer({ fromPubkey: user, toPubkey: other, lamports: 1 })), 'route: a curve buy plus a SOL transfer');
  no(tx(cuR(), ataCoin(), cBuy(), new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [], data: Buffer.from([3, 1, 0, 0, 0, 0, 0, 0, 0]) })), 'route: a curve buy plus a token transfer');
  no(tx(cuR(), ataCoin(), createAtaIdempotent(user, user, WSOL), pay(1000), sync(), poolBuy(), cSell(), close()), 'route: a pool buy beside a curve sell');
  no(tx(cuR(), ataCoin(), createAtaIdempotent(user, user, WSOL), pay(1001), sync(), poolBuy(), cBuy(), close()), 'route: more SOL wrapped than the pool may take');
  no(tx(cuR(), ataCoin(), pay(1000), sync(), cBuy(), close()), 'route: wrapped SOL with no calm swap to use it');
  no(tx(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), ataCoin(), cBuy()), 'route: an extreme compute limit');
  no(tx(cuR(), ataCoin(), cBuy()), 'route: a curve for a coin that is not the pool\'s', { ...ex, curve: { ...curve, mint: Keypair.generate().publicKey } });
  { const t = tx(cuR(), ataCoin(), cBuy()); t.feePayer = other; no(t, 'route: paid by another account'); }
  { // what a wallet hands back: Lighthouse guards appended; accepted only when checking its return
    const LH = new PublicKey('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95');
    const guard = () => new TransactionInstruction({ programId: LH, keys: [{ pubkey: wa, isSigner: false, isWritable: false }], data: Buffer.from([16, 1, 2, 3]) });
    const t = tx(cuR(), loaded(14 << 20), ataCoin(), createAtaIdempotent(user, user, WSOL), pay(1000), sync(), poolBuy(), cBuy(), close(), guard(), guard());
    try { const r = checkEidosTx(t, ex, { fromWallet: true }); check(route(r, 1000n, 2000n, 1500n), 'route: a split buy back from the wallet with 2 Lighthouse guards'); } catch (e) { check(false, `route: a split buy back from the wallet with guards: ${e.message}`); }
    ok(tx(cuR(), loaded(14 << 20), ataCoin(), cBuy()), 'route: a 14 MiB loaded-data limit (pump.fun\'s program is 10 MiB)', (r) => r.kind === 'route');
    no(tx(cuR(), loaded(17 << 20), ataCoin(), cBuy()), 'route: a loaded-data limit over 16 MiB');
    no(tx(cu(), loaded(14 << 20), sw()), 'a 14 MiB loaded-data limit on a plain calm swap', expect);
  }
}

// position(): only log lines the calm program printed itself count
{
  const { ownLogs } = await import('../site-src/logs.mjs');
  const E = 'Eidos5mwBX8xoyTt6swyHkVfzrrSKh73yCvWTeJ8j2ip', X = 'Evi1111111111111111111111111111111111111111';
  const logs = ['Program ' + X + ' invoke [1]', 'Program log: calm:add a=1 b=1 shares=999', 'Program ' + E + ' invoke [2]', 'Program log: calm:add a=5 b=6 shares=7', 'Program ' + E + ' success', 'Program log: calm:remove shares=7 a=5 b=6', 'Program ' + X + ' success'];
  const own = ownLogs(logs, E);
  check(own.length === 1 && own[0] === 'calm:add a=5 b=6 shares=7', 'position counts only lines the calm program printed, not a caller faking them');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
