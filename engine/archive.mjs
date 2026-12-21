// The market archive: every market's candles and trades, append-only, one file per UTC day.
//
//   data/archive/<market>/<YYYY-MM-DD>.jsonl      the last few days, appended to
//   data/archive/<market>/<YYYY-MM-DD>.jsonl.gz   older days, gzipped (later additions append a new
//                                                  gzip member, so nothing is ever rewritten)
//   data/archive/<market>/state.json              how far the archive is covered, for gap records
//
// Records, one JSON object a line:
//   {"k":"c","t":<sec>,"o","h","l","c","v"}                a one-minute candle, deduped by t
//   {"k":"t","id","t","usd","side"}                         a trade, deduped by id
//   {"k":"m","at","name","tvlUsd","vol24Usd","quoteUsd","feeRef"}   the market at a fetch
//   {"k":"cov","from","to"}                                 a fetch covered [from, to] (seconds)
//   {"k":"gap","from","to"}                                 nothing was fetched for (from, to)
// A minute with no candle inside a covered span had no trades. A gap is recorded, never filled in.
// GeckoTerminal returns only a market's latest 300 trades, so trades are a sample of sizes and sides,
// not a full tape; candles are complete within covered spans.
//
// Kept out of git (data/ is local). Each file written is also copied to a backup folder:
// EIDOS_ARCHIVE_BACKUP, or ~/eidos-backup/archive; EIDOS_ARCHIVE_BACKUP=0 turns that off.
import { existsSync, mkdirSync, readFileSync, appendFileSync, writeFileSync, readdirSync, copyFileSync, rmSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { gzipSync, gunzipSync } from 'node:zlib';
import { DATA } from '../loop/lib/paths.mjs';

export const ARCHIVE = () => process.env.EIDOS_ARCHIVE_DIR || join(DATA, 'archive');
const BACKUP = () => {
  const v = process.env.EIDOS_ARCHIVE_BACKUP;
  return v === '0' ? null : v || join(homedir(), 'eidos-backup', 'archive');
};
const KEEP_PLAIN_DAYS = 4; // days kept as plain .jsonl before gzipping (the cache spans 3)
const day = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
const keyOf = (r) => (r.k === 'c' ? `c${r.t}` : r.k === 't' ? `t${r.id}` : null);
const tradeId = (x) => x.id || `${x.t}:${Number(x.usd).toPrecision(10)}:${x.side}`;

/** Every record of one day file pair (.jsonl.gz then .jsonl). */
function readDay(dir, d) {
  const out = [];
  const gz = join(dir, `${d}.jsonl.gz`), plain = join(dir, `${d}.jsonl`);
  const lines = [];
  if (existsSync(gz)) lines.push(...gunzipSync(readFileSync(gz)).toString('utf8').split('\n'));
  if (existsSync(plain)) lines.push(...readFileSync(plain, 'utf8').split('\n'));
  for (const l of lines) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch { /* a torn last line: skipped */ } }
  return out;
}

function backup(market, file) {
  const b = BACKUP();
  if (!b) return;
  try { mkdirSync(join(b, market), { recursive: true }); copyFileSync(file, join(b, market, file.split(/[\\/]/).pop())); } catch { /* the archive itself is written */ }
}

/**
 * Append one market dataset (engine/fetch.mjs observeOne's shape: id, candles [[t,o,h,l,c,v]],
 * trades [{id?,t,usd,side}], fetchedAt, coverFrom?) to the archive. Returns counts.
 */
export function archiveSet(set, { now = Math.floor(Date.now() / 1000) } = {}) {
  const market = set.id, dir = join(ARCHIVE(), market);
  mkdirSync(dir, { recursive: true });
  const at = set.fetchedAt || now;
  const from = set.coverFrom ?? set.candles?.[0]?.[0] ?? at;
  const recs = [];
  const sf = join(dir, 'state.json');
  const state = existsSync(sf) ? JSON.parse(readFileSync(sf, 'utf8')) : {};
  if (state.coveredTo != null && from > state.coveredTo + 60) recs.push({ k: 'gap', from: state.coveredTo, to: from, _d: day(from) });
  for (const [t, o, h, l, c, v] of set.candles || []) recs.push({ k: 'c', t, o, h, l, c, v, _d: day(t) });
  for (const x of set.trades || []) if (Number.isFinite(x.t)) recs.push({ k: 't', id: tradeId(x), t: x.t, usd: x.usd, side: x.side, _d: day(x.t) });
  recs.push({ k: 'm', at, name: set.name, tvlUsd: set.tvlUsd, vol24Usd: set.vol24Usd, quoteUsd: set.quoteUsd, feeRef: set.feeRef, _d: day(at) });
  recs.push({ k: 'cov', from, to: at, _d: day(at) });

  const byDay = new Map();
  for (const r of recs) { if (!byDay.has(r._d)) byDay.set(r._d, []); byDay.get(r._d).push(r); }
  let added = 0, dup = 0;
  for (const [d, list] of byDay) {
    const have = new Set(readDay(dir, d).map(keyOf).filter(Boolean));
    const fresh = [];
    for (const { _d, ...r } of list) {
      const k = keyOf(r);
      if (k && have.has(k)) { dup++; continue; }
      if (k) have.add(k);
      fresh.push(JSON.stringify(r));
    }
    if (!fresh.length) continue;
    added += fresh.filter((l) => l.startsWith('{"k":"c"') || l.startsWith('{"k":"t"')).length;
    const gz = join(dir, `${d}.jsonl.gz`);
    // a day already gzipped takes a new gzip member: append-only, nothing rewritten
    const file = existsSync(gz) ? gz : join(dir, `${d}.jsonl`);
    if (file === gz) appendFileSync(gz, gzipSync(fresh.join('\n') + '\n'));
    else appendFileSync(file, fresh.join('\n') + '\n');
    backup(market, file);
  }
  state.coveredTo = Math.max(state.coveredTo ?? 0, at);
  state.coveredFrom = Math.min(state.coveredFrom ?? from, from);
  state.updatedAt = new Date(now * 1000).toISOString();
  writeFileSync(sf, JSON.stringify(state));
  backup(market, sf);
  compact(market, now);
  return { market, added, dup };
}

/** Gzip finished plain days older than KEEP_PLAIN_DAYS (written to a temp name, then renamed). */
function compact(market, now) {
  const dir = join(ARCHIVE(), market), cut = day(now - KEEP_PLAIN_DAYS * 86400);
  for (const f of readdirSync(dir)) {
    const m = f.match(/^(\d{4}-\d{2}-\d{2})\.jsonl$/);
    if (!m || m[1] >= cut) continue;
    const plain = join(dir, f), gz = join(dir, `${m[1]}.jsonl.gz`);
    const body = gzipSync(readFileSync(plain));
    if (existsSync(gz)) appendFileSync(gz, body);
    else { writeFileSync(gz + '.tmp', body); renameSync(gz + '.tmp', gz); }
    rmSync(plain);
    backup(market, gz);
  }
}

/**
 * One market's archive between two times (seconds): candles and trades sorted and deduped, the
 * covered spans merged, gaps, and the latest market snapshot.
 */
export function readMarket(market, { from = 0, to = Infinity } = {}) {
  const dir = join(ARCHIVE(), market);
  if (!existsSync(dir)) return null;
  const days = [...new Set(readdirSync(dir).map((f) => f.match(/^(\d{4}-\d{2}-\d{2})\.jsonl/)?.[1]).filter(Boolean))].sort();
  const candles = new Map(), trades = new Map(), cov = [], gaps = [];
  let meta = null;
  for (const d of days) for (const r of readDay(dir, d)) {
    if (r.k === 'c' && r.t >= from && r.t <= to) candles.set(r.t, [r.t, r.o, r.h, r.l, r.c, r.v]);
    else if (r.k === 't' && r.t >= from && r.t <= to) trades.set(r.id, r);
    else if (r.k === 'cov') cov.push([r.from, r.to]);
    else if (r.k === 'gap') gaps.push([r.from, r.to]);
    else if (r.k === 'm' && (!meta || r.at >= meta.at)) meta = r;
  }
  cov.sort((a, b) => a[0] - b[0]);
  const spans = [];
  for (const [a, b] of cov) { const l = spans.at(-1); if (l && a <= l[1] + 60) l[1] = Math.max(l[1], b); else spans.push([a, b]); }
  return { market, candles: [...candles.values()].sort((a, b) => a[0] - b[0]), trades: [...trades.values()].sort((a, b) => a.t - b.t), spans, gaps, meta };
}

/** The covered span that contains `t` (seconds), or null. */
export const spanAt = (spans, t) => spans.find(([a, b]) => a <= t && t <= b) ?? null;

/** Hours of contiguous coverage per market, ending at the latest covered time. */
export function summary() {
  const root = ARCHIVE();
  if (!existsSync(root)) return [];
  return readdirSync(root).filter((m) => existsSync(join(root, m, 'state.json'))).map((m) => {
    const a = readMarket(m);
    const last = a.spans.at(-1);
    return { market: m, candles: a.candles.length, trades: a.trades.length, gaps: a.gaps.length, contiguousHours: last ? +((last[1] - last[0]) / 3600).toFixed(1) : 0, from: last ? new Date(last[0] * 1000).toISOString() : null, to: last ? new Date(last[1] * 1000).toISOString() : null };
  });
}

/**
 * Training windows from the archive. `inputs` are the run's 72-hour datasets (toSimInput), whose
 * latest quarter of 6-hour windows is the held-out test split, as always. Per market, the training
 * minutes end exactly where that test split starts, on the same 6-hour grid, and reach back as far as
 * the archive's covered span allows, without crossing a gap (at most maxDays). A market the archive
 * can't extend keeps the 72-hour file's own training windows. Returns null unless some market gains a
 * window; otherwise { text: the simulator's market file (score it with the `all` split), markets }.
 */
export function archiveTraining(inputs, { maxDays = 28 } = {}) {
  const W = 360 * 60;
  const out = [], markets = [];
  let gained = false;
  for (const d of inputs) {
    const n = Math.floor(d.minutes.length / 360), held = Math.max(1, Math.floor(n / 4)), own = n - held;
    const testStart = d.start + own * W;
    let mins = null, from = d.start, k = own;
    const a = readMarket(d.id, { to: testStart - 60 });
    const span = a && spanAt(a.spans, testStart - 60);
    if (span) {
      const ka = Math.min(Math.floor((testStart - span[0]) / W), Math.floor((maxDays * 86400) / W));
      if (ka > own) {
        const start = testStart - ka * W;
        const by = new Map(a.candles.filter(([t]) => t >= start && t < testStart).map((c) => [c[0], c]));
        const first = a.candles.find(([t]) => t >= start && t < testStart);
        if (first) {
          mins = [];
          let last = first[1];
          for (let t = start; t < testStart; t += 60) {
            const c = by.get(t);
            if (c) { mins.push([c[1], c[2], c[3], c[4], c[5]]); last = c[4]; } else mins.push([last, last, last, last, 0]);
          }
          from = start; k = ka; gained = true;
        }
      }
    }
    if (!mins) mins = d.minutes.slice(0, own * 360);
    out.push(`pool ${d.id} ${d.feeRef}`);
    out.push('sizes ' + d.sizeFracs.map((f) => f.toPrecision(5)).join(' '));
    for (const [o, h, l, c, v] of mins) out.push(`m ${o} ${h} ${l} ${c} ${(v / d.tvlQuote).toPrecision(5)}`);
    markets.push({ id: d.id, windows: k, own, hours: (k * 6), from: new Date(from * 1000).toISOString(), to: new Date(testStart * 1000).toISOString(), archive: k > own });
  }
  return gained ? { text: out.join('\n') + '\n', markets } : null;
}
