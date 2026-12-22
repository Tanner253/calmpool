// fee replay (/replay), the words: what a paste is, and what the page and the saved image say about a coin's
// replay. Pure: no page, no network, so tests/coin-page.mjs reads every sentence.
//
// Nothing pasted leaves the browser unless a coin address was found in it, and then only that address does.
import { isAddress, mintOf, cleanText } from './coin-replay.mjs';
import { isSecretKey } from './quantum-core.mjs';
import { spanText } from './shadow.mjs';
import { feeText, aSol } from './shadow-river.mjs';

export const PASTE_MAX = 600; // characters read from a paste; a coin address or a link is far shorter
const NO = {
  empty: 'paste a coin address or its pump.fun link first.',
  secret: 'that looks like a secret key, so it was not sent anywhere. never paste a secret key into a website.',
  tx: 'that is a transaction, not a coin. paste the coin\u2019s address or its pump.fun link.',
  many: 'there is more than one address in there. paste just the coin\u2019s.',
  alone: 'there is more than an address in there, so nothing was sent. paste just the coin\u2019s address.',
  short: 'that address is not complete. copy the whole thing and paste it again.',
  none: 'there is no coin address in that. paste the coin\u2019s address or its pump.fun link.',
  link: 'there is no coin address in that link. open the coin\u2019s page and copy its address.',
};
// a wallet's exported forms that are not base58: a list of 64 numbers, 64 bytes of hex, a phrase of 12 to 24 words.
// Each check walks the text once: a link anyone can post puts its text through them
const numbers = (t) => /^\[?(\d{1,3},){31,}\d{1,3},?\]?$/.test(t) || /^(0x)?[0-9a-f]{128}$/i.test(t);
const phrase = (t) => { const w = t.replace(/\d{1,2}[.)]?|,/g, ' ').trim().split(/\s+/); return w.length >= 12 && w.length <= 24 && w.every((x) => /^[a-z]{3,8}$/i.test(x)); };
const B58KEY = /^[1-9A-HJ-NP-Za-km-z]{80,88}$/;
/** Whether a base58 secret key is in these pieces, whole or broken by spaces, dashes or line ends. */
async function keyIn(pieces) {
  let tries = 0;
  for (let i = 0; i < pieces.length; i++) {
    for (let j = i, s = ''; j < pieces.length && (s += pieces[j]).length <= 88; j++) {
      if (!B58KEY.test(s)) continue;
      if (++tries > 40) return true; // no address looks like this: too many to try them all
      try { if (await isSecretKey(s)) return true; } catch { return true; } // the check did not load: treat it as one
    }
  }
  return false;
}
// letters and digits as a key has them, which no word does
const random = (w) => /\d/.test(w) ? /[a-z]/i.test(w) : /[a-z][A-Z]/.test(w);

/** What was pasted: { mint } to look up, or { why, secret } to say. A coin's address on its own, its pump.fun link, or
 *  the one address inside any other text or link (a chart's link names the pool: the API then says whose it is). */
export async function readPaste(input) {
  const text = String(input ?? '').trim().slice(0, PASTE_MAX);
  if (!text) return { why: NO.empty };
  if (numbers(text.replace(/\s+/g, '')) || phrase(text)) return { why: NO.secret, secret: true };
  const pieces = text.match(/[0-9A-Za-z]+/g) || [], words = pieces.filter((w) => w.length >= 16);
  if (await keyIn(pieces)) return { why: NO.secret, secret: true };
  const mint = mintOf(text);
  if (mint) return { mint };
  const found = [...new Set(words.filter(isAddress))];
  if (found.length === 1) {
    // half of a broken key can look like an address: beside one, outside a link, nothing else may look like a key
    const near = (/^[\w-]+(\.[\w-]+)+\/\S*$/.test(text) ? '' : text.replace(/https?:\/\/\S+/gi, ' ')).match(/[0-9A-Za-z]+/g) || [];
    const rest = near.filter((w) => w !== found[0] && w.length >= 4 && random(w));
    if (rest.some((w) => w.length >= 16) || rest.reduce((n, w) => n + w.length, 0) >= 36) return { why: NO.alone };
    return { mint: found[0] };
  }
  if (found.length) return { why: NO.many };
  if (words.some((w) => w.length >= 64)) return { why: NO.tx };
  if (/^https?:|^[\w-]+(\.[\w-]+)+\//i.test(text)) return { why: NO.link };
  return { why: words.some(random) ? NO.short : NO.none };
}
/** A coin's own address on the site: what is shared, and whose preview is that coin's card. '' as origin: the path. */
export const shareUrl = (origin, mint) => `${origin}/replay/${mint}`;
/** The same coin on the sandwich check, the same way. what: the buy and the limit as typed, for the ones that are not the page's own. */
export const sandwichUrl = (origin, mint, what = {}) => { const q = String(new URLSearchParams(what)); return `${origin}/sandwich/${mint}${q && `?${q}`}`; };
/** And on the bag check. bag: how many coins, for a bag of the visitor's own. It goes after the #, which a browser never sends anywhere. */
export const bagUrl = (origin, mint, bag = '') => `${origin}/bag/${mint}${bag && `#bag=${bag}`}`;
/** The coin named by an address: /replay/<coin>, /sandwich/<coin> or /bag/<coin>, or ?coin=<coin> (the first two's links at first). null: none. */
export const coinIn = ({ pathname, search }) => /^\/(?:replay|sandwich|bag)\/([^/]+)\/?$/.exec(pathname)?.[1] ?? new URLSearchParams(search).get('coin');

/* ── the result ── */
export const num = (n) => n.toLocaleString('en-US');
export const span = (s) => (s < 172_800 ? spanText(s) : `${(s / 86_400).toFixed(1)} days`);
const times = (r) => `${r >= 9.95 ? Math.round(r) : Number(r.toFixed(1))}x`;
const short = (m) => `${m.slice(0, 4)}…${m.slice(-4)}`;

/** The coin's label, always something: { label: "$cc" or its name or its short address, name: the rest or '' }. */
export function coinName({ symbol, name, mint }) {
  const s = cleanText(symbol, 16), n = cleanText(name, 40);
  if (s) return { label: `$${s}`, name: n && n.toLowerCase() !== s.toLowerCase() ? n : '' };
  return n ? { label: n, name: '' } : { label: short(mint), name: '' };
}

/**
 * Everything the page says about a replay (r: coin-replay.mjs replayCoin(); body: the API's), or null when too few
 * trades counted:
 *   ranged    big is a range: it moves with the rule's clock
 *   hot       most trades would have paid more: the headline then counts those
 *   big, of, verdict, rest    "838" "of 1,000 trades" "would have paid a lower fee." and what the others would have paid
 *   times     PumpSwap's median over calm's when the rule stayed below it all along, for the image, else ''
 *   split     shares of the bar, 0 to 1: a lower fee, one that moves with the clock, the rest
 *   calm, pump   the medians in words; calmPpm, pumpPpm for the bars (calmLow: where calm's range starts); gap: how they compare
 *   top, why, go   the highest fee, what set it off, and the trade to show for it (-1: none)
 *   steps     the counted trades that paid less than the coin's rate, or nothing, and why, else ''
 *   swings    calm is a range: the median moves with the clock
 *   rates     PumpSwap's fee in words when it charged more than one rate, else ''
 *   still     the rule never left its quiet fee
 */
export function sayReplay(r, body) {
  const { sum, done, clock } = r, n = sum.n;
  if (!sum.enough) return null;
  const on = done.filter((x) => !x.warm), lower = sum.lower, higher = on.filter((x) => x.out < x.pumpOut).length, same = n - lower - higher;
  const hot = lower * 2 < n, wide = clock.wide;
  const both = (a, b, f) => (f(a) === f(b) ? f(a) : `${f(a).replace(/%$/, '')} to ${f(b)}`);
  const lo = Math.round(clock.lower[0] * n), hi = Math.round(clock.lower[1] * n);
  const ranged = clock.far, sameText = same ? `${num(same)} would have paid the same.` : '';
  const out = {
    ...coinName(body), n, hot, ranged, split: ranged ? [lo / n, (hi - lo) / n, (n - hi) / n] : [lower / n, 0, (n - lower) / n],
    big: ranged ? both(hot ? n - hi : lo, hot ? n - lo : hi, num) : num(hot ? higher : lower),
    of: `of ${num(n)} trades`,
    verdict: `would have paid a ${hot ? 'higher' : 'lower'} fee`,
    rest: ranged ? 'a range: it moves with the rule\u2019s clock. the replay runs on calm\u2019s own.'
      : [hot ? (lower ? `${num(lower)} would have paid a lower one.` : 'none would have paid a lower one.') : higher ? `the other ${num(higher)} would have paid a higher one.` : 'none would have paid a higher one.', sameText].filter(Boolean).join(' '),
  };
  // the medians
  const pumpPpm = sum.pumpBps * 100, rates = [...new Set(on.map((x) => x.bps))].sort((a, b) => a - b);
  const paid = rates.includes(sum.pumpBps), far = rates.length > 1 && rates.at(-1) !== rates[0];
  out.calm = wide ? both(...clock.median, feeText) : feeText(sum.median);
  const swings = out.calm.includes(' to '), [least, most] = swings ? clock.median : [sum.median, sum.median];
  out.calmLow = least; out.calmPpm = most; out.pumpPpm = pumpPpm;
  out.rates = far ? both(rates[0] * 100, rates.at(-1) * 100, feeText) : '';
  out.pump = paid ? feeText(pumpPpm) : out.rates;
  out.paid = paid;
  // both ends of calm's range against PumpSwap's: 1.1 times or less apart is "about the same"
  const a = least / pumpPpm, b = most / pumpPpm, up = (x, y) => (times(x) === times(y) ? times(x) : `${times(x)} to ${times(y)}`);
  const gap = !paid || !pumpPpm ? '' : a >= 1.1 ? `calm\u2019s was ${up(a, b)} pumpswap\u2019s.` : b <= 1 / 1.1 ? `pumpswap\u2019s was ${up(1 / b, 1 / a)} calm\u2019s.`
    : a > 1 / 1.1 && b < 1.1 ? 'about the same.' : a > 1 / 1.1 ? `calm\u2019s was up to ${times(b)} pumpswap\u2019s.` : b < 1.1 ? `pumpswap\u2019s was up to ${times(1 / a)} calm\u2019s.` : 'below or above pumpswap\u2019s, by the clock.';
  const legs = [r.legs ? `${num(r.legs)} route ${r.legs === 1 ? 'step' : 'steps'} paid 0.05%.` : '', r.free ? `${num(r.free)} paid pumpswap nothing.` : ''].filter(Boolean).join(' ');
  out.gap = [swings && !ranged && / to |up to/.test(gap) ? gap.replace(/\.$/, ', by the clock.') : gap, legs].filter(Boolean).join(' ');
  out.legs = r.legs; out.steps = legs; out.swings = swings;
  // the top
  const top = done[sum.top], by = done[sum.trigger];
  out.top = feeText(top.fee); out.topPpm = top.fee;
  out.still = r.still;
  out.go = by ? sum.trigger : out.still ? -1 : sum.top;
  const share = r.before ? r.before.add / 200 : 0;
  out.why = by ? `${aSol(by.sol)} ${by.sell ? 'sell' : 'buy'} set it off`
    : r.before ? `a ${r.before.sell ? 'sell' : 'buy'} of ${share >= 100 ? 'the whole pool or more' : `${share >= 10 ? share.toFixed(0) : share < 0.1 ? 'under 0.1' : share.toFixed(1)}% of the pool`} set it off, just before this window`
      : out.still ? 'nothing was big enough to move it.' : r.crowd ? 'several trades together, not one' : 'see the trade';
  out.low = top.fee < pumpPpm; out.times = out.low && paid && !swings && b <= 1 / 1.1 ? times(1 / b) : '';
  // the window
  const warm = done.length - n;
  out.window = `${num(n)} trades over ${span(sum.to - sum.from)}`;
  out.warm = warm ? `${num(warm)} more only warmed the rule up` : '';
  out.rule = `v${r.v}`;
  out.aloud = `${out.label}: ${out.big} ${out.of} ${out.verdict} under calm's rule. calm's median fee ${out.calm}, pumpswap's ${out.pump}. the highest the rule reached was ${out.top}.`;
  return out;
}
