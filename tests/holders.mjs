// node tests/holders.mjs — synthetic RPC responses only. No wallet, keys or network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PublicKey } from '@solana/web3.js';
import { claimable, ENTRY_TAG, PRECISION } from '../client/stake.mjs';
import { MINT, ONE, calm, sol, isAddress, minimumFrom, walletBalance, planLocks } from '../web-src/holder-core.mjs';

const U64 = (1n << 64n) - 1n;
const U128 = (1n << 128n) - 1n;
const mint = '5jC1ALpUDKvQpSBUPS273v3YdSsGzduc8Fw3xjYUpump';
const tokenProgram = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const address = n => new PublicKey(Buffer.alloc(32, n)).toBase58();
const owner = address(42);
const example = { balance: '250,000', keep: '100,000', others: '750,000', funding: '1' };
function plan(overrides = {}) {
  const result = planLocks({ ...example, ...overrides });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  return result;
}

test('address validation requires exactly 32 decoded bytes and preserves leading zeros', () => {
  for (const value of [owner, mint, tokenProgram, address(255), '1'.repeat(32), '1'.repeat(31) + '2']) {
    assert.equal(isAddress(value), true, value);
  }
  for (const value of [null, 123, '', '1'.repeat(31), '1'.repeat(33), '2'.repeat(32), 'z'.repeat(44),
    '1' + mint, ' ' + owner, owner + '\n', ...['0', 'O', 'I', 'l'].map(c => c + owner.slice(1))]) {
    assert.equal(isAddress(value), false, String(value));
  }
});

test('Arena minimum follows the current mainnet mint and whole-token rule', () => {
  assert.equal(MINT, mint);
  assert.equal(ONE, 1_000_000n);
  const rules = minHold => ({ ok: true, rules: { mint, minHold } });
  assert.equal(minimumFrom(rules(100_000)), 100_000_000_000n);
  assert.equal(minimumFrom(rules(123_456)), 123_456_000_000n);
  for (const invalid of [null, {}, { ...rules(1), ok: false }, { ok: true, rules: { mint: owner, minHold: 1 } },
    ...[undefined, 0, -1, 1.5, '100000', Infinity, Number.MAX_SAFE_INTEGER, Number(U64 / ONE + 1n)].map(rules)]) {
    assert.throws(() => minimumFrom(invalid), /rules unavailable/);
  }
});

function account(n, amount) {
  const tokenAmount = { amount, decimals: 6, uiAmount: null };
  const info = { owner, mint, state: 'initialized', tokenAmount };
  return { pubkey: address(n), account: { owner: tokenProgram, data: { parsed: { type: 'account', info } } } };
}
const rpc = (value, slot = 56789) => ({ result: { context: { slot }, value } });

test('the read-only balance adds exact raw amounts across separate accounts in one slot', () => {
  assert.deepEqual(walletBalance(owner, rpc([])), { balance: 0n, slot: 56789 });
  const entries = [account(1, '99999999999'), account(2, '1'), account(3, '0')];
  assert.deepEqual(walletBalance(owner, rpc(entries, 42)), { balance: 100_000n * ONE, slot: 42 });
  assert.equal(walletBalance(owner, rpc([account(1, String(U64))])).balance, U64);
  assert.throws(() => walletBalance(owner, rpc([account(1, String(U64)), account(2, '1')])), /invalid amount/);
});

test('RPC errors, absent slot or invalid data cannot become a zero or partial balance', () => {
  assert.throws(() => walletBalance('invalid', rpc([])), /balance unavailable/);
  for (const bad of [null, {}, { ...rpc([]), error: { code: -1 } }, rpc({}), rpc(null), rpc([], '42'),
    rpc([], 0), rpc([], 1.5), rpc([], Number.MAX_SAFE_INTEGER + 1), { result: { value: [] } }]) {
    assert.throws(() => walletBalance(owner, bad), /balance unavailable/);
  }
  const first = account(1, '100');
  assert.throws(() => walletBalance(owner, rpc([first, first])), /unexpected token account/);
  for (const change of [
    a => { a.pubkey = 'bad'; },
    a => { a.account.owner = address(9); },
    a => { a.account.data = {}; },
    (_, p) => { p.type = 'mint'; },
    (_, p) => { p.info.owner = address(9); },
    (_, p) => { p.info.mint = address(9); },
    (_, p) => { p.info.tokenAmount.decimals = 9; },
    ...[123, '', '-1', '1.25', '1e6', ' 1', '1'.repeat(21)].map(x => (_, p) => { p.info.tokenAmount.amount = x; }),
  ]) {
    const other = account(2, '1');
    change(other, other.account.data.parsed);
    assert.throws(() => walletBalance(owner, rpc([first, other])), /unexpected token account/);
  }
});

test('the 250k example reserves the Arena minimum and shares one deposit across all three locks', () => {
  const p = plan();
  assert.equal(p.held, 250_000n * ONE);
  assert.equal(p.reserve, 100_000n * ONE);
  assert.equal(p.amount, 150_000n * ONE);
  assert.deepEqual(p.rows.map(r => [r.days, r.multiplier, calm(r.units), calm(r.weight), sol(r.reward)]), [
    [7, '1×', '50,000', '50,000', '0.05'],
    [14, '1.5×', '50,000', '75,000', '0.075'],
    [30, '2.5×', '50,000', '125,000', '0.125'],
  ]);
  assert.equal(p.weight, 250_000n * ONE);
  assert.equal(p.deposit, 1_000_000_000n);
  assert.equal(p.reward, 250_000_000n);
  assert.equal(p.share, '25%');
});

test('single-term choices allocate the entire remainder only once', () => {
  for (const [mode, weight] of [['7', 150_000n], ['14', 225_000n], ['30', 375_000n]]) {
    const p = plan({ mode });
    assert.equal(p.weight, weight * ONE);
    for (const r of p.rows) {
      assert.equal(r.units, String(r.days) === mode ? p.amount : 0n);
      assert.equal(r.reward, String(r.days) === mode ? p.reward : 0n);
    }
  }
  for (const mode of ['90', 'all', 14, null]) assert.throws(() => planLocks({ ...example, mode }), /unknown split/);
});

test('tiny splits conserve principal and floor weights and payouts independently', () => {
  for (const [balance, units] of [['.000001', [1n, 0n, 0n]], ['.000002', [1n, 1n, 0n]], ['.000005', [2n, 2n, 1n]]]) {
    const p = plan({ balance, keep: '0', others: '0', funding: '.000000001' });
    assert.deepEqual(p.rows.map(r => r.units), units);
    assert.equal(p.rows.reduce((sum, r) => sum + r.units, 0n), p.amount);
    assert.equal(p.share, '100%');
    assert.equal(p.reward, units[1] ? 0n : 1n);
  }
  // Three base units per position yield distinct rounded weights.
  const p = plan({ balance: '.000009', keep: '0', others: '0', funding: '1.000000001' });
  assert.deepEqual(p.rows.map(r => r.weight), [3n, 4n, 7n]);
  const config = { accRewardPerShare: p.deposit * PRECISION / p.weight };
  for (const r of p.rows) {
    assert.equal(r.reward, claimable(config, { weighted: r.weight, rewardDebt: ENTRY_TAG, claimed: 0n }));
  }
  assert.equal(p.reward, p.rows.reduce((sum, r) => sum + r.reward, 0n));
  assert.ok(p.reward < p.deposit);
});

test('zero funding, fully reserved balances and tiny shares stay distinct', () => {
  for (const balance of ['0', '100,000']) {
    const p = plan({ balance, keep: balance, others: '0' });
    assert.deepEqual([p.amount, p.weight, p.reward, p.share], [0n, 0n, 0n, '0%']);
  }
  assert.equal(plan({ funding: '0' }).reward, 0n);
  assert.equal(plan({ balance: '.000001', keep: '0' }).share, '<0.01%');
  assert.equal(plan({ others: '.000001' }).share, '>99.99%');
});

test('input errors are field-specific and upper bounds never silently wrap', () => {
  for (const [key, bad] of [
    ['balance', '1,23'], ['balance', calm(U64 + 1n)], ['keep', '250000.000001'], ['keep', '-1'],
    ['funding', '.0000000001'], ['funding', sol(U64 + 1n)], ['funding', '1e3'],
    ['others', '1.0000001'], ['others', calm(U128)], ['others', calm(U128 + 1n)],
  ]) {
    const p = planLocks({ ...example, [key]: bad });
    assert.equal(p.ok, false);
    assert.deepEqual(Object.keys(p.errors), [key]);
    assert.equal('reward' in p, false);
  }
  const max = plan({ balance: calm(U64), keep: '0', funding: sol(U64), others: '0', mode: '30' });
  assert.equal(max.held, U64);
  assert.equal(max.deposit, U64);
  assert.equal(max.weight, U64 * 5n / 2n);
  assert.ok(max.reward <= U64);
});
