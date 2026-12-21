// "Bred for this pool" (site-src/bred.mjs), the loop's half. /api/breed writes one line per accepted
// request, naming only the pool (site-src/breed-api.mjs). Here:
//   collect()   pulls those lines from the production request logs with the Vercel CLI the deploys
//               already use (as tools/visits.mjs does), into data/breed-queue.jsonl: { id, t, q }.
//   pending()   the pools waiting, oldest request first: requested after their last result, and with
//               no result still current (bred within REDO_DAYS, or passed over within a day).
//   runQueue()  breeds them in the loop's idle time, at most DAILY a day (UTC), first come first served:
//               the pool read again (loop/lib/lab-board.mjs readPool), the board's tests again, its fee
//               from chain, then the board's own scoring and breeding (scorePool, breedOnPool: genetic
//               only, no Claude, the held-out gate), with every window's net for the chart. Each result
//               goes to <site data>/bred/<pool>.json; a pool the checks pass over gets a record saying
//               why. The caller deploys when anything was written.
// Nothing here signs a transaction or spends anything.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { DATA, ROOT, siteData } from './paths.mjs';
import { cluster, connection } from './chain.mjs';
import { siteCluster } from './net.mjs';
import { readFee } from './pool-fees.mjs';
import { readPool, scorePool, breedOnPool, liveGen } from './lab-board.mjs';
import { breedCheck, current, DAILY, ADDR, galleryOf } from '../../site-src/bred.mjs';
import { LOG_TAG } from '../../site-src/breed-api.mjs';
import * as G from '../../engine/genome.mjs';

export const queueFile = () => join(DATA, 'breed-queue.jsonl');
export const bredDir = () => join(siteData(), 'bred');
const GAP_MS = Number(process.env.EIDOS_BREED_GAP_MS || 15_000);

function lines(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
export function record(q, dir = bredDir()) {
  try { return JSON.parse(readFileSync(join(dir, `${q}.json`), 'utf8')); } catch { return null; }
}

/** Log lines (the Vercel CLI's JSON lines) into queue entries; only ones not seen before. */
export function parseLogs(text, seen = new Set()) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    let x;
    try { x = JSON.parse(line); } catch { continue; }
    const m = String(x.message || '').match(new RegExp(`${LOG_TAG} (\\{.*\\})`));
    if (!m || !x.id || seen.has(x.id)) continue;
    let v;
    try { v = JSON.parse(m[1]); } catch { continue; }
    if (!ADDR.test(String(v.q || ''))) continue;
    seen.add(x.id);
    out.push({ id: x.id, t: Number(x.timestamp) || Date.now(), q: v.q });
  }
  return out;
}

/** Pull new requests from the request logs into the queue file. */
export function collect({ since = '45m', file = queueFile(), run = vercelLogs } = {}) {
  return run(since).then((text) => {
    const seen = new Set(lines(file).map((x) => x.id));
    const add = parseLogs(text, seen);
    for (const x of add) appendFileSync(file, `${JSON.stringify(x)}\n`);
    return add.length;
  });
}
function vercelLogs(since) {
  return new Promise((resolve) => {
    const win = process.platform === 'win32';
    const args = ['logs', '--environment', 'production', '--json', '--no-branch', '--since', since, '--limit', '1000', '-q', LOG_TAG, ...(process.env.VERCEL_TOKEN ? ['--token', process.env.VERCEL_TOKEN] : [])];
    let out = '';
    const p = spawn(win ? 'vercel.cmd' : 'vercel', args, { cwd: join(ROOT, 'site'), shell: win, windowsHide: true });
    const t = setTimeout(() => p.kill(), 120_000);
    p.stdout.on('data', (d) => { out += d; });
    p.on('error', () => { clearTimeout(t); resolve(''); });
    p.on('close', () => { clearTimeout(t); resolve(out); });
  });
}

/** The pools waiting, oldest request first: [{ q, t }]. */
export function pending({ file = queueFile(), dir = bredDir(), now = Date.now() } = {}) {
  const first = new Map();
  for (const x of lines(file).sort((a, b) => a.t - b.t)) {
    const rec = record(x.q, dir);
    if (rec && current(rec, now)) continue;
    if (rec && x.t <= rec.at * 1000) continue; // asked before its last result
    if (!first.has(x.q)) first.set(x.q, x.t);
  }
  return [...first].map(([q, t]) => ({ q, t })).sort((a, b) => a.t - b.t);
}

/** Pools bred today (UTC), passed-over ones not counted. */
export function bredToday({ dir = bredDir(), now = Date.now() } = {}) {
  if (!existsSync(dir)) return 0;
  const day = new Date(now).toISOString().slice(0, 10);
  let n = 0;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    const r = record(f.slice(0, -5), dir);
    if (r && !r.skip && r.from !== 'board' && new Date(r.at * 1000).toISOString().slice(0, 10) === day) n++;
  }
  return n;
}

const SKIPS = [
  [/^range: a 6-hour window/, 'one 6-hour window netted over $500 a day per $10,000 under some rule, a price spike the replay can\'t model'],
  [/^range: price moved/, 'its price moved more than 10x in the replay, outside what the replay models'],
  [/^history: /, (s) => s.replace(/^history: /, 'not enough history: ')],
  [/^read: /, (s) => s.replace(/^read: /, 'its data could not be read: ')],
];
const words = (s) => { for (const [re, w] of SKIPS) if (re.test(s)) return typeof w === 'function' ? w(s) : w; return s; };

export const hashOf = (hex) => createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');
const seedOf = (q, day) => createHash('sha256').update(`bred:${q}:${day}`).digest().readUInt32LE(0) % 1_000_000 + 1;

/** One pool, end to end: the record written (a result or a pass-over), or null to try again later. */
export async function breedOne(q, { conn, PublicKey, x, gen, fetchImpl = fetch, dir = bredDir(), now = Date.now(), score = scorePool, read = readPool, fee: feeOf = readFee } = {}) {
  const r = await read(q, { fetchImpl });
  if (r.error) return /no pool/i.test(r.error) ? write(dir, { v: 1, q, name: '', at: Math.floor(now / 1000), skip: 'GeckoTerminal has no pool for that address' }) : null;
  const d = r.data, p = d.pool, at = Math.floor(now / 1000);
  const base = { v: 1, q, name: String(p.name || '').slice(0, 60), at };
  const why = breedCheck(d, now);
  if (why) return write(dir, { ...base, skip: why });
  const fee = await feeOf(conn, PublicKey, q, p.dex);
  if (fee.error) return write(dir, { ...base, skip: `its fee couldn't be read from chain (${fee.error})` });
  const day = new Date(now).toISOString().slice(0, 10);
  const c = { address: q, dex: p.dex, vol24: p.vol24Usd, tvl: p.tvlUsd };
  const out = await score(c, d, fee, { x, gen, breed: (prep, dd, ppm, g) => breedOnPool(prep, dd, ppm, g, { seed: seedOf(q, day), chart: true, dir: join(ROOT, 'data', 'cache', 'bred') }) });
  if (out.skip) return write(dir, { ...base, skip: words(out.skip) });
  const row = out.row, b = row.bred;
  return write(dir, {
    ...base, from: 'request', dex: p.dex, fee: row.fee, feeDynamic: row.feeDynamic, gen: row.gen, hours: row.hours, eNet: row.eNet, fNet: row.fNet, r: row.r, t: row.t,
    bred: { net: b.net, flat: b.flat, hours: b.hours, kept: b.kept, genome: b.genome, hash: hashOf(b.genome), describe: G.describe(G.ofHex(b.genome)), chart: b.chart },
  });
}
function write(dir, rec) {
  mkdirSync(dir, { recursive: true });
  const f = join(dir, `${rec.q}.json`), tmp = `${f}.tmp`;
  writeFileSync(tmp, JSON.stringify(rec));
  renameSync(tmp, f);
  return rec;
}

/**
 * The daily board's bred results, each written as its pool's /data/bred record (from: 'board'), so
 * /lab/<pool>?b=1 shows it and the gallery lists it. A requested result as new as the board, or
 * newer, stays. Returns how many were written.
 */
export function publishBoard(board, dir = bredDir()) {
  let n = 0;
  for (const r of board?.rows || []) {
    const b = r?.bred;
    if (!b?.genome || !ADDR.test(String(r.q)) || !Number.isInteger(board.at)) continue;
    const old = record(r.q, dir);
    if (old && !old.skip && old.at >= board.at) continue; // a requested result as new or newer, or this board already
    write(dir, {
      v: 1, q: r.q, name: String(r.name || '').slice(0, 60), at: board.at, from: 'board', dex: r.dex, fee: r.fee, feeDynamic: Boolean(r.feeDynamic),
      gen: r.gen, hours: r.hours, eNet: r.eNet, fNet: r.fNet, r: r.r, t: r.t,
      bred: { net: b.net, flat: b.flat, hours: b.hours, kept: Boolean(b.kept), genome: b.genome, hash: hashOf(b.genome), describe: G.describe(G.ofHex(b.genome)), chart: b.chart || null },
    });
    n++;
  }
  return n;
}

/** /data/bred-index.json, for the /lab/bred gallery: every bred record in the folder, newest first. */
export function writeIndex(dir = bredDir(), out = join(siteData(), 'bred-index.json'), now = Date.now()) {
  const recs = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => record(f.slice(0, -5), dir)) : [];
  const idx = galleryOf(recs, now);
  writeFileSync(`${out}.tmp`, JSON.stringify(idx));
  renameSync(`${out}.tmp`, out);
  return idx;
}

/** Breed what's waiting, within today's cap; returns the records written. */
export async function runQueue({ log = console.log, conn = null, fetchImpl = fetch, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), until = Infinity } = {}) {
  if (cluster() !== siteCluster() || siteCluster() !== 'mainnet' || process.env.EIDOS_BREED === '0') return [];
  const list = pending();
  if (!list.length) return [];
  if (!process.env.EIDOS_LAB_KEY) { try { process.env.EIDOS_LAB_KEY = readFileSync(join(ROOT, 'keys', 'lab-sign.key'), 'utf8').trim(); } catch { /* unsigned: scorePool passes it over */ } }
  const { PublicKey } = await import('@solana/web3.js');
  conn ??= connection('mainnet');
  const x = (await WebAssembly.instantiate(readFileSync(join(ROOT, 'site-src', 'fee-lab', 'calm-sim.wasm')))).instance.exports;
  const gen = liveGen();
  const wrote = [];
  for (const { q } of list) {
    if (bredToday({ now: now() }) >= DAILY) { log(`breed queue: today's ${DAILY} are done; ${list.length - wrote.length} waiting for tomorrow`); break; }
    if (until - now() < 15 * 60_000) break;
    let rec = null;
    try { rec = await breedOne(q, { conn, PublicKey, x, gen, fetchImpl, now: now() }); } catch (e) { log(`breed queue: ${q.slice(0, 6)}… ${String(e.message || e).split('\n')[0].slice(0, 100)}`); }
    if (rec) { wrote.push(rec); log(`breed queue: ${rec.name || q.slice(0, 6)} ${rec.skip ? `passed over (${rec.skip})` : `bred: held-out ${(rec.bred.net / 100).toFixed(2)} vs flat ${(rec.bred.flat / 100).toFixed(2)}${rec.bred.kept ? ', Gen kept' : ''}`}`); }
    await sleep(GAP_MS);
  }
  if (wrote.length) writeIndex();
  return wrote;
}
