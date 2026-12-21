// How calm's runtime APIs behave under load and when the upstream rate-limits, run as functions against a
// mock RPC that counts calls and can be switched to answer 429:
//   relay (web-src/rpc.mjs): the same read from many visitors reaches the upstream once; sending is never
//     cached; a 429 upstream is answered from the last good read, or with a 429 and retry-after, never a 5xx
//   market API (web-src/gt-api.mjs): every route carries s-maxage plus stale-while-revalidate and
//     stale-if-error; /api/gt/pool serves the pool account; a failed upstream gives the last good answer
//     marked stale with its age
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const DEVNET = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
let pass = 0, fail = 0;
const check = (ok, what) => { ok ? pass++ : fail++; console.log(ok ? '  ok  ' : '  FAIL', what); };

const POOL_DATA = Buffer.alloc(64, 7).toString('base64');
const up = { calls: [], mode: 'ok', delay: 30 };
const answer = (c) => {
  if (c.method === 'getGenesisHash') return DEVNET;
  if (c.method === 'getAccountInfo') return { context: { slot: 1000 }, value: { data: [POOL_DATA, 'base64'], owner: 'x', lamports: 1 } };
  if (c.method === 'getSlot') return 1000;
  if (c.method === 'getRecentPerformanceSamples') return [{ numSlots: 150, samplePeriodSecs: 60 }];
  if (c.method === 'sendTransaction') return 'SIG';
  return { echo: c.method };
};
const srv = createServer((req, res) => {
  let b = '';
  req.on('data', (d) => { b += d; });
  req.on('end', () => setTimeout(() => {
    const body = JSON.parse(b);
    const list = Array.isArray(body) ? body : [body];
    for (const c of list) up.calls.push(c.method);
    if (up.mode === '429' && !list.every((c) => c.method === 'getGenesisHash')) { res.statusCode = 429; return res.end('{"error":"rate limited"}'); }
    res.setHeader('content-type', 'application/json');
    const one = (c) => ({ jsonrpc: '2.0', id: c.id, result: answer(c) });
    res.end(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)));
  }, up.delay));
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const URL_ = `http://127.0.0.1:${srv.address().port}`;

const dir = mkdtempSync(join(tmpdir(), 'calm-load-'));
process.env.CALM_SITE_ORIGIN = 'https://site.test';
process.env.CALM_CLUSTER = 'devnet';
process.env.CALM_RPC_URL = URL_;
delete process.env.CALM_INDEX_RPC_URL;
async function load(entry, define) {
  const out = join(dir, `${entry}.mjs`);
  await build({ entryPoints: [join(ROOT, 'web-src', `${entry}.mjs`)], outfile: out, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent', define });
  return (await import(pathToFileURL(out).href)).default;
}
const quiet = console.log;
const mute = (f) => async (...a) => { console.log = () => {}; try { return await f(...a); } finally { console.log = quiet; } };

// ── relay ──
const relay = mute(await load('rpc', { __CALM_DEFAULT_CLUSTER__: '"devnet"' }));
const post = async (body, ip = '1.1.1.1') => {
  let status = 200, sent = '';
  const headers = {};
  const res = { setHeader(k, v) { headers[k] = v; }, status(c) { status = c; return res; }, json(o) { sent = JSON.stringify(o); return res; }, send(t) { sent = String(t); return res; } };
  await relay({ method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://site.test', 'x-forwarded-for': ip }, body }, res);
  return { status, headers, json: JSON.parse(sent) };
};
const poolRead = (id) => [{ jsonrpc: '2.0', id, method: 'getAccountInfo', params: ['POOL', { encoding: 'base64', commitment: 'confirmed' }] }, { jsonrpc: '2.0', id: id + 1, method: 'getSlot', params: [{ commitment: 'confirmed' }] }];

await post(poolRead(1)); // the genesis check, once
up.calls.length = 0;
await new Promise((r) => setTimeout(r, 2100)); // past the kept answer
let rs = await Promise.all(Array.from({ length: 200 }, (_, i) => post(poolRead(i * 2 + 10), `10.0.${i >> 8}.${i & 255}`)));
check(rs.every((r) => r.status === 200 && r.json[0].result.value.data[0] === POOL_DATA && r.json[1].result === 1000), '200 visitors at once all get the pool and the slot');
check(rs.every((r, i) => r.json[0].id === i * 2 + 10 && r.json[1].id === i * 2 + 11), 'each answer keeps its own ids');
check(up.calls.filter((m) => m === 'getAccountInfo').length === 1, `the upstream read the pool once for 200 visitors (${up.calls.filter((m) => m === 'getAccountInfo').length})`);
up.calls.length = 0;
await Promise.all([1, 2, 3].map((i) => post({ jsonrpc: '2.0', id: i, method: 'sendTransaction', params: ['AAAA'] })));
check(up.calls.filter((m) => m === 'sendTransaction').length === 3, 'every sendTransaction reaches the upstream');

up.mode = '429';
await new Promise((r) => setTimeout(r, 2100));
up.calls.length = 0;
let r = await post(poolRead(500));
check(r.status === 200 && r.json[0].result.value.data[0] === POOL_DATA, 'upstream 429: the last good pool read stands in');
r = await post({ jsonrpc: '2.0', id: 1, method: 'getBalance', params: ['NEVER-READ'] });
check(r.status === 429 && r.headers['retry-after'] && !JSON.stringify(r.json).includes('127.0.0.1'), 'upstream 429 with nothing kept: 429 with retry-after, no upstream address');
up.mode = 'ok';

// ── market API ──
const gt = mute(await load('gt-api', { __CALM_DEPLOYMENTS__: JSON.stringify({ devnet: { cluster: 'devnet', pool: 'POOL', mintA: 'MA', mintB: 'So11111111111111111111111111111111111111112', vaultA: 'VA', vaultB: 'VB', decimalsA: 6, decimalsB: 9, programId: 'P' } }), __CALM_DEFAULT_CLUSTER__: '"devnet"' }));
const get = async (route, ip = '2.2.2.2') => {
  let status = 200, body = null;
  const headers = {};
  const res = { setHeader(k, v) { headers[k.toLowerCase()] = v; }, status(c) { status = c; return res; }, json(o) { body = o; return res; } };
  await gt({ method: 'GET', url: `/api/gt/${route}`, headers: { 'x-forwarded-for': ip } }, res);
  return { status, headers, body };
};
up.calls.length = 0;
r = await get('pool');
check(r.status === 200 && r.body.data === POOL_DATA && r.body.slot === 1000 && Math.abs(r.body.slotMs - 400) < 1, `pool route: account, slot and slot length (${JSON.stringify({ ...r.body, data: '…' })})`);
check(/s-maxage=3\b/.test(r.headers['cache-control']) && /stale-while-revalidate=60/.test(r.headers['cache-control']) && /stale-if-error=60/.test(r.headers['cache-control']), `pool route edge-cached: ${r.headers['cache-control']}`);
const before = up.calls.length;
await Promise.all(Array.from({ length: 50 }, (_, i) => get('pool', `3.3.3.${i}`)));
check(up.calls.length === before, `50 more reads within 2 s: no new upstream call (${up.calls.length - before})`);
up.mode = '429';
await new Promise((r2) => setTimeout(r2, 2100));
r = await get('pool');
check(r.status === 200 && r.body.stale === true && r.body.staleSec >= 2 && r.body.data === POOL_DATA, `upstream 429: last pool answer, marked stale (${r.body.staleSec}s)`);
check(/s-maxage=5\b/.test(r.headers['cache-control']), `a stale answer is edge-cached briefly: ${r.headers['cache-control']}`);
r = await get('holders');
check(r.status === 503 && r.headers['retry-after'], 'upstream 429 with nothing kept: 503 with retry-after');
up.mode = 'ok';
for (const route of ['chart', 'holders', 'latest-block']) {
  r = await get(route);
  check(r.status !== 200 || /stale-while-revalidate=\d+, stale-if-error=\d+/.test(r.headers['cache-control']), `${route}: ${r.status} ${r.headers['cache-control']}`);
}

srv.close();
rmSync(dir, { recursive: true, force: true });
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
