// /replay: paste any pump.fun coin that trades on PumpSwap and watch its latest trades go through calm's fee rule.
// The trades come from /api/gt/replay, the replay is coin-replay.mjs, the words are coin-words.mjs, and the river,
// scrubber, trade in hand and table are /trade's own (shadow-player.mjs). No wallet, nothing signed. A coin's name
// comes from the chain: it is cleaned, and only ever set as text.
import { $, el, tween, reduced, exUrl } from './ui.mjs';
import { CA } from './launch.mjs';
import { replayCoin, isAddress, EXAMPLES } from './coin-replay.mjs';
import { readPaste, sayReplay, coinName, shareUrl, coinIn, num, span, PASTE_MAX } from './coin-words.mjs';
import { SHIPPED } from './shadow.mjs';
import { pace, feeText } from './shadow-river.mjs';
import { tapePlayer } from './shadow-player.mjs';
import { tide } from './tide.mjs';

const q = (id) => $(`rp-${id}`);
const box = q('res'), input = q('input'), msg = q('msg'), state = $('sh-state');
const TIP = msg.textContent, FRESH = 120_000; // the API keeps an answer this long too
const water = tide(q('water'), q('try'));
let cur = null; // { mint, body, r, say, at }: what is on screen
let turn = 0, ctl = null, steps = [], unseen = null;
const kept = new Map(); // mint -> { body, at }: the coins looked at on this visit

const pl = tapePlayer({
  caption: (n) => `${num(n)} trades of ${cur.say.label}, newest first, under calm\u2019s ${cur.say.rule} rule`,
  note: (t) => (t.hop ? ' it was a step in a longer route, charged 0.05%.' : t.bps ? '' : ' pumpswap charged this one nothing.'),
});

/* ── the line under the box ── */
function tell(kind, text, { label = '', act = null } = {}) {
  msg.dataset.kind = kind;
  const line = el('span');
  if (label) { const b = el('b'); b.append(el('bdi', '', label)); line.append(b, ' '); }
  line.append(text);
  if (act) { const b = el('button', 'sh-link', act.text); b.type = 'button'; b.onclick = act.go; line.append(' ', b); }
  msg.replaceChildren(line);
}
const STEPS = [[0, 'finding the coin and its pool…'], [900, 'reading its latest trades on pumpswap…'], [3000, 'a busy one. reading further back…'], [7000, 'still reading. a busy coin takes a few seconds…']];
const shares = (on) => { q('link').disabled = q('image').disabled = on || !cur; }; // they belong to the coin on screen
function busy(on, quiet = false) {
  shares(on);
  steps.forEach(clearTimeout); steps = [];
  box.setAttribute('aria-busy', String(on)); box.classList.toggle('busy', on); q('form').classList.toggle('busy', on);
  q('go').textContent = on ? 'reading…' : 'replay';
  if (on && !quiet) { water.read(); steps = STEPS.map(([ms, t]) => setTimeout(() => tell('read', t), ms)); }
}

/** The box and the line under it, when they are out of view: an answer nobody sees is no answer. */
function toForm() {
  const y = msg.getBoundingClientRect();
  if (y.top < 70 || y.bottom > innerHeight) q('form').scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
}
/** Whose replay is on its way, while nothing is on screen yet. */
function pending(mint) {
  if (cur) return;
  put('coin', mint === CA ? '$calm' : coinName({ mint }).label); put('name', mint === CA ? 'calm pool' : '');
  explorer(mint);
}
const explorer = (mint) => { const a = q('ex'); a.href = exUrl('address', mint); a.replaceChildren(`${mint.slice(0, 4)}…${mint.slice(-4)} ↗`, el('span', 'rp-sr', ' on the solana explorer')); };

/* ── one coin ── */
async function ask(mint, signal) {
  const r = await fetch(`/api/gt/replay?mint=${mint}`, { signal });
  const b = await r.json().catch(() => null);
  return b && typeof b.state === 'string' ? b : { state: 'down' };
}
const pause = (ms, signal) => new Promise((ok, no) => { const t = setTimeout(ok, ms); signal.addEventListener('abort', () => { clearTimeout(t); no(signal.reason); }, { once: true }); });
const DOWN = 'the trades could not be read just now. try again in a minute.';

/** Read a coin and show it. how: 'paste' (asked for here), 'link' (the address bar), 'start' (calm on opening: it
 *  leaves the line under the box alone). The newest call wins: an older read is dropped, and whatever it brings back is never shown. */
async function look(mint, how = 'paste', note = '') {
  const my = ++turn;
  ctl?.abort();
  const mine = ctl = new AbortController(), limit = setTimeout(() => mine.abort(), 25_000);
  const old = kept.get(mint);
  let answer = old && Date.now() - old.at < FRESH ? old.body : null;
  const quiet = how === 'start';
  busy(!answer, quiet);
  pending(mint);
  if (!answer && how === 'paste') toForm();
  try {
    if (!answer) {
      answer = await ask(mint, mine.signal);
      for (let k = 0; k < 3 && answer.state === 'busy' && answer.retryAfter <= 6; k++) { await pause(answer.retryAfter * 1000, mine.signal); answer = await ask(mint, mine.signal); }
    }
  } catch { answer = { state: 'down' }; } finally { clearTimeout(limit); }
  if (my !== turn) return; // a newer paste took over
  if (answer.state === 'not-token' && isAddress(answer.coin) && answer.coin !== mint) { look(answer.coin, how, 'that was the coin\u2019s pool, so this is the coin itself.'); return; }
  if (answer.state === 'ok') {
    await new Promise((ok) => setTimeout(ok, 0)); // let the last words paint: the replay takes a moment
    if (my !== turn) return;
    const r = replayCoin(answer), say = r && sayReplay(r, answer);
    if (say) {
      busy(false);
      if (kept.get(mint)?.body !== answer) kept.set(mint, { body: answer, at: Date.now() });
      if (kept.size > 12) kept.delete(kept.keys().next().value);
      show({ mint, body: answer, r, say, at: kept.get(mint).at }, how);
      if (quiet) return;
      water.done();
      tell('tip', note || (answer.stale ? 'the chain is slow just now, so this is the last good copy.' : how === 'link' ? 'paste your own coin. no wallet, read only.' : 'done. paste another any time.'));
      if (how === 'paste') { address(mint); toResult(); }
      return;
    }
    answer = r ? { ...answer, state: 'quiet', error: 'too few of its trades can be counted yet. try again once it has traded more.' } : { state: 'down' };
  }
  busy(false);
  if (quiet) { fallback(my); return; }
  water.no();
  const again = ['busy', 'down', 'gapped'].includes(answer.state) ? { text: 'try again', go: () => look(mint, how) } : null;
  tell('no', `${answer.error ? answer.error.slice(0, 200) : DOWN}${mint === (cur?.mint || CA) ? '' : ` below is ${cur?.say.label || '$calm'}.`}`, { label: answer.symbol || answer.name ? `${coinName({ ...answer, mint }).label}:` : '', act: again });
  toForm();
  if (!cur) look(CA, 'start');
}
// calm itself, when its own answer did not come: the shorter tape /trade reads
async function fallback(my) {
  try {
    const b = await (await fetch('/api/gt/pump?tape=1', { signal: AbortSignal.timeout?.(20_000) })).json();
    const top = Math.max(...Object.keys(SHIPPED).map(Number)), slot = Math.min(...b.tape.rows.map((x) => x[b.tape.fields.indexOf('slot')]));
    const body = { state: 'ok', mint: CA, name: 'calm pool', symbol: 'calm', rule: { v: top, hex: SHIPPED[top] }, tape: b.tape, warm: { rows: [], open: slot, born: false } };
    const r = replayCoin(body), say = r && sayReplay(r, body);
    if (my !== turn) return;
    if (!say) throw new Error('too few');
    show({ mint: CA, body, r, say, at: Date.now() }, 'start');
  } catch { if (my === turn && !cur) { state.replaceChildren(el('span', '', DOWN)); put('verdict', 'no replay just now.'); put('rest', ''); box.setAttribute('aria-busy', 'false'); } }
}

/* ── the result ── */
const put = (id, text) => { q(id).textContent = text; };
function show(next, how) {
  cur = next;
  const { r, say, body, mint } = cur;
  box.dataset.tone = say.hot ? 'hot' : 'calm';
  put('coin', say.label); put('name', say.name);
  explorer(mint); shares(false); box.classList.remove('wait');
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
const toResult = () => { const y = box.getBoundingClientRect().top; if (y < 0 || y > innerHeight * 0.5) box.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' }); };

/* ── the address bar ── */
const linked = () => coinIn(location);
const address = (mint) => { if (linked() !== mint) history.pushState(null, '', shareUrl('', mint)); };
async function arrive() {
  const c = linked();
  if (c == null) input.value = '';
  if (c == null || isAddress(c)) {
    if (c && location.pathname !== shareUrl('', c)) history.replaceState(null, '', shareUrl('', c)); // an old link: the bar shows the one whose preview is this coin's
    const want = c ?? CA;
    if (cur?.mint !== want) look(want, c == null ? 'start' : 'link');
    else drop(); // it is on screen: whatever else was being read is not wanted any more
    return;
  }
  history.replaceState(null, '', '/replay'); // not an address: do not keep it in the bar
  const p = await readPaste(c);
  if (p.mint) { look(p.mint, 'paste'); return; }
  look(CA, 'start'); tell('no', 'that link has no coin address in it. paste one here.');
}
const drop = () => { turn++; ctl?.abort(); busy(false); };
addEventListener('popstate', () => { asked++; last = ''; input.value = ''; water.done(); tell('tip', TIP); arrive(); }); // the old line was about another coin

/* ── the box ── */
let last = '';
let asked = 0;
async function go(text) {
  const my = ++asked, p = await readPaste(text);
  if (my !== asked) return;
  if (p.mint) { last = p.mint; look(p.mint); return; }
  drop(); // the paste replaces whatever was being read, even when it is no coin
  if (p.secret) input.value = '';
  water.no(); tell('no', p.why); toForm();
  if (!cur) look(CA, 'start');
}
q('form').addEventListener('submit', (e) => { e.preventDefault(); go(input.value); });
const pasted = (e) => {
  const t = e.clipboardData?.getData('text/plain');
  if (!t?.trim()) return;
  e.preventDefault();
  input.value = t.trim().slice(0, PASTE_MAX);
  go(input.value);
};
input.addEventListener('paste', pasted);
input.addEventListener('focus', () => input.select()); // the next paste replaces the last one
// a paste anywhere on the page is meant for the box
document.addEventListener('paste', (e) => { if (e.target !== input && !e.target.closest?.('input, textarea, dialog, [contenteditable]')) pasted(e); });
// dropped, dictated or filled in by the keyboard: once a whole address is there, start
input.addEventListener('input', async () => {
  const v = input.value;
  if (msg.dataset.kind === 'no') tell('tip', TIP);
  const p = v.trim().length > 31 ? await readPaste(v) : {};
  if (input.value !== v) return;
  if (p.secret) go(v); else if (p.mint && p.mint !== last) go(v);
});
// for a visitor with no address at hand. Named by ticker: a size could change, a name does not
const TRY = [['$calm', CA], ...EXAMPLES];
q('try').append(...TRY.map(([t, mint]) => { const b = el('button', 'chip', t); b.type = 'button'; b.onclick = () => { input.value = ''; last = mint; look(mint); }; return b; }));

/* ── sharing ── */
const say = (b, text) => { b.dataset.t ??= b.textContent; b.textContent = text; clearTimeout(b.t); b.t = setTimeout(() => { b.textContent = b.dataset.t; }, 1800); };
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

if (input.value.trim()) go(input.value); else arrive(); // pasted before this script had loaded
