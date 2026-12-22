// The versions view's chart: every search's best beside the live rule on the same unseen trades.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
globalThis.document ??= { documentElement: { dataset: {} }, getElementById: () => null, querySelectorAll: () => [], addEventListener() {} };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const { scorePairs, pairGap, pairText, scoreGaps, gapsText } = await import('../web-src/versions.mjs');

const trunk = [{ id: 'aa', version: 4 }];
const cyc = (cycle, best, live, more = {}) => ({ cycle, live: 'aa', finished: '2026-12-21T21:12:43Z', gate: { heldOut: { best, live }, margin: 1, verdict: 'held' }, ...more });
test('pairs keep the live rule from the same search, and drop searches without both', () => {
  const ps = scorePairs([cyc(41, 3.7081, 3.8595), cyc(39, 9.2931, 8.8193), { cycle: 40, gate: { heldOut: null } }, { cycle: 38 }], trunk);
  assert.deepEqual(ps.map((p) => [p.cycle, p.best, p.live, p.margin, p.liveV]), [[39, 9.2931, 8.8193, 1, 4], [41, 3.7081, 3.8595, 1, 4]]);
  assert.deepEqual(ps.map(pairGap), ['+0.47', '\u22120.15']);
  assert.equal(pairText(ps[1]), 'search 41: its best scored 3.71, v4 scored 3.86. that is \u22120.15 bps a day; it needed +1. v4 stayed.');
  assert.match(pairText(scorePairs([cyc(42, 6, 4, { shipped: 5, gate: { heldOut: { best: 6, live: 4 }, margin: 1, verdict: 'shipped' } })], trunk)[0]), /it shipped as v5\.$/);
  assert.equal(scorePairs(Array.from({ length: 40 }, (_, i) => cyc(i + 1, 2, 1)), trunk).length, 24);
});
test('a search that shipped without a saved pair is named beside the chart', () => {
  const gaps = scoreGaps([cyc(24, 2, 1), { cycle: 25, live: 'aa', shipped: 4, gate: { heldOut: null, verdict: 'shipped' } }, { cycle: 26, gate: { heldOut: null } }], trunk);
  assert.deepEqual(gaps, [{ cycle: 25, shippedV: 4 }]);
  assert.match(gapsText(gaps), /not drawn, because no such pair was saved: search 25, which shipped v4\.$/);
  assert.doesNotMatch(gapsText([]), /not drawn/);
});
test('no page shows a running best across changing test data', () => {
  const root = join(import.meta.dirname, '..');
  const html = readFileSync(join(root, 'web', 'index.html'), 'utf8'), src = readFileSync(join(root, 'web-src', 'versions.mjs'), 'utf8');
  assert.ok(!html.includes('best score found') && !html.includes('best finalist') && !src.includes('best score found'));
  assert.ok(!/flat 0\.3% pool, in basis points/.test(html), 'scores are against holding the deposit, not a flat pool');
});
