// /arena's plain words: the round is dated, results are money before basis points, the curve travels.
import assert from 'node:assert/strict';
import test from 'node:test';
import { validPoints, parseCurve } from '../web-src/arena-remix.mjs';
import { STARTS, roundText, perThousand, resultText, walletAppLinks } from '../web-src/arena-words.mjs';

const round = { cycle: 25, at: '2026-12-21T11:42:52.036Z', hours: 96 };
test('a round says when it was saved, and is only "the last" hours just after', () => {
  assert.equal(roundText(round, Date.parse('2026-12-21T22:00:00Z')), 'round 25 · 96 hours of real prices, saved dec 21, 11:42 utc · every curve this round is scored on the same trades');
  assert.match(roundText(round, Date.parse('2026-12-21T12:30:00Z')), /· the last 96 hours of real prices, saved/);
  assert.doesNotMatch(roundText({ cycle: null, at: null, hours: 96 }), /last|round \d|saved/);
  assert.doesNotMatch(roundText({ ...round, at: 'nonsense' }), /last|saved|nan/i);
});

test('a result is dollars a day on $1,000, and only a pass is a win', () => {
  assert.equal(perThousand(12.603), '$1.26');
  assert.equal(perThousand(-0.8863), '$0.09');
  assert.equal(perThousand(0.02), 'under $0.01');
  const r = (gap, pass = false) => resultText({ gap, margin: 1, version: 4, pass });
  assert.deepEqual(r(2, true), { head: 'your curve beats v4', than: 'more a day for every $1,000 in the pool than with v4', bar: 'the bar is $0.10 more a day' });
  assert.equal(r(0.6).head, 'better than v4, but not by enough');
  assert.equal(r(0).than, 'the same as with v4');
  assert.match(r(-0.9).head, /still does better/); assert.match(r(-0.9).than, /^less a day/);
});

test('the three starts are curves the editor accepts, in rising order', () => {
  assert.deepEqual(STARTS.map((s) => s.id), ['gentle', 'balanced', 'harsh']);
  assert.ok(STARTS.every((s) => validPoints(s.points)));
  for (let i = 0; i < 4; i++) assert.ok(STARTS[0].points[i] < STARTS[1].points[i] && STARTS[1].points[i] < STARTS[2].points[i]);
});

test('a wallet app opens this page with the drawn curve, nothing else', () => {
  const p = [1196, 5669, 45882, 90045], links = walletAppLinks('https://www.calmpool.fun', p);
  assert.deepEqual(links.map((l) => new URL(l.href).host), ['phantom.app', 'solflare.com']);
  for (const { href } of links) {
    const u = new URL(href), page = new URL(decodeURIComponent(u.pathname.split('/browse/')[1]));
    assert.equal(page.origin + page.pathname, 'https://www.calmpool.fun/arena');
    assert.deepEqual(parseCurve(page.hash), p);
    assert.equal(u.searchParams.get('ref'), 'https://www.calmpool.fun');
  }
});
