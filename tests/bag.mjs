// bag check (/bag), offline: PumpSwap's steps against every real sell on three saved tapes, the sums that must add up
// (exactly, and as shown), the SOL a pool really holds and the sale it refuses, bags of every size, the largest bag that keeps 95%, calm's side against the program's own
// maths, every sentence, what is typed, and the markup.
import { readFileSync, existsSync } from 'node:fs';
import * as B from '../web-src/bag.mjs';
import * as W from '../web-src/bag-words.mjs';
import * as K from '../web-src/sack.mjs';
import { bagUrl, coinIn } from '../web-src/coin-words.mjs';
import { linkPicture } from '../tools/bag-og.mjs';
import { readPool, ratesOf } from '../web-src/sandwich.mjs';
import { ammSell } from '../client/pumpswapmath.mjs';
import { decode, fromHex, swap, feeOf, decay } from '../client/math.mjs';
import { SHIPPED, replay } from '../web-src/shadow.mjs';
import { readCoin, clocks, settle, CALM_ANCHOR } from '../web-src/coin-replay.mjs';
import FEES from '../web-src/pump-fees.json' with { type: 'json' };
import { readTrades } from '../web-src/coin-reader.mjs';
import { COINS as CHAIN, real, upstreamOf, seeded } from './coin-chain.mjs';

let pass = 0, fail = 0;
const ok = (c, m, seen) => { console.log(`${c ? 'ok  ' : 'FAIL'}  ${m}${c || seen === undefined ? '' : ` ${JSON.stringify(seen, (k, v) => (typeof v === 'bigint' ? String(v) : v))}`}`); if (c) pass++; else fail++; };
const file = (p) => new URL(`../${p}`, import.meta.url), read = (p) => readFileSync(file(p), 'utf8');
const TAPES = JSON.parse(read('tests/fixtures/sandwich-tapes.json')), SELLS = JSON.parse(read('tests/fixtures/bag-sells.json')), KEYS = ['calm', 'p27', 'usff'];
const V4 = decode(fromHex(SHIPPED[4])), SOL = 1_000_000_000n, rnd = seeded(7);
const coins = Object.fromEntries(KEYS.map((k) => { const view = readPool(TAPES[k]); return [k, W.readBagCoin(TAPES[k], view)]; }));
// $calm again, with what an answer read today has as well: how much of the pool is virtual and how many coins exist, as the chain held them that day
const READ = JSON.parse(read('tests/fixtures/calm-amm.json')).read, KNOWN = { ...TAPES.calm, virtualQuote: READ.virtualQuote, supply: READ.supply }, known = W.readBagCoin(KNOWN, readPool(KNOWN));
const ALL = { ...coins, known };
const say = (c, n) => W.sayAll(W.saleOf(c, n), c);

// ---- every real sell
/** The program's state for client/pumpswapmath.mjs, with these reserves and rates. */
const amm = (base, quote, [lp, pr, cr], virtual = 0n) => ({ pool: { cashback: false, mayhem: false, virtualQuote: virtual, creatorFeeBps: 0n, protocolFees: 0n, creatorFees: 0n, coinCreator: new Uint8Array(32).fill(1) }, feeConfig: null, global: { lpFeeBps: BigInt(lp), protocolFeeBps: BigInt(pr), coinCreatorFeeBps: BigInt(cr) }, baseReserve: BigInt(base), quoteVault: BigInt(quote) - virtual, mintSupply: 0n, canonical: true });
{
  let all = 0;
  for (const k of KEYS) {
    const { rows, rates, read: n } = SELLS[k], r = { lp: rates[0], protocol: rates[1], creator: rates[2] };
    const same = rows.filter(([base, quote, coin, got]) => B.sellBag({ base: BigInt(base), quote: BigInt(quote) }, r, BigInt(coin)).paid === BigInt(got)).length;
    const client = rows.filter(([base, quote, coin, got]) => ammSell(amm(base, quote, rates), BigInt(coin)) === BigInt(got)).length;
    all += rows.length;
    ok(same === rows.length && client === rows.length, `${k}: ${same} of ${rows.length} real sells among ${n} trades got what the page's steps say, to the lamport, and what client/pumpswapmath.mjs says`);
  }
  ok(all === 479 && SELLS.p27.rows.length === 0, `${all} sells in all; there is none on P27's tape`);
  // other coins, read from saved transactions
  let more = 0, right = 0;
  for (const name of Object.keys(CHAIN)) {
    const c = real(name), t = await readTrades({ page: async (o) => upstreamOf(c.txs, [], true)(o), mint: c.mint, pool: c.pool, rule: V4 });
    const view = t.state === 'ok' && readPool({ ...t, mint: c.mint, rule: { v: 4, hex: SHIPPED[4] } });
    if (view) { const s = B.checkSells(view, (bps) => ratesOf(view.trades, bps)); more += s.sells; right += s.exact; }
  }
  ok(more > 0 && right === more, `and ${right} of ${more} on the other saved coins`);
}

// ---- the four amounts
const pools = [...KEYS.map((k) => [coins[k].view.pool, coins[k].view.rates]), [{ base: 1n, quote: 1n }, { lp: 20, protocol: 5, creator: 5 }], [{ base: 1000n, quote: 90n * SOL }, { lp: 2, protocol: 93, creator: 30 }], [{ base: 1_000_000_000_000_000_000n, quote: 85n * SOL }, { lp: 20, protocol: 5, creator: 0 }], [{ base: 206_900_000_000_000n, quote: 85n * SOL }, { lp: 100, protocol: 300, creator: 200 }]];
const sizes = [0n, 1n, 2n, 7n, 999n, 10n ** 6n, 123_456_789n, 10n ** 12n, 10n ** 15n, 10n ** 18n, B.U64];
for (let i = 0; i < 400; i++) sizes.push(BigInt(Math.floor(10 ** (rnd() * 19))) % B.U64);
{
  let n = 0, bad = [];
  for (const [pool, rates] of pools) for (const c of sizes) {
    const r = B.sellBag(pool, rates, c); n++;
    if (r.screen !== r.paid + r.price + r.fee || r.price < 0n || r.fee < 0n || r.paid < 0n || r.screen !== (c * pool.quote) / pool.base || r.paid !== ammSell(amm(pool.base, pool.quote, [rates.lp, rates.protocol, rates.creator]), c) || r.push < 0 || r.push > 1) bad.push([c, r]);
  }
  ok(!bad.length, `${n} sales, from no coins to the most an account holds: what the screen says is what is paid, plus the falling price, plus the fee, and nobody is paid less than nothing`, bad[0]);
  // the falling price is the area between the price now and the price as each coin goes: what the second picture draws
  const { pool } = coins.calm.view, c = 200_000_000_000_000n, steps = 20_000;
  let area = 0; for (let i = 0; i < steps; i++) { const u = (Number(c) * (i + 0.5)) / steps / Number(pool.base); area += 1 / (1 + u) ** 2 / steps; }
  const r = B.sellBag(pool, coins.calm.view.rates, c);
  ok(Math.abs(area - Number(r.gross) / Number(r.screen)) < 1e-6, 'the area under the falling price is the share the pool pays before its fee');
  // in pieces, with nobody buying in between
  const whole = B.sellBag(pool, coins.calm.view.rates, c).paid;
  let p = { ...pool }, got = 0n;
  for (let i = 0; i < 20; i++) { const x = c / 20n, q = B.sellBag(p, coins.calm.view.rates, x); got += q.paid; p = { base: p.base + x, quote: p.quote - q.gross + (q.gross * 2n + 9999n) / 10_000n }; }
  ok(Math.abs(Number(got) / Number(whole) - 1) < 0.001, `twenty pieces with no buyer in between bring the same as one sale, to a tenth of a percent (${(100 * (Number(got) / Number(whole) - 1)).toFixed(3)}%)`);
  // and with the fee going up as the coin gets smaller, as pumpswap's tiers do, a little less
  const tier = (p) => FEES.pumpswap.tiers.findLast((t) => (p.quote * 10n ** 15n) / p.base >= BigInt(t.mcapLamports)), off = [0.5, 1, 2].map((share) => {
    const big = { base: 200_000_000_000_000n, quote: 20_000n * SOL }, bag = BigInt(share * 2e14); let p = { ...big }, got = 0n;
    for (let i = 0; i < 20; i++) { const t = tier(p), q = B.sellBag(p, t, bag / 20n); got += q.paid; p = { base: p.base + bag / 20n, quote: p.quote - q.gross + (q.gross * BigInt(t.lp) + 9999n) / 10_000n }; }
    return 1 - Number(got) / Number(B.sellBag(big, tier(big), bag).paid);
  });
  ok(tier({ base: 200_000_000_000_000n, quote: 20_000n * SOL }).bps === 30 && off.every((x, i) => x > 0.0005 && x < 0.005 && (!i || x > off[i - 1])), `a 0.3% coin in twenty pieces brings ${off.map((x) => `${(100 * x).toFixed(3)}%`).join(', ')} less, as its fee climbs: "or a little less" on the page`, off);
}

// ---- the SOL that is really there: a sale the program refuses is never given a payout of its own
{
  const { pool, rates } = known.view, virtual = BigInt(READ.virtualQuote), chain = amm(pool.base, pool.quote, [rates.lp, rates.protocol, rates.creator], virtual), most = B.mostTaken(pool, rates);
  ok(pool.real === pool.quote - virtual && ammSell(chain, most) > 0n && ammSell(chain, most + 1n) === 0n && most === 637_980_279_004_750n, `$calm: one sale of ${W.typedCoins(most, 6)} is paid and one unit more is refused, as client/pumpswapmath.mjs has it`, [String(most), String(pool.real)]);
  let bad = [], n = 0, was = 0n;
  for (const c of [...sizes].sort((a, b) => (a < b ? -1 : 1))) {
    const x = B.sellBag(pool, rates, c), paid = ammSell(chain, c); n++;
    if (x.screen !== x.paid + x.price + x.fee || [x.paid, x.price, x.fee].some((v) => v < 0n) || (c <= most ? x.limit !== '' || x.paid !== paid || x.takes !== c : x.limit !== 'refused' || paid !== 0n || x.paid !== ammSell(chain, most) || x.takes !== most) || x.paid < was) bad.push([c, x]);
    was = x.paid;
  }
  ok(!bad.length, `${n} bags: what the program would pay, or, where it would refuse, the most it pays in one sale; and the three parts still add up`, bad[0]);
  for (const sol of [85, 90, 100, 1000]) { const s = say(known, B.coinsWorth(pool, BigInt(sol) * SOL)); if (s.limit !== 'refused' || !/is about the most it could pay\. it would refuse the whole bag/.test(s.verdict) || !/one sale of more than 638m is refused: the pool holds 30\.33\u00a0sol\./.test(s.care) || s.calm.rows.length || s.you !== 'at most' || Number(s.paid.split(' ')[0]) > 30) ok(false, `$calm at ${sol} sol`, s); }
  const b = say(known, B.coinsWorth(pool, 100n * SOL)), c = say(known, B.U64);
  ok(b.paid === '29.95 sol' && /no payout to compare/.test(b.calm.head) && /^only 920\.9m \$calm exist\. one sale of more/.test(c.care) && !/if so many/.test(c.care) && known.real === '30.33\u00a0sol of it real' && /17\.58\u00a0sol of this pool.s 47\.91\u00a0sol is a virtual reserve/.test(b.depth), 'a 100 sol bag of it is given 29.95 sol at most, and not 31.99', [b.paid, c.care, b.depth]);
  // an answer that does not carry it: over a quarter of the priced reserve is never called payable
  const un = [[15n, false], [16n, true], [20n, true], [100n, true]].map(([v, unsure]) => { const s = say(coins.calm, B.coinsWorth(pool, v * SOL)); return (s.limit === 'unsure') === unsure && /may be virtual/.test(s.care) === unsure && /if it really holds that much/.test(s.verdict) === unsure && /^if pumpswap pays that in full/.test(s.calm.head) === unsure; });
  ok(un.every(Boolean), 'with the real sol not known, a bag past a quarter of the reserve is "the most", and the warning stands under it long before the bag passes the pool\'s own coins', un);
  ok(B.realOf({ virtualQuote: '-5' }, { quote: 10n }) === 15n && B.realOf({ virtualQuote: '99' }, { quote: 10n }) === 0n && [undefined, null, 5, '', '1e9', 'x', '1'.repeat(40)].every((v) => B.realOf({ virtualQuote: v }, { quote: 10n }) === null) && B.supplyOf({ supply: '0' }) === null && B.supplyOf({ supply: '7' }) === 7n, 'anything but a whole number there is no answer');
  const none = W.readBagCoin({ ...KNOWN, virtualQuote: String(pool.quote) }, readPool(KNOWN)), z = say(none, 10n ** 12n);
  ok(z.kind === 'dust' && z.paid === '0 sol' && /no sol of its own left/.test(z.verdict) && none.kept === 0n && !/fee alone/.test(z.kept.text) && !/undefined|NaN/.test(JSON.stringify(z, (k, v) => (typeof v === 'bigint' ? String(v) : v))), 'a pool with nothing real in it pays nothing, and says why', z.verdict);
  // the sizes offered, on the page and on the card, are ones it surely pays for
  ok(Object.values(ALL).every((x) => W.sizesOf(x.view.pool, x.view.rates).every((v) => !B.sellBag(x.view.pool, x.view.rates, B.coinsWorth(x.view.pool, BigInt(Math.round(v * 1e9)))).limit)) && W.sizesOf(pool, rates).join() === '0.1,1,10,50' && W.sizesOf(coins.calm.view.pool, rates).join() === '0.1,1,5,10' && W.sizesOf(coins.p27.view.pool, coins.p27.view.rates).join() === '1,10,100,1000', 'no size is offered that the pool might refuse', Object.values(ALL).map((x) => W.sizesOf(x.view.pool, x.view.rates)));
}

// ---- calm's side
{
  let bad = 0, n = 0, order = 0;
  for (const k of KEYS) for (const c of sizes) {
    const { pool } = coins[k].view, r = B.sellBagCalm(pool, V4, c), t = swap(V4, { ra: pool.base, rb: pool.quote, supply: 0n, sig: { vol: 0, drift: 0, anchor: 0n } }, 'a2b', c, 0n, 0n), p = B.sellBag(pool, coins[k].view.rates, c), cap = B.sellBagAtCap(pool, V4, c);
    n++;
    if (Boolean(r) !== Boolean(t) || (r && (r.paid !== t.out || r.screen !== r.paid + r.price + r.fee || r.price !== p.price || r.rate !== feeOf(V4, 0, 0, 'a2b')))) bad++;
    if (cap && (cap.rate !== V4.feeMax || cap.paid > r.paid)) order++;
  }
  ok(!bad && !order, `${n} sales under calm's rule are the program's own maths, the falling price takes the same as on pumpswap, and its cap is the least it pays`);
  const m = coins.calm.memory;
  for (const at of [m.low, m.high]) { const s = decay(V4.halfLife, at.sig, at.slot); if (B.sellBagCalm(coins.calm.view.pool, V4, SOL, at).rate !== feeOf(V4, s.vol, s.drift, 'a2b') || at.rate !== feeOf(V4, s.vol, s.drift, 'a2b') || !s.vol) ok(false, 'the memory sets the fee', at); }
  // the same, by the trades themselves put through the rule on every setting of its clock
  const ends = (body) => { const coin = readCoin(body), last = coin.trades.at(-1), next = { ...last, sell: true, add: 0 }; const rates = clocks(V4.halfLife, body.rule.anchor ?? CALM_ANCHOR).map((c) => { const { mem } = settle(coin, V4, c, coin.trades.length), sig = replay(coin.trades, V4, { sig: { ...mem, anchor: mem.anchor - BigInt(c) } }).at(-1).after, d = decay(V4.halfLife, sig, BigInt(next.slot)); return feeOf(V4, d.vol, d.drift, 'a2b'); }); return [Math.min(...rates), Math.max(...rates)]; };
  ok(KEYS.every((k) => ends(TAPES[k]).join() === [coins[k].memory.low.rate, coins[k].memory.high.rate].join()) && m.low.rate === 8089 && m.high.rate === 9883, 'the fee right after its latest trades is the lowest and the highest that any setting of the rule\'s clock gives', [m.low.rate, m.high.rate]);
  // cut elsewhere, the clock can decide whether calm pays more or less: then both are said
  const rows = TAPES.calm.tape.rows, cut = (n) => { const body = { ...KNOWN, tape: { ...TAPES.calm.tape, rows: rows.slice(0, n) } }, c = W.readBagCoin(body, readPool(body)); return c.memory && { c, s: say(c, SOL) }; };
  const cuts = []; for (let n = 40; n <= rows.length; n += 10) { const x = cut(n); if (x) cuts.push(x); }
  const both = cuts.filter(({ s }) => /, between [\d.]+% less and [\d.]+% more right after the trades just read,/.test(s.calm.head));
  ok(cuts.length > 30 && both.length > 3 && cuts.every(({ c, s }) => c.memory.low.rate === c.memory.high.rate || (s.calm.rows.find((r) => r.id === 'now')?.from ?? 1) <= 1), `${cuts.length} cuts of its tape: at ${both.length} of them the clock decides which pool pays more, and the page says both`, both[0]?.s.calm.head);
  ok(B.memoryOf({ ...TAPES.calm, tape: { ...TAPES.calm.tape, rows: TAPES.calm.tape.rows.slice(-1) }, warm: { ...TAPES.calm.warm, rows: [], open: TAPES.calm.tape.rows.at(-1)[1] } }, V4) === null, 'with too little of the tape to be sure of it, it is not given');
}

// ---- the largest bag that keeps 95%
for (const k of KEYS) {
  const { view: { pool, rates } } = coins[k], c = B.largestKept(pool, rates), keeps = (x) => { const r = B.sellBag(pool, rates, x); return Number(r.paid) / Number(r.screen); }, unit = 10n ** BigInt(String(c).length - 3);
  ok(c > 0n && keeps(c) >= 0.95 && keeps(c + unit) < 0.95 && say(coins[k], c).kept.text.endsWith(` ${Number(((Number(c + unit)) / 10 ** (c > 10n ** 12n ? 12 : 9)).toPrecision(4))}${c > 10n ** 12n ? 'm' : 'k'} would lose more than 5%.`), `${k}: ${W.typedCoins(c, 6)} coins still bring 95% of what the screen says, and one step more, which the page names, does not`, say(coins[k], c).kept.text);
}
ok(B.largestKept(coins.calm.view.pool, { lp: 100, protocol: 300, creator: 200 }) === 0n && B.largestKept({ base: 3n, quote: 5n }, { lp: 2, protocol: 93, creator: 30 }) === 0n, 'none when the fee alone takes more than 5%, or the pool is dust');

// ---- as shown: the amounts add up as written
const val = (t) => (t.startsWith('under') ? 0n : BigInt(t.replace(/ sol$/, '').replaceAll(',', '').replace(/^(\d+)(?:\.(\d+))?$/, (_, i, f = '') => i + f.padEnd(9, '0'))));
{
  let n = 0; const bad = [];
  for (const [pool, rates] of pools) for (const c of sizes) {
    const r = B.sellBag(pool, rates, c), s = W.split(r); n++;
    if (val(s.screen) !== val(s.paid) + val(s.price) + val(s.fee) || val(s.gone) !== val(s.price) + val(s.fee) || [s.screen, s.paid, s.price, s.fee].some((t) => !/^(under )?\d{1,3}(,?\d{3})*(\.\d{1,9})?$/.test(t))) bad.push([c, s]);
    const step = 10n ** BigInt(9 - s.d); for (const k of ['paid', 'price', 'fee']) { const off = r[k] - val(s[k]); if (off > step || -off > step) bad.push([k, c, s]); }
  }
  ok(!bad.length, `${n} sales as written: the screen's figure is what is paid, plus the falling price, plus the fee, digit for digit, and each is within one of its last digit`, bad[0]);
  ok(W.shares([1n, 1n, 1n], 2n).out.join() === '1,1,0' && W.shares([0n, 0n, 0n], 10n).out.join() === '0,0,0', 'what rounding leaves over goes to the largest remainder');
  ok(W.fullText(9_999_999n, 10_000_000n) === '99.9%' && W.fullText(1n, 10n ** 9n) === 'under 0.1%' && W.fullText(0n, 5n) === '0%' && W.fullText(0n, 0n) === '0%' && W.fullText(9673n, 10_000n) === '96.7%', 'a bag that lost anything is never called full, and one that brings something never empty');
}

// ---- one payout has one spelling: the headline, the table and the words beside the bag; and calm's rows keep their order against it
{
  let n = 0; const bad = [];
  for (const [k, c] of Object.entries(ALL)) { const e = W.endsOf(c.view.pool); for (let i = 0; i <= W.STOPS; i++) {
    const at = W.coinsAt(e, i), sale = W.saleOf(c, at), s = W.sayAll(sale, c); n++;
    if (s.rows[2][1] !== s.paid) bad.push([k, i]);
    if (!s.calm.rows.length) continue;
    if (s.calm.rows[0].paid !== s.paid) bad.push([k, i, s.paid, s.calm.rows[0].paid]);
    for (const [id, r] of [['quiet', sale.quiet], ['cap', sale.cap]]) { const a = val(s.calm.rows.find((x) => x.id === id).paid), b = val(s.paid); if (r.paid > sale.pump.paid ? a < b : a > b) bad.push([k, i, id]); }
  } }
  ok(!bad.length, `${n} stops of the slider: the table's figure for pumpswap is the headline's, digit for digit`, bad[0]);
}

// ---- what the page opens on, and what it says there
{
  const at = (k, sol) => say(coins[k], B.coinsWorth(coins[k].view.pool, BigInt(sol) * SOL));
  const a = at('calm', 1);
  ok(KEYS.every((k) => at(k, 1).screen === '1 sol' && at(k, 10).screen === '10 sol' && at(k, 100).screen === '100 sol'), 'a bag for 1, 10 or 100 sol is one the screen shows as just that');
  ok(a.paid === '0.9673 sol' && a.full === '96.7%' && a.push === '4.05%' && a.bag === '7.716m $calm', 'calm\'s coin, 1 sol on the screen: 0.9673 sol paid, the price down 4.05%', [a.paid, a.full, a.push, a.bag]);
  ok(at('p27', 1).paid === '0.9969 sol' && at('p27', 1).price === '0.0001 sol' && at('usff', 1).paid === '0.997 sol' && at('usff', 1).price === 'under 0.0001 sol', 'P27 and USFF, the same: 0.9969 and 0.997 sol', [at('p27', 1).paid, at('usff', 1).paid]);
  for (const k of KEYS) { const v = readPool(TAPES[k]), x = W.askOf(v, TAPES[k]); ok(['screen', 'paid', 'price', 'fee', 'full'].every((f) => x.s[f] === at(k, 1)[f]) && x.more.map((m) => m.screen).join() === (k === 'calm' ? '5 sol,10 sol' : '100 sol,1,000 sol') && x.more.every((m) => m.limit === ''), `${k}: the card's figures are the page's`); }
  { const x = W.askOf(readPool(KNOWN), KNOWN); ok(x.s.paid === a.paid && x.more.map((m) => `${m.screen} ${m.paid}`).join() === '10 sol 8.17 sol,50 sol 24.161 sol', '$calm, with its real sol known: the card goes to 50 sol, which the pool holds', x.more.map((m) => m.paid)); }
  ok(/1\.2% more when quiet, 0\.29% to 0\.46% more right after the trades just read, and 8\.67% less with its fee at the 10% cap/.test(a.calm.head) && a.calm.side === 'both', 'calm\'s side is said in both directions', a.calm.head);
}

// ---- every sentence
{
  const all = [], plain = (o) => JSON.stringify(o, (k, v) => (typeof v === 'bigint' ? String(v) : v));
  for (const k of Object.keys(ALL)) for (const c of [...sizes, ...[0.01, 0.1, 1, 3, 30, 1000, 50_000].map((s) => B.coinsWorth(ALL[k].view.pool, BigInt(Math.round(s * 1e9))))]) if (c > 0n) all.push({ k, c, s: say(ALL[k], c) });
  const text = all.map(({ s }) => plain({ ...s, shares: 0, label: 0, name: 0, calm: { ...s.calm, rows: s.calm.rows.map((r) => ({ ...r, bar: 0 })) } })).join('\n');
  ok(!/undefined|NaN|null|Infinity|\[object|e[-+]\d/.test(text), `${all.length} bags: no hole in any sentence`, /.{60}(undefined|NaN|null|Infinity|\[object|e[-+]\d).{20}/.exec(text)?.[0]);
  ok(all.every(({ s }) => [s.verdict, s.fall, s.pieces, s.kept.text, s.calm.head, s.calm.why, s.care, s.proof].every((t) => !/[A-Z]/.test(t.replace(/\$\w+/g, '')) && !/\b(will rise|will fall|profit|guarantee|safe|best|first|should (buy|sell))\b/i.test(t))), 'lowercase, no promise and no advice');
  ok(all.every(({ s, c, k }) => k === 'known' ? /^only 920\.9m \$calm exist/.test(s.care) === (c > known.view.pool.supply) && !/if so many/.test(s.care) : /^that is more than the .* coins in the pool, if so many exist\./.test(s.care) === (c > coins[k].view.pool.base)), 'a bag bigger than all the coins there are is said to be one; when their number is not known, one bigger than the pool\'s own, and that it is not known');
  ok(all.every(({ s, k }) => s.calm.rows.length === 0 || (s.calm.rows.length === (ALL[k].memory && s.calm.rows.some((r) => r.id === 'now') ? 4 : 3) && s.calm.rows.at(-1).id === 'cap' && /cap\.$/.test(s.calm.head))), 'wherever calm is compared, its highest fee is one of the rows and in the sentence');
  ok(all.every(({ s, c, k }) => !/last coins of a bag this big/.test(s.calm.why) || c >= ALL[k].view.pool.base) && all.some(({ s }) => /last coins of a bag this big/.test(s.calm.why)) && /too small a bag to compare/.test(say(coins.calm, 80_000n).calm.head), 'calm paying more at its cap is put down to the bag\'s size only when the bag is big, and a bag of a few lamports is not compared', say(coins.calm, 80_000n).calm.head);
  ok(all.some(({ s }) => /ould refuse a bag this big/.test(s.calm.head)) && all.some(({ s }) => /it would bring nothing/.test(s.calm.head)) && all.some(({ s }) => s.kind === 'dust'), 'a bag the program would refuse, too big or too small, is not given a number');
  ok(all.every(({ s }) => s.big !== '' && s.paid.length < 26 && s.kept.big.length < 40 && s.care.length < 125), 'no figure is longer than the page has room for', all.map(({ s }) => s.paid).sort((x, y) => y.length - x.length)[0]);
  ok(say(coins.calm, SOL).proof.includes('all 1') && /no sell among its last 200 trades/.test(say(coins.p27, SOL).proof), 'how many real sells the maths was tried on is said, and that there was none', [say(coins.calm, SOL).proof, say(coins.p27, SOL).proof]);
}

// ---- 0 to 9 decimals
for (let d = 0; d <= 9; d++) {
  const c = W.readBagCoin({ ...TAPES.calm, decimals: d }, readPool(TAPES.calm)), n = W.readBag('2.5m', d).raw, s = say(c, n), t = W.typedCoins(n, d);
  if (n !== 2_500_000n * 10n ** BigInt(d) || t !== '2,500,000' || W.readBag(t, d).raw !== n || s.bag !== '2.5m $calm') { ok(false, `${d} decimals`, [n, t, s.bag]); break; }
  if (d === 9) ok(true, 'a coin of 0 to 9 decimals: 2.5m is two and a half million of it');
}

// ---- typed
{
  const raw = (t, d = 6) => W.readBag(t, d).raw, why = (t, d = 6) => W.readBag(t, d).why;
  ok(raw('1000000') === 10n ** 12n && raw('1,000,000.5') === 1_000_000_500_000n && raw('1.5k') === 1_500_000_000n && raw(' 2 B ') === 2n * 10n ** 15n && raw('0,5') === 500_000n && raw('0.000001') === 1n, 'plain, grouped, and k, m, b');
  ok([['', 'type how many'], ['abc', 'numbers only'], ['1e9', 'numbers only'], ['-5', 'numbers only'], ['0.0000001', 'smallest piece'], ['99999999999999999999', 'account can hold'], ['1.2.3m', 'write it'], ['0', 'type how many'], ['<b>', 'numbers only']].every(([t, w]) => why(t)?.includes(w)), 'and what cannot be a bag is answered', ['', 'abc', '1e9', '-5', '0.0000001', '99999999999999999999', '1.2.3m', '0'].map((t) => why(t)));
  let bad = 0; for (const c of sizes) if (c > 0n) for (const d of [0, 6, 9]) if (raw(W.typedCoins(c, d), d) !== c || raw(W.plainCoins(c, d), d) !== c) bad++;
  ok(!bad, 'what the box shows can be read back, to the unit', bad);
  for (const k of KEYS) {
    const e = W.endsOf(coins[k].view.pool); let was = 0n, up = true, off = 0;
    for (let i = 0; i <= W.STOPS; i++) { const c = W.coinsAt(e, i); if (c < was) up = false; was = c; off = Math.max(off, Math.abs(W.stopOf(e, c) - i)); }
    ok(up && off <= 1 && W.coinsAt(e, 0) === e[0] && W.coinsAt(e, W.STOPS) === e[1] && e[1] === coins[k].view.pool.base * 10n && W.axisOf(coins[k].view.pool, e, e[1]) === 'compared with the coins in the pool' && W.ticksOf(coins[k].view.pool).every(([x]) => x > 0 && x <= 1.0001), `${k}: the slider goes up all the way, from 0.01 sol to ten times the pool's coins`, [up, off]);
  }
}

{
  const e = W.endsOf(known.view.pool); ok(e[1] === BigInt(READ.supply) && W.coinsAt(e, W.STOPS) === e[1] && W.ticksOf(known.view.pool).at(-1)[1] === '100%', 'with their number known, the slider ends at all the coins there are');
  const p = coins.calm.view.pool; ok(W.axisOf(p, W.endsOf(p), 30n * 10n ** 15n) === 'past the end: 81x the pool\u2019s coins' && W.axisOf(known.view.pool, e, B.U64) === 'past the end: 49,903x the pool\u2019s coins' && /over 1,000,000x/.test(W.axisOf({ base: 1n }, [1n, 10n], B.U64)), 'a typed bag past its end is said to be, and how big it is', [W.axisOf(known.view.pool, e, B.U64)]);
}

// ---- the drawing: every layer's area is its amount
{
  const N = 40_000, area = (from, to) => { let a = 0; for (let i = 0; i < N; i++) { const t = (i + 0.5) / N; if (t >= from && t < to) a += K.half(t); } return a / N; }, whole = area(0, 1);
  let worst = 0;
  for (const k of KEYS) for (const worth of [1n, 10n, 100n, 10_000n]) {
    const { pool, rates } = coins[k].view, sh = W.sayBag(B.sellBag(pool, rates, B.coinsWorth(pool, worth * SOL)), coins[k]).shares, [a, b] = K.levels([...sh]);
    worst = Math.max(worst, Math.abs(area(b, 1) / whole - sh[0]), Math.abs(area(0, a) / whole - sh[1]), Math.abs(area(a, b) / whole - sh[2]));
  }
  ok(worst < 0.0005, 'red, gold and blue in the bag have the areas of the falling price, the fee and what is paid', worst);
  let out = 0; for (const h of [140, 172, 340]) for (let i = 0; i <= 1000; i++) { const at = { y: 40, h }, tall = h * 0.26, sea = i / 1000, top = K.wordsAt(at, sea, tall), low = top + tall, line = 40 + sea * h; if (!((top >= line + 7.9 && low <= 40 + 0.95 * h + 0.01) || Math.abs(low - line + 8) < 0.01) || top < 40) out++; }
  ok(!out, 'the percent on the bag stands in the water, or just above it when there is too little of it: never across its line, never out of the bag', out);
  ok(W.taken('0.5 sol') === '\u22120.5 sol' && W.taken('under 0.0001 sol') === '<0.0001 sol' && W.taken('0 sol') === '0 sol', 'an amount that comes off has its minus');
  ok(Buffer.compare(linkPicture().png(), readFileSync(file('web/assets/bag-og.png'))) === 0, 'the general picture is the file tools/bag-og.mjs writes');
}

// ---- the made-up pool of a page that was asked nothing
{
  const c = W.exampleCoin(V4), s = say(c, B.coinsWorth(c.view.pool, 10n * SOL));
  ok(c.example && s.screen === '10 sol' && s.paid === '9 sol' && s.price === '0.909 sol' && s.fee === '0.091 sol' && s.calm.rows.length === 3, 'the example: 10 sol on the screen, 9 paid', [s.paid, s.price, s.fee]);
}

// ---- the page
{
  const h = read('web/bag.html'), main = h.slice(h.indexOf('<main'), h.indexOf('</main>')), src = read('web-src/bag-page.mjs'), box = read('web-src/coin-box.mjs'), art = read('web-src/bag-art.mjs') + read('web-src/sack.mjs'), words = read('web-src/bag-words.mjs');
  const all = [...h.matchAll(/\sid="([^"]+)"/g)].map((x) => x[1]), ids = new Set(all);
  ok(all.length === ids.size, 'every id on the page is there once');
  const used = [...src.matchAll(/\bq\('([\w-]+)'\)|\bput\('([\w-]+)'/g)].map((x) => `bg-${x[1] || x[2]}`).concat([...box.matchAll(/\bq\('([\w-]+)'\)/g)].map((x) => `rp-${x[1]}`), [...(src + box).matchAll(/\$\('([\w-]+)'\)/g)].map((x) => x[1]));
  ok(used.length > 40 && used.every((i) => ids.has(i)), 'the script finds every part it asks for', used.filter((i) => !ids.has(i)));
  ok(!/ style=|<script(?! type="module" src="\/assets\/page\.js")|\son[a-z]+=/.test(h) && !/innerHTML|insertAdjacentHTML|outerHTML/.test(src + box + art + words), 'no inline style or script, and nothing is ever set as markup');
  ok(!/fetch\(|XMLHttp|sendBeacon|wallet-|signTransaction|localStorage|sessionStorage/.test(src + art + words + read('web-src/bag.mjs')) && (box.match(/fetch\(/g) || []).length === 2, 'it asks nothing of its own: the shared box reads the one answer. no wallet, and the bag is not kept');
  const text = main.replace(/<[^>]+>/g, ' ');
  ok(!/[A-Z]/.test(text) && !/\b(only|best) (site|tool)|guarantee|risk.free|you should|profit/i.test(text + words), 'lowercase, the house voice, no big claims and no advice');
  ok(/virtual reserve/.test(main) && /how many coins exist<\/b> is in the newest trade too/.test(main) && /one that needs more is refused whole/.test(main) && /or a little less: its fee goes up as the coin gets smaller/.test(main) && /every setting of that clock is tried/.test(main) && /all of it at once/.test(main) && /buyers coming back/.test(main) && /under calm's rule they can bring less/.test(main) && /10% cap/.test(main) && /after the #, a part that browsers do not send/.test(main), 'its limits are stated: virtual reserves, supply, pieces, the cap, where the number goes');
  ok(['rp-input', 'bg-coins', 'bg-range'].every((i) => h.includes(`<label for="${i}">`)) && /id="bg-live" role="status"/.test(h) && /id="bg-sack" role="img" aria-label=/.test(h) && /<caption/.test(main), 'every input is labelled, the answer is announced and the drawing described');
  ok(new RegExp(`id="bg-range" min="0" max="${W.STOPS}"`).test(h) && /id="bg-link" disabled/.test(h) && /example pool/.test(main), 'it opens on a made-up pool that says so, and shares nothing before a coin is read');
  const meta = (p) => new RegExp(`(?:property|name)="${p}" content="([^"]+)"`).exec(h)?.[1], desc = meta('description'), png = readFileSync(file('web/assets/bag-og.png'));
  ok(desc && !/sandwich/.test(desc + meta('og:title') + meta('og:image:alt')) && meta('og:description') === desc && meta('twitter:description') === desc && meta('og:url') === 'https://calmpool.fun/bag' && meta('og:image') === 'https://calmpool.fun/assets/bag-og.png' && meta('og:image:width') === '1200' && meta('og:image:height') === '630' && png.readUInt32BE(16) === 1200 && png.readUInt32BE(20) === 630, 'title, description and social image, at the size they say', [desc, meta('og:title')]);
  const m = TAPES.p27.mint, u = new URL(bagUrl('https://calmpool.fun', m, '2500000.5'));
  ok(u.href === `https://calmpool.fun/bag/${m}#bag=2500000.5` && u.search === '' && bagUrl('', m) === `/bag/${m}` && coinIn(u) === m && coinIn(new URL(`https://calmpool.fun/bag?coin=${m}`)) === m, 'a link has the coin in its path and the bag after the #');
  ok(/id="rp-bag" href="\/bag"/.test(read('web/replay.html')) && /q\('bag'\)\.href = bagUrl/.test(read('web-src/coin-page.mjs')) && /id="sw-bag" href="\/bag"/.test(read('web/sandwich.html')) && /q\('bag'\)\.href = bagUrl/.test(read('web-src/sandwich-page.mjs')) && /id="ck-bag" href="\/bag"/.test(read('web/index.html')) && /\$\('ck-bag'\)\.href = bagUrl/.test(read('web-src/checkup.mjs')) && /id="bg-replay" href="\/replay"/.test(h) && /id="bg-sand" href="\/sandwich"/.test(h), 'the three pages and the home page lead to each other, and keep the coin');
  ok(['on-curve', 'quiet', 'gapped'].every((k) => new RegExp(`['\\n ]${k}'?: '[^']+'`).test(src)) && !/replay/.test(src.slice(src.indexOf('words: {'), src.indexOf('function name'))), 'a coin that cannot be read is refused in this page\'s words');
  ok(/prefers-reduced-motion/.test(read('web/assets/bag.css')) && /reduced\(\)/.test(art), 'less motion is respected');
}
console.log(`bag check: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
