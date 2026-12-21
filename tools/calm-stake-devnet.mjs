// calm-stake on devnet (devnet only: it refuses any other genesis hash). Keys stay in keys/ (gitignored).
//   node tools/calm-stake-devnet.mjs setup   a Token-2022 test mint (6 decimals), the vault, initialize;
//                                            writes web/data/stake.json's devnet record
//   node tools/calm-stake-devnet.mjs faucet  a throwaway faucet key (keys/stake-faucet.devnet.json) takes the test
//                                            mint's authority and 0.4 devnet SOL; recorded as devnet.faucet
//   node tools/calm-stake-devnet.mjs smoke   two stakers (1x and 2.5x), a fund, a claim checked to the
//                                            lamport, an early unstake refused (Locked), /api/stake/summary's
//                                            numbers read back from chain
//   node tools/calm-stake-devnet.mjs tiers 7:10000,14:15000,30:25000
//                                            the tier table for new stakes (days:weight in bps); checks that every
//                                            open position is byte for byte the same afterwards
// Signer: keys/stake-deployer.devnet.json (the devnet upgrade authority). The second staker's key is kept
// in keys/stake-tester.devnet.json so its position can be unstaked later.
import { Keypair, Connection, PublicKey, Transaction, SystemProgram, ComputeBudgetProgram, sendAndConfirmTransaction } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID, createInitializeMint2Instruction, createMintToInstruction, createSetAuthorityInstruction, AuthorityType, getMinimumBalanceForRentExemptMint, MINT_SIZE } from '@solana/spl-token';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as S from '../client/stake.mjs';
import { createAtaIdempotent } from '../client/eidos.mjs';
import { summary } from '../web-src/stake-api.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEVNET = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const T22 = TOKEN_2022_PROGRAM_ID;
const REC = join(ROOT, 'web', 'data', 'stake.json');
const key = (f) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(ROOT, 'keys', f), 'utf8'))));
const rpcUrl = readFileSync(join(ROOT, 'keys', 'rpc.devnet.txt'), 'utf8').trim();
const conn = new Connection(rpcUrl, 'confirmed');
if ((await conn.getGenesisHash()) !== DEVNET) throw new Error('not devnet: stopping');
const admin = key('stake-deployer.devnet.json');
const send = (ixs, signers) => sendAndConfirmTransaction(conn, new Transaction().add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1000 }), ...ixs), signers, { commitment: 'confirmed' });
const record = () => (existsSync(REC) ? JSON.parse(readFileSync(REC, 'utf8')) : {});
const ONE = 1_000_000n;
let pass = 0, fail = 0;
const ok = (c, m) => { console.log(c ? '  ok  ' : '  FAIL', m); c ? pass++ : fail++; };

async function setup() {
  const cfgAddr = S.configAddress();
  if (await conn.getAccountInfo(cfgAddr)) { console.log('already initialized:', cfgAddr.toBase58()); return; }
  const mint = Keypair.generate();
  const rent = await getMinimumBalanceForRentExemptMint(conn);
  const mintTx = await send([
    SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: mint.publicKey, lamports: rent, space: MINT_SIZE, programId: T22 }),
    createInitializeMint2Instruction(mint.publicKey, 6, admin.publicKey, null, T22),
  ], [admin, mint]);
  console.log('test mint', mint.publicKey.toBase58(), mintTx);
  const initTx = await send([createAtaIdempotent(admin.publicKey, cfgAddr, mint.publicKey, T22), S.initializeIx({ admin: admin.publicKey, mint: mint.publicKey, tokenProgram: T22 })], [admin]);
  console.log('initialize', initTx);
  const rec = record();
  rec.devnet = {
    programId: S.STAKE_PROGRAM_ID.toBase58(), config: cfgAddr.toBase58(), vault: S.vaultAddress(mint.publicKey, T22).toBase58(),
    mint: mint.publicKey.toBase58(), tokenProgram: T22.toBase58(), testMint: true, mintTx, initTx,
    deployTx: process.env.STAKE_DEPLOY_TX || null, at: new Date().toISOString(),
  };
  writeFileSync(REC, JSON.stringify(rec, null, 2) + '\n');
  console.log('recorded', REC);
}

async function faucet() {
  const rec = record();
  if (!rec.devnet) throw new Error('run setup first');
  const file = join(ROOT, 'keys', 'stake-faucet.devnet.json');
  if (!existsSync(file)) writeFileSync(file, JSON.stringify([...Keypair.generate().secretKey]));
  const f = key('stake-faucet.devnet.json');
  const mint = new PublicKey(rec.devnet.mint);
  const tx = await send([
    createSetAuthorityInstruction(mint, admin.publicKey, AuthorityType.MintTokens, f.publicKey, [], T22),
    SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: f.publicKey, lamports: 400_000_000 }),
  ], [admin]);
  rec.devnet.faucet = f.publicKey.toBase58();
  rec.devnet.faucetTx = tx;
  writeFileSync(REC, JSON.stringify(rec, null, 2) + '\n');
  console.log('faucet', f.publicKey.toBase58(), 'holds the mint authority and 0.4 SOL:', tx);
}

async function tiers(arg) {
  const table = String(arg || '').split(',').map((x) => { const m = x.match(/^(\d+):(\d+)$/); if (!m) throw new Error('tiers as days:bps,days:bps,days:bps'); return { days: +m[1], weightBps: +m[2] }; });
  const ix = S.setTiersIx({ admin: admin.publicKey, tiers: table });
  const read = async () => {
    const c = (await conn.getAccountInfo(S.configAddress())).data;
    const p = await conn.getProgramAccounts(S.STAKE_PROGRAM_ID, { filters: [{ dataSize: S.POSITION_SIZE }] });
    return { c, p: new Map(p.map((a) => [a.pubkey.toBase58(), a.account])) };
  };
  const show = (c) => S.decodeConfig(c).tiers.map((t) => `${t.days}d ${t.weightBps / 10_000}x`).join(', ');
  const before = await read();
  console.log('before', show(before.c), '-', before.p.size, 'open positions');
  console.log('set_tiers', await send([ix], [admin]));
  const after = await read();
  const now = S.decodeConfig(after.c).tiers;
  ok(table.every((t, i) => now[i].days === t.days && now[i].weightBps === t.weightBps), `the table reads back: ${show(after.c)}`);
  const same = Buffer.concat([before.c.subarray(0, 138), before.c.subarray(156, 212)]).equals(Buffer.concat([after.c.subarray(0, 138), after.c.subarray(156, 212)]));
  console.log(same ? '  ok   nothing else in the config changed' : '  note the config totals moved too (someone staked, funded or claimed meanwhile)');
  for (const [k, a] of before.p) {
    const b = after.p.get(k), p = S.decodePosition(a.data);
    ok(b && b.data.equals(a.data) && b.lamports === a.lamports, `${k} unchanged: ${(p.unlock - p.start) / 86_400} days, ${p.weightBps / 10_000}x, unlocks ${new Date(p.unlock * 1000).toISOString()}`);
  }
}

async function smoke() {
  const dep = record().devnet;
  if (!dep) throw new Error('run setup first');
  const mint = new PublicKey(dep.mint);
  const testerFile = join(ROOT, 'keys', 'stake-tester.devnet.json');
  if (!existsSync(testerFile)) writeFileSync(testerFile, JSON.stringify([...Keypair.generate().secretKey]));
  const tester = key('stake-tester.devnet.json');
  const cfg = async () => S.decodeConfig((await conn.getAccountInfo(S.configAddress())).data);
  const c0 = await cfg();
  // tokens and a little SOL for the tester
  const aAta = S.ataOf(admin.publicKey, mint, T22), tAta = S.ataOf(tester.publicKey, mint, T22);
  const minter = dep.faucet ? key('stake-faucet.devnet.json') : admin; // the mint authority
  await send([
    SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: tester.publicKey, lamports: 30_000_000 }),
    createAtaIdempotent(admin.publicKey, admin.publicKey, mint, T22), createAtaIdempotent(admin.publicKey, tester.publicKey, mint, T22),
    createMintToInstruction(mint, aAta, minter.publicKey, 600n * ONE, [], T22), createMintToInstruction(mint, tAta, minter.publicKey, 400n * ONE, [], T22),
  ], minter === admin ? [admin] : [admin, minter]);
  const idA = BigInt(Date.now()), idT = idA + 1n;
  const sA = await send([S.stakeIx({ owner: admin.publicKey, mint, tokenProgram: T22, amount: 600n * ONE, tier: 0, id: idA })], [admin]);
  const sT = await send([S.stakeIx({ owner: tester.publicKey, mint, tokenProgram: T22, amount: 400n * ONE, tier: 2, id: idT })], [tester]);
  console.log('stake 600 at 1x', sA); console.log('stake 400 at 2.5x', sT);
  const c1 = await cfg();
  ok(c1.totalStaked - c0.totalStaked === 1000n * ONE, `total staked +1000 (now ${c1.totalStaked / ONE})`);
  ok(c1.totalWeighted - c0.totalWeighted === 1600n * ONE, 'weighted +1600 (600 x1 + 400 x2.5)');
  const vault = await conn.getTokenAccountBalance(S.vaultAddress(mint, T22));
  ok(BigInt(vault.value.amount) === c1.totalStaked, `vault holds exactly the staked total (${vault.value.uiAmountString})`);
  // fund 0.016 SOL: with only these two positions, 0.006 and 0.010
  const fundTx = await send([S.fundIx({ funder: admin.publicKey, lamports: 16_000_000 })], [admin]);
  console.log('fund 0.016 SOL', fundTx);
  const c2 = await cfg();
  const posT = S.decodePosition((await conn.getAccountInfo(S.positionAddress(tester.publicKey, idT))).data);
  const dueT = S.claimable(c2, posT);
  const expectT = c0.totalWeighted === 0n ? 10_000_000n : (16_000_000n * posT.weighted) / c2.totalWeighted;
  ok(dueT >= expectT - 1n && dueT <= expectT + 1n, `tester's claimable ${dueT} lamports (expected ${expectT})`);
  const b0 = await conn.getBalance(tester.publicKey);
  const claimTx = await send([S.claimIx({ owner: tester.publicKey, id: idT })], [tester]);
  const fee = (await conn.getTransaction(claimTx, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 })).meta.fee;
  const b1 = await conn.getBalance(tester.publicKey);
  ok(BigInt(b1 - b0 + fee) === dueT, `claim paid ${b1 - b0 + fee} lamports, to the lamport (tx ${claimTx.slice(0, 12)}…)`);
  // an early unstake is refused by the program (simulated: nothing sent)
  const early = new Transaction().add(S.unstakeIx({ owner: tester.publicKey, id: idT, mint, tokenProgram: T22 }));
  early.feePayer = tester.publicKey; early.recentBlockhash = (await conn.getLatestBlockhash()).blockhash; early.sign(tester);
  const sim = await conn.simulateTransaction(early);
  ok(sim.value.err && (sim.value.logs || []).some((l) => /Locked|still locked/.test(l)), 'an early unstake fails with Locked');
  // the API, on this chain
  const rec = { devnet: dep };
  const s = await summary({ cluster: 'devnet', record: rec });
  const c3 = await cfg();
  ok(s.deployed && s.totalStakedRaw === c3.totalStaked.toString() && s.fundedLamports === c3.fundedTotal.toString() && s.vault === dep.vault, `summary: ${s.totalStaked} staked, ${s.fundedSol} SOL funded, ${s.claimedSol} claimed`);
  const sw = await summary({ cluster: 'devnet', record: rec, wallet: tester.publicKey.toBase58() });
  const mine = sw.wallet.positions.find((p) => p.id === idT.toString());
  ok(mine && mine.amount === '400' && mine.weight === c1.tiers[2].weightBps / 10_000 && mine.days === c1.tiers[2].days && mine.claimableSol === '0' && !mine.unlocked, `summary ?wallet: tester's 400 at ${mine?.weight}x, ${mine?.days} days, share ${sw.wallet.share.toFixed(4)}`);
  console.log(`smoke: ${pass} passed, ${fail} failed`);
  return { stakeA: sA, stakeT: sT, fundTx, claimTx, tester: tester.publicKey.toBase58() };
}

const cmd = process.argv[2];
if (cmd === 'setup') await setup();
else if (cmd === 'faucet') await faucet();
else if (cmd === 'tiers') { await tiers(process.argv[3]); process.exit(fail ? 1 : 0); }
else if (cmd === 'smoke') { const r = await smoke(); console.log(JSON.stringify(r)); process.exit(fail ? 1 : 0); }
else console.log('usage: node tools/calm-stake-devnet.mjs setup|faucet|tiers|smoke');
