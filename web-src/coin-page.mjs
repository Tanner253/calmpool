// /replay: paste any pump.fun coin that trades on PumpSwap and watch its latest trades go through calm's fee rule.
// The box and the reading are coin-box.mjs, the replay is coin-replay.mjs, the words are coin-words.mjs, and the river,
// scrubber, trade in hand and table are /trade's own (shadow-player.mjs). No wallet, nothing signed. A coin's name
// comes from the chain: it is cleaned, and only ever set as text.
import { $, el, tween, reduced, exUrl } from './ui.mjs';
import { CA } from './launch.mjs';
import { replayCoin } from './coin-replay.mjs';
import { sayReplay, coinName, shareUrl, sandwichUrl, num, span } from './coin-words.mjs';
import { coinBox, DOWN, say, explorer as link } from './coin-box.mjs';
import { SHIPPED } from './shadow.mjs';
import { pace, feeText } from './shadow-river.mjs';
import { tapePlayer } from './shadow-player.mjs';

const q = (id) => $(`rp-${id}`);
const box = q('res'), state = $('sh-state');
let cur = null; // { mint, body, r, say, at }: what is on screen
let unseen = null;

const pl = tapePlayer({
  caption: (n) => `${num(n)} trades of ${cur.say.label}, newest first, under calm\u2019s ${cur.say.rule} rule`,
  note: (t) => (t.hop ? ' it was a step in a longer route, charged 0.05%.' : t.bps ? '' : ' pumpswap charged this one nothing.'),
});

const shares = (on) => { q('link').disabled = q('image').disabled = on || !cur; }; // they belong to the coin on screen
const explorer = (mint) => link(q('ex'), mint, exUrl('address', mint));
const paste = coinBox({
  base: '/replay', link: (mint) => shareUrl('', mint), go: 'replay', busy: shares, show, failed: fallback,
  read(body, mint, at) {
    const r = replayCoin(body), say = r && sayReplay(r, body);
    return say ? { mint, body, r, say, at, label: say.label } : r ? { error: 'too few of its trades can be counted yet. try again once it has traded more.' } : null;
  },
  pending(mint) { put('coin', mint === CA ? '$calm' : coinName({ mint }).label); put('name', mint === CA ? 'calm pool' : ''); explorer(mint); },
});
// calm itself, when its own answer did not come: the shorter tape /trade reads
async function fallback(current) {
  try {
    const b = await (await fetch('/api/gt/pump?tape=1', { signal: AbortSignal.timeout?.(20_000) })).json();
    const top = Math.max(...Object.keys(SHIPPED).map(Number)), slot = Math.min(...b.tape.rows.map((x) => x[b.tape.fields.indexOf('slot')]));
    const body = { state: 'ok', mint: CA, name: 'calm pool', symbol: 'calm', rule: { v: top, hex: SHIPPED[top] }, tape: b.tape, warm: { rows: [], open: slot, born: false } };
    const r = replayCoin(body), say = r && sayReplay(r, body);
    if (!current()) return;
    if (!say) throw new Error('too few');
    show({ mint: CA, body, r, say, at: Date.now() }, 'start');
    paste.shown(CA, say.label);
  } catch { if (current() && !cur) { state.replaceChildren(el('span', '', DOWN)); put('verdict', 'no replay just now.'); put('rest', ''); box.setAttribute('aria-busy', 'false'); } }
}

/* ── the result ── */
const put = (id, text) => { q(id).textContent = text; };
function show(next, how) {
  cur = next;
  const { r, say, body, mint } = cur;
  box.dataset.tone = say.hot ? 'hot' : 'calm';
  put('coin', say.label); put('name', say.name);
  explorer(mint); shares(false); box.classList.remove('wait');
  q('sand').href = sandwichUrl('', mint);
  // the headline
  const big = q('n'), n = Number(say.big.replaceAll(',', ''));
  big.classList.toggle('long', say.big.length > 6);
  big.parentNode.classList.toggle('two', say.big.length > 4); // on a phone the words under it from the start, not once it has counted up
  tween(big, n || 0, (v) => (n >= 0 ? num(Math.round(v)) : say.big), 900);
  put('of', say.of); put('verdict', `${say.verdict}.`); put('rest', say.rest);
  say.split.forEach((v, i) => { q('split').children[i].style.flexGrow = String(v); });
  q('split').lastElementChild.classList.toggle('all', say.split[2] === 1);
  // the medians, on one scale from zero
  const most = Math.max(say.calmPpm, say.pumpPpm);
  put('calm', say.calm); put('pump', say.pump); put('gap', say.gap);
  put('pump-k', say.paid ? 'pumpswap charged' : 'pumpswap charged, by trade');
  q('calm-b').style.setProperty('--low', `${((100 * say.calmLow) / say.calmPpm).toFixed(1)}%`); // a range: solid to its low end, fainter to its high one
  q('calm-b').style.width = `${Math.max(1, (100 * say.calmPpm) / most).toFixed(1)}%`; q('pump-b').style.width = `${Math.max(1, (100 * say.pumpPpm) / most).toFixed(1)}%`;
  // the top
  put('top', say.top); q('top').classList.toggle('red', say.topPpm > say.pumpPpm);
  const why = q('why');
  if (say.go < 0) why.textContent = say.why;
  else { const b = el('button', 'sh-link', say.why); b.type = 'button'; b.onclick = () => { pl.touched = true; pl.choose(say.go, { center: true }); $('sh-river').scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'center' }); }; why.replaceChildren(b); }
  meta();
  // the river
  unseen?.();
  pl.rv.pause(); pl.touched = false;
  pl.set(r.done, r.rule, r.sum, say.rates ? commonest(r.done) : say.pumpPpm, { scale: pace(r.done), rates: say.rates, calm: say.still, below: say.low });
  pl.ready();
  $('sh-storm').disabled = say.still;
  state.hidden = true; box.setAttribute('aria-busy', 'false');
  pl.choose(say.go >= 0 ? say.go : r.done.length - 1, { center: true, jump: true });
  const rv = pl.rv, end = r.done.length - 1;
  if (!reduced()) unseen = pl.seen(() => { if (pl.touched) return; if (say.still) rv.play(rv.width - 1100, Infinity, () => pl.choose(end)); else pl.storm(); });
  $('sh-river').setAttribute('aria-label', `${num(r.done.length)} pumpswap trades of ${say.label} over ${span(r.done.at(-1).t - r.done[0].t)}. under calm\u2019s rule the fee ran from ${feeText(Math.min(...r.done.map((x) => x.fee)))} to ${say.top}, against pumpswap\u2019s ${say.rates || say.pump}. use the slider below to step through the trades.`);
  document.title = how === 'start' ? TITLE : `${say.label} on calm\u2019s fee rule · fee replay`;
  if (how !== 'start') put('live', say.aloud);
}
const TITLE = document.title;
const commonest = (done) => { const m = new Map(); for (const x of done) m.set(x.bps, (m.get(x.bps) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1])[0][0] * 100; };
function meta() {
  if (!cur) return;
  const { say, r, body } = cur, ago = Date.now() / 1000 - r.sum.to;
  put('window', `${say.window}, the latest ${span(ago)} ago${say.warm ? `. ${say.warm}` : ''}`);
  put('rule', `calm\u2019s live rule, ${say.rule}`);
  q('old').hidden = !body.stale;
}
setInterval(() => { if (!document.hidden) meta(); }, 10_000);

/* ── sharing ── */
q('link').onclick = async (e) => {
  const b = e.currentTarget;
  if (!cur) return;
  fetch(`/api/gt/replay-card?mint=${cur.mint}`, { priority: 'low' }).catch(() => {}); // the link's preview, drawn before anyone asks: some sites look once and keep what they got
  try { await navigator.clipboard.writeText(shareUrl(location.origin, cur.mint)); say(b, 'copied ✓'); } catch { say(b, 'copy blocked'); }
};
q('image').onclick = async (e) => {
  const b = e.currentTarget, c = cur;
  if (!c) return;
  b.disabled = true;
  try {
    const { cardBlob, cardDate } = await import('./coin-card.mjs');
    const url = URL.createObjectURL(await cardBlob({ say: c.say, L: pl.rv.layout, date: cardDate(c.r.sum.to), mint: c.mint })), a = el('a');
    a.href = url; a.download = `calm-fee-replay-${c.mint.slice(0, 8)}.png`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    say(b, 'saved ✓');
  } catch { say(b, 'not saved'); }
  shares(box.classList.contains('busy'));
};

paste.start();
