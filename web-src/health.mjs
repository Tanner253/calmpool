// How fresh the live numbers are. The pool read behind "right now" is live, delayed or not
// answering; one small light beside the reading says which, and a tap lists every feed with the
// time of its last read. Past LATE_S the pages stop saying "right now"; past WAIT_S the light says the
// pool is not answering. It only tells: no button waits for it. Ages are the data's own: the time an answer sat in
// the edge cache or was served stale counts, so an old answer that arrives now is still old.
import { el } from './ui.mjs';

export const LATE_S = 30, WAIT_S = 60;
export const stateOf = (sec) => (sec >= WAIT_S ? 'off' : sec >= LATE_S ? 'late' : 'live');
export const ageSec = (asOf, now = Date.now()) => (asOf ? Math.max(0, Math.floor((now - asOf) / 1000)) : Infinity);
export const ageText = (s) => (!Number.isFinite(s) ? 'never' : s < 2 ? 'just now' : s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`);

/** The pool reading's state: 'live', 'late' or 'off'. A source with no health (the demo) is always live. */
export const poolState = (health, now) => (health ? stateOf(ageSec(health.asOf, now)) : 'live');
/** Seconds since the pool on screen was true on chain; 0 for the demo. */
export const poolAge = (src, now) => (src?.health ? ageSec(src.health.asOf, now) : 0);
/** "right now" while that is true, else when the pool was last read. */
export const whenText = (health, now) => (poolState(health, now) === 'live' ? 'right now' : `last read ${ageText(ageSec(health.asOf, now))}`);

/** The trades feed: 'ok' once it has been read, 'failed' or 'loading' while it never was. No sum or "no trades" stands on the last two. */
export const tradesState = (src) => { const f = src?.health?.feeds?.find((x) => x.id === 'trades'); return !f || f.asOf ? 'ok' : f.failed ? 'failed' : 'loading'; };
export const TRADES_SAY = { failed: 'the trades could not be read just now.', loading: 'reading the trades…' };

/** The light's own words. */
export function lightText(health, now) {
  const s = poolState(health, now), sec = ageSec(health.asOf, now);
  if (s === 'live') return health.slot ? `live · slot ${health.slot.toLocaleString('en-US')}` : 'live';
  if (health.updating) return 'updating…'; // the edge gave its old copy and is fetching a new one
  return s === 'late' ? `delayed ${sec} s` : 'not answering';
}
/** One feed's line: its age, and whether that is old for this feed (each is read at its own pace). */
export function feedLine(f, now) {
  const sec = ageSec(f.asOf, now);
  if (!f.asOf) return { state: f.failed ? 'off' : 'late', text: f.failed ? 'not answering' : 'reading…' };
  // the pool's line says what the light says; the others are only late once their own pace is missed
  const state = f.id === 'pool' ? stateOf(sec) : sec < f.late ? 'live' : f.failed ? 'off' : 'late';
  return { state, text: ageText(sec) };
}

const put = (e, t) => { if (e.textContent !== t) e.textContent = t; };
export const SAY = {
  live: 'the fee is read from the pool on solana every 15 seconds.',
  late: 'the pool has not been read for a while. the fee shown is from the last read.',
  off: 'the pool is not answering. every number shown is from the last read, swap and deposit quotes included. nothing on chain has changed because of this.',
};
let ids = 0;
/** The light: a button and the list it opens. paint(health) updates it in place, so focus stays put. */
export function light() {
  const box = el('div', 'dl'), b = el('button', 'dl-b'), t = el('span', 'dl-t'), p = el('div', 'dl-p'), say = el('p', 'dl-say'), ul = el('ul', 'dl-l');
  box.setAttribute('aria-live', 'off'); // the ages tick: read them on demand, never out loud
  b.type = 'button';
  p.id = `dl-${++ids}`; p.hidden = true;
  b.setAttribute('aria-expanded', 'false'); b.setAttribute('aria-controls', p.id);
  b.append(el('i', 'dl-dot'), t, el('span', 'vh', ', show when each number was last read'));
  p.append(say, ul);
  box.append(b, p);
  const rows = new Map();
  let h = null;
  const open = (on) => { p.hidden = !on; b.setAttribute('aria-expanded', String(on)); if (on && h) list(); };
  b.addEventListener('click', () => open(p.hidden));
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !p.hidden) { open(false); b.focus(); } });
  document.addEventListener('click', (e) => { if (!p.hidden && !box.contains(e.target)) open(false); });
  function list() {
    put(say, h.updating && poolState(h) !== 'live' ? 'reading the pool again.' : SAY[poolState(h)]);
    for (const f of h.feeds || []) {
      let r = rows.get(f.id);
      if (!r) {
        const li = el('li'), v = el('b');
        li.append(el('i', 'dl-dot'), el('span', '', f.name), v);
        ul.append(li);
        rows.set(f.id, (r = { li, v }));
      }
      const l = feedLine(f);
      r.li.dataset.state = l.state;
      put(r.v, l.text);
    }
  }
  return {
    el: box,
    paint(health) {
      h = health;
      box.dataset.state = poolState(h);
      put(t, lightText(h));
      if (!p.hidden) list();
    },
  };
}

// a change of state is said once, for screen readers, and set on the page for its styles
let shown = null, voice = null;
export function markPage(health) {
  const s = poolState(health);
  if (s === shown) return s;
  document.documentElement.dataset.feed = s;
  if (shown !== null) {
    if (!voice) { voice = el('p', 'vh'); voice.setAttribute('role', 'status'); document.body.append(voice); }
    voice.textContent = s === 'live' ? 'the pool is live again.' : SAY[s];
  }
  shown = s;
  return s;
}
