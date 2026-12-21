// Synthetic public data. The calendar module uses no wallet, DOM or RPC.
import assert from 'node:assert/strict';
import test from 'node:test';
import { base58 } from '../client/state.mjs';
import { unlockCalendar } from '../web-src/unlock-calendar.mjs';

const now = '2026-12-25T21:06:31.000Z';
const lock = (n = 1, days = 7) => {
  const start = '2026-12-21T21:06:44.000Z';
  return {
    position: base58(new Uint8Array(32).fill(n)), amountRaw: '734561238417', days, start,
    unlock: new Date(Date.parse(start) + days * 86_400_000).toISOString(), unlocked: false,
  };
};
const previous = { ...lock(4), start: '2026-12-18T21:06:31.000Z', unlock: now, unlocked: true };
const uid = file => file.match(/^UID:(.+)$/m)[1];

test('RFC 5545 framing, manual withdrawal details and a 15-minute UTC event with a display alarm', () => {
  const file = unlockCalendar([lock()], now);
  assert(file.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:'));
  assert(file.endsWith('END:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n'));
  assert(!/[\n\r]/.test(file.replaceAll('\r\n', '')));
  for (const line of file.split('\r\n')) assert(Buffer.byteLength(line) <= 75, line);
  const lines = file.replaceAll('\r\n ', '').split('\r\n');
  assert(lines.includes('DTSTAMP:20261225T210631Z'));
  assert(lines.includes('DTSTART:20261228T210644Z'));
  assert(lines.includes('DTEND:20261228T212144Z'));
  assert(lines.includes('URL:https://www.calmpool.fun/stake'));
  assert(lines.some(x => /^DESCRIPTION:.*[Ww]ithdraw manually.*\\nhttps:\/\/www.calmpool.fun\/stake$/.test(x)));
  assert(lines.includes('SUMMARY:7-day test $calm unlock (Solana devnet)'));
  assert.deepEqual(lines.slice(lines.indexOf('BEGIN:VALARM'), lines.indexOf('END:VALARM') + 1), [
    'BEGIN:VALARM', 'TRIGGER:PT0S', 'ACTION:DISPLAY',
    'DESCRIPTION:Test $calm unlock on Solana devnet. Withdraw manually.', 'END:VALARM',
  ]);
});

test('chronological order preserves current terms and legacy 90-day positions without mutating input', () => {
  const input = Object.freeze([lock(3, 90), previous, lock(1, 14), lock(2, 30), lock(5, 7)].map(Object.freeze));
  const file = unlockCalendar(input, now);
  assert.deepEqual(file.match(/^DTSTART:.+$/gm), [
    'DTSTART:20261228T210644Z', 'DTSTART:20270104T210644Z', 'DTSTART:20270120T210644Z', 'DTSTART:20270321T210644Z',
  ]);
  assert.equal((file.match(/BEGIN:VALARM/g) || []).length, 4);
  assert.equal(file, unlockCalendar([...input].reverse(), now));
  assert(file.includes('SUMMARY:90-day test $calm'));
});

test('network time is authoritative down to the exact second, even across a leap day', () => {
  const p = { ...lock(), start: '2028-02-22T23:59:59Z', unlock: '2028-02-29T23:59:59Z' };
  const before = unlockCalendar([p], '2028-02-29T23:59:58Z');
  assert(before.includes('DTEND:20280301T001459Z'));
  assert.equal(unlockCalendar([{ ...p, unlocked: true }], p.unlock), '');
  assert.equal(unlockCalendar([previous], now), '');
  assert.equal(unlockCalendar([], undefined), '');
  assert.throws(() => unlockCalendar([p], p.unlock), TypeError);
  assert.throws(() => unlockCalendar([{ ...p, unlocked: true }], p.start), TypeError);
});

test('UIDs are opaque and stable per position, including different locks ending together', () => {
  const one = { ...lock(), id: '762864354785', owner: lock(2).position, name: 'not public\r\nATTENDEE:injected' };
  const file = unlockCalendar([one], now);
  for (const value of [one.position, one.id, one.owner, one.amountRaw, one.name, 'ATTENDEE']) assert(!file.includes(value));
  assert.match(uid(file), /^[0-9a-f]{48}@calmpool\.fun$/);
  assert.equal(uid(file), uid(unlockCalendar([lock()], '2026-12-26T12:34:00Z')));
  assert.notEqual(uid(file), uid(unlockCalendar([lock(2)], now)));
  const sameTime = unlockCalendar([one, lock(2)], now);
  assert.equal(new Set(sameTime.match(/^UID:.+$/gm)).size, 2);
  assert.equal(sameTime, unlockCalendar([lock(2), one], now));
});

test('bad keys, duplicate entries, inconsistent timestamps and malformed data fail the entire export', () => {
  assert.throws(() => unlockCalendar([previous, previous], now), TypeError);
  assert.throws(() => unlockCalendar([lock(), lock()], now), TypeError);
  assert.throws(() => unlockCalendar(null, now), TypeError);
  assert.throws(() => unlockCalendar(Array(1), now), TypeError);
  for (const position of [null, '', '1'.repeat(31), '1'.repeat(33), 'z'.repeat(44), '0'.repeat(44), lock().position + '\r\nURL:bad']) {
    assert.throws(() => unlockCalendar([{ ...lock(), position }], now), TypeError);
  }
  for (const time of [undefined, '', '2026-12-25', '2026-12-25T21:06:31+00:00', '2026-12-25T21:06:31.001Z', '2026-02-29T00:00:00Z', now + '\r\n']) {
    assert.throws(() => unlockCalendar([lock()], time), TypeError);
  }
  for (const patch of [{ days: 8 }, { days: '7' }, { days: 7.5 }, { unlocked: 0 }, { unlocked: true },
    { start: '2026-12-26T21:06:44Z', unlock: '2027-01-02T21:06:44Z' }, { unlock: lock().unlock + '\nEND:VEVENT' }]) {
    assert.throws(() => unlockCalendar([lock(2), { ...lock(), ...patch }], now), TypeError);
  }
});

test('exact positive u64 amounts are validated and are never written to the calendar', () => {
  for (const amountRaw of ['1', '18446744073709551615']) {
    assert.equal(unlockCalendar([{ ...lock(), amountRaw }], now), unlockCalendar([lock()], now));
  }
  for (const amountRaw of ['0', '01', 1, NaN, '1.2', '+1', '-1', '1e8', '18446744073709551616', '1\nBEGIN:VALARM']) {
    assert.throws(() => unlockCalendar([{ ...lock(), amountRaw }], now), TypeError);
  }
});
