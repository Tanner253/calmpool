// Only the four editor fees travel in a link. Scores, identity, wallet and
// private claim receipts stay out of the URL, even when sharing from test mode.
import { decode, encode, fromHex, toHex, GENOME_LEN, MIN_FEE, MAX_FEE } from '../client/math.mjs';

const signals = [0, 200, 1000, 5000];

export function validPoints(points) {
  return Array.isArray(points) && points.length === signals.length &&
    signals.every((_, i) => Object.hasOwn(points, i) && Number.isInteger(points[i]) &&
      points[i] >= MIN_FEE && points[i] <= MAX_FEE && (i === 0 || points[i] >= points[i - 1]));
}

export function linkFor(origin, points) {
  if (!validPoints(points)) throw new TypeError('invalid fee curve');
  const url = new URL(origin);
  if (!['https:', 'http:'].includes(url.protocol)) throw new TypeError('invalid arena origin');
  return url.origin + '/arena#curve=' + points.join('-');
}

export function parseCurve(hash) {
  if (typeof hash !== 'string' || !/^#curve=[1-9]\d{2,5}(?:-[1-9]\d{2,5}){3}$/.test(hash)) return null;
  const points = hash.slice('#curve='.length).split('-').map(Number);
  return validPoints(points) ? points : null;
}

// API clients can submit other signal coordinates. Don't silently resample a
// leaderboard entry that the four handles cannot reproduce.
export function pointsFromRule(ruleHex) {
  if (typeof ruleHex !== 'string' || ruleHex.length !== GENOME_LEN * 2 || !/^[0-9a-f]+$/i.test(ruleHex)) return null;
  const g = decode(fromHex(ruleHex));
  if (!g || toHex(encode(g)) !== ruleHex.toLowerCase() || g.vol.some((p, i) => p.x !== signals[i])) return null;
  const points = g.vol.map((p) => p.y);
  return validPoints(points) ? points : null;
}

export function exactFee(ppm) {
  return (ppm / 10_000) + '%';
}

// The editor commits one change per gesture. Store whole snapshots because
// moving a handle can push its neighbours as well.
export function createTimeline(limit = 50) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('invalid undo limit');
  const past = [], future = [];
  function move(from, to, current) {
    if (!from.length || !validPoints(current)) return null;
    to.push(current.slice());
    return from.pop();
  }
  return {
    push(before, after) {
      if (!validPoints(before) || !validPoints(after) || before.every((p, i) => p === after[i])) return false;
      past.push(before.slice());
      if (past.length > limit) past.shift();
      future.length = 0;
      return true;
    },
    undo(current) { return move(past, future, current); },
    redo(current) { return move(future, past, current); },
    clear() { past.length = future.length = 0; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
  };
}
