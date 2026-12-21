// node tests/lock-preview.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LOCK_TIERS, previewLocks } from '../web-src/lock-preview.mjs';
import { readFileSync } from 'node:fs';
import { PRECISION, claimable } from '../client/stake.mjs';

test('the examples match calm-stake’s default tiers and the client claim calculation', () => {
  const rust = readFileSync(new URL('../stake/programs/calm-stake/src/lib.rs', import.meta.url), 'utf8');
  const defaults = rust.split('pub const DEFAULT_TIERS:')[1].split('];')[0];
  const tiers = Array.from(defaults.matchAll(/days:\s*(\d+),\s*weight_bps:\s*([\d_]+)/g), ([, d, w]) => [+d, Number(w.replaceAll('_', ''))]);
  assert.deepEqual(LOCK_TIERS.map(t => [t.days, t.weightBps]), tiers);
  const model = compare({ amount: '84392.123456', others: '850000', funding: '0.712345678' });
  for (const r of model.rows) {
    const accRewardPerShare = model.fundingLamports * PRECISION / r.totalWeightedUnits;
    assert.equal(claimable({ accRewardPerShare }, { weighted: r.weightedUnits, rewardDebt: 0n }), r.rewardLamports);
  }
});

const example = { amount: '100000', others: '150000', funding: '1' };
function compare(values) {
  const result = previewLocks({ ...example, ...values });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  return result;
}

test('each lock uses the same peers and a single funding event', () => {
  const result = compare({ amount: ' 100,000.000000 ', others: '150,000', funding: '1.000000001' });
  assert.equal(result.amountUnits, 100_000_000_000n);
  assert.equal(result.otherUnits, 150_000_000_000n);
  assert.equal(result.fundingLamports, 1_000_000_001n);
  assert.deepEqual(LOCK_TIERS.map(t => t.weightBps), [10_000, 15_000, 25_000]);
  assert.deepEqual(result.rows.map(r => [r.days, r.multiplier, r.weighted, r.share, r.reward]), [
    [7, '1×', '100,000', '40%', '0.4'],
    [30, '1.5×', '150,000', '50%', '0.5'],
    [90, '2.5×', '250,000', '62.5%', '0.625'],
  ]);
  for (const r of result.rows) {
    assert.equal(r.totalWeightedUnits, r.weightedUnits + result.otherUnits);
    assert.equal('apr' in r, false);
    assert.equal('apy' in r, false);
  }
});

test('weight truncates in base units, then fund and claim each round down', () => {
  const solo = compare({ amount: '.000003', others: '0', funding: '1.' });
  assert.deepEqual(solo.rows.map(r => r.weightedUnits), [3n, 4n, 7n]);
  assert.ok(solo.rows.every(r => r.share === '100%'));
  // 10^27 divided by 3 leaves a remainder. Multiplying the truncated
  // quotient by 3 and dividing by 10^18 pays one lamport less.
  assert.deepEqual(solo.rows.map(r => r.rewardLamports), [999_999_999n, 1_000_000_000n, 999_999_999n]);
  const tiny = compare({ amount: '0.000001', others: '0', funding: '.000000001' });
  assert.deepEqual(tiny.rows.map(r => r.weightedUnits), [1n, 1n, 2n]);
  assert.ok(tiny.rows.every(r => r.reward === '0.000000001'));
});

test('zero funding pays nothing, and the displayed share never determines the payout', () => {
  const unfunded = compare({ funding: '0' });
  assert.ok(unfunded.rows.every(r => r.rewardLamports === 0n && r.reward === '0'));
  const small = compare({ amount: '1', others: '99999' });
  assert.equal(small.rows[0].share, '<0.01%');
  assert.equal(small.rows[0].reward, '0.00001');
  const large = compare({ amount: '99999', others: '1' });
  assert.equal(large.rows[0].share, '>99.99%');
  assert.equal(large.rows[0].reward, '0.99999');
  assert.equal(compare({ amount: '1', others: '5' }).rows[0].share, '16.67%');
});

test('all invalid fields report errors without returning stale estimates', () => {
  for (const key of Object.keys(example)) {
    for (const bad of ['', '   ', '.', '-1', '+2', '1e2', '1.1.1', '1,23', '1 2', '0x10',
      'abc', '∞', '9'.repeat(1000), NaN, Infinity, null, undefined, 1]) {
      const result = previewLocks({ ...example, [key]: bad });
      assert.equal(result.ok, false, key + ' ' + String(bad));
      assert.deepEqual(Object.keys(result.errors), [key]);
      assert.ok(result.errors[key]);
      assert.equal('rows' in result, false);
    }
  }
  assert.deepEqual(Object.keys(previewLocks().errors), ['amount', 'others', 'funding']);
  assert.ok(previewLocks({ ...example, amount: '0.000000' }).errors.amount);
  const precision = previewLocks({ amount: '1.0000001', others: '0.0000001', funding: '1.0000000001' });
  assert.deepEqual(Object.keys(precision.errors), ['amount', 'others', 'funding']);
});

test('u64 deposit limits and the wider weight accumulator hold above JS safe integers', () => {
  const max = (1n << 64n) - 1n;
  const large = compare({ amount: '18446744073709.551615', others: '0', funding: '18446744073.709551615' });
  assert.equal(large.amountUnits, max);
  assert.equal(large.fundingLamports, max);
  assert.equal(large.rows[0].rewardLamports, max);
  assert.equal(large.rows[0].reward, '18,446,744,073.709551615');
  assert.equal(large.rows[2].weightedUnits, 46_116_860_184_273_879_037n);
  const overflow = previewLocks({ amount: '18446744073709.551616', others: '0', funding: '18446744073.709551616' });
  assert.deepEqual(Object.keys(overflow.errors), ['amount', 'funding']);
  const tooMuchWeight = previewLocks({ ...example, amount: '.000001', others: '340282366920938463463374607431768.211454' });
  assert.ok(tooMuchWeight.errors.others);
});

test('neither stake nor accumulated payout can overdraw a shared deposit', () => {
  for (const amount of ['.000001', '.000011', '1', '12000.0001', '1000000000']) {
    for (const others of ['0', '.000007', '19', '2500000000']) {
      for (const funding of ['0', '.000000001', '.333333333', '10000000']) {
        const model = compare({ amount, others, funding });
        for (const r of model.rows) {
          const ideal = model.fundingLamports * r.weightedUnits / r.totalWeightedUnits;
          assert.ok(r.weightedUnits > 0n && r.weightedUnits <= r.totalWeightedUnits);
          assert.ok(0n <= r.rewardLamports && r.rewardLamports <= ideal && ideal <= model.fundingLamports);
          // Every test weight is below the program precision. The first
          // integer division can drop the final payout by at most one unit.
          assert.ok(ideal - r.rewardLamports <= 1n);
        }
      }
    }
  }
});
