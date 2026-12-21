// Offline tests for the Arena's device-local receipts, using only synthetic data.
import assert from 'node:assert/strict';
import test from 'node:test';
import { curveBook, formatGap, recentTest, winnerFor } from '../web-src/arena-records.mjs';

const round = '0123456789abcdef', next = '123456789abcdef0', hash = 'fedcba9876543210';
const wallet = 'A'.repeat(44), stranger = 'B'.repeat(44);
const token = 'ab'.repeat(16), otherToken = 'cd'.repeat(16);
const points = [100, 1500, 1500, 100000];

function device() {
  const data = new Map();
  return () => ({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) });
}

function score(id = round, bounty = { signed: false, claimToken: token }) {
  return {
    dataset: { id, cycle: 20 }, rule: { hash }, champion: { version: 42 },
    name: 'tidal', score: { heldOut: 8.1256 }, margin: { lead: 1.0256, pass: true },
    bounty, cached: false,
  };
}
const signed = { ...score(round, { signed: true, wallet, eligible: true, reason: null }), cached: true };

test('the same curve in two rounds restores the submitted values and the correct private claims', () => {
  const storage = device(), book = curveBook(false, storage);
  const sliders = points.slice();
  assert.equal(book.record(score(), sliders), true);
  sliders[0] = 500;
  assert.equal(book.claim(next, hash), undefined);
  assert.equal(book.record(score(next, { claimToken: otherToken }), points), true);
  const restored = curveBook(false, storage);
  assert.equal(restored.claim(round, hash), token);
  assert.equal(restored.claim(next, hash), otherToken);
  assert.equal(restored.claim(round, next), undefined);
  assert.deepEqual(restored.rows.map((r) => r.round), [next, round]);
  assert.deepEqual(restored.rows[1], {
    round, cycle: 20, hash, version: 42, points, name: 'tidal', score: 8.1256, lead: 1.0256, pass: true,
  });
  assert.ok(restored.rows.every((r) => !('token' in r)));
});

test('mock scores and claims stay separate even on the same device', () => {
  const storage = device(), live = curveBook(false, storage), mock = curveBook(true, storage);
  const fake = score('mock', { claimToken: otherToken });
  assert.equal(live.record(fake, points), false);
  assert.equal(mock.record(score(), points), false);
  assert.equal(live.record(score(), points), true);
  assert.equal(mock.record(fake, points), true);
  for (const [mode, id, expected] of [[false, round, token], [true, 'mock', otherToken]]) {
    const book = curveBook(mode, storage);
    assert.deepEqual(book.rows.map((r) => r.round), [id]);
    assert.equal(book.claim(id, hash), expected);
    assert.equal(book.claim(mode ? round : 'mock', hash), undefined);
  }
});

test('a cached public score or a different signer cannot create a receipt', () => {
  const book = curveBook(false, device());
  assert.equal(book.record({ ...score(), cached: true }, points), false);
  assert.equal(book.record(score(round, { signed: false }), points), false);
  assert.equal(book.record(signed, points), false);
  assert.equal(book.record(signed, points, stranger), false);
  assert.deepEqual(book.rows, []);
});

test('signing upgrades a receipt once and stale saves from another tab preserve it', () => {
  const storage = device(), first = curveBook(false, storage);
  first.record(score(), points);
  const second = curveBook(false, storage);
  assert.equal(first.record(signed, points, wallet), true);
  assert.equal(first.claim(round, hash), undefined);
  first.record(score(next), points);
  second.record(score(), points);
  const restored = curveBook(false, storage);
  assert.equal(restored.rows.length, 2);
  assert.equal(restored.claim(next, hash), token);
  assert.equal(restored.claim(round, hash), undefined);
  const row = restored.rows.find((r) => r.round === round);
  assert.equal(row.wallet, wallet);
  assert.equal(row.eligible, true);
});

test('legacy claims stay usable for live scores until a signed receipt exists', () => {
  const storage = device();
  storage().setItem('calm-arena-claims', JSON.stringify({ [hash]: token }));
  const book = curveBook(false, storage);
  assert.equal(book.claim(round, hash), token);
  assert.equal(curveBook(true, storage).claim('mock', hash), undefined);
  book.record(signed, points, wallet);
  assert.equal(curveBook(false, storage).claim(round, hash), undefined);
});

test('invalid JSON and malformed receipts do not prevent saving or restoring good entries', () => {
  const storage = device(), key = 'calm-arena-curves-v1';
  storage().setItem(key, '{');
  const book = curveBook(false, storage);
  assert.deepEqual(book.rows, []);
  assert.equal(book.record(score(), points), true);
  const [good] = JSON.parse(storage().getItem(key));
  storage().setItem(key, JSON.stringify([
    null, { ...good, points: [100, 400, 300, 500] }, { ...good, points: [1, 2, 3, 4] },
    { ...good, wallet, token: undefined, eligible: 'false' }, { ...good, pass: 1 },
    { ...good, eligible: true }, { ...good, wallet, eligible: true },
    { ...good, cycle: null }, { ...good, token: 'bad' }, { ...good, round: 'mock' }, good,
  ]));
  assert.deepEqual(curveBook(false, storage).rows, book.rows);
});

test('unavailable or full storage keeps claims in memory until a save succeeds', () => {
  const storage = device();
  let available = false;
  const book = curveBook(false, () => {
    if (!available) throw new Error('storage blocked');
    return storage();
  });
  assert.equal(book.claim(round, hash), undefined);
  assert.equal(book.record(score(), points), true);
  assert.equal(book.temporary, true);
  assert.equal(book.claim(round, hash), token);
  available = true;
  book.record(score(next), points);
  assert.equal(book.temporary, false);
  assert.equal(curveBook(false, storage).claim(round, hash), token);

  const full = curveBook(false, () => ({ ...storage(), setItem() { throw new Error('quota'); } }));
  assert.equal(full.record(signed, points, wallet), true);
  assert.equal(full.temporary, true);
  assert.equal(full.rows[0].wallet, wallet);
  assert.equal(curveBook(false, storage).claim(round, hash), token);
});

test('the 50 most recent distinct receipts survive reload', () => {
  const storage = device(), book = curveBook(false, storage);
  const ids = Array.from({ length: 51 }, (_, i) => i.toString(16).padStart(16, '0'));
  for (const id of ids) book.record(score(id), points);
  assert.deepEqual(curveBook(false, storage).rows.map((r) => r.round), ids.slice(1).reverse());
});

test('a win requires the same round, full rule hash and signing wallet', () => {
  const row = { round, hash, wallet }, win = { round, rule: hash, wallet };
  const winners = [{ ...win, round: next }, { ...win, rule: hash.slice(0, 12) + 'ffff' }, { ...win, wallet: stranger }, win];
  assert.equal(winnerFor(row, winners), win);
  assert.ok(!winnerFor({ round, hash }, winners));
  assert.ok(!winnerFor(row, winners.slice(0, -1)));
});

test('only eligible signed entries match later tests by author and tree id', () => {
  const row = { hash, cycle: 20, wallet, eligible: true };
  const node = { cycle: 21, id: hash.slice(0, 12), author: wallet };
  const nodes = [{ ...node, cycle: 19 }, { ...node, cycle: 20 }, { ...node, author: stranger }, { ...node, id: next.slice(0, 12) }, node];
  assert.equal(recentTest(row, nodes), node);
  assert.ok(!recentTest({ ...row, eligible: false }, nodes));
  assert.ok(!recentTest({ ...row, wallet: undefined }, nodes));
  assert.ok(!recentTest(row, nodes.slice(0, -1)));
});

test('gaps keep their sign and tiny leads stay distinguishable from zero', () => {
  for (const [value, expected] of [
    [0, '+0'], [-0, '+0'], [0.000099, '+<0.0001'], [-0.00001, '−<0.0001'],
    [0.0001, '+0.0001'], [1.23456, '+1.2346'], [-1.23454, '−1.2345'], [1.2, '+1.2'],
  ]) assert.equal(formatGap(value), expected);
});
