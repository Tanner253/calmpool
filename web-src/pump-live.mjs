// $calm's market on pump.fun as the page reads it: one poll of /api/gt/pump shared by the header, the chart,
// the swap card, the deposit card and the price gap strip, so they never show two different readings.
import { ammOf, ammPrice, MAX_AGE } from './best-fill.mjs';

const EVERY = 30_000;
let one = null;
export function pumpLive() {
  if (one) return one;
  const subs = new Set();
  let got = 0, ageThen = 0;
  one = {
    state: 'loading', // 'loading' | 'ok' | 'error' (the last read failed; an earlier one may still stand)
    body: null, amm: null, px: null,
    /** seconds since the chain was read for this answer */
    age: () => (one.body ? ageThen + (Date.now() - got) / 1000 : Infinity),
    /** PumpSwap's pool, or null when there is none or the reading is too old to compare with */
    now: () => (one.amm && one.age() <= MAX_AGE ? one.amm : null),
    /** why there is nothing to compare with: 'loading' | 'missing' | 'old' | null */
    why: () => (one.now() ? null : one.amm ? 'old' : one.state === 'loading' ? 'loading' : 'missing'),
    on(fn) { subs.add(fn); if (one.state !== 'loading') fn(one); },
  };
  const read = async () => {
    try {
      const r = await fetch('/api/gt/pump');
      if (!r.ok) throw new Error(`pump ${r.status}`);
      const j = await r.json();
      // the answer's age: from the chain read to the answer (its Date), then the time an edge held it (Age)
      const date = Date.parse(r.headers.get('date') || '') / 1000;
      ageThen = Math.max(0, (Number.isFinite(date) ? date : Date.now() / 1000) - j.to, j.staleSec || 0) + (Number(r.headers.get('age')) || 0);
      got = Date.now();
      one.body = j;
      one.amm = j.source === 'pumpswap' && j.pool ? ammOf(j.pool) : null;
      one.px = one.amm ? ammPrice(one.amm) : null;
      one.state = 'ok';
    } catch { one.state = 'error'; }
    for (const f of subs) f(one);
  };
  read();
  setInterval(() => { if (!document.hidden) read(); }, EVERY);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - got > EVERY) read(); });
  return one;
}
