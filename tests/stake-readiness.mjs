// Synthetic public account data only. No connections, wallet files or signing.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID as TOKEN } from '@solana/spl-token';
import { readiness } from '../tools/stake-readiness.mjs';
import * as S from '../client/stake.mjs';

const main = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', dev = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const testMint = new PublicKey('58YHYuDFeRqbdr2umNfM6R9ALKYTVYcGamvBZp46PtP7');
const config = S.configAddress(), vault = S.vaultAddress(testMint, TOKEN);
const admin = new PublicKey(Buffer.alloc(32, 1)), user = new PublicKey(Buffer.alloc(32, 2));
const hash = bytes => createHash('sha256').update(bytes).digest();
function fixture() {
  const deployment = { cluster: 'mainnet', mintA: '5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump', tokenProgramA: TOKEN.toBase58(), decimalsA: 6 };
  const code = Buffer.from('unit test program');
  const record = { mint: testMint.toBase58(), config: config.toBase58(), vault: vault.toBase58(), programId: S.STAKE_PROGRAM_ID.toBase58(),
    admin: admin.toBase58(), upgradeAuthority: admin.toBase58(),
    programSha256: hash(code).toString('hex'), programSize: code.length, upgradeSlot: 7, tokenProgram: TOKEN.toBase58(), testMint: true, faucet: user.toBase58() };
  const account = (data, owner = TOKEN, lamports = 1000) => ({ data, owner, lamports });
  const real = account(Buffer.alloc(234)), mint = account(Buffer.alloc(82));
  for (const m of [real, mint]) {
    m.data.writeBigUInt64LE(1000n, 36); m.data[44] = 6; m.data[45] = 1;
  }
  real.data.set([1, 18, 0, 64, 0], 165); // MetadataPointer
  mint.data[0] = 1; user.toBuffer().copy(mint.data, 4);
  const ata = account(Buffer.alloc(170));
  testMint.toBuffer().copy(ata.data); config.toBuffer().copy(ata.data, 32); ata.data.writeBigUInt64LE(100n, 64);
  ata.data[108] = 1; ata.data.set([2, 7, 0, 0, 0], 165); // ImmutableOwner
  const program = account(Buffer.alloc(36), S.UPGRADEABLE_LOADER_ID);
  program.executable = true; program.data[0] = 2; S.programDataAddress().toBuffer().copy(program.data, 4);
  const pd = account(Buffer.alloc(45 + code.length + 10), S.UPGRADEABLE_LOADER_ID);
  pd.data[0] = 3; pd.data[4] = 7; pd.data[12] = 1; admin.toBuffer().copy(pd.data, 13); code.copy(pd.data, 45);
  const c = Buffer.alloc(S.CONFIG_SIZE), p = Buffer.alloc(S.POSITION_SIZE);
  hash('account:Config').copy(c, 0, 0, 8); hash('account:Position').copy(p, 0, 0, 8);
  for (const [i, key] of [admin, testMint, vault, TOKEN].entries()) key.toBuffer().copy(c, 8 + 32 * i);
  c[136] = 6;
  [7, 14, 30].forEach((d, i) => { c.writeUInt32LE(d, 138 + 6 * i); c.writeUInt16LE([10000, 15000, 25000][i], 142 + 6 * i); });
  c.writeBigUInt64LE(S.PRECISION, 156); c.writeBigUInt64LE(250n, 172); c.writeBigUInt64LE(100n, 188);
  c.writeBigUInt64LE(251n, 196); c.writeBigUInt64LE(10n, 204); c.writeBigUInt64LE(1n, 212);
  user.toBuffer().copy(p, 8); p.writeBigUInt64LE(1n, 40); p.writeBigUInt64LE(100n, 48); p[56] = 2;
  p.writeUInt16LE(25000, 57); p.writeBigUInt64LE(250n, 59); p.writeBigInt64LE(90n * 86400n, 83);
  p[106] = 128; p.writeBigUInt64LE(10n, 107);
  const cfg = account(c, S.STAKE_PROGRAM_ID, 1241);
  const rows = [{ pubkey: config, account: cfg }, { pubkey: S.positionAddress(user, 1n), account: account(p, S.STAKE_PROGRAM_ID) }];
  const mainnet = { getGenesisHash: () => main, getAccountInfo: key => { assert.equal(key.toBase58(), deployment.mintA); return real; } };
  const devnet = {
    getGenesisHash: () => dev, getMinimumBalanceForRentExemption: () => 1000,
    getProgramAccounts: () => ({ context: { slot: 12 }, value: rows }),
    getMultipleAccountsInfoAndContext: (_, opt) => { assert.equal(opt.minContextSlot, 12); return { value: [program, pd, cfg, mint, ata] }; },
  };
  const run = report => readiness(mainnet, devnet, deployment, record, report);
  return { mainnet, devnet, real, mint, record, deployment, c, p, pd, ata, cfg, rows, run };
}

test('read-only checks include older 90-day positions, rent reserves and pending current exits', async () => {
  const result = await fixture().run();
  assert.deepEqual(result.mainnet.extensions, ['MetadataPointer']);
  assert.deepEqual(result.pendingWithdrawalDays, [7, 14, 30]);
  assert.equal(result.launch, 'BLOCKED');
  assert.equal(result.devnet.available, 241n);
  assert.equal(result.devnet.due, 240n);
  assert.equal(result.devnet.lockedRaw, 100n);
  assert.equal(result.devnet.weightedRaw, 250n);
});

test('the cluster checks precede all account reads', async () => {
  for (const cluster of ['mainnet', 'devnet']) {
    const f = fixture();
    f[cluster].getGenesisHash = () => 'wrong';
    f.mainnet.getAccountInfo = () => assert.fail('unexpected account read');
    await assert.rejects(f.run(), /genesis/);
  }
});

test('the mainnet metadata, program and mint must be compatible', async () => {
  for (const mutation of [f => f.deployment.mintA = testMint.toBase58(), f => f.deployment.decimalsA = 9,
    f => f.real.owner = admin, f => f.real.data[44] = 7, f => f.real.data[46] = 1,
    ...[1, 6, 9, 12, 14, 26, 255].map(type => f => f.real.data[166] = type)]) {
    const f = fixture(); mutation(f); await assert.rejects(f.run());
  }
});

test('incorrect program, padding, slot, authority, tier and token state block the checklist', async () => {
  for (const mutation of [f => f.pd.data[45]++, f => f.pd.data[f.pd.data.length - 1]++, f => f.record.upgradeSlot++,
    f => delete f.record.upgradeAuthority, f => delete f.record.admin, f => { f.c[8]++; f.pd.data[13]++; },
    f => f.c[8]++, f => f.c[144]++, f => f.mint.data[4]++, f => f.ata.data[108] = 2, f => f.ata.data[32]++]) {
    const f = fixture(); mutation(f); await assert.rejects(f.run());
  }
});

test('missing accounts, inconsistent positions, unpaid reward shortfalls or lost rent block launch', async () => {
  for (const mutation of [f => f.rows.pop(), f => f.rows[1].pubkey = user, f => f.p[59]++, f => f.p[83]++,
    f => f.c[172]++, f => f.c[188]++, f => f.ata.data[64]--, f => f.c[196] -= 2,
    f => f.cfg.lamports--, f => f.rows[1].account.lamports--, f => f.ata.lamports--]) {
    const f = fixture(); mutation(f); await assert.rejects(f.run());
  }
});

test('a prior run or a verified flag alone cannot prove a withdrawal', async () => {
  const f = fixture();
  const report = { ...f.record, genesis: dev, cluster: 'devnet', wallet: user.toBase58(), actions: {} };
  await assert.rejects(f.run({ ...report, programSha256: 'other' }), /wrong rehearsal/);
  await assert.rejects(f.run({ ...report, actions: { unstake0: { verified: true } } }), /flow first/);
});

test('each claimed current exit needs its own finalized transaction, token deltas, rent and rewards', async () => {
  const f = fixture(), transactions = new Map();
  const log = { fund: { verified: true, amount: 500000 }, claim: { verified: true } };
  const report = { ...f.record, genesis: dev, cluster: 'devnet', wallet: user.toBase58(), actions: log };
  for (const [tier, days] of [7, 14, 30].entries()) {
    const amount = [100, 200, 240][tier], weightBps = [10000, 15000, 25000][tier], raw = amount * 1000000;
    const id = String(tier + 20), key = S.positionAddress(user, BigInt(id)), signature = 'test' + tier, slot = 2 + tier;
    log['stake' + tier] = { id, tier, days, amount, weightBps, weightedRaw: String(raw * weightBps / 10000),
      start: new Date(0).toISOString(), unlock: new Date(days * 86400000).toISOString(), exit: { rent: 1000, reward: '50' },
      position: key.toBase58(), verified: true };
    log['unstake' + tier] = { id, verified: true, signature, slot };
    const tokens = (a, b) => [a, b].map((n, i) => ({ accountIndex: i + 3, mint: f.record.mint, uiTokenAmount: { amount: String(n) } }));
    transactions.set(signature, { slot,
      transaction: { signatures: [signature], message: { accountKeys: [user, S.STAKE_PROGRAM_ID, key, vault, S.ataOf(user, testMint, TOKEN)] } },
      meta: { err: null, fee: 5000, preBalances: [20000, 0, 1000], postBalances: [16050, 0, 0],
        preTokenBalances: tokens(raw, 0), postTokenBalances: tokens(0, raw) } });
  }
  f.devnet.getTransaction = (sig, opts) => { assert.equal(opts.commitment, 'finalized'); return transactions.get(sig); };
  const result = await f.run(report);
  assert.deepEqual(result.verifiedWithdrawalDays, [7, 14, 30]);
  assert.deepEqual(result.pendingWithdrawalDays, []);
  assert.equal(result.launch, 'BLOCKED');
  transactions.get('test2').meta.postBalances[0]--;
  await assert.rejects(f.run(report), /rent or reward/);
  transactions.get('test1').meta.postTokenBalances[1].uiTokenAmount.amount = '0';
  await assert.rejects(f.run(report), /token or closure/);
  transactions.delete('test0');
  await assert.rejects(f.run(report), /not finalized/);
});
