// the home page's shadow fee teaser: the same river (shadow-river.mjs) playing the tape's biggest storm, one
// line of numbers, and the way to the full replay on /trade#shadow.
import { $ } from './ui.mjs';
import { readTape, rulesOf, replay, summarize, warmupSlots, oldTape, spanText } from './shadow.mjs';
import { river, feeText, solText } from './shadow-river.mjs';

export async function shadowTeaser({ live } = {}) {
  const state = $('st-state');
  let trades = null, body = null, readAt = 0;
  try {
    const r = await fetch('/api/gt/pump?tape=1', { signal: AbortSignal.timeout?.(20_000) });
    if (r.ok) { body = await r.json(); readAt = Date.now(); trades = readTape(body.tape); }
  } catch { /* said below */ }
  if (!trades?.length) { state.textContent = trades ? 'no trades on the tape yet.' : 'the tape could not be read just now.'; return; }
  // the pool's own rule when it has answered, the last shipped one if it takes too long
  const src = await Promise.race([Promise.resolve(live).catch(() => null), new Promise((ok) => setTimeout(ok, 1500))]);
  const rules = rulesOf(src), r = rules.find((x) => x.live), done = replay(trades, r.rule, { warm: warmupSlots(rules) }), sum = summarize(done, r.rule);
  state.hidden = true;
  const pump = (sum.pumpBps ?? done.at(-1).bps) * 100, rv = river($('st-river'), { compact: true });
  rv.set(done, r.rule, sum, pump);
  $('st-river').setAttribute('aria-label', `${done.length} pumpswap trades, with the fee calm's v${r.v} rule would have asked for against pumpswap's ${feeText(pump)}`);
  const rest = sum.top >= 0 ? sum.top : done.length - 1;
  rv.select(rest, { center: true, jump: true });
  if (!sum.enough) { $('st-say').textContent = `only ${sum.n} trades to count so far, too few to sum up. the replay shows each one.`; return; }
  const by = done[sum.trigger], top = done[sum.top];
  // the tape is read once: how old it is, and its last trade, are said and kept true while the page stays open
  const say = () => { $('st-say').textContent = `${oldTape(body, (Date.now() - readAt) / 1000)}of the last ${sum.n} $calm trades on pumpswap, ${sum.lower} would have paid a lower fee under calm's rule. the highest it reached was ${feeText(top.fee)}${by ? `, set off by a ${solText(by.sol)} ${by.sell ? 'sell' : 'buy'}` : ''}. pumpswap charged ${feeText(pump)}. the latest trade here was ${spanText(Date.now() / 1000 - done.at(-1).t)} ago.`; };
  say(); setInterval(() => { if (!document.hidden) say(); }, 30_000);
  if (top.fee <= pump || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // the storm goes by once each time the card comes into view
  new IntersectionObserver((es) => { if (es.at(-1).isIntersecting && !rv.playing) rv.play(rv.xOf(rest) - 330, rv.xOf(rest) + 300, () => rv.select(rest, { center: true })); }, { threshold: 0.7 }).observe($('st-river'));
}
