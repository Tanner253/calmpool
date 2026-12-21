// Local-only iCalendar export. Solana timestamps are whole UTC seconds.
// Use the snapshot's network clock, never the browser's clock or time zone.
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { isAddress as validKey } from './holder-core.mjs';

const stakeURL = 'https://www.calmpool.fun/stake';
const requireValid = ok => { if (!ok) throw new TypeError('invalid devnet unlock data'); };

function utc(s) {
  requireValid(typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.000)?Z$/.test(s));
  const ms = Date.parse(s);
  requireValid(Number.isFinite(ms) && new Date(ms).toISOString() === s.slice(0, 19) + '.000Z');
  return ms;
}
const stamp = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace('.000Z', 'Z');

/** Return a complete .ics file or '' when there are no future locks. Invalid snapshots throw. */
export function unlockCalendar(positions, chainTime) {
  requireValid(Array.isArray(positions));
  if (!positions.length) return ''; // The API omits chainTime when the wallet has no positions.
  const now = utc(chainTime), seen = new Set(), events = [];
  for (const p of positions) {
    requireValid(validKey(p?.position) && !seen.has(p.position));
    seen.add(p.position);
    requireValid(typeof p.amountRaw === 'string' && /^[1-9]\d{0,19}$/.test(p.amountRaw) && BigInt(p.amountRaw) < (1n << 64n));
    const start = utc(p.start), at = utc(p.unlock), end = at + 15 * 60_000;
    // Positions retain their original terms, including legacy 90-day locks.
    requireValid(Number.isInteger(p.days) && p.days >= 1 && p.days <= 3650 && at - start === p.days * 86_400_000);
    requireValid(start <= now && p.unlocked === (at <= now) && new Date(end).getUTCFullYear() <= 9999);
    if (p.unlocked) continue;
    // The same position can be exported repeatedly. Only an opaque digest leaves the page.
    const digest = sha256(utf8ToBytes('calm/devnet/unlock/' + p.position + '/' + start));
    events.push({ at, end, days: p.days, uid: bytesToHex(digest.subarray(0, 24)) });
  }
  if (!events.length) return '';
  events.sort((a, b) => a.at - b.at || a.uid.localeCompare(b.uid));
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Calm//Solana Devnet Unlocks//EN', 'CALSCALE:GREGORIAN'];
  for (const { at, end, days, uid } of events) {
    // All content lines are ASCII and at most 75 octets. The indented URL
    // continues DESCRIPTION so calendar clients can also show it in Notes.
    lines.push('BEGIN:VEVENT', 'UID:' + uid + '@calmpool.fun', 'DTSTAMP:' + stamp(now),
      'DTSTART:' + stamp(at), 'DTEND:' + stamp(end),
      'SUMMARY:' + days + '-day test $calm unlock (Solana devnet)',
      'DESCRIPTION:Test tokens only. Withdraw manually on Solana devnet.\\n', ' ' + stakeURL,
      'URL:' + stakeURL, 'CLASS:PRIVATE', 'TRANSP:TRANSPARENT',
      'BEGIN:VALARM', 'TRIGGER:PT0S', 'ACTION:DISPLAY',
      'DESCRIPTION:Test $calm unlock on Solana devnet. Withdraw manually.',
      'END:VALARM', 'END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR', ''].join('\r\n');
}
