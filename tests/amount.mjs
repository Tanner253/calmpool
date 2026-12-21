// what a typed amount becomes (web-src/amount.mjs): a decimal comma, grouped thousands, and what is refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readAmount } from '../web-src/amount.mjs';
const sol = (t) => readAmount(t, 9).raw, calm = (t) => readAmount(t, 6).raw;
test('a comma is a decimal point', () => {
  for (const [a, b] of [['0,05', '0.05'], ['0,5', '0.5'], ['1,5', '1.5'], [',5', '.5'], ['12,25', '12.25'], ['0,500', '0.5'], ['0,005', '0.005'], ['1,5000', '1.5'], ['1234,567', '1234.567']]) assert.equal(sol(a), sol(b), a);
  assert.equal(sol('0,05'), 50_000_000n);
});
test('a comma that could mean two things is refused, with both ways to write it', () => {
  for (const [t, why] of [['1,500', 'write 1.5 or 1500'], ['250,000', 'write 250 or 250000'], ['10,050', 'write 10.05 or 10050']]) assert.deepEqual(readAmount(t, 9), { raw: null, why });
});
test('thousands that can only be thousands', () => {
  assert.equal(calm('1,234,567'), 1_234_567_000_000n); assert.equal(calm('1,500.5'), 1_500_500_000n); assert.equal(calm('12,345,678.25'), 12_345_678_250_000n);
});
test('plain numbers, and digits past the token\'s last place are dropped, never rounded up', () => {
  assert.equal(sol('1'), 1_000_000_000n); assert.equal(sol(' 2.5 '), 2_500_000_000n); assert.equal(sol('5.'), 5_000_000_000n); assert.equal(calm('0.1234569'), 123_456n);
});
test('nothing yet is quiet; anything else says what to type', () => {
  for (const t of ['', '.', ',', '0', '0.0', '0,0', null, undefined]) assert.deepEqual(readAmount(t, 9), { raw: null, why: '' }, String(t));
  for (const t of ['abc', '1e9', '-3', '1.2.3', '1.234,5', '1,2,3', '1 000', '0x10', '١']) assert.deepEqual(readAmount(t, 9), { raw: null, why: 'numbers only, like 0.5' }, t);
});
