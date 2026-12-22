// bag check (/bag), the words: everything the page and a shared link's card say about one bag, from web-src/bag.mjs's numbers.
// Pure: no page, no network, so tests/bag.mjs reads every sentence.
//
// The four amounts of a sale are shown to one number of decimals and rounded together (split), so what is on the screen
// adds up as shown: the screen's figure is what is paid, plus the falling price's part, plus the fee.
import { coinName, num } from './coin-words.mjs';
import { feeText } from './shadow-river.mjs';
import { coinText4, shareText } from './sandwich-words.mjs';
import { readAmount } from './amount.mjs';
import { ratesOf } from './sandwich.mjs';
import { sellBag, sellBagCalm, sellBagAtCap, coinsWorth, largestKept, mostTaken, checkSells, memoryOf, realOf, supplyOf, KEEPS, TINY, U64 } from './bag.mjs';

const SOL = 1_000_000_000n;
/** What the page opens on, and a shared link's card shows: a bag the screen values at 1 SOL. */
export const ASK = SOL;
export const decimalsOf = (body) => (Number.isInteger(body?.decimals) && body.decimals >= 0 && body.decimals <= 18 ? body.decimals : 6);

/* ── numbers ── */
/** How many decimals the amounts of a sale are shown to: five figures of its screen value, nine at most. */
export function places(lamports) {
  const n = String(lamports + lamports / 2000n).length; // 1 sol has ten digits, and a hair under it is written the same way
  return lamports <= 0n ? 0 : Math.max(0, Math.min(9, 14 - n));
}
/** Whole units of the last decimal shown, with their point: 9673n at 4 is "0.9673". Zeros at the end are left off. */
const shown = (units, d) => { const s = String(units).padStart(d + 1, '0'), i = s.slice(0, s.length - d).replace(/\B(?=(\d{3})+$)/g, ','), f = d ? s.slice(-d).replace(/0+$/, '') : ''; return f ? `${i}.${f}` : i; };
const step = (d) => 10n ** BigInt(9 - d);
/** Parts rounded so that they add up to their rounded total: each is cut, and what is missing goes to the largest remainders. */
export function shares(parts, unit) {
  const total = parts.reduce((a, b) => a + b, 0n), out = parts.map((p) => p / unit), all = (total + unit / 2n) / unit;
  let left = all - out.reduce((a, b) => a + b, 0n);
  for (const i of parts.map((_, k) => k).sort((a, b) => { const x = parts[a] % unit, y = parts[b] % unit; return x < y ? 1 : x > y ? -1 : a - b; })) { if (left <= 0n) break; out[i]++; left--; }
  return { all, out };
}
/** A sale's four amounts as shown: { d, screen, paid, price, fee, gone (the last two together) }. A part too small for the last decimal says so. */
export function split(r) {
  const d = places(r.screen), { all, out } = shares([r.paid, r.price, r.fee], step(d)), tiny = `under ${shown(1n, d)}`;
  const say = (raw, u) => (u === 0n && raw > 0n ? tiny : shown(u, d));
  return { d, screen: say(r.screen, all), paid: say(r.paid, out[0]), price: say(r.price, out[1]), fee: say(r.fee, out[2]), gone: say(r.price + r.fee, out[1] + out[2]) };
}
/** An amount by itself, to four figures, its unit on the same line. */
const solOf = (raw) => { const d = Math.max(0, places(raw) - 1); return `${shown((raw + step(d) / 2n) / step(d), d)}\u00a0sol`; };
/** How full the bag is, in percent: never "100%" of something that lost a part, never "0%" of something paid. */
export function fullText(paid, screen) {
  if (screen <= 0n || paid <= 0n) return '0%';
  const t = Number((paid * 10_000n) / screen) / 10; // in tenths of a percent
  return t < 1 ? 'under 0.1%' : `${paid < screen ? Math.min(99.9, Math.round(t) / 10) : 100}%`;
}

/* ── the bag, as typed ── */
/** Units as they would be typed: "7,715,580", "61.0852", "1234". Commas only where readAmount() takes them. */
export function typedCoins(units, dec) {
  const s = String(units).padStart(dec + 1, '0'), i = s.slice(0, s.length - dec), f = dec ? s.slice(-dec).replace(/0+$/, '') : '';
  return `${i.length > 6 ? i.replace(/\B(?=(\d{3})+$)/g, ',') : i}${f && `.${f}`}`;
}
/** The same with no commas, for a link. */
export const plainCoins = (units, dec) => typedCoins(units, dec).replaceAll(',', '');
const TIMES = { k: 3, m: 6, b: 9 };
/** A bag as typed: { raw } in units, or { why }. "2.5m" is two and a half million. */
export function readBag(text, dec) {
  const t = String(text ?? '').trim(), m = /^(.*\d[.,]?)\s*([kmb])$/i.exec(t), more = m ? TIMES[m[2].toLowerCase()] : 0;
  const { raw, why } = readAmount(m ? m[1] : t, dec + more);
  if (why) return { why: more ? 'write it as a number, like 2500000 or 2.5m.' : why.replace('like 0.5', 'like 2500000 or 2.5m') };
  if (raw === null) return { why: t && /[1-9]/.test(t) ? 'that is less than the smallest piece of this coin.' : 'type how many coins.' };
  return raw > U64 ? { why: 'that is more coins than an account can hold.' } : { raw };
}

/* ── the slider ── */
export const STOPS = 1000, MOST = 10n; // the last stop: ten times the coins in the pool
/** The slider's two ends for a pool, in units: a bag the screen shows at 0.01 SOL, and MOST times the pool's own coins, or all the coins that exist. */
export function endsOf(pool) { const all = pool.supply ?? U64, hi = pool.base * MOST > all ? all : pool.base * MOST, lo = coinsWorth(pool, SOL / 100n); return lo < hi ? [lo, hi] : [1n, hi > 1n ? hi : 2n]; }
export const stopOf = ([lo, hi], coins) => Math.max(0, Math.min(STOPS, Math.round((STOPS * Math.log(Number(coins) / Number(lo))) / Math.log(Number(hi) / Number(lo)))));
/** The bag at a stop, to three figures. */
export function coinsAt([lo, hi], stop) {
  if (stop <= 0) return lo;
  if (stop >= STOPS) return hi;
  const c = BigInt(Math.max(1, Math.round(Number(lo) * (Number(hi) / Number(lo)) ** (stop / STOPS)))), unit = 10n ** BigInt(Math.max(0, String(c).length - 3));
  const r = (c / unit) * unit;
  return r < lo ? lo : r;
}
/** Marks on it: [place from 0 to 1, words]. How much of the pool's own coins a bag that big is. */
export function ticksOf(pool) {
  const [lo, hi] = endsOf(pool), at = (c) => Math.log(Number(c) / Number(lo)) / Math.log(Number(hi) / Number(lo));
  return [[pool.base / 1000n, '0.1%'], [pool.base / 100n, '1%'], [pool.base / 10n, '10%'], [pool.base, '100%'], [pool.base * 10n, '1,000%']].map(([c, t]) => [at(c), t]).filter(([x]) => x > 0.03 && x <= 1.0001);
}
/** What the slider's scale is, in words: for a bag past its end, how big that one is. */
export function axisOf({ base }, [, hi], coins) {
  if (coins <= hi) return 'compared with the coins in the pool';
  const n = Number(coins) / Number(base);
  return `past the end: ${n >= 1e6 ? 'over 1,000,000' : num(n < 10 ? Math.round(n * 10) / 10 : Math.round(n))}x the pool\u2019s coins`;
}
/** Sizes to try, in SOL as the screen shows them: only ones that the pool can surely pay for, none far past what is in it, and
 *  no more coins than exist. Whole tens, and one step between them when a small pool leaves room for few. */
export function sizesOf(pool, rates) {
  const ok = (v) => { const raw = BigInt(Math.round(v * 1e9)), c = coinsWorth(pool, raw); return raw <= pool.quote * 3n && c <= (pool.supply ?? U64) && !sellBag(pool, rates, c).limit; };
  const fit = [0.1, 1, 10, 100, 1000].filter(ok);
  if (fit.length < 4) { const half = [500, 200, 50, 20, 5, 2, 0.5, 0.2].find(ok); if (half) fit.push(half); }
  return fit.sort((a, b) => a - b).slice(-4);
}

/* ── the answer ── */
/** Everything that goes with a coin and not with the bag. body: /api/gt/replay's; view: sandwich.mjs readPool() of it. */
export function readBagCoin(body, read) {
  const view = { ...read, pool: { ...read.pool, real: realOf(body, read.pool), supply: supplyOf(body) } }, { real, quote } = view.pool;
  return { body, view, real: real !== null && real < quote ? `${solOf(real)} of it real` : '', // the pool's depth, when part of it is virtual
    dec: decimalsOf(body), name: coinName(body), memory: memoryOf(body, view.rule), kept: largestKept(view.pool, view.rates), check: checkSells(view, (bps) => ratesOf(view.trades, bps)),
    moved: view.trades.some((x) => !x.hop && x.bps > 0 && x.bps !== view.bps) };
}
/** A bag's sale in every pool the page compares: { pump, quiet, now, cap }. now: [the least fee, the most], by the rule's clock; null when
 *  the trades leave it uncertain. */
export function saleOf({ view: { pool, rates, rule }, memory }, coins) {
  const at = (m) => sellBagCalm(pool, rule, coins, m), low = memory && at(memory.low), high = memory && at(memory.high);
  return { pump: sellBag(pool, rates, coins), quiet: at(), now: low && high ? [low, high] : null, cap: sellBagAtCap(pool, rule, coins) };
}

/**
 * PumpSwap's side, which is also what a card shows. r: sellBag().
 *   kind     ok; dust: the sale brings nothing
 *   limit    sellBag()'s: '' when the pool can pay for it. If not, the amounts are the most it could pay, and every sentence says so
 *   screen, paid, price, fee    the four amounts, in words with their unit; they add up as written
 *   full     "96.7%": how full the bag is; shares: [paid, price, fee] as shares of the screen's figure, for the drawing
 *   push     how far the price falls
 */
export function sayBag(r, coin) {
  const { view, dec, name } = coin, s = split(r), fee = feeText(view.bps * 100), of = Number(r.screen) || 1, sol = (t) => `${t} sol`;
  const out = {
    label: name.label, name: name.name, kind: r.paid > 0n ? 'ok' : 'dust', limit: r.limit, rate: fee, bag: `${coinText4(r.coins, dec)} ${name.label}`,
    screen: sol(s.screen), paid: sol(s.paid), price: sol(s.price), fee: sol(s.fee), gone: sol(s.gone), d: s.d,
    full: fullText(r.paid, r.screen), push: r.push > 0.99995 ? 'over 99.99%' : r.push >= 0.0995 ? shareText(Math.min(0.999, r.push)) : shareText(r.push),
    shares: r.screen > 0n ? [r.paid, r.price, r.fee].map((x) => Number(x) / of) : [0, 0, 0],
  };
  out.says = { '': 'is what the pool would pay', unsure: 'is the most the pool would pay', refused: 'is about the most the pool could pay' }[r.limit]; // the card's words for it
  out.you = r.limit ? 'at most' : 'you get';
  out.verdict = r.paid > 0n ? { '': `${out.says} for the whole bag.`, unsure: `${out.says}, if it really holds that much.`, refused: 'is about the most it could pay. it would refuse the whole bag.' }[r.limit] : r.limit === 'refused' ? 'the pool has no sol of its own left to pay with.' : r.screen > 0n ? 'the fee takes all of a bag this small.' : 'a bag this small is worth less than the smallest piece of a sol.';
  out.rows = [['price', sol(s.price), r.limit === 'refused' ? 'falling price, and coins it refuses' : 'the price falls as you sell'], ['fee', sol(s.fee), `pumpswap\u2019s ${fee} fee`], ['paid', sol(s.paid), r.limit ? 'the most it could pay you' : 'what the pool pays you']];
  out.takes = r.limit === 'refused' ? 'the falling price, and the coins it would refuse, take' : 'the falling price takes';
  out.picture = `a bag drawn to scale. full, it is the ${out.screen} the screen says. the pool pays ${r.limit ? 'at most ' : ''}${out.paid}, ${out.full} of it. ${out.takes} ${out.price} and the fee ${out.fee}.`;
  return out;
}

const more = (a, b) => Math.abs(Number(a) / Number(b) - 1);
const close = (a, b) => more(a, b) < 0.0005; // under a twentieth of a percent apart: the same, to anyone
const against = (a, b) => (close(a, b) ? 'about the same' : `${shareText(more(a, b))} ${a > b ? 'more' : 'less'}`);
/** Two answers that a clock sets apart, against b: "0.51% to 0.69% more", "between 1.93% less and 0.28% more". best is the higher. */
function between(best, least, b) {
  const x = against(best, b), y = against(least, b), way = (t) => t.split(' ').at(-1);
  return x === y ? x : way(x) !== way(y) || way(x) === 'same' ? `between ${y} and ${x}` : way(x) === 'more' ? `${y.replace(' more', '')} to ${x}` : `${x.replace(' less', '')} to ${y}`;
}
/** Everything about one bag. sale: saleOf(). coin: readBagCoin(). */
export function sayAll(sale, coin) {
  const { pump, quiet, now, cap } = sale, { view: { pool, rates, trades }, dec, name, kept, check, moved } = coin, out = sayBag(pump, coin), sol = (r) => `${split(r).paid} sol`, unit = name.label;
  const dust = out.kind === 'dust', refused = pump.limit === 'refused', num4 = (c) => `${coinText4(c, dec)} ${unit}`;

  /* what it does to the price */
  out.fall = dust ? 'nothing to see at this size.' : refused ? `that is after ${num4(pump.takes)}. then the pool has no sol of its own left to pay with.`
    : pump.price * 20n > pump.fee * 21n ? `most of the gap is the falling price: ${out.price} of ${out.gone}.` : pump.fee * 20n > pump.price * 21n ? `at this size the fee is most of the gap: ${out.fee} of ${out.gone}.` : 'the falling price and the fee take about the same here.';
  out.pieces = 'selling in pieces does not get around it. unless buyers come back in between, the pieces bring about the same in all.';

  /* the largest bag that keeps KEEPS percent, to three figures, and the next one up, which does not */
  const big = kept > 0n && sellBag(pool, rates, kept), k = big && sayBag(big, coin), next = kept + 10n ** BigInt(Math.max(0, String(kept).length - 3));
  out.kept = big ? { raw: kept, shares: k.shares, big: num4(kept), text: `the screen shows ${k.screen} for it and the pool pays ${k.paid}. ${coinText4(next, dec)} ${sellBag(pool, rates, next).limit === 'refused' ? 'is more than the pool could pay for' : `would lose more than ${100 - KEEPS}%`}.`, button: pump.coins === kept ? 'that is this bag' : 'try that bag', on: pump.coins === kept }
    : { raw: 0n, shares: null, big: 'none', text: (rates.lp + rates.protocol + rates.creator) > (100 - KEEPS) * 100 ? `the ${out.rate} fee alone takes more than ${100 - KEEPS}%.` : 'the pool is too small for one.', button: '', on: false };

  /* the same bag under calm's rule: the two pools differ in the fee alone, so that is what is drawn */
  const c = { rows: [], head: '', why: '', side: 'none' };
  out.calm = c;
  if (pump.paid >= TINY && !refused && quiet && cap) {
    const [low, high] = now || [], still = now && low.rate === quiet.rate && high.rate === quiet.rate, by = (r) => against(r.paid, pump.paid), way = (r) => (close(r.paid, pump.paid) ? 0 : r.paid > pump.paid ? 1 : -1);
    const top = feeText(cap.rate), row = (who, id, r, rate = feeText(r.rate)) => ({ id, who, rate, paid: sol(r), less: r.paid < pump.paid, fee: Number(r.fee), from: 1 });
    c.rows = [{ ...row('pumpswap', 'pump', pump, out.rate), paid: out.paid }, row('calm, when quiet', 'quiet', quiet), ...(now && !still ? [row('calm, after those trades', 'now', high)] : []), row('calm, at its highest', 'cap', cap, top)];
    if (now && !still && low.rate !== high.rate) { // a range, by the clock: its bar is solid up to where it starts
      const r = c.rows[2], a = sol(low), rates = [low, high].map((x) => feeText(x.rate));
      Object.assign(r, { rate: rates[0] === rates[1] ? rates[0] : rates.join(' to '), paid: a === r.paid ? a : `${r.paid.replace(' sol', '')} to ${a}`, less: low.paid < pump.paid, from: Number(low.fee) / Math.max(1, Number(high.fee)) });
    }
    const most = Math.max(...c.rows.map((r) => r.fee), 1);
    for (const r of c.rows) { r.bar = r.fee / most; delete r.fee; }
    c.side = way(quiet) === way(cap) ? 'one' : 'both'; // whether calm pays more at one moment and less at another
    c.head = `${pump.limit ? 'if pumpswap pays that in full, ' : ''}calm would pay ${by(quiet)} when quiet${now && !still ? `, ${between(low.paid, high.paid, pump.paid)} right after the trades just read,` : ''} and ${by(cap)} with its fee at the ${top} cap.`;
    c.why = `the falling price takes the same in both. only the fee differs: pumpswap asks ${out.rate}${moved ? ' of this coin now' : ' of this coin'}, and calm’s fee climbs in a rush and falls back when it is quiet.${still ? ' this coin’s latest trades would have left it quiet.' : now && low.rate !== high.rate ? ' the range is the rule’s clock: a pool opened at another moment halves its memory at another moment.' : ''}${cap.paid >= pump.paid && pump.coins >= pool.base ? ' calm takes its fee in coins, and the last coins of a bag this big bring almost nothing.' : ''}`;
  } else c.head = refused ? 'pumpswap would refuse this bag in one sale, so there is no payout to compare.' : quiet ? 'too small a bag to compare.' : pool.base + pump.coins > U64 ? 'calm’s program would refuse a bag this big.' : 'too small a bag for calm’s program: it would bring nothing.';
  const virtual = pool.real == null ? null : pool.quote - pool.real;
  out.depth = `calm’s side is a pool of the same depth. ${virtual === null ? 'pumpswap’s depth can include a virtual reserve, and then the same real sol in calm would make a smaller pool.' : virtual > 0n ? `${solOf(virtual)} of this pool’s ${solOf(pool.quote)} is a virtual reserve, so the same real sol in calm would make a smaller pool${refused ? '' : ', and pay less than this for a big bag'}.` : 'all of this pool’s sol is real.'}`;

  /* what this bag runs into: the coins that exist, and the SOL that is really there */
  const says = [];
  if (pool.supply != null && pump.coins > pool.supply) says.push(`only ${num4(pool.supply)} exist.`);
  if (refused) says.push(`one sale of more than ${coinText4(mostTaken(pool, rates), dec)} is refused: the pool holds ${solOf(pool.real)}.`);
  if (pool.supply == null && pump.coins > pool.base) says.push(`that is more than the ${coinText4(pool.base, dec)} coins in the pool, if so many exist.`);
  if (pump.limit === 'unsure') says.push(says.length ? 'some of its sol may be virtual: it could refuse this.' : 'part of the pool’s sol may be virtual, and then it could refuse a bag this big.');
  out.care = says.join(' ');
  out.proof = !check.sells ? `no sell among its last ${num(trades.length)} trades to test the maths on` : check.exact === check.sells ? `the same maths gives all ${num(check.sells)} of its latest real sells, to the lamport` : `the same maths gives ${num(check.exact)} of its latest ${num(check.sells)} real sells to the lamport`;
  out.stays = rates.read ? `${feeText(rates.lp * 100)} stays in the pool and the rest leaves it` : 'only part of it stays in the pool';
  out.aloud = dust ? `${out.bag}: ${out.verdict}` : `${out.bag}: the screen says ${out.screen}, the pool would pay ${out.limit ? 'at most ' : ''}${out.paid}. ${out.takes} ${out.price} and the fee ${out.fee}.`;
  return out;
}
/** An amount that comes off, with its minus: "<0.0001 sol" and nothing at all have none. */
export const taken = (amount) => (/^(under|0 )/.test(amount) ? amount.replace('under ', '<') : `\u2212${amount}`);
/** What stands on the page before a coin is asked for: a made-up pool, called one. Nothing is read for it. rule: calm's. */
export function exampleCoin(rule) {
  const view = { pool: { base: 200_000_000_000_000n, quote: 100n * SOL, real: 100n * SOL, supply: null }, rates: { lp: 20, protocol: 5, creator: 75, read: false }, bps: 100, rule, trades: [], t: 0, at: 0 };
  return { example: true, body: {}, view, dec: 6, name: { label: 'coins', name: '' }, memory: null, kept: largestKept(view.pool, view.rates), check: { sells: 0, exact: 0 }, moved: false };
}
/** The bags a shared link's card is of: { coin, r, s, more }. s is the page's own first one, more the bigger ones it is surely paid for,
 *  two at most. null when the coin cannot be read. */
export function askOf(view, body) {
  const coin = readBagCoin(body, view), { pool, rates } = coin.view, at = (lamports) => sellBag(pool, rates, coinsWorth(pool, lamports)), r = at(ASK);
  return { coin, r, s: sayBag(r, coin), more: sizesOf(pool, rates).filter((v) => v > 1).slice(-2).map((v) => sayBag(at(BigInt(v) * SOL), coin)) };
}
