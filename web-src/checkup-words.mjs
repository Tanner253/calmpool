// the home page's check-up of any coin (checkup.mjs draws it): one answer of /api/gt/replay, three cards. Every number
// is another page's own: the replay's count and medians (coin-replay.mjs, coin-words.mjs sayReplay), the sandwich
// check's take on 1 SOL at 10% (sandwich-words.mjs askOf) and the part of the fee that stays in the pool, as the
// trades' own reserves show it (sayFee). Nothing is worked out twice, and what a coin's answer does not hold is said to
// be missing. No DOM here: tests/checkup.mjs reads it whole.
import { replayCoin } from './coin-replay.mjs';
import { sayReplay, coinName, shareUrl, sandwichUrl, span } from './coin-words.mjs';
import { readPool } from './sandwich.mjs';
import { askOf, sayFee, sayPool } from './sandwich-words.mjs';

export const FEW = 'too few of its trades can be counted yet. try again once it has traded more.';
const NONE = { big: '', of: '', none: true };

/** A good answer as the three cards take it, { error } when it holds none of them, null when it cannot be read. */
export function readCheckup(body, mint) {
  const b = { ...body, mint }, r = replayCoin(b), view = readPool(b), say = r && sayReplay(r, b), ask = view && askOf(view, b), fee = view && sayFee(view, say);
  if (!say && !ask) return r || view ? { error: FEW } : null;
  return { mint, ...coinName(b), r, say, view, ask, fee, cards: [replayCard(say, mint), sandwichCard(ask, mint, view), feeCard(fee, mint)] };
}

/** How many trades that was and how old the newest is, as /replay has it, or how old the pool is, as /sandwich does. now: ms. */
export const windowOf = ({ say, r, view }, now) => (say ? `${say.window}, the latest ${span(Math.max(0, now / 1000 - r.sum.to))} ago` : sayPool(view, now).read);

/* each: { big, of, line, rest, cap, aria, tone, href, share }: the number and what it counts, the sentence, what else is
   true, the drawing's caption and its words, the tool with this coin in it, and what "copy link" gives */
export function replayCard(s, mint) {
  const href = shareUrl('', mint);
  if (!s) return { ...NONE, line: 'too few of its trades can be counted to replay them.', rest: 'try again once it has traded more.', cap: '', aria: 'no replay yet.', href, share: '' };
  return { big: s.big, of: s.of, line: `${s.verdict}.`, rest: [s.rest, s.steps].filter(Boolean).join(' '), tone: s.hot ? 'hot' : 'calm',
    cap: s.swings ? `calm\u2019s median: ${s.calm}, by the clock` : `the median on calm\u2019s rule: ${s.calm}`,
    aria: `every counted trade\u2019s fee, ${s.ranged ? 'from where calm\u2019s is furthest below pumpswap\u2019s to where it is furthest above' : 'those that would have paid less first'}: calm\u2019s rule as bars, pumpswap\u2019s fee as a line. the median is ${s.calm} on calm\u2019s rule${s.swings ? ', by the clock,' : ''} and ${s.pump} on pumpswap.`, href, share: href };
}
function sandwichCard(k, mint, view) {
  const href = sandwichUrl('', mint);
  if (!k) return { ...NONE, line: view ? '1 sol does not buy a single unit of this coin.' : 'its pool could not be read from these trades.', rest: 'the sandwich check can try another size.', cap: '', aria: 'no check just now.', href, share: '' };
  const { s } = k, hit = s.kind === 'hit';
  return { big: s.big, of: '', line: s.verdict, rest: s.less, tone: hit ? 'hot' : 'calm', cap: hit ? 'each layer is as thick as its sol' : 'no bread: a bot has too little to gain', aria: s.picture, href, share: href };
}
function feeCard(f, mint) {
  const href = `${sandwichUrl('', mint)}#sw-how`;
  if (!f) return { ...NONE, line: 'its latest trades do not show how the fee is split.', rest: 'so there is no number here. in calm\u2019s pool, liquidity providers get all of it.', cap: '', aria: 'the split is not shown by these trades.', href, share: '' };
  return { big: f.big, of: '', line: f.verdict, rest: f.rest, tone: 'calm', cap: f.less === null ? 'blue stays in the pool, sand leaves it' : 'blue stays in the pool. sizes are to scale', aria: f.picture, href, share: '' };
}
