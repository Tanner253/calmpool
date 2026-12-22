// the paste box that /replay and /sandwich share: a coin address or link goes in, /api/gt/replay's answer for that coin
// comes back, and the page around it draws it. Everything about asking is here: what a paste is (coin-words.mjs), the
// line under the box, waiting and trying again, the coins already looked at, the address bar and the example chips.
// The newest ask always wins. No wallet, nothing signed. Ids: rp-form, rp-input, rp-go, rp-msg, rp-water, rp-try and
// rp-res, the result it is busy about (one box a page).
import { $, el, reduced } from './ui.mjs';
import { CA } from './launch.mjs';
import { isAddress, EXAMPLES } from './coin-replay.mjs';
import { readPaste, coinName, coinIn, PASTE_MAX } from './coin-words.mjs';
import { tide } from './tide.mjs';

const FRESH = 120_000; // the API keeps an answer this long too
const STEPS = [[0, 'finding the coin and its pool…'], [900, 'reading its latest trades on pumpswap…'], [3000, 'a busy one. reading further back…'], [7000, 'still reading. a busy coin takes a few seconds…']];
export const DOWN = 'the trades could not be read just now. try again in a minute.';

/**
 * base: the page's own address; link(mint): a coin's address on it; go: the button's word.
 * read(body, mint, at) turns a good answer into what the page draws: { label, ... }, or { error } when there is too little in
 * it, or null when it cannot be read. show(view, how) draws it. how: 'paste' (asked for here), 'link' (the address bar),
 * 'start' (calm on opening: it leaves the line under the box alone).
 * busy(on): a read began or ended. pending(mint): whose answer is on its way while nothing is on screen yet.
 * failed(current): calm itself could not be read on opening; current() says whether that still matters.
 * words: { state: what to say } where the API's own line speaks of the other page. waits(text): a first read, which says
 * nothing under the box, is taking a while; the text is what a paste would have been told by now.
 */
export function coinBox({ base, link, go: word, read, show, busy: onBusy = () => {}, pending, failed, words = {}, waits = null }) {
  const q = (id) => $(`rp-${id}`);
  const box = q('res'), input = q('input'), msg = q('msg');
  const TIP = msg.textContent;
  const water = tide(q('water'), q('try'));
  let cur = null; // { mint, label }: what is on screen
  let turn = 0, ctl = null, steps = [];
  const kept = new Map(); // mint -> { body, at }: the coins looked at on this visit

  /* ── the line under the box ── */
  function tell(kind, text, { label = '', act = null } = {}) {
    msg.dataset.kind = kind;
    const line = el('span');
    if (label) { const b = el('b'); b.append(el('bdi', '', label)); line.append(b, ' '); }
    line.append(text);
    if (act) { const b = el('button', 'sh-link', act.text); b.type = 'button'; b.onclick = act.go; line.append(' ', b); }
    msg.replaceChildren(line);
  }
  function busy(on, quiet = false) {
    onBusy(on);
    steps.forEach(clearTimeout); steps = [];
    box.setAttribute('aria-busy', String(on)); box.classList.toggle('busy', on); q('form').classList.toggle('busy', on);
    q('go').textContent = on ? 'reading…' : word;
    if (on && quiet && waits) steps = STEPS.map(([ms, t]) => setTimeout(() => waits(t), Math.max(1200, ms)));
    if (on && !quiet) { water.read(); steps = STEPS.map(([ms, t]) => setTimeout(() => tell('read', t), ms)); }
  }
  /** The box and the line under it, when they are out of view: an answer nobody sees is no answer. */
  function toForm() {
    const y = msg.getBoundingClientRect();
    if (y.top < 70 || y.bottom > innerHeight) q('form').scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
  }
  const toResult = () => { const y = box.getBoundingClientRect().top; if (y < 0 || y > innerHeight * 0.5) box.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' }); };

  /* ── one coin ── */
  async function ask(mint, signal) {
    const r = await fetch(`/api/gt/replay?mint=${mint}`, { signal });
    const b = await r.json().catch(() => null);
    return b && typeof b.state === 'string' ? b : { state: 'down' };
  }
  const pause = (ms, signal) => new Promise((ok, no) => { const t = setTimeout(ok, ms); signal.addEventListener('abort', () => { clearTimeout(t); no(signal.reason); }, { once: true }); });

  /** Read a coin and show it. The newest call wins: an older read is dropped, and whatever it brings back is never shown. */
  async function look(mint, how = 'paste', note = '') {
    const my = ++turn;
    ctl?.abort();
    const mine = ctl = new AbortController(), limit = setTimeout(() => mine.abort(), 25_000);
    const old = kept.get(mint);
    let answer = old && Date.now() - old.at < FRESH ? old.body : null;
    const quiet = how === 'start';
    busy(!answer, quiet);
    if (!cur) pending(mint);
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
      await new Promise((ok) => setTimeout(ok, 0)); // let the last words paint: the maths takes a moment
      if (my !== turn) return;
      const at = kept.get(mint)?.body === answer ? kept.get(mint).at : Date.now(), view = read(answer, mint, at);
      if (view && !view.error) {
        busy(false);
        kept.set(mint, { body: answer, at });
        if (kept.size > 12) kept.delete(kept.keys().next().value);
        cur = { mint, label: view.label };
        show(view, how);
        if (quiet) return;
        water.done();
        tell('tip', note || (answer.stale ? 'the chain is slow just now, so this is the last good copy.' : how === 'link' ? 'paste your own coin. no wallet, read only.' : 'done. paste another any time.'));
        if (how === 'paste') { address(mint); toResult(); }
        return;
      }
      answer = view ? { ...answer, state: 'quiet', error: view.error } : { state: 'down' };
    }
    busy(false);
    if (quiet) { failed(() => my === turn); return; }
    water.no();
    const again = ['busy', 'down', 'gapped'].includes(answer.state) ? { text: 'try again', go: () => look(mint, how) } : null;
    tell('no', `${words[answer.state] || (answer.error ? answer.error.slice(0, 200) : DOWN)}${mint === (cur?.mint || CA) ? '' : ` below is ${cur?.label || '$calm'}.`}`, { label: answer.symbol || answer.name ? `${coinName({ ...answer, mint }).label}:` : '', act: again });
    toForm();
    if (!cur) look(CA, 'start');
  }

  /* ── the address bar ── */
  const linked = () => coinIn(location);
  const address = (mint) => { if (linked() !== mint) history.pushState(null, '', link(mint)); };
  async function arrive() {
    const c = linked();
    if (c == null) input.value = '';
    if (c == null || isAddress(c)) {
      if (c && location.pathname !== link(c).split('?')[0]) history.replaceState(null, '', link(c)); // an old link: the bar shows the one whose preview is this coin's
      const want = c ?? CA;
      if (cur?.mint !== want) look(want, c == null ? 'start' : 'link');
      else drop(); // it is on screen: whatever else was being read is not wanted any more
      return;
    }
    history.replaceState(null, '', base); // not an address: do not keep it in the bar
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

  return {
    /** Something was shown that did not come through here (a page's own stand-in for calm). */
    shown(mint, label) { cur = { mint, label }; },
    get empty() { return !cur; },
    /** Begin: whatever was pasted before this script had loaded, or the coin in the address bar, or calm. */
    start() { if (input.value.trim()) go(input.value); else arrive(); },
  };
}
/** A button that answers in its own place for a moment: "copied ✓". */
export const say = (b, text) => { b.dataset.t ??= b.textContent; b.textContent = text; clearTimeout(b.t); b.t = setTimeout(() => { b.textContent = b.dataset.t; }, 1800); };
/** A coin's address as a link to the explorer. */
export const explorer = (a, mint, href) => { a.href = href; a.replaceChildren(`${mint.slice(0, 4)}…${mint.slice(-4)} ↗`, el('span', 'rp-sr', ' on the solana explorer')); };
