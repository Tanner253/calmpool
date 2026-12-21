// Offline coverage for the review form and its summary API. No wallet or RPC required.
// node --test tests/stake-values.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PublicKey } from '@solana/web3.js';
import { decimal, stakeShare, tiersOf, toUnits } from '../web-src/stake-values.mjs';
import handler, { summary, units } from '../web-src/stake-api.mjs';
import * as S from '../client/stake.mjs';

const MAX = (1n << 64n) - 1n;
test('review and max round-trip exact base units, including numbers outside float precision', () => {
  for (const digits of [0, 1, 6, 9, 18]) {
    for (const raw of [1n, 9n, 1000n, 123456789n, 2n ** 53n + 1n, MAX]) {
      assert.equal(decimal(raw, digits, false), units(raw, digits));
      for (const grouped of [true, false]) assert.equal(toUnits(decimal(raw, digits, grouped), digits), raw);
    }
    assert.equal(decimal(0n, digits), '0');
    assert.equal(toUnits(decimal(MAX + 1n, digits), digits), null);
  }
  assert.equal(toUnits(' 1,234.500001 ', 6), 1234500001n);
  assert.equal(toUnits('.000001', 6), 1n);
  assert.equal(decimal(MAX, 6), '18,446,744,073,709.551615');
});

test('invalid amounts cannot be silently regrouped, truncated or wrapped', () => {
  for (const v of ['', '.', '-2', '+2', '0', '0.000000', '1e3', '1.0000001', '12,34', '1,,000', ',25', '1,000,', '1.0,5', '2 000', '0'.repeat(64) + '1']) {
    assert.equal(toUnits(v, 6), null, v);
  }
  for (const d of [-1, 1.1, 19, null, '6']) assert.equal(toUnits('1', d), null);
});

const table = [{ tier: 0, days: 1, weight: 1 }, { tier: 1, days: 28, weight: 1.3333 }, { tier: 2, days: 3650, weight: 5 }];
test('tiers follow mutable contract settings and reject malformed or inconsistent terms', () => {
  assert.deepEqual(tiersOf(table).map(t => t.weightBps), [10000, 13333, 50000]);
  for (const change of [{ tier: 2 }, { days: 0 }, { days: 3651 }, { days: 2.5 }, { weight: 0.9999 }, { weight: 5.01 }, { weight: 1.00001 }, { weightBps: 12500 }]) {
    assert.throws(() => tiersOf([table[0], { ...table[1], ...change }, table[2]]), /lock terms/);
  }
  assert.throws(() => tiersOf(table.slice(1)), /lock terms/);
});

test('new position weight floors in base units and the wallet share counts prior positions once', () => {
  const [, t, high] = tiersOf(table);
  assert.deepEqual(stakeShare(5n, t, 12n, 3n), { weight: 6n, position: 0.33333333, wallet: 0.5 });
  assert.deepEqual(stakeShare(1n, t, 0n), { weight: 1n, position: 1, wallet: 1 });
  assert.deepEqual(stakeShare(MAX, high, MAX * 5n, MAX * 5n), { weight: MAX * 5n, position: 0.5, wallet: 1 });
});

// Deterministic public addresses and synthetic accounts, laid out as in client/stake.mjs.
const owner = new PublicKey(Buffer.alloc(32, 1)), mint = new PublicKey(Buffer.alloc(32, 2));
const token = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
const dep = { programId: S.STAKE_PROGRAM_ID.toBase58(), config: S.configAddress().toBase58(),
  mint: mint.toBase58(), vault: S.vaultAddress(mint, token).toBase58(), tokenProgram: token.toBase58() };
const address = owner.toBase58(), start = 1800000000, unlock = start + 7 * 86400;
const acc = (data) => ({ owner: dep.programId, data: [data.toString('base64'), 'base64'] });
function position(id, tier, days, amount, weight) {
  const b = Buffer.alloc(S.POSITION_SIZE);
  owner.toBuffer().copy(b, 8);
  b.writeBigUInt64LE(id, 40); b.writeBigUInt64LE(amount, 48);
  b[56] = tier; b.writeUInt16LE(weight, 57); b.writeBigUInt64LE(amount * BigInt(weight) / 10000n, 59);
  b.writeBigInt64LE(BigInt(start), 75); b.writeBigInt64LE(BigInt(start + days * 86400), 83);
  if (tier === 1) { b[106] = 128; b.writeBigUInt64LE(1n, 107); } // checkpoint + one lamport claimed
  return { pubkey: S.positionAddress(owner, id).toBase58(), account: acc(b) };
}
function fixture(t) {
  const config = Buffer.alloc(S.CONFIG_SIZE);
  mint.toBuffer().copy(config, 40); S.vaultAddress(mint, token).toBuffer().copy(config, 72);
  token.toBuffer().copy(config, 104); config[136] = 6;
  for (const row of tiersOf(table)) {
    config.writeUInt32LE(row.days, 138 + 6 * row.tier); config.writeUInt16LE(row.weightBps, 142 + 6 * row.tier);
  }
  config.writeBigUInt64LE(S.PRECISION, 156); config.writeBigUInt64LE(18n, 172); config.writeBigUInt64LE(16n, 188);
  config.writeBigUInt64LE(18n, 196); config.writeBigUInt64LE(1n, 204); config.writeBigUInt64LE(3n, 212);
  const clock = Buffer.alloc(40);
  clock.writeBigInt64LE(BigInt(unlock), 32);
  const positions = [position(MAX, 1, 30, 5n, 15000), position(2n, 0, 7, 4n, 10000)];
  const state = { config, clock, positions, calls: [] };
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    const { method, params: [account, options] } = JSON.parse(body);
    state.calls.push({ method, account, options });
    const data = account === dep.config ? state.config : state.clock;
    const result = method === 'getProgramAccounts' ? { context: { slot: 41 }, value: state.positions }
      : { context: { slot: 42 }, value: acc(data) };
    return { ok: true, json: async () => ({ result }) };
  });
  state.read = (change = {}) => summary({ cluster: 'devnet', wallet: address, record: { devnet: { ...dep, ...change } } });
  return state;
}

test('positions use the chain clock, preserve original terms and constrain subsequent reads by slot', async (t) => {
  const s = fixture(t);
  const result = await s.read();
  assert.equal(s.calls[0].method, 'getProgramAccounts');
  assert.equal(s.calls[0].options.withContext, true);
  assert.equal(s.calls[0].options.filters[1].memcmp.bytes, address);
  assert.deepEqual(s.calls.slice(1).map(c => c.options.minContextSlot), [41, 41]);
  assert.ok(s.calls.some(c => c.account === 'SysvarC1ock11111111111111111111111111111111'));
  assert.equal(result.chainTime, new Date(unlock * 1000).toISOString());
  assert.equal(result.weightedStakeRaw, '18');
  assert.equal(result.wallet.weightedRaw, '11');
  assert.equal(result.wallet.staked, '0.000009');
  assert.equal(result.wallet.share, 0.611111);
  assert.equal(result.wallet.claimableSol, '0.00000001');
  assert.deepEqual(tiersOf(result.tiers), tiersOf(table));
  assert.deepEqual(result.wallet.positions.map(p => [p.id, p.days, p.weight, p.unlocked, p.weightedRaw, p.claimableLamports]),
    [['2', 7, 1, true, '4', '4'], [String(MAX), 30, 1.5, false, '7', '6']]);
  s.clock.writeBigInt64LE(BigInt(unlock - 1), 32);
  assert.equal((await s.read()).wallet.positions[0].unlocked, false);
});

test('wallet total cannot promise the same remaining lamports to multiple positions', async (t) => {
  const s = fixture(t);
  s.config.writeBigUInt64LE(9n, 204); // nine remaining, ten nominally due
  const result = await s.read();
  assert.equal(result.wallet.claimableSol, '0.000000009');
  assert.equal(result.wallet.claimableSol, result.unclaimedSol);
});

test('reject wrong deployment or position data and an unreadable clock', async (t) => {
  const s = fixture(t);
  for (const field of ['mint', 'tokenProgram', 'vault', 'config']) {
    await assert.rejects(s.read({ [field]: address }), { status: 502, code: 'state' });
  }
  const p = s.positions[0];
  s.positions[0] = { ...p, pubkey: address };
  await assert.rejects(s.read(), { status: 502, code: 'state' });
  s.positions[0] = { ...p, account: { ...p.account, owner: address } };
  await assert.rejects(s.read(), { status: 502, code: 'state' });
  s.positions[0] = p; s.clock = Buffer.alloc(39);
  await assert.rejects(s.read(), { status: 502, code: 'clock' });
});
test('an empty wallet skips the clock and personalized responses are never shared by the edge', async (t) => {
  const s = fixture(t);
  s.positions = [];
  assert.deepEqual((await s.read()).wallet.positions, []);
  assert.equal(s.calls.length, 2);
  const headers = {};
  await handler({ method: 'GET', url: '/api/stake/summary?cluster=devnet&wallet=' + address },
    { setHeader(name, value) { headers[name.toLowerCase()] = value; }, end() {} });
  assert.equal(headers['cache-control'], 'private, no-store');
});
