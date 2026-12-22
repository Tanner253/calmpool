// The plain words on /arena: what a round is, what a result means in money, the three curves to start
// from, and the way into a phone's wallet app with the drawn curve kept. No DOM, so the tests share it.
import { linkFor } from './arena-remix.mjs';

/** Three places to start: the fee when quiet, and after 1%, 5% and 25% moves (ppm). */
export const STARTS = [
  { id: 'gentle', say: 'stays low, tops out at 3%', points: [500, 1500, 10_000, 30_000] },
  { id: 'balanced', say: 'climbs as the market moves', points: [800, 8000, 40_000, 90_000] },
  { id: 'harsh', say: 'jumps early, 10% in a storm', points: [1000, 20_000, 80_000, 100_000] },
];

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const two = (n) => String(n).padStart(2, '0');
/** "dec 21, 11:42 utc" */
export const utcText = (iso) => {
  const d = new Date(iso);
  return iso && Number.isFinite(+d) ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} utc` : null;
};

export const FRESH_MS = 3 * 3600_000;
/** What a round is scored on. A round is a saved snapshot, so only one just saved is "the last N hours". */
export function roundText({ cycle, at, hours }, now = Date.now()) {
  const when = utcText(at), age = now - Date.parse(at);
  const span = hours ? `${when && age >= 0 && age < FRESH_MS ? 'the last ' : ''}${hours} hours of real prices` : 'real prices';
  return [Number.isFinite(cycle) ? `round ${cycle}` : null, when ? `${span}, saved ${when}` : span, 'every curve this round is scored on the same trades'].filter(Boolean).join(' \u00b7 ');
}

/** bps a day as dollars a day on $1,000: 1 basis point of $1,000 is $0.10. */
export function perThousand(bps) {
  const v = Math.abs(bps) / 10;
  return v === 0 ? '$0.00' : v < 0.005 ? 'under $0.01' : `$${v.toFixed(2)}`;
}

/** A result in plain words. `gap` and `margin` in bps a day, against live version `version`. */
export function resultText({ gap, margin, version, pass }) {
  const ai = `v${version}`;
  const head = pass ? `your curve beats ${ai}` : gap > 0 ? `better than ${ai}, but not by enough` : gap === 0 ? `level with ${ai}` : `${ai} still does better`;
  const than = gap === 0 ? `the same as with ${ai}` : `${gap > 0 ? 'more' : 'less'} a day for every $1,000 in the pool than with ${ai}`;
  return { head, than, bar: `the bar is ${perThousand(margin)} more a day` };
}

/** Links that open this page, with the curve on screen, inside a phone's wallet app. */
export function walletAppLinks(origin, points) {
  const to = encodeURIComponent(linkFor(origin, points)), ref = encodeURIComponent(new URL(origin).origin);
  return [['phantom', 'https://phantom.app/ul/browse/'], ['solflare', 'https://solflare.com/ul/v1/browse/']]
    .map(([name, base]) => ({ name, href: `${base}${to}?ref=${ref}` }));
}
