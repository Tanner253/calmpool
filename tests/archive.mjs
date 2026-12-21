// The market archive (engine/archive.mjs): append-only day files, dedupe, gap records, gzipped days.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const dir = mkdtempSync(join(tmpdir(), 'eidos-archive-'));
process.env.EIDOS_ARCHIVE_DIR = dir;
process.env.EIDOS_ARCHIVE_BACKUP = join(dir, '..', `${dir.split(/[\\/]/).pop()}-backup`);
const A = await import('../engine/archive.mjs');

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log(`  FAIL ${m}`); } };

const T0 = Date.UTC(2026, 11, 1) / 1000; // 1 Dec 2026, 00:00 UTC
const candles = (a, b) => { const out = []; for (let t = a; t <= b; t += 60) out.push([t, 1, 1.1, 0.9, 1, 5]); return out; };
const set = (from, to, trades = []) => ({ id: 'mk', name: 'MK / SOL', tvlUsd: 1, vol24Usd: 1, quoteUsd: 1, feeRef: 3000, fetchedAt: to, coverFrom: from, candles: candles(from, to), trades });

// first fetch: 1 Dec 22:00 to 2 Dec 02:00, across midnight
let r = A.archiveSet(set(T0 + 22 * 3600, T0 + 26 * 3600, [{ id: 'x1', t: T0 + 23 * 3600, usd: 5, side: 'buy' }]), { now: T0 + 26 * 3600 });
ok(r.added === 241 + 1, `first fetch adds every candle and the trade (${r.added})`);
ok(readdirSync(join(dir, 'mk')).filter((f) => f.endsWith('.jsonl')).length === 2, 'records land in their UTC day files');

// an overlapping fetch adds only what is new
r = A.archiveSet(set(T0 + 25 * 3600, T0 + 27 * 3600, [{ id: 'x1', t: T0 + 23 * 3600, usd: 5, side: 'buy' }, { id: 'x2', t: T0 + 26.5 * 3600, usd: 7, side: 'sell' }]), { now: T0 + 27 * 3600 });
ok(r.added === 60 + 1 && r.dup === 61 + 1, `an overlapping fetch adds only new candles and trades (added ${r.added}, dup ${r.dup})`);

// a later fetch after downtime records a gap and does not fill it
r = A.archiveSet(set(T0 + 30 * 3600, T0 + 31 * 3600), { now: T0 + 31 * 3600 });
let m = A.readMarket('mk');
ok(m.gaps.length === 1 && m.gaps[0][0] === T0 + 27 * 3600 && m.gaps[0][1] === T0 + 30 * 3600, 'downtime is a gap record (27:00 to 30:00)');
ok(m.spans.length === 2 && m.spans[0][1] === T0 + 27 * 3600 && m.spans[1][0] === T0 + 30 * 3600, 'covered spans stay apart across the gap');
ok(!m.candles.some(([t]) => t > T0 + 27 * 3600 && t < T0 + 30 * 3600), 'nothing is filled in for the gap');
ok(m.candles.length === 301 + 61 && m.trades.length === 2, `candles and trades read back deduped (${m.candles.length}, ${m.trades.length})`);
ok(A.spanAt(m.spans, T0 + 24 * 3600)?.[0] === T0 + 22 * 3600, 'spanAt finds the covered span');

// days older than the plain window are gzipped; a late record for one appends a gzip member
r = A.archiveSet(set(T0 + 7 * 86400, T0 + 7 * 86400 + 600), { now: T0 + 7 * 86400 + 600 });
const files = readdirSync(join(dir, 'mk'));
ok(files.includes('2026-12-01.jsonl.gz') && !files.includes('2026-12-01.jsonl'), 'an old day is gzipped');
const late = { ...set(T0 + 3600, T0 + 3660), coverFrom: T0 + 3600 };
r = A.archiveSet(late, { now: T0 + 7 * 86400 + 700 });
m = A.readMarket('mk', { from: T0, to: T0 + 86400 - 1 });
ok(m.candles.some(([t]) => t === T0 + 3600), 'a late record for a gzipped day is appended and reads back');
ok(m.candles.filter(([t]) => t === T0 + 22 * 3600).length === 1, 'reading a range keeps one candle per minute');

// the backup folder mirrors each file written
const bk = readdirSync(join(process.env.EIDOS_ARCHIVE_BACKUP, 'mk'));
ok(bk.includes('state.json') && bk.includes('2026-12-01.jsonl.gz'), 'files are mirrored to the backup folder');
ok(JSON.parse(readFileSync(join(dir, 'mk', 'state.json'), 'utf8')).coveredTo >= T0 + 7 * 86400, 'state keeps how far the archive is covered');

// training from the archive: 5 days archived, the run's 72-hour input ends at the same time
{
  const { toSimInput } = await import('../engine/market.mjs');
  const E = 5 * 86400, S0 = T0 + 20 * 86400;
  const px = (t) => 1 + 0.05 * Math.sin(t / 5000);
  const cs = (a, b) => { const o = []; for (let t = a; t <= b; t += 60) if (t % 420 !== 0) o.push([t, px(t), px(t) * 1.01, px(t) * 0.99, px(t + 30), 3]); return o; };
  A.archiveSet({ id: 'tr', name: 'TR', tvlUsd: 100, vol24Usd: 1, quoteUsd: 1, feeRef: 3000, fetchedAt: S0 + E, coverFrom: S0, candles: cs(S0, S0 + E), trades: [] }, { now: S0 + E });
  const recent = { id: 'tr', feeRef: 3000, tvlUsd: 100, quoteUsd: 1, trades: [{ t: S0 + E, usd: 1, side: 'buy' }], candles: cs(S0 + E - 72 * 3600, S0 + E) };
  const [d] = toSimInput([recent]);
  const n = Math.floor(d.minutes.length / 360), held = Math.max(1, Math.floor(n / 4)), testStart = d.start + (n - held) * 21600;
  const t = A.archiveTraining([d]);
  ok(t && t.markets[0].archive && t.markets[0].windows > n - held, `the archive adds training windows (${t?.markets[0].windows} vs ${n - held})`);
  const ms = t.text.split('\n').filter((l) => l.startsWith('m '));
  ok(ms.length === t.markets[0].windows * 360, 'the training file is whole 6-hour windows');
  ok(Date.parse(t.markets[0].to) / 1000 === testStart, 'training ends exactly where the held-out windows start');
  const tail = ms.slice(-(n - held) * 360).map((l) => l.split(' ').slice(1, 5).map(Number));
  const own = d.minutes.slice(0, (n - held) * 360);
  ok(tail.every((m, i) => i === 0 || m.every((v, k) => Math.abs(v - own[i][k]) < 1e-12)), 'its latest windows are the 72-hour file\'s own training minutes');
  ok(A.archiveTraining([d], { maxDays: 3.5 })?.markets[0].windows === 14 && A.archiveTraining([d], { maxDays: 1 }) === null, 'maxDays caps how far back it reaches; under the 72-hour file, nothing is gained');
  // a gap before the test start: training stops at the gap
  A.archiveSet({ id: 'tr', name: 'TR', tvlUsd: 100, vol24Usd: 1, quoteUsd: 1, feeRef: 3000, fetchedAt: S0 + E + 3 * 86400, coverFrom: S0 + E + 86400, candles: cs(S0 + E + 86400, S0 + E + 3 * 86400), trades: [] }, { now: S0 + E + 3 * 86400 });
  const later = { ...recent, candles: cs(S0 + E + 3 * 86400 - 72 * 3600, S0 + E + 3 * 86400) };
  ok(A.archiveTraining(toSimInput([later])) === null, 'a gap inside the span stops it: the 72-hour file alone, nothing gained');
}

rmSync(dir, { recursive: true, force: true });
rmSync(process.env.EIDOS_ARCHIVE_BACKUP, { recursive: true, force: true });
console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
