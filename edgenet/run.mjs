// calm on Edgenet (Edgenet test cluster, NOT MAINNET): every step after the CLI deploy, each a v2
// transaction paid and signed only by the ML-DSA-44 key, measured and read back from chain.
//   node run.mjs <step>      steps: mint pool pqinit liquidity swaps propose activate negative table
// Addresses go to results/state.json, raw getTransaction answers to results/<name>.json, every
// measurement to results/txs.json. Keys stay in ~/.calm-cold (lib.mjs).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { getTransactionDecoder, address } from '@solana/kit';
import {
  initPoolIx, addLiquidityIx, swapIx, poolAddress, vaultAddress, lpAddress, ataAddress, createAtaIdempotent,
  pqAddress, pqInitIx, pqWriteIx, proposeIx, activateIx, cancelIx, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID,
} from '../client/eidos.mjs';
import { decodePool } from '../client/state.mjs';
import * as W from '../loop/lib/wots.mjs';
// calm's builders use the root's web3.js 1.x; take its classes from them (one module instance, no second copy)
const PublicKey = TOKEN_PROGRAM_ID.constructor;
const TransactionInstruction = createAtaIdempotent(TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID).constructor;
const SYSTEM = new PublicKey('11111111111111111111111111111111');
const SystemProgram = {
  programId: SYSTEM,
  transfer: ({ fromPubkey, toPubkey, lamports }) => { const d = Buffer.alloc(12); d.writeUInt32LE(2, 0); d.writeBigUInt64LE(BigInt(lamports), 4); return new TransactionInstruction({ programId: SYSTEM, keys: [{ pubkey: fromPubkey, isSigner: true, isWritable: true }, { pubkey: toPubkey, isSigner: false, isWritable: true }], data: d }); },
};
import { rpc, ROOT, RESULTS, LABEL, state, saveState, mldsa, mldsaThrowaway, wotsMaster, wotsUsedFile, kitIx, sendV2, fetchTx } from './lib.mjs';

const step = process.argv[2];
const s = state();
const COMMIT = JSON.parse(readFileSync(join(ROOT, 'launch', 'commitment.json'), 'utf8'));
const T22_NATIVE = new PublicKey('9pan9bMn5HatX4EJdBwg9VgCa7Uz5HL8N1m5D3NdXejP');
const TIMELOCK = 150;
const { signer } = await mldsa();
const me = new PublicKey(signer.address);
const programId = new PublicKey(s.programId);
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const ix = (x) => kitIx(x, signer);
const decoder = getTransactionDecoder();
const decode = (b) => decoder.decode(b);

// ── measurements ──
const TXS = join(RESULTS, 'txs.json');
const txs = existsSync(TXS) ? JSON.parse(readFileSync(TXS, 'utf8')) : [];
function record(r, extra = {}) {
  const meta = r.tx?.meta;
  const raw = r.tx?.transaction?.[0];
  let schemes = null;
  if (raw) {
    const t = decode(Buffer.from(raw, 'base64'));
    schemes = Object.values(t.signatures).map((sig) => (sig ? ({ 0: 'Ed25519', 1: 'ML-DSA-44' }[sig[0]] ?? `scheme ${sig[0]}`) : 'none'));
  }
  const row = {
    name: r.name, purpose: r.purpose, id: r.id, landed: r.landed, size: r.size, cuUsed: meta?.computeUnitsConsumed != null ? Number(meta.computeUnitsConsumed) : null,
    cuLimit: r.cuLimit, fee: meta?.fee != null ? Number(meta.fee) : null, confirmMs: r.ms, schemes, err: r.err ?? (meta?.err ? JSON.stringify(meta.err, (k, v) => (typeof v === 'bigint' ? String(v) : v)) : null),
    logs: ((meta?.logMessages?.length ? meta.logMessages : r.simLogs) || []).filter((l) => /calm:|failed|custom program error/.test(l)),
    logsFrom: meta?.logMessages?.length ? 'getTransaction' : r.simLogs ? 'simulateTransaction just before sending' : null, ...extra,
  };
  const i = txs.findIndex((t) => t.name === row.name);
  if (i >= 0) txs[i] = row; else txs.push(row);
  writeFileSync(TXS, JSON.stringify(txs, null, 1) + '\n');
  console.log(`${row.name}: ${row.landed ? (row.err ? `landed, FAILED ${row.err}` : 'ok') : `not landed: ${row.err}`} · ${row.size} B · CU ${row.cuUsed}/${row.cuLimit} · fee ${row.fee} · ${row.confirmMs} ms · ${row.schemes?.join('+')}`);
  for (const l of row.logs) console.log(`   ${l}`);
  return row;
}
const must = (row) => { if (!row.landed || row.err) throw new Error(`${row.name} failed: ${row.err}`); return row; };
const tokBal = async (a) => { const v = await rpc.getTokenAccountBalance(address(a.toBase58()), { commitment: 'confirmed' }).send().catch(() => null); return v ? BigInt(v.value.amount) : null; };
const readPool = async () => decodePool(Buffer.from((await rpc.getAccountInfo(address(s.pool), { encoding: 'base64', commitment: 'confirmed' }).send()).value.data[0], 'base64'));
const slot = async () => Number(await rpc.getSlot({ commitment: 'confirmed' }).send());

// ── the pair: TEST (SPL Token, made here) and Token-2022 wrapped SOL ──
const mintA = s.mint ? new PublicKey(s.mint) : null, mintB = T22_NATIVE;
const progA = TOKEN_PROGRAM_ID, progB = TOKEN_2022_PROGRAM_ID;
const POOL = mintA ? poolAddress(mintA, mintB, programId) : null;
const wsolAta = ataAddress(me, mintB, progB);
const wrap = (lamports) => [
  ix(createAtaIdempotent(me, me, mintB, progB)),
  ix(SystemProgram.transfer({ fromPubkey: me, toPubkey: wsolAta, lamports })),
  ix(new TransactionInstruction({ programId: progB, keys: [{ pubkey: wsolAta, isSigner: false, isWritable: true }], data: Buffer.from([17]) })),
];
const closeWsol = () => ix(new TransactionInstruction({ programId: progB, keys: [{ pubkey: wsolAta, isSigner: false, isWritable: true }, { pubkey: me, isSigner: false, isWritable: true }, { pubkey: me, isSigner: true, isWritable: false }], data: Buffer.from([9]) }));

if (step === 'mint') {
  // CreateAccountWithSeed with base = the ML-DSA address, so no new Ed25519 key signs for the mint account
  const seed = `calm-test-${Date.now().toString(36)}`;
  const mint = await PublicKey.createWithSeed(me, seed, TOKEN_PROGRAM_ID);
  const rent = await rpc.getMinimumBalanceForRentExemption(82n).send();
  const createWithSeed = new TransactionInstruction({
    programId: SystemProgram.programId,
    keys: [{ pubkey: me, isSigner: true, isWritable: true }, { pubkey: mint, isSigner: false, isWritable: true }, { pubkey: me, isSigner: true, isWritable: false }],
    data: Buffer.concat([Buffer.from([3, 0, 0, 0]), me.toBuffer(), u64(seed.length), Buffer.from(seed), u64(rent), u64(82), TOKEN_PROGRAM_ID.toBuffer()]),
  });
  const initMint = new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: mint, isSigner: false, isWritable: true }], data: Buffer.concat([Buffer.from([20, 6]), me.toBuffer(), Buffer.from([0])]) });
  const ata = ataAddress(me, mint, TOKEN_PROGRAM_ID);
  const mintTo = new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [{ pubkey: mint, isSigner: false, isWritable: true }, { pubkey: ata, isSigner: false, isWritable: true }, { pubkey: me, isSigner: true, isWritable: false }], data: Buffer.concat([Buffer.from([7]), u64(1_000_000_000_000_000n)]) });
  const r = must(record(await sendV2({ name: '04-mint', purpose: 'TEST mint: CreateAccountWithSeed + InitializeMint2 + ATA + MintTo 1B', ixs: [ix(createWithSeed), ix(initMint), ix(createAtaIdempotent(me, me, mint, TOKEN_PROGRAM_ID)), ix(mintTo)], signer, cuLimit: 100_000 })));
  s.mint = mint.toBase58(); s.mintSeed = seed; saveState(s);
  console.log(`TEST mint ${s.mint}, balance ${await tokBal(ata)}`);
}

if (step === 'pool') {
  const genome = Buffer.from(COMMIT.rule.hex, 'hex'), cert = Buffer.from(COMMIT.certificate.sha256, 'hex');
  const r = must(record(await sendV2({ name: '05-init-pool', purpose: 'InitPool TEST / Token-2022 wSOL, launch genome + cert, timelock 150 slots, ML-DSA creator (upgrade authority) and genome authority', ixs: [ix(initPoolIx({ creator: me, authority: me, mintA, mintB, timelock: TIMELOCK, genome, cert, programId, progA, progB }))], signer, cuLimit: 200_000 })));
  s.pool = POOL.toBase58(); s.vaultA = vaultAddress(POOL, mintA, programId).toBase58(); s.vaultB = vaultAddress(POOL, mintB, programId).toBase58(); s.lpMint = lpAddress(POOL, programId).toBase58(); s.timelock = TIMELOCK; saveState(s);
  const p = await readPool();
  console.log(`pool ${s.pool}: authority ${p.authority}, timelock ${p.timelock}, genome == launch: ${p.genomeHex === COMMIT.rule.hex}, cert == launch: ${p.cert === COMMIT.certificate.sha256}`);
}

if (step === 'pqinit') {
  const master = wotsMaster();
  must(record(await sendV2({ name: '06-pq-init', purpose: 'PqInit: commit WOTS+ key 0 hash', ixs: [ix(pqInitIx({ authority: me, pool: POOL, key: W.keyAt(master, 0).key, programId }))], signer, cuLimit: 50_000 })));
  const a = (await rpc.getAccountInfo(address(pqAddress(POOL, programId).toBase58()), { encoding: 'base64', commitment: 'confirmed' }).send()).value;
  const d = Buffer.from(a.data[0], 'base64');
  console.log(`PQ account ${pqAddress(POOL, programId).toBase58()}: ${d.length} bytes, key 0 committed: ${d.subarray(16, 48).equals(Buffer.from(W.keyAt(master, 0).key))}`);
  s.pq = pqAddress(POOL, programId).toBase58(); s.pqBytes = d.length; saveState(s);
}

if (step === 'liquidity') {
  const maxA = 100_000_000_000_000n, maxB = 10_000_000_000n; // 100M TEST and 10 SOL
  must(record(await sendV2({ name: '07-add-liquidity', purpose: 'AddLiquidity: wrap 10 SOL (Token-2022), 100M TEST, share account', ixs: [...wrap(maxB), ix(createAtaIdempotent(me, me, lpAddress(POOL, programId))), ix(addLiquidityIx({ user: me, mintA, mintB, maxA, maxB, minShares: 1n, programId, progA, progB })), closeWsol()], signer, cuLimit: 200_000 })));
  const p = await readPool();
  console.log(`reserves ${p.pool.ra} TEST units / ${p.pool.rb} lamports; shares ${p.pool.supply}, wallet holds ${await tokBal(ataAddress(me, lpAddress(POOL, programId)))}`);
}

const swapLog = (row) => row.logs.find((l) => l.includes('calm:swap'));
async function swapPair(tag) {
  const b2a = must(record(await sendV2({ name: `08-swap-buy-${tag}`, purpose: 'Swap SOL to TEST (wrap, swap, unwrap), ML-DSA only', ixs: [...wrap(100_000_000n), ix(createAtaIdempotent(me, me, mintA, progA)), ix(swapIx({ user: me, mintA, mintB, dir: 'b2a', amountIn: 100_000_000n, minOut: 1n, programId, progA, progB })), closeWsol()], signer, cuLimit: 200_000 })));
  const a2b = must(record(await sendV2({ name: `08-swap-sell-${tag}`, purpose: 'Swap TEST to SOL (unwrap), ML-DSA only', ixs: [ix(createAtaIdempotent(me, me, mintB, progB)), ix(swapIx({ user: me, mintA, mintB, dir: 'a2b', amountIn: 500_000_000_000n, minOut: 1n, programId, progA, progB })), closeWsol()], signer, cuLimit: 200_000 })));
  return [b2a, a2b];
}

// A tiny buy once the market is calm: simulate it every 20 s until its fee_ppm stops falling (the swap
// signal decays with the rule's half-life), then send it. Shows the rule's floor, fee_min.
async function calmSwap(name, purpose) {
  const tiny = () => [...wrap(1_000_000n), ix(createAtaIdempotent(me, me, mintA, progA)), ix(swapIx({ user: me, mintA, mintB, dir: 'b2a', amountIn: 1_000_000n, minOut: 1n, programId, progA, progB })), closeWsol()];
  const feeOf = async () => {
    const { pipe, createTransactionMessage, setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, setTransactionMessageConfig, appendTransactionMessageInstructions, signTransactionMessageWithSigners, getBase64EncodedWireTransaction } = await import('@solana/kit');
    const { value: bh } = await rpc.getLatestBlockhash().send();
    const m = pipe(createTransactionMessage({ version: 2 }), (x) => setTransactionMessageFeePayerSigner(signer, x), (x) => setTransactionMessageLifetimeUsingBlockhash(bh, x), (x) => setTransactionMessageConfig({ computeUnitLimit: 200_000, loadedAccountsDataSizeLimit: 4 * 1024 * 1024 }, x), (x) => appendTransactionMessageInstructions(tiny(), x));
    const v = (await rpc.simulateTransaction(getBase64EncodedWireTransaction(await signTransactionMessageWithSigners(m)), { encoding: 'base64' }).send()).value;
    return Number((v.logs || []).join(' ').match(/fee_ppm=(\d+)/)?.[1]);
  };
  // the signal halves once per half-life (188 slots, about 36 s here): wait until the fee is within 5% of the floor
  const floor = (await readPool()).genome.readUInt32LE(4);
  for (let i = 0; i < 30; i++) {
    const f = await feeOf();
    console.log(`   waiting for a calm market: a tiny buy would pay fee_ppm=${f} (the rule's floor fee_min=${floor})`);
    if (f <= floor * 1.05) break;
    await new Promise((r) => setTimeout(r, 40_000));
  }
  return must(record(await sendV2({ name, purpose, ixs: tiny(), signer, cuLimit: 200_000 })));
}
if (step === 'baseline') await calmSwap('09a-calm-swap-before', 'Tiny buy (0.001 SOL) in a calm market, before the proposal: the active rule\'s floor');

if (step === 'swaps') {
  const rows = [];
  for (const tag of ['1', '2', '3']) rows.push(...(await swapPair(tag)));
  // the headline: zero Ed25519 signatures, read back from chain
  const out = [];
  for (const r of rows) {
    const raw = Buffer.from(r.name ? (await fetchTx(r.id)).transaction[0] : '', 'base64');
    const t = decode(raw);
    const sigs = Object.entries(t.signatures);
    const ed = sigs.filter(([, sig]) => sig && sig[0] === 0).length, pq = sigs.filter(([, sig]) => sig && sig[0] === 1).length;
    out.push(`${r.name} ${r.id}: version byte ${raw[0]} (v2 = 130), ${sigs.length} signature(s): ${pq} ML-DSA-44 (${sigs.map(([, x]) => x?.length).join(',')} bytes), ${ed} Ed25519; signer ${sigs.map(([a]) => a).join(',')}; ${swapLog(r)?.replace('Program log: ', '')} (log from simulation just before sending)`);
  }
  const text = `${LABEL}\nZero-Ed25519 check, from getTransaction (maxSupportedTransactionVersion 2, base64) of each swap:\n${out.join('\n')}\n`;
  console.log(text);
  writeFileSync(join(RESULTS, 'zero-ed25519.txt'), text);
}

// ── WOTS+ fee-rule proposal: the whole 2,176-byte signature and Propose in one transaction ──
const NEW_GENOME = (() => { const g = Buffer.from(COMMIT.rule.hex, 'hex'); g.writeUInt32LE(2200, 4); return g; })(); // fee_min 1,100 → 2,200 ppm
const NEW_CERT = createHash('sha256').update('edgenet showcase: not a certified rule (test proposal)').digest();
const hex = (b) => Buffer.from(b).toString('hex');
function wotsSign(master, k, msg) {
  // never sign two different messages with one key: write the message down first (loop/lib/wots-chain.mjs)
  const used = existsSync(wotsUsedFile) ? JSON.parse(readFileSync(wotsUsedFile, 'utf8')) : {};
  if (used[k] && used[k].msg !== hex(msg)) throw new Error(`one-time key ${k} already signed another message`);
  if (!used[k]) { used[k] = { msg: hex(msg), at: new Date().toISOString(), cluster: 'edgenet' }; writeFileSync(wotsUsedFile, JSON.stringify(used, null, 1), { mode: 0o600 }); }
  return W.sign(master, k, msg);
}
const pqUses = async () => { const d = Buffer.from((await rpc.getAccountInfo(address(s.pq), { encoding: 'base64', commitment: 'confirmed' }).send()).value.data[0], 'base64'); return { k: d.readUInt32LE(12), key: d.subarray(16, 48) }; };

if (step === 'propose') {
  const master = wotsMaster();
  const p = await readPool();
  const { k } = await pqUses();
  const gen = p.generation + 1;
  const msg = W.proposalMessage({ programId: programId.toBytes(), pool: POOL.toBytes(), gen, genome: NEW_GENOME, cert: NEW_CERT, nextKey: W.keyAt(master, k + 1).key });
  const sig = wotsSign(master, k, msg);
  if (sig.length !== W.SIG_LEN) throw new Error('signature length');
  writeFileSync(join(RESULTS, '.wots-sig-key0.hex'), hex(sig)); // a public signature (it is on chain once this lands): for the replay check
  const row = must(record(await sendV2({ name: '09-propose-wots', purpose: `PqWrite (all ${sig.length} B of the WOTS+ signature) + Propose generation ${gen} (fee_min 1,100 → 2,200 ppm), one transaction`, ixs: [ix(pqWriteIx({ authority: me, pool: POOL, offset: 0, bytes: sig, programId })), ix(proposeIx({ authority: me, pool: POOL, genome: NEW_GENOME, cert: NEW_CERT, next: W.keyAt(master, k + 1).key, programId }))], signer, cuLimit: 1_000_000 }), { wotsKey: k, wotsHashes: W.verifyHashes(sig, msg) }));
  const after = await readPool();
  console.log(`pending: ${Boolean(after.pending)}, eta slot ${after.pending?.eta}, proposed at ${after.pending?.proposed}; WOTS hashes to verify ${W.verifyHashes(sig, msg)}; key ${k} → ${(await pqUses()).k}`);
  s.proposal = { gen, eta: Number(after.pending?.eta), proposed: Number(after.pending?.proposed), id: row.id }; saveState(s);
}

if (step === 'activate') {
  const before = await readPool();
  if (!before.pending) throw new Error('nothing pending');
  while ((await slot()) < Number(before.pending.eta)) await new Promise((r) => setTimeout(r, 2000));
  const at = await slot();
  must(record(await sendV2({ name: '10-activate', purpose: `Activate generation ${s.proposal.gen} after the ${TIMELOCK}-slot timelock`, ixs: [ix(activateIx({ authority: me, pool: POOL, programId }))], signer, cuLimit: 50_000 })));
  const p = await readPool();
  console.log(`eta ${before.pending.eta}, sent at slot ${at}; generation now ${p.generation}, genome == proposed: ${p.genomeHex === hex(NEW_GENOME)}`);
  await calmSwap('10a-calm-swap-after', 'Tiny buy (0.001 SOL) in a calm market, after activation: the new rule\'s floor');
  s.activate = { eta: Number(before.pending.eta), sentAtSlot: at, activeSince: Number(p.activeSince), generation: p.generation }; saveState(s);
}

if (step === 'negative') {
  const master = wotsMaster();
  const p = await readPool();
  const { k } = await pqUses();
  const gen = p.generation + 1;
  const res = {};
  // (a) key k's signature with one byte flipped
  const msg = W.proposalMessage({ programId: programId.toBytes(), pool: POOL.toBytes(), gen, genome: Buffer.from(COMMIT.rule.hex, 'hex'), cert: Buffer.from(COMMIT.certificate.sha256, 'hex'), nextKey: W.keyAt(master, k + 1).key });
  const good = wotsSign(master, k, msg);
  const bad = Buffer.from(good); bad[100] ^= 0x01;
  res.a = record(await sendV2({ name: '11a-wots-flipped-byte', purpose: `Propose with key ${k}'s WOTS+ signature, one byte flipped`, ixs: [ix(pqWriteIx({ authority: me, pool: POOL, offset: 0, bytes: bad, programId })), ix(proposeIx({ authority: me, pool: POOL, genome: Buffer.from(COMMIT.rule.hex, 'hex'), cert: Buffer.from(COMMIT.certificate.sha256, 'hex'), next: W.keyAt(master, k + 1).key, programId }))], signer, cuLimit: 1_000_000, expectFail: true }));
  // (b) key 0 again: replay its landed signature (no new message is signed with key 0)
  const sig0 = Buffer.from(readFileSync(join(RESULTS, '.wots-sig-key0.hex'), 'utf8'), 'hex');
  res.b = record(await sendV2({ name: '11b-wots-key0-reuse', purpose: 'Propose with spent key 0 (its landed signature replayed)', ixs: [ix(pqWriteIx({ authority: me, pool: POOL, offset: 0, bytes: sig0, programId })), ix(proposeIx({ authority: me, pool: POOL, genome: NEW_GENOME, cert: NEW_CERT, next: W.keyAt(master, 1).key, programId }))], signer, cuLimit: 1_000_000, expectFail: true }));
  // (c) the same ML-DSA key, signing without the address as FIPS 204 context
  const { secretKey, publicKey } = await mldsa();
  const { createTypedSigner, ML_DSA_44_SIGNATURE_SCHEME } = await import('@solana/kit');
  const { ml_dsa44 } = await import('@noble/post-quantum/ml-dsa.js');
  const noCtx = await createTypedSigner({ publicKey, scheme: ML_DSA_44_SIGNATURE_SCHEME, sign: (m) => ml_dsa44.sign(m, secretKey) });
  const dest = new PublicKey(createHash('sha256').update(`edgenet-noctx-${Date.now()}`).digest());
  res.c = record(await sendV2({ name: '11c-mldsa-no-context', purpose: 'Transfer 0.001 SOL signed by the same ML-DSA key without the address context', ixs: [kitIx(SystemProgram.transfer({ fromPubkey: me, toPubkey: dest, lamports: 1_000_000 }), noCtx)], signer: noCtx, cuLimit: 10_000, expectFail: true }));
  res.c.destBalance = Number((await rpc.getBalance(address(dest.toBase58()), { commitment: 'confirmed' }).send()).value);
  // (d) a different ML-DSA key: as the pool's genome authority, and spending the main key's coins
  const other = await mldsaThrowaway();
  await rpc.requestAirdrop(other.address, 1_000_000_000n).send();
  for (let i = 0; i < 60 && Number((await rpc.getBalance(other.address, { commitment: 'confirmed' }).send()).value) === 0; i++) await new Promise((r) => setTimeout(r, 1000));
  const o = new PublicKey(other.address);
  res.d1 = record(await sendV2({ name: '11d-wrong-signer-cancel', purpose: 'Cancel on the pool signed by a different ML-DSA key', ixs: [kitIx(cancelIx({ authority: o, pool: POOL, programId }), other)], signer: other, cuLimit: 50_000, expectFail: true }));
  const sw = swapIx({ user: o, mintA, mintB, dir: 'a2b', amountIn: 1_000_000n, minOut: 1n, programId, progA, progB });
  const mine = ataAddress(me, mintA, progA);
  sw.keys = sw.keys.map((key) => (key.pubkey.equals(ataAddress(o, mintA, progA)) ? { ...key, pubkey: mine } : key)); // the main key's TEST account as the source
  const before = await tokBal(mine);
  res.d2 = record(await sendV2({ name: '11d-wrong-signer-swap', purpose: "Swap from the main key's TEST account, signed by a different ML-DSA key", ixs: [kitIx(createAtaIdempotent(o, o, mintB, progB), other), kitIx(sw, other)], signer: other, cuLimit: 200_000, expectFail: true }));
  res.d2.sourceUnchanged = (await tokBal(mine)) === before;
  const pAfter = await readPool();
  const lines = [
    LABEL,
    `(a) WOTS+ signature, one byte flipped: ${res.a.err}`,
    `(b) spent key 0 replayed: ${res.b.err}`,
    `(c) ML-DSA-44 signed without the address context: ${res.c.err}; destination balance after: ${res.c.destBalance}`,
    `(d) different ML-DSA key, Cancel: ${res.d1.err}`,
    `(d) different ML-DSA key, swap from the main key's account: ${res.d2.err}; source balance unchanged: ${res.d2.sourceUnchanged}`,
    `pool after: generation ${pAfter.generation}, pending ${Boolean(pAfter.pending)}, one-time key in use ${(await pqUses()).k}`,
  ];
  console.log(lines.join('\n'));
  writeFileSync(join(RESULTS, 'negative.txt'), lines.join('\n') + '\n');
}

if (step === 'negative-c') {
  // (c) again with preflight on: the RPC checks signatures before forwarding and says why it refuses
  const { secretKey, publicKey } = await mldsa();
  const { createTypedSigner, ML_DSA_44_SIGNATURE_SCHEME } = await import('@solana/kit');
  const { ml_dsa44 } = await import('@noble/post-quantum/ml-dsa.js');
  const noCtx = await createTypedSigner({ publicKey, scheme: ML_DSA_44_SIGNATURE_SCHEME, sign: (m) => ml_dsa44.sign(m, secretKey) });
  const dest = new PublicKey(createHash('sha256').update(`edgenet-noctx-${Date.now()}`).digest());
  const r = record(await sendV2({ name: '11c-mldsa-no-context', purpose: 'Transfer 0.001 SOL signed by the same ML-DSA key without the address context (preflight on)', ixs: [kitIx(SystemProgram.transfer({ fromPubkey: me, toPubkey: dest, lamports: 1_000_000 }), noCtx)], signer: noCtx, cuLimit: 10_000 }));
  const bal = Number((await rpc.getBalance(address(dest.toBase58()), { commitment: 'confirmed' }).send()).value);
  const line = `(c) ML-DSA-44 signed without the address context: ${r.err}; destination balance after: ${bal}`;
  console.log(line);
  const f = join(RESULTS, 'negative.txt');
  writeFileSync(f, readFileSync(f, 'utf8').replace(/^\(c\).*$/m, line));
}

if (step === 'table') {
  const med = (xs) => { const v = xs.filter((x) => x != null).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
  const rows = [['purpose', 'size / 8,192', 'CU used / limit', 'fee (lamports)', 'confirm ms', 'signatures', 'tx id']];
  const groups = {};
  for (const t of txs) { const g = t.name.replace(/-(\d|after)$/, ''); (groups[g] ||= []).push(t); }
  for (const [g, ts] of Object.entries(groups)) {
    const t = ts[0];
    const ms = ts.length > 1 ? `${med(ts.map((x) => x.confirmMs))} (median of ${ts.length}: ${ts.map((x) => x.confirmMs).join(', ')})` : String(t.confirmMs ?? '-');
    const cus = ts.map((x) => x.cuUsed).filter((x) => x != null), cu = !cus.length ? '-' : Math.min(...cus) === Math.max(...cus) ? String(cus[0]) : `${Math.min(...cus)}-${Math.max(...cus)}`;
    rows.push([`${t.purpose}${t.err ? ` → ${t.err.slice(0, 90)}` : ''}`, `${t.size} (${((t.size / 8192) * 100).toFixed(1)}%)`, `${cu} / ${t.cuLimit}`, String(t.fee ?? '-'), ms, (t.schemes || ['-']).join(' + '), ts.map((x) => x.id).join(' ')]);
  }
  const md = `# calm on Edgenet: measured (${LABEL})\n\n${rows.map((r, i) => `| ${r.join(' | ')} |${i === 0 ? `\n|${r.map(() => '---').join('|')}|` : ''}`).join('\n')}\n`;
  writeFileSync(join(RESULTS, 'table.md'), md);
  console.log(md);
}
