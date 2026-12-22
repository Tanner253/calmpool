// sandwich check (/sandwich), the words: everything the page says about one buy, from web-src/sandwich.mjs's numbers.
// Pure: no page, no network, so tests/sandwich.mjs reads every sentence.
import { coinText } from './coin-replay.mjs';
import { coinName, num, span } from './coin-words.mjs';
import { feeText, solText } from './shadow-river.mjs';
import { readAmount } from './amount.mjs';
import { bestAttack, bestAttackFixed, pumpVenue, safeLimit, freeSize, stopped, worth, COST, LIMIT_MAX, WAIT } from './sandwich.mjs';

export const SIZES = ['0.1', '0.5', '1', '5']; // SOL
export const LIMITS = [100, 300, 1000, 2000]; // basis points
const MOST = 1_000_000_000_000_000n; // a million SOL: past it a buy is a slip of the finger
/** The slider's stops, in basis points: close together where a small change matters. */
export const STOPS = [...Array.from({ length: 21 }, (_, i) => i * 5), ...Array.from({ length: 40 }, (_, i) => 110 + i * 10), ...Array.from({ length: 90 }, (_, i) => 550 + i * 50)];
export const stopOf = (bps) => STOPS.reduce((b, s, i) => (Math.abs(s - bps) < Math.abs(STOPS[b] - bps) ? i : b), 0);

export const limitText = (bps) => `${Number((bps / 100).toFixed(2))}%`;
/** Lamports as they would be typed: 1500000000n is "1.5". */
export const typed = (raw) => { const s = String(raw).padStart(10, '0'); return `${s.slice(0, -9)}.${s.slice(-9)}`.replace(/\.?0+$/, ''); };
/** A buy as typed: { raw } in lamports, or { why }. */
export function readBuy(text) {
  const { raw, why } = readAmount(String(text ?? '').replace(/\s*sol$/i, ''), 9);
  if (why) return { why };
  if (raw === null) return { why: 'type how much sol to spend.' };
  return raw > MOST ? { why: 'that is more sol than this check takes.' } : { raw };
}
/** A slippage limit as typed: { bps }, or { why }. */
export function readLimit(text) {
  const t = String(text ?? '').replace(/\s*%$/, '').trim();
  if (/^0*[.,]?0*$/.test(t) && /0/.test(t)) return { bps: 0 };
  const { raw, why } = readAmount(t, 2);
  if (why) return { why: why.replace('like 0.5', 'like 5') };
  if (raw === null) return { why: t ? 'the smallest step is 0.01%.' : 'type a limit, like 5.' };
  return raw > BigInt(LIMIT_MAX) ? { why: `the check goes up to ${limitText(LIMIT_MAX)}.` } : { bps: Number(raw) };
}
/** Typed so far, but not finished: empty, a zero, a point, "0.0". Not something to correct anyone about yet. */
export const unfinished = (text) => /^\s*0*[.,]?0*\s*$/.test(String(text ?? ''));
/** The slider's scale: [stop, words]. The stops are closer together low down, so the marks say where each limit really is. */
export const TICKS = [0, 100, 500, 1000, 2000, 5000].map((l) => [STOPS.indexOf(l), l === LIMIT_MAX ? limitText(l) : String(l / 100)]);
/** A share as a percent: 0.1 is "10%", 0.0331 "3.31%", a hair is "under 0.01%". Rounded up at the top of a step only as numbers round. */
export const shareText = (x) => (x <= 0 ? '0%' : x < 0.00005 ? 'under 0.01%' : `${Number((x * 100).toFixed(x < 0.0995 ? 2 : 1))}%`);
const sol = (raw) => solText(Number(raw));
const TINY = `under ${sol(COST)}`; // what a bot would not get up for: a number with six zeros says no more than this
const exact = (raw) => (raw > 0n && raw < 1000n ? 'under 0.000001 sol' : sol(raw));
const held = (raw) => sol(raw).replace(' ', '\u00a0'); // the number and its unit on one line
/** coinText() with one figure more: two pools' answers can be under 1% apart. */
export function coinText4(units, decimals) {
  const v = Number(units) / 10 ** decimals;
  for (const [n, u] of [[1e12, 't'], [1e9, 'b'], [1e6, 'm'], [1e3, 'k']]) if (v >= n * 0.99995) return `${Number((v / n).toPrecision(4))}${u}`;
  return v >= 0.001 ? String(Number(v.toPrecision(4))) : coinText(units, decimals);
}

/** The slow half, once a buy: neither moves with the limit. */
export const adviceFor = (pump, pool, buy) => ({ safe: safeLimit(pump, pool, buy), free: freeSize(pump, pool) });
/** The worse for the visitor's side of the two kinds of buy: the attack that pays a bot more. { fixed: it is the kind that fixes the
 *  coins, take, front, buy (the SOL the visitor pays), out, hurt (fewer coins, or more SOL, as a share), bite (the share of
 *  that SOL that brings nothing) }. */
function most(p, x, buy) {
  if (x.take > p.take) return { fixed: true, take: x.take, front: x.front, buy: x.paid, out: x.out, hurt: x.more, bite: x.more / (1 + x.more) };
  return { fixed: false, take: p.take, front: p.front, buy, out: p.out, hurt: p.lost, bite: p.lost };
}
/** For the chart, at every other stop of the slider: [stop, the bot's best take in SOL, how many tries failed]. */
export const curveFor = (pump, pool, buy, drift) => STOPS.flatMap((l, i) => (i % 2 && i !== STOPS.length - 1 ? [] : [[i, Number(most(bestAttack(pump, pool, buy, l), bestAttackFixed(pump, pool, buy, l), buy).take) / 1e9, stopped(drift, l)]]));
/** The attacks on a buy at a limit. On PumpSwap: p when it spends a set amount of SOL, x when it fixes the coins, m the one that
 *  pays the bot more. c: p's kind under calm's rule. null when the buy is too small to bring one coin unit. */
export function checkBuy(venues, buy, limit) {
  const a = attackOn(venues, buy, limit), c = bestAttack(venues.calm, venues.pool, buy, limit);
  return a && c ? { ...a, c } : null;
}
/** PumpSwap's side of it alone: what the headline, its picture and a shared link's card are made of. */
export function attackOn({ pump, pool }, buy, limit) {
  const p = bestAttack(pump, pool, buy, limit), x = p && bestAttackFixed(pump, pool, buy, limit);
  return p && { buy, limit, p, x, m: most(p, x, buy) };
}
/** What the home page and a shared link's card check, and the page opens on: 1 SOL at 10%. */
export const ASK = { buy: 1_000_000_000n, limit: 1000 };
/** That check of a coin as it was read (sandwich.mjs readPool): { a: attackOn(), s: sayAttack() }, or null when 1 SOL buys no unit of it. */
export function askOf(view, body) {
  const a = attackOn({ pump: pumpVenue(view.rates), pool: view.pool }, ASK.buy, ASK.limit);
  return a && { a, s: sayAttack(a, { body, view }) };
}
/** One attack as the drawing takes it (sandwich-art.mjs set(), sandwich-card.mjs). One a bot would not get up for is drawn as none. */
export const layersOf = (r, paid, lost = r.lost) => ({ front: Number(r.front) / 1e9, buy: Number(paid) / 1e9, out: Number(r.out) / 1e9, lost, none: kindOf(r) !== 'hit' });
export const kindOf = (r) => (worth(r.take) ? 'hit' : r.take > 0n ? 'crumbs' : 'none');
const took = (r) => ({ hit: sol(r.take), crumbs: TINY, none: '0 sol' })[kindOf(r)];
// a different number to read, not a rounding: more than 1% apart
const apart = (a, b) => { const [x, y] = [Number(a), Number(b)]; return Math.abs(x - y) > 0.01 * Math.max(x, y); };

const decimalsOf = (body) => (Number.isInteger(body.decimals) && body.decimals >= 0 && body.decimals <= 18 ? body.decimals : 6);
/**
 * One buy on PumpSwap, and the most a bot could take from it. ctx: { body, view (readPool) }.
 *   kind          hit, crumbs (it earns, but no more than COST) or none
 *   big, verdict, less, why    "0.0339 sol", what it is, what the visitor would go without, and why when there is no attack.
 *                 less names the kind of buy it is true of: it stands on cards that say nothing about the other kind
 *   other         what the other one comes to, or that both kinds are meant
 *   caption       what the picture shows
 *   three         the bot's buy, the visitor's, the bot's sale, in words, for the picture
 */
export function sayAttack({ buy, limit, p, x, m }, { body, view }) {
  const name = coinName(body), dec = decimalsOf(body);
  const coins = (raw) => coinText4(raw, dec), unit = name.label;
  const kind = kindOf(m), fee = feeText(view.bps * 100), allow = sol(COST);
  const out = { label: name.label, name: name.name, kind, limit: limitText(limit), buy: sol(buy), fee };
  const hit = kind === 'hit', hurt = shareText(m.hurt), set = `spends a set ${held(buy)}`;
  out.big = took(m);
  out.verdict = hit ? 'is the most a bot could take from this buy.' : 'this buy is not worth attacking.';
  out.less = kind === 'none' ? `you would get about ${coins(p.quoted)} ${unit}, with or without a bot.`
    : !hit ? `you would get about ${coins(p.quoted)} ${unit}. if your app ${m.fixed ? `fixes the coins, a bot that tried could make you pay ${hurt} more` : `${set}, a bot that tried could leave you ${hurt} less`}.`
    : m.fixed ? `if your app fixes the coins, you would pay ${hurt} more: ${held(m.buy)} instead of ${held(buy)} for ${coins(p.quoted)} ${unit}.`
    : `if your app ${set}, you would get ${hurt} less${coins(p.got) === coins(p.quoted) ? ` than the ${coins(p.quoted)} ${unit} quoted` : `: ${coins(p.got)} instead of ${coins(p.quoted)} ${unit}`}.`;
  const edge = m.fixed ? Number(x.cap - x.paid) <= 1e-4 * Number(buy) : Number(p.got - p.min) <= 1e-4 * Number(p.quoted);
  out.why = hit ? (edge ? `the bot buys first until your buy only just passes its ${limitText(limit)} limit.` : 'your limit would let it push the price further, but past this size the fees cost it more than it gains.')
    : kind === 'crumbs' ? `the best a bot could do is ${exact(m.take)}, less than the ${allow} we allow for its own costs.`
    : limit === 0 ? 'with no slippage allowed, any buy ahead of yours makes yours fail, so a bot has no room.'
      : `a bot would pay the pool\u2019s ${fee} fee twice, and a buy of this size does not move the price enough to cover that.`;
  const least = (t) => (worth(t) ? sol(t) : t > 0n ? TINY : 'nothing');
  out.other = !hit ? `that holds if your app ${set}, and if it fixes the coins and lets the sol rise.`
    : m.fixed ? `if your app ${set} instead, a bot could take ${least(p.take)}${worth(p.take) ? `, and you would get ${shareText(p.lost)} fewer coins` : ''}.`
      : `if your app fixes the coins and lets the sol rise instead, a bot could take ${least(x.take)}${worth(x.take) ? `, and you would pay ${shareText(x.more)} more` : ''}.`;
  out.three = !hit
    ? [['no bot buys first', ''], [`you buy with ${held(buy)}`, `${coins(p.quoted)} ${unit}`], ['no bot sells after', '']]
    : [['a bot buys first', sol(m.front)], m.fixed ? [`you pay ${held(m.buy)}`, `${hurt} more sol`] : [`you buy with ${held(buy)}`, `${hurt} fewer coins`], ['the bot sells it all', `for ${held(m.out)}`, `keeps ${held(m.take)}`]];
  out.caption = !hit ? 'no bread: a bot has too little to gain by going around this buy.'
    : `one block, top to bottom. each layer is as thick as its sol, and the bite is ${m.fixed ? 'the extra sol you pay' : 'the coins you miss out on'}.`;
  out.picture = !hit ? `no sandwich: at this size and limit no attack on a ${sol(buy)} buy ${kind === 'none' ? 'earns anything' : `earns more than ${allow}`}.`
    : `the sandwich, top to bottom: a bot buys with ${sol(m.front)}, you ${m.fixed ? `pay ${sol(m.buy)}, ${hurt} more than quoted` : `buy with ${sol(buy)} and get ${hurt} fewer coins`}, the bot sells what it bought for ${sol(m.out)} and keeps ${sol(m.take)}.`;
  return out;
}
/**
 * Everything about one checked buy: sayAttack()'s, and the advice and calm's side. ctx: { body, view, advice (adviceFor), drift (drifts, or []) }.
 *   safe          { bps, all, none, text, button, fails, on }: the limit that leaves nothing to take
 *   free          { raw, text, button }: the size that is not worth attacking at any limit
 *   calm          { kind, side, head, why, you, rows }: both columns for a buy that spends a set amount,
 *                 the only kind calm's program has; pump, pumpKind: PumpSwap's side of it
 */
export function sayCheck({ buy, limit, p, c, x, m }, { body, view, advice, drift, calmFree = 0n }) {
  const out = sayAttack({ buy, limit, p, x, m }, { body, view }), dec = decimalsOf(body), coins = (raw) => coinText4(raw, dec);
  const { fee, label: unit } = out, allow = sol(COST), hit = out.kind === 'hit', hurt = shareText(m.hurt);

  /* the setting that leaves nothing to take */
  const { safe, free } = advice, all = safe >= LIMIT_MAX, fails = (l) => (drift.length >= 20 ? stopped(drift, l) : null);
  const s = { bps: safe, all, none: safe === 0, on: limit <= safe };
  s.big = all ? 'any limit' : safe === 0 ? 'none' : limitText(safe);
  s.text = all ? `at this size no slippage limit up to ${limitText(LIMIT_MAX)} lets an attack take more than ${allow}. a tight limit still guards you against ordinary price moves.`
    : safe === 0 ? 'a buy this big is worth attacking in this pool at any limit you can set above 0%.'
      : `at ${limitText(safe)} slippage or less, the best attack on this buy takes ${allow} at most, whether your app fixes the sol or the coins. that is our allowance for a bot\u2019s costs.`;
  s.button = all || safe === 0 ? '' : s.on && limit === safe ? `${limitText(safe)} is set` : `set it to ${limitText(safe)}`;
  const a = fails(Math.max(safe, 0)), b = fails(limit), of = num(drift.length);
  s.fails = a === null || all || safe === 0 ? '' : a === 0 ? `a limit can also be too tight for a fast market. tried on this coin\u2019s last trades, a buy landing ${WAIT} seconds after its quote passed at ${limitText(safe)} every time (${of} tries).`
    : `but a limit that tight can make your buy fail when others trade first. tried on this coin\u2019s last trades, a buy landing ${WAIT} seconds after its quote would have failed ${num(a)} of ${of} times at ${limitText(safe)}${limit > safe ? `, and ${num(b)} at ${limitText(limit)}` : ''}.`;
  s.now = [m.take > 0n ? exact(m.take) : '0 sol', b === null ? '' : `${num(b)} of ${of} tries`];
  out.safe = s;
  const whole = free >= view.pool.quote;
  out.free = { raw: free, on: buy <= free, text: whole || free === 0n ? '' : buy <= free ? `buys up to ${sol(free)} are not worth attacking in this pool, at any limit up to ${limitText(LIMIT_MAX)}.` : `or buy less at a time: up to ${sol(free)} is not worth attacking in this pool, at any limit up to ${limitText(LIMIT_MAX)}.`, button: whole || free === 0n || buy <= free ? '' : `try ${sol(free)}` };

  /* the same buy under calm's rule */
  const k = kindOf(c), kp = kindOf(p), ratio = Number(c.got) / Number(p.got) - 1, you = Math.abs(ratio) < 0.0005 ? 0 : Math.sign(ratio), extra = shareText(Math.abs(ratio));
  const bot = (k !== 'hit' && kp !== 'hit') || !apart(c.take, p.take) ? 0 : c.take > p.take ? 1 : -1; // does calm leave the bot more
  // worse is said when it is worse for the visitor. A bot that takes more while the visitor still gets more is its own case
  const o = { kind: k, take: took(c), pump: took(p), pumpKind: kp, side: bot > 0 ? (you < 0 ? 'worse' : 'mixed') : bot < 0 ? (you < 0 ? 'mixed' : 'better') : 'same' };
  const amount = (raw) => (raw <= 0n ? 'nothing' : raw < 1000n ? 'next to nothing' : sol(raw)), here = amount(c.take), there = amount(p.take);
  o.head = bot < 0 ? `a bot could take ${here} here, against ${there} on pumpswap${you < 0 ? `, but after it you would get ${extra} fewer coins` : ''}.`
    : bot > 0 ? (you < 0 ? `calm does worse on this one: a bot could take ${here}, against ${there} on pumpswap, and you would get ${extra} fewer coins.`
      : `a bot could take more here, ${here} against ${there} on pumpswap, but after it you would still get ${you ? `${extra} more` : 'about as many'} coins.`)
      : k === 'hit' ? 'about the same for the bot as on pumpswap.' : 'not worth a bot\u2019s time here either.';
  const [f1, f2, f3] = c.fees || [], own = c.fees ? f1 + f3 : 0;
  o.why = bot < 0 ? (c.fees ? `each trade in the block pushes calm\u2019s fee up: the bot buys at ${feeText(f1)} and sells at ${feeText(f3)}.` : 'each trade in the block pushes calm\u2019s fee up, past what the attack would earn.')
    : bot > 0 && c.fees ? (own < 2 * view.bps * 100 ? `a quiet calm pool is cheap to trade in, for a bot too: its two trades pay ${feeText(f1)} and ${feeText(f3)}, less than ${fee} twice.` : 'more of the fee stays in the pool, and here that works for the bot.')
      : k === 'hit' ? `its two trades pay ${feeText(f1)} and ${feeText(f3)}, against ${fee} twice.` : `alone, your buy would pay ${feeText(c.fee)} under calm\u2019s rule and ${fee} on pumpswap.`;
  const gap = (x, y) => shareText(Math.abs(Number(x) / Number(y) - 1)), vs = (x, y) => (Math.abs(Number(x) / Number(y) - 1) < 0.0005 ? 'the same' : `${gap(x, y)} ${x > y ? 'more' : 'less'}`);
  o.you = `against pumpswap you would get ${vs(c.quoted, p.quoted)} with no bot around${kp === 'none' && k === 'none' ? '' : `, and ${vs(c.got, p.got)} after the attack that pays the bot most in each pool`}.`;
  const pf = [fee, fee, fee], none = '\u2013';
  const limitFree = (raw) => (raw >= view.pool.quote ? 'any size' : raw > 0n ? sol(raw) : 'none');
  o.rows = [
    ['fee on the bot\u2019s buy', kp === 'none' ? none : pf[0], c.fees ? feeText(f1) : none],
    ['fee on your buy', fee, feeText(c.fees ? f2 : c.fee)],
    ['fee on the bot\u2019s sale', kp === 'none' ? none : pf[2], c.fees ? feeText(f3) : none],
    ['the bot buys with', kp === 'none' ? none : sol(p.front), c.fees ? sol(c.front) : none],
    ['the bot keeps', kp === 'none' ? none : exact(p.take), k === 'none' ? none : exact(c.take)],
    ['you get, no bot', coins(p.quoted), coins(c.quoted)],
    ['you get, after that attack', coins(p.got), coins(c.got)],
    ['not worth attacking up to', limitFree(free), limitFree(calmFree)],
  ];
  out.calm = o;
  out.stays = view.rates.read ? `and of this coin\u2019s ${fee}, ${feeText(view.rates.lp * 100)} stays in the pool: ${shareText(view.rates.lp / view.bps)} of the fee. that part is read from the pool\u2019s reserves, one trade against the next` : 'and only part of it stays in the pool';
  const calmly = `under calm\u2019s rule a bot could take ${here}.`;
  out.aloud = !hit ? `a buy of ${unit} for ${sol(buy)} at ${limitText(limit)} slippage is not worth attacking. ${calmly}`
    : `a bot could take at most ${sol(m.take)} from a buy of ${unit} for ${sol(buy)} at ${limitText(limit)} slippage. if your app ${m.fixed ? `fixes the coins, you would pay ${hurt} more` : `spends a set amount, you would get ${hurt} less`}. ${calmly}`;
  return out;
}

/** Who gets the fee, as the trades themselves show it (ratesOf): { share, big, fee, verdict, rest, picture, less }. share: the liquidity
 *  providers' part of it, 0 to 1. null when the trades did not show it. How the rest is shared out is not in them, so it is not said.
 *  view: readPool(). replay: coin-words.mjs sayReplay() of the same answer, or null. A share of one fee says nothing about a share of
 *  another, so both are given as parts of a trade too, and less is set when calm's whole fee was the smaller of the two. */
export function sayFee({ rates, bps, trades = [] }, replay = null) {
  if (!rates.read || !bps) return null;
  const share = rates.lp / bps, big = shareText(share), fee = feeText(bps * 100), part = feeText(rates.lp * 100), rest = feeText((bps - rates.lp) * 100);
  const moved = trades.some((x) => !x.hop && x.bps > 0 && x.bps !== bps); // the rate goes by the coin's size, and the split with it
  const less = replay ? replay.calmPpm < rates.lp * 100 : null, either = replay && !less && replay.calmLow < rates.lp * 100;
  const median = replay && `a median of ${replay.calm}${replay.swings ? ', by the clock' : ''}`;
  return { share, big, fee, less,
    verdict: 'of the fee stays in the pool, for the people who supply it.',
    rest: `${moved ? `at the ${fee} it charges now, ` : ''}that is ${part} of each trade${share >= 1 ? '.' : `, and ${rest} goes to the protocol and the coin\u2019s creator fee.`} calm\u2019s pool keeps its whole fee${!replay ? ', which can be smaller' : less ? `, but that is less on these trades: ${median}` : either ? `, less or more than that: ${median}` : `: ${median} on these trades`}.`,
    picture: `pumpswap\u2019s ${fee} fee, cut to scale: ${big} of it stays in the pool. in calm\u2019s pool all of it does${replay ? `, and beside it is that fee at the same scale: ${median}` : ''}.` };
}

/** The pool the numbers stand on, and how old the reading is. now: ms. */
export function sayPool({ pool, bps, t, at, v, trades }, now) {
  const age = Math.max(0, now / 1000 - at);
  // PumpSwap prices with the SOL it holds plus a virtual reserve, and the trades carry only the two together
  return { size: `priced like a pool of ${sol(pool.quote)}`, fee: `pumpswap charges ${feeText(bps * 100)}`, rule: `calm\u2019s live rule, v${v}`,
    read: `read ${age < 60 ? 'just now' : `${span(age)} ago`}, last trade ${span(Math.max(0, now / 1000 - t))} ago`, old: age > 900, n: trades.length };
}
/** The scan, in words: { head, note, rows: [{ t, sig, size, in, out, gain, buys }] }. */
export function sayScan(found, { trades, complete }) {
  const n = num(trades.length);
  const over = span(trades.at(-1).t - trades[0].t);
  return {
    head: found.length ? `${num(found.length)} in the last ${n} trades ${found.length === 1 ? 'looks' : 'look'} like a sandwich` : `none in the last ${n} trades`,
    note: `${found.length ? '' : 'nothing there looks like a sandwich. '}that is ${over} of trading${complete ? '' : ', with a gap before it'}.`,
    rows: found.map((x) => ({ t: x.t, sig: x.open.sig, end: x.close.sig, in: solText(x.in), out: solText(x.out), gain: solText(x.gain), buys: x.buys.length === 1 ? `one buy of ${solText(x.bought)} in between` : `${x.buys.length} buys in between, ${solText(x.bought)} in all` })),
  };
}
