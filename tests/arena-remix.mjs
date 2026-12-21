// Offline tests using synthetic points, with no browser, wallet or chain access.
import assert from 'node:assert/strict';
import test from 'node:test';
import { encode, toHex } from '../client/math.mjs';
import { validPoints, linkFor, parseCurve, pointsFromRule, exactFee, createTimeline } from '../web-src/arena-remix.mjs';

const origin = 'https://www.calmpool.fun';
const a = [1196, 5669, 45882, 90045], b = [100, 100, 1000, 100000], c = [3000, 3000, 3000, 3000];
const hash = '#curve=1196-5669-45882-90045';

test('links retain all four exact points and discard everything else', () => {
  const url = origin + '/arena?mock=win&name=someone&wallet=alice&claimToken=secret#ar-history';
  assert.equal(linkFor(url, a), origin + '/arena' + hash);
  assert.equal(linkFor('http://localhost:4173', a), 'http://localhost:4173/arena' + hash);
  assert.equal(linkFor('https://user:password@www.calmpool.fun/', a), origin + '/arena' + hash);
  for (const points of [a, b, c, [100000, 100000, 100000, 100000]]) {
    assert.deepEqual(parseCurve(new URL(linkFor(origin, points)).hash), points);
  }
  for (const invalid of ['javascript:alert(1)', 'file:///arena', '//example.com', 'data:text/html,a', '']) {
    assert.throws(() => linkFor(invalid, a), TypeError);
  }
});

test('the editor accepts only four own, finite, ordered, integer fees in range', () => {
  const inherited = Object.setPrototypeOf([100, , 300, 400], { 1: 200 });
  for (const points of [a, b, c]) assert.equal(validPoints(points), true);
  for (const invalid of [
    null, undefined, {}, '1196-5669-45882-90045', [], a.slice(1), [...a, 94000],
    Array(4), [100, , 300, 400], inherited, [100, 300, 200, 400], [99, 200, 300, 400],
    [100, 200, 300, 100001], [100, 200.1, 300, 400], [100, '200', 300, 400],
    [100, NaN, 300, 400], [100, 200, 300, Infinity],
  ]) {
    assert.equal(validPoints(invalid), false);
    assert.throws(() => linkFor(origin, invalid), TypeError);
  }
});

test('malformed, ambiguous and augmented fragments are ignored', () => {
  for (const invalid of [
    null, undefined, [hash], '', '#ar-history', origin + '/arena' + hash, hash.slice(1),
    hash + '\n', hash + '&pass=true', hash + '#name', hash + '?wallet=x', hash + '-99999',
    hash.replace('1196', '01196'), hash.replace('-', '%2D'), hash.replace('1196', '1e3'),
    '#curve=+100-200-300-400', '#curve=100-200-300', '#curve=100-200-400-300',
    '#curve=100-200-300-100001', '#curve=99-200-300-400', '#curve=100-200-300-<svg>',
    '#curve=' + '9'.repeat(100000),
  ]) assert.equal(parseCurve(invalid), null);
});

function rule(points = a, xs = [0, 200, 1000, 5000]) {
  return toHex(encode({
    rebate: 8, feeMin: 100, feeMax: 100000, halfLife: 127,
    vol: xs.map((x, i) => ({ x, y: points[i] })),
    drift: [0, 1, 2, 3].map((x) => ({ x, y: 0 })),
  }));
}

test('only complete, valid rules at the four editor coordinates can be remixed', () => {
  const hex = rule();
  assert.deepEqual(pointsFromRule(hex), a);
  assert.deepEqual(pointsFromRule(rule(b).toUpperCase()), b);
  assert.deepEqual(pointsFromRule(rule(c)), c);
  for (const invalid of [
    null, undefined, {}, [hex], hex.slice(1), hex + '0', '00' + hex.slice(2), hex.slice(0, -1) + 'g',
    hex.slice(0, -2) + 'ff', rule(a, [0, 201, 1000, 5000]), rule(a, [0, 200, 200, 5000]),
    rule([0, 200, 300, 400]), rule([100, 300, 200, 400]), rule([100, 200, 300, 100001]),
  ]) assert.equal(pointsFromRule(invalid), null);
});

test('labels preserve every ppm without trailing zeroes', () => {
  assert.deepEqual([100, 653, 1196, 12500, 90045, 100000].map(exactFee),
    ['0.01%', '0.0653%', '0.1196%', '1.25%', '9.0045%', '10%']);
});

test('undo and redo restore independent full snapshots and clear discards both directions', () => {
  const history = createTimeline();
  assert.equal(history.undo(a), null);
  assert.equal(history.redo(a), null);
  const before = a.slice(), after = b.slice();
  history.push(before, after);
  before.fill(200);
  assert.equal(history.canUndo, true);
  assert.equal(history.canRedo, false);
  const restored = history.undo(after);
  after.fill(900);
  assert.deepEqual(restored, a);
  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, true);
  history.push(a, restored);
  assert.deepEqual(history.redo(restored), b);
  restored.fill(300);
  assert.deepEqual(history.undo(b), a);
  assert.deepEqual(history.redo(a), b);
  history.push(b, c);
  assert.deepEqual(history.undo(c), b);
  history.clear();
  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, false);
});

test('history is bounded, ignores invalid changes and drops redo only on a real edit', () => {
  const history = createTimeline(2);
  history.push(a, b);
  history.push(b, c);
  history.push(c, a);
  assert.deepEqual(history.undo(a), c);
  assert.deepEqual(history.undo(c), b);
  assert.equal(history.undo(b), null);
  history.push(b, []);
  history.push([], a);
  history.push(b, b.slice());
  assert.equal(history.redo([]), null);
  assert.deepEqual(history.redo(b), c);
  history.push(c, b);
  assert.equal(history.redo(b), null);
  assert.deepEqual(history.undo(b), c);
  assert.deepEqual(history.undo(c), b);
});
