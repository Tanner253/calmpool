// sandwich check (/sandwich), offline: PumpSwap's steps against real trades, the bot's best size against every size on a
// grid, the advice, the scan with patterns made to fool it, every sentence, and the markup.
import { readFileSync, existsSync } from 'node:fs';
import * as S from '../web-src/sandwich.mjs';
import * as W from '../web-src/sandwich-words.mjs';
import { sandwichUrl, coinIn } from '../web-src/coin-words.mjs';
import { decode, fromHex } from '../client/math.mjs';
import { SHIPPED } from '../web-src/shadow.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}`); if (c) pass++; else fail++; };
const file = (p) => new URL(`../${p}`, import.meta.url), read = (p) => readFileSync(file(p), 'utf8');
const TAPES = JSON.parse(read('tests/fixtures/sandwich-tapes.json')), COINS = ['calm', 'p27', 'usff'];
const V4 = decode(fromHex(SHIPPED[4])), sol = (x) => BigInt(Math.round(x * 1e9)), n = (x) => Number(x) / 1e9;
const views = Object.fromEntries(COINS.map((k) => { const view = S.readPool(TAPES[k]); return [k, { body: TAPES[k], view, pump: S.pumpVenue(view.rates), calm: S.calmVenue(view.rule), pool: view.pool }]; }));

// ---- PumpSwap, trade by trade
for (const k of COINS) {
  const { trades, rates } = views[k].view;
  let sells = 0, sellsOk = 0, buys = 0, buysOk = 0, next = 0, nextOk = 0, off = 0n;
  trades.forEach((x, i) => {
    if (x.hop || !x.bps) return;
    const r = S.ratesOf(trades, x.bps), v = S.pumpVenue(r), pool = { base: BigInt(x.base), quote: BigInt(x.quote) };
    if (x.sell) { sells++; const o = v.sell(pool, BigInt(x.coin)); if (o && o.out === BigInt(x.sol - x.pumpFee)) sellsOk++; } else {
      // a buy names either the SOL it spends, and gets what that brings, or the coins it wants, and pays the SOL they cost
      // with each fee rounded up: then its coins lie between what a few lamports less and a couple more would bring
      buys++; const o = v.buy(pool, BigInt(x.sol)), c = BigInt(x.coin), under = v.buy(pool, BigInt(x.sol) - 5n), over = v.buy(pool, BigInt(x.sol) + 2n);
      if (o?.out === c || (over?.out >= c && (!under || under.out <= c))) buysOk++;
    }
    const y = trades[i + 1], a = S.after(x, r);
    if (y && a.base === BigInt(y.base)) { next++; const d = a.quote > BigInt(y.quote) ? a.quote - BigInt(y.quote) : BigInt(y.quote) - a.quote; if (d === 0n) nextOk++; if (d > off) off = d; }
  });
  ok(sellsOk === sells && (k !== 'calm' || sells > 100), `${k}: each of ${sells} real sells pays out what the maths says, to the lamport`);
  // the buys that fixed the coins: their exact price, fees rounded up one by one, is what they paid
  const fixed = trades.filter((x) => !x.sell && !x.hop && x.bps && S.pumpVenue(S.ratesOf(trades, x.bps)).buyCoins({ base: BigInt(x.base), quote: BigInt(x.quote) }, BigInt(x.coin))?.paid === BigInt(x.sol)).length;
  ok(k === 'p27' || fixed > 40, `${k}: ${fixed} of ${buys} real buys paid exactly what buyCoins says those coins cost`);
  ok(buys > 50 && buysOk === buys, `${k}: each of ${buys} real buys brings the coins the maths says`);
  ok(next > 150 && nextOk >= next * 0.99 && off <= 1n, `${k}: the reserves a trade leaves are the ones the next trade met (${nextOk} of ${next}, the rest a lamport off)`);
  ok(rates.read && rates.lp === (k === 'calm' ? 2 : 20) && rates.lp + rates.protocol + rates.creator === (k === 'calm' ? 125 : 30), `${k}: ${rates.lp} of ${rates.lp + rates.protocol + rates.creator} basis points stay in the pool, read off the trades`);
}
{
  const { view } = views.calm, last = view.trades.at(-1), a = S.after(last, view.rates);
  ok(view.pool.quote === a.quote && view.pool.quote !== BigInt(last.quote) && view.t === last.t && view.at === TAPES.calm.at && view.v === 4, 'the pool is the one the newest trade left behind, not the one it met');
  const b = structuredClone(TAPES.calm), F = b.tape.fields, r = b.tape.rows.at(-1); r[F.indexOf('hop')] = 1; r[F.indexOf('bps')] = 5;
  const v = S.readPool(b);
  ok(v?.bps === 125 && v.rates.lp === 2, 'a newest row that was a step in a route does not set the fee');
  ok(S.readPool(null) === null && S.readPool({}) === null && S.readPool({ ...TAPES.calm, rule: { v: 4, hex: 'zz' } }) === null && S.readPool({ ...TAPES.calm, tape: { ...TAPES.calm.tape, rows: [] } }) === null, 'an answer that cannot be read is no pool');
}

// ---- the known pool, and brute force
const known = { base: 536_000_000_000_000n, quote: 57_463_000_000n };
{
  const flat = S.bestAttack(S.flatVenue(V4, 3000), known, sol(2), 1000), c = S.bestAttack(S.calmVenue(V4), known, sol(2), 1000);
  ok(Math.abs(n(flat.take) - 0.187) < 0.001 && Math.abs(n(c.take) - 0.0178) < 0.0005 && c.fees[0] === 653 && Math.round(c.fees[1] / 100) === 99, `57.463 sol, a 2 sol buy, 10%: a flat 0.3% kept in the pool gives the bot ${n(flat.take).toFixed(4)} sol, calm's v4 ${n(c.take).toFixed(4)} (fees ${c.fees.map((x) => `${x / 1e4}%`).join(', ')})`);
}
/** The most any of `count` evenly and `count` geometrically spaced sizes takes, then looked at closer around the best. */
function brute(venue, pool, buy, limit, count) {
  const min = S.minOut(venue.buy(pool, buy).out, limit), hi = Number(pool.quote) * 4; let best = 0n, at = 0;
  const go = (F) => { const r = S.attack(venue, pool, buy, min, BigInt(Math.round(F))); if (r && r.take > best) { best = r.take; at = F; } };
  let far = hi; { let lo = 0; for (let i = 0; i < 60; i++) { const m = (lo + far) / 2; if (S.attack(venue, pool, buy, min, BigInt(Math.round(m)) + 1n)) lo = m; else far = m; } }
  for (let i = 1; i <= count; i++) { go((far * i) / count); go(far * (1e-7 ** (1 - i / count))); }
  for (let w = far / count; w > 1; w /= 20) { const c = at; for (let i = -40; i <= 40; i++) if (c + (w * i) / 20 > 0) go(c + (w * i) / 20); }
  return best;
}
{
  const pools = [['calm', views.calm.pool], ['P27', views.p27.pool], ['tiny', { base: 900_000_000_000_000n, quote: 1_200_000_000n }], ['huge', { base: 2_000_000_000_000n, quote: 5_000_000_000_000_000n }], ['few units', { base: 2_000_000n, quote: 40_000_000_000n }]];
  let cases = 0, beaten = 0, near = 0, feasible = 0, hits = 0;
  for (const [, pool] of pools) for (const venue of [S.pumpVenue({ lp: 2, protocol: 93, creator: 30 }), S.pumpVenue({ lp: 20, protocol: 5, creator: 5 }), S.calmVenue(V4), S.flatVenue(V4, 3000)]) for (const share of [0.0005, 0.02, 0.2, 1.5]) for (const limit of [0, 37, 1000, 5000]) {
    const buy = BigInt(Math.round(Number(pool.quote) * share)), r = S.bestAttack(venue, pool, buy, limit);
    if (!r) continue;
    const b = brute(venue, pool, buy, limit, venue.kind === 'calm' ? 700 : 150); cases++;
    if (b > r.take) { near++; if (b - r.take > 20n + pool.quote / pool.base) beaten++; }
    if (r.take > 0n) hits++;
    const again = r.front ? S.attack(venue, pool, buy, r.min, r.front) : null;
    if (!r.front || (again && again.take === r.take && again.got >= r.min && r.got === again.got)) feasible++;
  }
  ok(cases > 280 && hits > 90 && beaten === 0, `no size on a grid beats the size it picks: ${cases} attacks over five pools, four fees, four sizes and four limits, ${hits} with something to take (${near} differ by the rounding of whole coin units, under the price of one)`);
  ok(feasible === cases, 'the size it picks is a real attack that leaves the buy within its limit');
}
{
  // the other kind of buy: so many coins, for up to the limit more sol
  const { pump, pool } = views.calm, V = (v, l) => S.bestAttackFixed(pump, pool, sol(v), l);
  // found apart from this code, in exact integers over 40,000 sizes: 0.0397 at 1 sol and 10%, 0.0821 at 20%, 0.0259 at 0.6 and 50%, 0.0504 at 0.65
  ok([[1, 1000, 0.0397], [1, 2000, 0.0821], [0.6, 5000, 0.0259], [0.65, 5000, 0.0504], [0.65, 1000, 0.0054], [1, 25, 0.00096]].every(([v, l, t]) => Math.abs(n(V(v, l).take) - t) < 0.00006), 'a buy that fixes the coins: what a bot could take from it, against figures worked out apart');
  let cases = 0, beaten = 0, sound = 0, hits = 0;
  for (const p of [pool, views.p27.pool, views.usff.pool, { base: 900_000_000_000_000n, quote: 1_200_000_000n }, { base: 2_000_000n, quote: 40_000_000_000n }]) for (const venue of [pump, views.p27.pump]) for (const share of [0.0005, 0.004, 0.02, 0.2, 1.5]) for (const limit of [0, 37, 300, 1000, 5000]) {
    const buy = BigInt(Math.round(Number(p.quote) * share)), r = S.bestAttackFixed(venue, p, buy, limit), at = (F) => S.attackFixed(venue, p, r.want, r.cap, BigInt(Math.round(F)));
    if (!r) continue;
    let far = Number(p.quote) * 4, top = 0n; { let lo = 0; for (let i = 0; i < 60; i++) { const m = (lo + far) / 2; if (at(m + 1)) lo = m; else far = m; } }
    let c = 0; const go = (F) => { const a = F >= 1 && at(F); if (a && a.take > top) { top = a.take; c = F; } };
    for (let i = 1; i <= 200; i++) { go((far * i) / 200); go(far * (1e-7 ** (1 - i / 200))); }
    for (let w = far / 200; w > 1; w /= 15) { const m = c; for (let i = -30; i <= 30; i++) go(m + (w * i) / 15); }
    cases++; if (top - r.take > 20n + p.quote / p.base) beaten++;
    if (r.take > 0n) hits++;
    const again = r.front ? S.attackFixed(venue, p, r.want, r.cap, r.front) : null;
    if (!r.front ? r.take === 0n : again.take === r.take && r.paid <= r.cap) sound++;
  }
  ok(cases > 230 && hits > 100 && beaten === 0 && sound === cases, `and no size on a grid beats its best either (${cases} attacks, ${hits} with something to take), each a real one within its limit`);
}
{
  // edges
  const { pump, calm, pool } = views.calm;
  ok([pump, calm].every((v) => { const r = S.bestAttack(v, pool, sol(5), 0); return r.take === 0n && r.lost === 0 && r.got === r.quoted; }), 'no slippage allowed: nothing to take');
  ok(S.bestAttack(pump, pool, 0n, 1000) === null && S.bestAttack(pump, pool, 1n, 1000) === null && S.bestAttack(pump, { base: 3n, quote: 10n ** 15n }, sol(0.001), 1000) === null, 'a buy that brings no coin at all is no buy');
  let last = 0n, rises = true; for (const l of [0, 1, 25, 26, 100, 500, 1000, 2500, 5000]) { const t = S.bestAttack(pump, pool, sol(1), l).take; if (t < last) rises = false; last = t; }
  ok(rises, 'a higher limit never leaves the bot less');
  const safe = S.safeLimit(pump, pool, sol(1)), at = (l) => S.bestAttack(pump, pool, sol(1), l).take;
  ok(safe === 25 && at(safe) <= S.COST && at(safe + 1) > S.COST, `the limit advised for a 1 sol buy is ${safe / 100}%: there the best attack takes ${n(at(safe))} sol, one step up ${n(at(safe + 1))}`);
  const either = (c, b, l) => { const x = S.bestAttack(c.pump, c.pool, b, l).take, y = S.bestAttackFixed(c.pump, c.pool, b, l).take; return x > y ? x : y; };
  let good = 0, all = 0;
  for (const k of COINS) for (const v of [0.1, 1, 7, 300, 9000]) { const c = views[k], b = sol(v), s = S.safeLimit(c.pump, c.pool, b), t = (l) => either(c, b, l); all++; if (t(s) <= S.COST && (s === S.LIMIT_MAX || t(s + 1) > S.COST)) good++; }
  ok(good === all, `and so for every size on all three coins, for both kinds of buy (${good} of ${all})`);
  // a size said to be safe is, and so is every one below it. Under calm's rule the take is not steady in the size: it drops back at each fee step
  const pools = [...COINS.map((k) => [views[k], k]), ...[1.2, 300, 3000, 5000, 60000].map((q) => [{ pump, calm, pool: { base: 900_000_000_000_000n, quote: sol(q) } }, `${q} sol`])];
  let below = 0, sizes = 0, above = 0;
  for (const [c] of pools) for (const kind of ['pump', 'calm']) {
    const f = S.freeSize(c[kind], c.pool), t = (x) => (kind === 'pump' ? either(c, x, S.LIMIT_MAX) : S.bestAttack(c.calm, c.pool, x, S.LIMIT_MAX).take);
    for (let i = 1; i <= 80; i++) { sizes++; if (t((f * BigInt(i)) / 80n) > S.COST) below++; }
    if (Array.from({ length: 24 }, (_, i) => t(f + (f * BigInt(i + 1)) / 200n)).some((x) => x > S.COST)) above++;
  }
  ok(below === 0 && above === pools.length * 2, `the size said to be not worth attacking is not, nor any below it (${sizes} sizes on ${pools.length} pools, both rules, both kinds of buy), and one up to 12% larger is`);
  const p27 = views.p27; // a halving search said 52 here, over sizes that were already worth it
  ok(S.freeSize(p27.calm, p27.pool) <= sol(50) && S.bestAttack(p27.calm, p27.pool, sol(50.97), 5000).take > S.COST, 'P27 under calm\'s rule: 50 sol, not the 52 past the first step that pays');
}
{
  const t0 = performance.now(); let k = 0;
  for (let l = 0; l <= 5000; l += 100) { S.bestAttack(views.calm.pump, views.calm.pool, sol(1), l); S.bestAttack(views.calm.calm, views.calm.pool, sol(1), l); k++; }
  const ms = (performance.now() - t0) / k; ok(ms < 40, `one step of the slider is ${ms.toFixed(1)} ms of maths here`);
}

// ---- how often a limit is too tight
{
  const T = (t, coin, sell = false) => ({ t, sell, sol: 1_010_000_000, pumpFee: 10_000_000, coin, base: 0, quote: 0 });
  // a price that steps up 1 sol at a time, a second apart
  let base = 1e12, quote = 100e9; const run = [];
  for (let i = 0; i < 30; i++) { const c = Math.floor((base * 1e9) / (quote + 1e9)); run.push({ ...T(1000 + i, c), base, quote }); base -= c; quote += 1e9; }
  const d = S.drifts(run, sol(0.1), 100, 5);
  ok(d.length === 25 && d.every((x) => x > 0.05 && x < 0.1) && S.stopped(d, 0) === 25 && S.stopped(d, 1000) === 0, 'in a rising market every quote is worse five seconds later: a tight limit stops the buy, a wide one does not');
  ok(S.drifts(run.map((x, i) => ({ ...x, t: 1000 + i * 60 })), sol(0.1), 100, 5).every((x) => x === 0) && S.drifts([], 1n, 100).length === 0 && S.stopped([], 5) === 0, 'and in a quiet one nothing changes');
}

// ---- the scan
{
  const { trades } = views.calm.view, found = S.looksLike(trades), f = found[0];
  ok(found.length === 1 && f.slot === 484465433 && f.in === 118839485 && f.out === 121948220 && f.gain === 3108735 && f.buys.length === 1 && f.open.coin === f.close.coin && f.close.i > f.buys[0].i && f.buys[0].i > f.open.i, 'the one real pattern on calm\'s own coin is found: in 0.118839485 sol, out 0.12194822, the same coins to the unit');
  ok(S.looksLike(views.p27.view.trades).length === 0 && S.looksLike(views.usff.view.trades).length === 0, 'none on the other two');
  let id = 0;
  const x = (i, sell, solIn, coin, o = {}) => ({ t: 5, slot: 9, i, sig: `s${id++}`, sell, sol: solIn, pumpFee: sell ? Math.ceil(solIn / 100) : 0, coin, bps: 100, hop: false, ...o });
  const A = () => x(1, false, 1e9, 5e9), V = (i = 2) => x(i, false, 2e9, 9e9), Z = (o = {}) => x(3, true, 1.2e9, 5e9, o), yes = (...r) => S.looksLike(r).length;
  ok(yes(A(), V(), Z()) === 1 && yes(A(), V(2), V(2.5 | 0), Z({ i: 4 })) === 1, 'buy, buy, sell of the same coins at a gain: found');
  ok(yes(A(), V(), Z({ sol: 1.005e9, pumpFee: 1.005e7 })) === 0 && yes(A(), V(), Z({ sol: 9e8, pumpFee: 9e6 })) === 0, 'not when the fee leaves it nothing, or less');
  ok(yes(A(), Z()) === 0 && yes(A(), x(2, true, 1e9, 3e9), Z()) === 0, 'not without another buy in between: a round trip, or only a sale');
  ok(yes(A(), V(), Z({ slot: 10 })) === 0 && yes({ ...A(), i: 5 }, V(), Z()) === 0, 'not in another block, nor in another order');
  ok(yes(A(), V(), Z({ coin: 5.002e9 })) === 0 && yes(A(), V(), Z({ coin: 5.0004e9 })) === 1, 'not other amounts of coins, past one part in ten thousand');
  const one = A(); ok(yes(one, { ...V(), sig: one.sig }, Z({ sig: one.sig })) === 0 && yes(one, V(), Z({ sig: one.sig })) === 0, 'not a loop inside one transaction');
  const pair = Z(); ok(yes(A(), { ...V(), sig: pair.sig }, pair) === 0, 'not when the buy between is part of the sale\'s own transaction');
  ok(yes({ ...A(), hop: true }, V(), Z()) === 0 && yes(A(), V(), Z({ hop: true })) === 0 && yes({ ...A(), bps: 0 }, V(), Z()) === 0, 'not a step in a longer route, nor a free trade');
  ok(yes({ ...A(), i: null }, V(), Z()) === 0 && yes(A(), V(null), Z()) === 0 && yes(A(), V(), Z({ i: null })) === 0, 'not when a place in the block is unknown');
  ok(yes(A(), V(), Z(), Z({ i: 4 })) === 1 && S.looksLike([A(), V(), Z(), { ...A(), slot: 12, t: 8 }, { ...V(), slot: 12, t: 8 }, Z({ slot: 12, t: 8 })]).map((q) => q.t).join() === '8,5', 'each trade is used once, and the newest comes first');
}

// ---- what is typed
{
  const b = (t) => W.readBuy(t), l = (t) => W.readLimit(t);
  ok(b('1').raw === sol(1) && b(' 0,5 ').raw === sol(0.5) && b('2 sol').raw === sol(2) && b('0.000000001').raw === 1n && ['', 'abc', '0', '-1', '1e9', '0.0000000001', '99999999', null].every((t) => b(t).why && b(t).raw === undefined), 'a buy as typed, and what is refused');
  ok(l('10').bps === 1000 && l('0.25%').bps === 25 && l('0').bps === 0 && l('0.00').bps === 0 && l('50').bps === 5000 && ['', '51', '-1', 'x', '0.001', null].every((t) => l(t).why && l(t).bps === undefined), 'a limit as typed, 0 to 50%');
  ok([1n, 10n, 1_000_000_000n, 650_000_000n, 1_234_567_891n].every((r) => b(W.typed(r)).raw === r) && W.typed(sol(1)) === '1' && W.typed(sol(100)) === '100' && W.typed(0n) === '0', 'an amount goes back in the box as it was');
  ok(W.STOPS.every((v, i) => !i || v > W.STOPS[i - 1]) && W.STOPS[0] === 0 && W.STOPS.at(-1) === 5000 && W.LIMITS.every((v) => W.STOPS.includes(v)) && W.stopOf(1003) === W.STOPS.indexOf(1000) && W.SIZES.every((s) => b(s).raw), 'the slider runs from 0 to 50% and has every preset on it');
  ok(['', ' ', '0', '0.', '0,', '0.0', '.', '.0', null].every(W.unfinished) && ['0.05', '1', 'a', '0.0x', '-'].every((t) => !W.unfinished(t)) && l('a').why === 'numbers only, like 5', 'half a number is not a mistake, and each box has its own example');
  ok(W.TICKS.map(([, t]) => t).join() === '0,1,5,10,20,50%' && W.TICKS.every(([i, t]) => W.STOPS[i] === parseFloat(t) * 100), 'the marks on the slider stand at the limits they name');
  ok([[0, '0%'], [0.00001, 'under 0.01%'], [0.1, '10%'], [0.0331, '3.31%'], [0.0025, '0.25%'], [0.4999, '50%']].every(([x, t]) => W.shareText(x) === t), 'shares as percents');
}

// ---- every sentence
{
  const seen = [], say = (k, v, l) => { const c = views[k], buy = sol(v), r = W.checkBuy(c, buy, l), s = r && W.sayCheck(r, { body: c.body, view: c.view, advice: W.adviceFor(c.pump, c.pool, buy), drift: S.drifts(c.view.trades, buy, c.view.bps), calmFree: S.freeSize(c.calm, c.pool) }); if (s) seen.push({ r, s, k, v, l }); return s; };
  for (const k of COINS) for (const v of [0.0001, 0.1, 0.5, 1, 5, 60, 2000]) for (const l of [0, 1, 25, 300, 1000, 5000]) say(k, v, l);
  const a = say('calm', 1, 1000);
  ok(a.kind === 'hit' && a.big === '0.0397 sol' && a.verdict === 'is the most a bot could take from this buy.' && a.less === 'if your app fixes the coins, you would pay 10% more: 1.1\u00a0sol instead of 1\u00a0sol for 7.466m $calm.' && a.three[1][0] === 'you pay 1.1\u00a0sol' && a.safe.big === '0.25%' && a.safe.button === 'set it to 0.25%' && a.free.button === 'try 0.54 sol', 'calm\'s coin, 1 sol at 10%: 0.0397 sol, 10% more to pay; 0.25% and 0.54 sol are not worth attacking');
  ok(/^if your app spends a set 1\u00a0sol instead, a bot could take 0\.0339 sol, and you would get 10% fewer coins\.$/.test(a.other) && a.calm.pump === '0.0339 sol' && a.calm.take === '0.0139 sol' && a.calm.side === 'better', 'and which kind of buy that is for, with the other one\'s figure; calm\'s card has the kind calm takes on both sides');
  const five = say('calm', 5, 1000);
  ok(five.big === '0.465 sol' && five.less === 'if your app spends a set 5\u00a0sol, you would get 10% less: 31.09m instead of 34.54m $calm.' && /^if your app fixes the coins and lets the sol rise instead, a bot could take 0\.432 sol, and you would pay 10% more\.$/.test(five.other), 'at 5 sol the other kind pays a bot more, and the page leads with that one');
  ok(seen.every(({ s }) => s.kind !== 'hit' || (/^if your app (fixes the coins|spends a set [\d.,]+\u00a0sol), you would /.test(s.less) && /^if your app .* instead, a bot could take /.test(s.other) && s.less.includes('fixes') !== s.other.includes('fixes') && /if your app/.test(s.aloud))), 'what the visitor loses is never said without the kind of buy it is true of: a card shows that sentence alone');
  // an attack that earns something, but less than the allowance: the same holds, for either kind of buy
  for (const l of [10, 100, 300]) say('calm', 0.61, l);
  const crumbs = seen.filter(({ s }) => s.kind === 'crumbs'), kinds = new Set(crumbs.map(({ r }) => r.m.fixed));
  ok(crumbs.length > 3 && kinds.size === 2 && crumbs.every(({ r, s }) => new RegExp(`^you would get about [\\d.]+[kmbt]? \\$\\w+\\. if your app ${r.m.fixed ? 'fixes the coins, a bot that tried could make you pay [\\w.% ]+ more' : `spends a set [\\d.,]+\u00a0sol, a bot that tried could leave you [\\w.% ]+ less`}\\.$`).test(s.less)), `and where an attack would not be worth it, what it could still do is said of that kind of buy only (${crumbs.length} cases)`);
  ok(['p27', 'usff'].every((k) => { const s = say(k, 1, 1000); return s.kind === 'none' && s.big === '0 sol' && s.verdict === 'this buy is not worth attacking.' && s.safe.big === 'any limit' && s.calm.take === '0 sol'; }), 'P27 and USFF, the same buy: nothing to take on either');
  const w = say('calm', 0.5, 1000);
  ok(w.calm.side === 'worse' && w.calm.head === 'calm does worse on this one: a bot could take 0.00897 sol, against nothing on pumpswap, and you would get 3.43% fewer coins.' && /less than 1\.25% twice/.test(w.calm.why) && /3\.43% less after the attack that pays the bot most/.test(w.calm.you), 'where calm\'s rule is worse for the visitor the page says so, and why');
  ok(seen.every(({ r, s }) => s.calm.side !== 'worse' || (S.worth(r.c.take) && r.c.take > r.p.take && r.c.got < r.p.got)) && seen.every(({ r, s }) => !(S.worth(r.c.take) && Number(r.c.take) > 1.0102 * Number(r.p.take) && Number(r.c.got) < 0.9994 * Number(r.p.got)) || s.calm.side === 'worse'), 'every time, and only when the visitor is worse off');
  ok([[1, 25, 1.16], [0.65, 1000, 1.34], [0.7, 1000, 6.64]].every(([v, l, more]) => { const s = say('calm', v, l).calm; return s.side === 'mixed' && s.head.startsWith('a bot could take more here, ') && s.head.endsWith(` but after it you would still get ${more}% more coins.`); }), 'a bot takes more but the visitor still gets more: both are said, and it is not called worse');
  ok(seen.every(({ r, s }) => (s.kind === 'hit') === (r.p.take > S.COST || r.x.take > S.COST) && (s.kind === 'none') === (r.p.take === 0n && r.x.take === 0n) && /not worth/.test(s.verdict) === (s.kind !== 'hit')), 'the verdict follows the number');
  ok(new Set(seen.map(({ s }) => s.kind)).size === 3 && ['better', 'same', 'mixed', 'worse'].every((x) => seen.some(({ s }) => s.calm.side === x)) && [true, false].every((x) => seen.some(({ s }) => s.safe.none === x)), 'all of the page\'s answers come up here');
  const dust = say('calm', 1, 25), none = say('calm', 1, 0);
  ok(dust.big === 'under 0.001 sol' && dust.three[0][0] === 'no bot buys first' && /^no bread/.test(dust.caption) && /0\.000973 sol/.test(dust.why) && dust.calm.rows.some((q) => q[1] === '0.000973 sol') && say('calm', 0.1, 1000).calm.take === 'under 0.001 sol', 'a take under the allowance is called that in the big type and drawn as no attack; the table has the figure');
  ok(/any buy ahead of yours makes yours fail/.test(none.why) && /bite is the extra sol/.test(a.caption) && /bite is the coins/.test(five.caption), 'no slippage: only a buy ahead stops yours. the caption goes with the drawing');
  ok(!/smaller buy is not|makes the attack pay|worst attack/.test(JSON.stringify(seen.map(({ s }) => [s.safe.text, s.calm.you]))) && seen.every(({ r, s }) => s.free.raw === 0n || r.buy > s.free.raw || s.kind !== 'hit'), 'the advice claims no more than was worked out: no size it calls safe is a hit at any limit here');
  const text = seen.map(({ s }) => JSON.stringify(s, (k, v) => (typeof v === 'bigint' ? String(v) : v))).join('\n');
  ok(!/undefined|NaN|Infinity|null|cheapest|guarantee|\bnever\b|risk.free|always/i.test(text) && !/ {2}|\.\.|, ,|: \./.test(text), 'no broken words and no promises');
  ok(seen.every(({ s }) => [s.verdict, s.why, s.picture, s.safe.text, s.safe.fails, s.calm.head, s.calm.why, s.calm.you].every((t) => !/[A-Z]/.test(t))), 'lowercase, the house voice');
  const nasty = W.sayCheck(W.checkBuy(views.calm, sol(1), 1000), { body: { ...TAPES.calm, symbol: '\u202e<img src=x>' + 'W'.repeat(80), name: null, decimals: 99 }, view: views.calm.view, advice: { safe: 25, free: 1n }, drift: [] });
  ok([...nasty.label].length <= 17 && !/\u202e/.test(JSON.stringify(nasty, (k, v) => (typeof v === 'bigint' ? 0 : v))) && nasty.safe.fails === '', 'a hostile name is cleaned and cut, and a short tape makes no claim about failures');
  const p = W.sayPool(views.calm.view, (TAPES.calm.at + 125) * 1000);
  ok(p.size === 'priced like a pool of 47.91 sol' && p.fee === 'pumpswap charges 1.25%' && /^read 2m ago, last trade 2m ago$/.test(p.read) && /^read just now/.test(W.sayPool(views.calm.view, TAPES.calm.at * 1000).read), 'the pool, its fee and how old the reading is');
  const f = W.sayScan(S.looksLike(views.calm.view.trades), views.calm.view), z = W.sayScan([], views.p27.view);
  ok(f.head === '1 in the last 420 trades looks like a sandwich' && f.rows[0].gain === '0.00311 sol' && f.rows[0].buys === 'one buy of 1.45 sol in between' && z.head === 'none in the last 200 trades' && !z.rows.length, 'the scan, found and not');
  const curve = W.curveFor(views.calm.pump, views.calm.pool, sol(1), S.drifts(views.calm.view.trades, sol(1), 125));
  ok(curve[0][0] === 0 && curve[0][1] === 0 && curve.at(-1)[0] === W.STOPS.length - 1 && curve.every((q, i) => !i || (q[1] >= curve[i - 1][1] - 2e-9 && q[2] <= curve[i - 1][2])), 'the two lines of the chart: what a bot could take only rises with the limit, what fails only falls');
}

// ---- the page
{
  const h = read('web/sandwich.html'), main = h.slice(h.indexOf('<main'), h.indexOf('</main>')), src = read('web-src/sandwich-page.mjs'), box = read('web-src/coin-box.mjs'), art = read('web-src/sandwich-art.mjs');
  const all = [...h.matchAll(/\sid="([^"]+)"/g)].map((x) => x[1]), ids = new Set(all);
  ok(all.length === ids.size, 'every id on the page is there once');
  const used = [...src.matchAll(/\bq\('([\w-]+)'\)|\bput\('([\w-]+)'|\bchips\('([\w-]+)'/g)].map((x) => `sw-${x[1] || x[2] || x[3]}`).concat([...box.matchAll(/\bq\('([\w-]+)'\)/g)].map((x) => `rp-${x[1]}`), [...(src + box).matchAll(/\$\('([\w-]+)'\)/g)].map((x) => x[1]), ['sw-odds-ts', 'sw-odds-fs']);
  ok(used.length > 40 && used.every((i) => ids.has(i)), `the script finds every part it asks for ${used.filter((i) => !ids.has(i)).join(' ')}`);
  ok(!/ style=|<script(?! type="module" src="\/assets\/page\.js")|\son[a-z]+=/.test(h) && !/innerHTML|insertAdjacentHTML|outerHTML/.test(src + box + art + read('web-src/sandwich-words.mjs')), 'no inline style or script, and nothing is ever set as markup');
  ok(!/fetch\(|XMLHttp|wallet-|signTransaction/.test(src + art + read('web-src/sandwich.mjs') + read('web-src/sandwich-words.mjs')) && (box.match(/fetch\(`([^`]+)`/g) || []).join() === 'fetch(`/api/gt/replay?mint=${mint}`,fetch(`/api/gt/replay-card?mint=${mint}${of && `' && (box.match(/fetch\(/g) || []).length === 2, 'it asks the fee replay\'s answer, a shared link\'s picture and nothing else, and no wallet');
  const words = main.replace(/<[^>]+>/g, ' ').replace('5jC1…pump', '');
  ok(!/[A-Z]/.test(words) && !/\bfirst (ever|in|to)\b|only (site|tool)/i.test(words), 'lowercase, the house voice, no big claims');
  ok(/looks like/.test(main) && /carry no wallet names/.test(main) && /not a forecast/.test(main) && /0\.001 sol or less/.test(main) && /quiet until this block/.test(main) && /virtual reserve/.test(main) && /two kinds of buy/.test(main) && /split its trades into pieces/.test(main) && !/sol in the pool/.test(main) && S.COST === 1_000_000n, 'the scan\'s limits, the allowance and the quiet start are all stated');
  ok(['rp-input', 'sw-buy', 'sw-limit'].every((i) => h.includes(`<label for="${i}">`)) && /id="sw-range"[^>]+aria-label="slippage limit"/.test(h) && /id="sw-live" role="status"/.test(h) && /id="sw-stack" role="img" aria-label=/.test(h) && /aria-hidden="true"><li><i>1/.test(h) && /<caption/.test(main), 'every input is labelled, the answer is announced and the drawing described');
  ok(new RegExp(`id="sw-range" min="0" max="${W.STOPS.length - 1}" step="1" value="${W.stopOf(1000)}"`).test(h) && /id="sw-buy"[^>]+value="1"/.test(h) && /id="sw-limit"[^>]+value="10"/.test(h) && /id="sw-link" disabled/.test(h), 'it opens on 1 sol at 10%, and shares nothing before a coin is read');
  const meta = (p) => new RegExp(`(?:property|name)="${p}" content="([^"]+)"`).exec(h)?.[1], desc = meta('description');
  const png = existsSync(file('web/assets/sandwich-og.png')) ? readFileSync(file('web/assets/sandwich-og.png')) : Buffer.alloc(24);
  ok(desc && meta('og:description') === desc && meta('twitter:description') === desc && meta('og:url') === 'https://calmpool.fun/sandwich' && meta('og:image') === 'https://calmpool.fun/assets/sandwich-og.png' && png.readUInt32BE(16) === 1200 && png.readUInt32BE(20) === 675 && meta('og:image:width') === '1200' && meta('og:image:height') === '675', 'title, description and social image, at the size they say');
  const url = new URL(sandwichUrl('https://calmpool.fun', TAPES.p27.mint));
  ok(url.pathname === `/sandwich/${TAPES.p27.mint}` && coinIn(url) === TAPES.p27.mint && coinIn(new URL(`https://calmpool.fun/sandwich?coin=${TAPES.p27.mint}&buy=2`)) === TAPES.p27.mint && /id="rp-sand" href="\/sandwich"/.test(read('web/replay.html')) && /q\('sand'\)\.href = sandwichUrl/.test(read('web-src/coin-page.mjs')) && /id="sw-replay" href="\/replay"/.test(h) && /shareUrl\('', o\.mint\)/.test(src), 'the two pages lead to each other with the coin');
  ok(['on-curve', 'quiet', 'gapped'].every((k) => new RegExp(`['\\n ]${k}'?: '[^']+'`).test(src)) && !/replay/.test(src.slice(src.indexOf('words: {'), src.indexOf('waits('))) && /words\[answer\.state\] \|\|/.test(box), 'a coin that cannot be read is refused in this page\'s words, not the replay\'s');
  ok(/addEventListener\('popstate'/.test(src) && /replaceState/.test(src) && /setProperty\('--n'/.test(src) && /100cqi \/ \(var\(--n/.test(read('web/assets/sandwich.css')), 'the address follows the buy, and the headline is sized to its length');
  ok(/prefers-reduced-motion/.test(read('web-src/ui.mjs')) && /reduced\(\)/.test(art), 'less motion is respected');
}
console.log(`sandwich check: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
