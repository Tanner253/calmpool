// "Your position": fees and the price effect from the pool's invariant, checked against a replay of
// the constant-product pool with fees kept in reserves (core/src/pool.rs, in floating point).
import { splitPosition } from '../site-src/position.mjs';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const near = (a, b, tol, m) => ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${m}: ${a} vs ${b}`);

// a pool, a deposit, trades both ways with a 1% fee, then a price move
let ra = 1e15, rb = 2e12, supply = Math.floor(Math.sqrt(ra * rb));
const swap = (aIn, dir) => {
  const fee = Math.ceil(aIn * 0.01), e = aIn - fee;
  if (dir === 'ab') { const out = Math.floor((e * rb) / (ra + e)); ra += aIn; rb -= out; } else { const out = Math.floor((e * ra) / (rb + e)); rb += aIn; ra -= out; }
};
// my deposit: proportional, shares rounded down, amounts rounded up (as add_liquidity)
const sh = Math.floor((5e14 * supply) / ra);
const a = Math.ceil((sh * ra) / supply), b = Math.ceil((sh * rb) / supply);
ra += a; rb += b; supply += sh;
const pos = { shares: BigInt(sh), basisA: BigInt(a), basisB: BigInt(b), inv: Math.sqrt(a * b), adds: 1, complete: true };

// no trades yet: worth what was put in, no fees, no price effect
let r = splitPosition(pos, { ra, rb, supply });
ok(r.exact, 'a complete history gives the exact split');
near(r.now, r.held, 1e-9, 'right after depositing, worth what was put in');
ok(r.fees === 0, `no fees before any trade (${r.fees} raw units)`);
near(r.priceMove, r.diff, 1e-12, 'the deposit\'s rounding stays in the price effect');

// round trips: the price comes back, fees accrue, the price effect stays near zero
let feesPaid = 0;
for (let i = 0; i < 50; i++) { swap(1e13, 'ab'); const before = rb; swap(2e10, 'ba'); feesPaid += Math.ceil(1e13 * 0.01) * (rb / ra) + Math.ceil(2e10 * 0.01); }
r = splitPosition(pos, { ra, rb, supply });
ok(r.fees > 0, 'trades earn fees');
near(r.fees + r.priceMove, r.diff, 1e-9, 'fees plus price effect is value now minus what was put in');
ok(r.priceMove <= 1e-6 * r.held, 'the price effect is never a gain');
// my part of the fees paid in B at the final price: an upper bound (fees paid into the pool get partly traded away)
ok(r.fees <= (sh / supply) * feesPaid * 1.000001, `fees within my share of all fees paid (${r.fees} vs ${(sh / supply) * feesPaid})`);

// a big one-way move: a large price effect, fees unchanged by the move itself
const feesBefore = r.fees;
const k0 = Math.sqrt(ra * rb);
swap(3e15, 'ab'); // price of A falls a lot
const kGain = Math.sqrt(ra * rb) / k0 - 1;
r = splitPosition(pos, { ra, rb, supply });
ok(r.priceMove < -0.05 * r.held, 'a large price move shows as a large price effect');
near(r.diff, r.fees + r.priceMove, 1e-9, 'the split still adds up');
ok(r.fees > 0 && kGain > 0, 'the move\'s own fee adds a little to fees');

// a tiny deposit on a pool with few raw units (the devnet case): rounding is ppm of it, and fees stay 0, not negative
{
  const P0 = { ra: 1970081697633n, rb: 112773917037n, supply: 471137001037n };
  const t = splitPosition({ shares: 238083n, basisA: 995556n, basisB: 56989n, inv: Math.sqrt(995556 * 56989), adds: 1, complete: true }, P0);
  ok(t.exact && t.fees === 0 && t.priceMove < 0 && Math.abs(t.priceMove - t.diff) < 1e-12, `tiny deposit: no fees yet, rounding in the price effect (${t.fees}, ${t.priceMove})`);
  const u = splitPosition({ shares: 238083n, basisA: 995556n, basisB: 56989n, inv: Math.sqrt(995556 * 56989) * 1.01, adds: 1, complete: true }, P0);
  ok(!u.exact, 'fees far below zero mean the history doesn\'t describe the shares: no split');
}

// a history that doesn't add up: no split, only value now and what was put in
r = splitPosition({ ...pos, complete: false }, { ra, rb, supply });
ok(!r.exact && r.fees === undefined && Number.isFinite(r.diff), 'incomplete history: no fees figure, only the difference');
ok(splitPosition({ ...pos, shares: 0n }, { ra, rb, supply }) === null, 'no shares: nothing to split');


// the add and withdraw quotes the page shows: exactly core/src/pool.rs add_liquidity / remove_liquidity
{
  const { addLiquidity, removeLiquidity, sharesPart, MIN_LIQ } = await import('../client/math.mjs');
  const P = { ra: 300_000_000_000_000n, rb: 1_500_000_000n, supply: 670_820_393_249n };
  const q = addLiquidity(P, 1_200_000_000_000n, 5_000_000n);
  ok(q.shares === (5_000_000n * P.supply) / P.rb && q.bIn === (q.shares * P.rb + P.supply - 1n) / P.supply && q.aIn === (q.shares * P.ra + P.supply - 1n) / P.supply, 'add: shares = min side, each side paid rounded up');
  ok(q.aIn <= 1_200_000_000_000n && q.bIn <= 5_000_000n, 'add never takes more than the maximums');
  ok(addLiquidity(P, 1n, 1n) === null, 'add: a deposit too small for one share is refused');
  ok(addLiquidity(P, 1_200_000_000_000n, 5_000_000n, q.shares + 1n) === null, 'add: below the minimum shares is refused');
  const first = addLiquidity({ ra: 0n, rb: 0n, supply: 0n }, 1_000_000n, 1_000_000n);
  ok(first.shares === 1_000_000n - MIN_LIQ && first.pool.supply === 1_000_000n, 'first deposit: sqrt(a·b) shares, MIN_LIQ of them locked');
  const r = removeLiquidity(P, 123_456_789n);
  ok(r.aOut === (123_456_789n * P.ra) / P.supply && r.bOut === (123_456_789n * P.rb) / P.supply, 'withdraw: shares·reserve/supply, rounded down on each side');
  ok(r.aOut * P.supply <= 123_456_789n * P.ra && r.bOut * P.supply <= 123_456_789n * P.rb, 'withdraw never pays more than its part');
  ok(removeLiquidity(P, P.supply - MIN_LIQ + 1n) === null && removeLiquidity(P, P.supply - MIN_LIQ) !== null, 'withdraw: MIN_LIQ shares always stay in the pool');
  ok(removeLiquidity({ ra: 1000n, rb: 1000n, supply: 1_000_000n }, 1n) === null, 'withdraw: a share worth nothing on either side is refused');
  ok(removeLiquidity(P, 123_456_789n, r.aOut + 1n, 0n) === null, 'withdraw: below the minimum is refused');
  ok(sharesPart(1001n, 25) === 250n && sharesPart(1001n, 50) === 500n && sharesPart(1001n, 100) === 1001n, 'chips: 25% and 50% round down, all is every share');
}

console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
