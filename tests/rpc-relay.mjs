// calm's RPC relay (web-src/rpc.mjs, on mainnet: CALM_CLUSTER=mainnet), run as a function against mock upstreams:
// origin and method allowlists, batch and body caps, the per-IP budget, the genesis check, the
// EIDOS_RPC_URL override, and that no response ever carries the upstream URL.
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const MAINNET = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
let pass = 0, fail = 0;
const check = (ok, what) => { ok ? pass++ : fail++; console.log(ok ? '  ok  ' : '  FAIL', what); };

// mock upstreams: one on mainnet, one claiming devnet; each records the calls it was sent
function mock(genesis) {
  const seen = [];
  const srv = createServer((req, res) => {
    let b = '';
    req.on('data', (d) => { b += d; });
    req.on('end', () => {
      seen.push(req.url);
      if (srv.down) { res.statusCode = 503; return res.end('{}'); }
      const one = (c) => ({ jsonrpc: '2.0', id: c.id, result: c.method === 'getGenesisHash' ? genesis : { echo: c.method } });
      const body = JSON.parse(b);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)));
    });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ srv, seen, url: `http://127.0.0.1:${srv.address().port}` })));
}
const main = await mock(MAINNET), wrong = await mock('EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG');
const SECRET = 'path-key-that-must-never-leak';

const dir = mkdtempSync(join(tmpdir(), 'calm-rpc-'));
const SITE = 'https://site.test'; // CALM_SITE_ORIGIN: the relay also takes its www twin
process.env.CALM_SITE_ORIGIN = SITE;
process.env.CALM_CLUSTER = 'mainnet';
delete process.env.CALM_ORIGINS;
async function load(upstream, tag) {
  process.env.CALM_RPC_URL = upstream;
  const out = join(dir, `rpc-${tag}.mjs`);
  await build({ entryPoints: [join(ROOT, 'web-src', 'rpc.mjs')], outfile: out, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent',
    define: { __CALM_DEFAULT_CLUSTER__: JSON.stringify('devnet') } });
  return (await import(pathToFileURL(out).href)).default;
}
async function call(handler, { method = 'POST', origin = SITE, body, ip = '1.1.1.1', type = 'application/json' } = {}) {
  const headers = { 'content-type': type, 'x-forwarded-for': ip };
  if (origin) headers.origin = origin;
  let status = 200, sent = '';
  const out = {};
  const res = { setHeader(k, v) { out[k] = v; }, status(c) { status = c; return res; }, json(o) { sent = JSON.stringify(o); return res; }, send(t) { sent = String(t); return res; } };
  await handler({ method, headers, body }, res);
  return { status, sent, headers: out, json: (() => { try { return JSON.parse(sent); } catch { return null; } })() };
}
const rpc = (method, id = 1) => ({ jsonrpc: '2.0', id, method, params: [] });

// CALM_RPC_URL set to a mainnet upstream
let h = await load(main.url, 'a');
let r = await call(h, { body: rpc('getAccountInfo') });
check(r.status === 200 && r.json?.result?.echo === 'getAccountInfo', 'forwards an allowed call to CALM_RPC_URL');
r = await call(h, { body: rpc('getSlot'), origin: 'https://www.site.test', ip: '1.1.1.2' });
check(r.status === 200, 'accepts the www twin of CALM_SITE_ORIGIN');
r = await call(h, { body: JSON.stringify(rpc('getSlot')) });
check(r.json?.result?.echo === 'getSlot', 'accepts a raw JSON string body');
r = await call(h, { body: Array.from({ length: 100 }, (_, i) => rpc('getTransaction', i)) });
check(r.status === 200 && r.json?.length === 100, 'forwards a batch of 100 calls');
r = await call(h, { body: Array.from({ length: 101 }, (_, i) => rpc('getTransaction', i)), ip: '2.2.2.2' });
check(r.status === 400, 'refuses a batch of 101');
r = await call(h, { body: rpc('getProgramAccounts') });
check(r.status === 403, 'refuses a method the page does not use (getProgramAccounts)');
r = await call(h, { body: [rpc('getBalance'), rpc('requestAirdrop')] });
check(r.status === 403, 'refuses a batch that hides one disallowed method');
r = await call(h, { body: rpc('getBalance'), origin: 'https://evil.example' });
check(r.status === 403, 'refuses another origin');
r = await call(h, { body: rpc('getBalance'), origin: null });
check(r.status === 403, 'refuses a request with no origin');
r = await call(h, { method: 'GET' });
check(r.status === 405, 'refuses GET');
r = await call(h, { body: rpc('getBalance'), type: 'text/plain' });
check(r.status === 415, 'refuses a non-JSON content type');
r = await call(h, { body: 'x'.repeat(70_000) });
check(r.status === 413, 'refuses a body over 64 KB');
r = await call(h, { body: { method: 'getBalance' } });
check(r.status === 400, 'refuses a call that is not JSON-RPC 2.0');
let last;
for (let i = 0; i < 7; i++) last = await call(h, { body: Array.from({ length: 100 }, (_, k) => rpc('getBalance', k)), ip: '3.3.3.3' });
check(last.status === 429, 'the per-IP budget stops the 7th batch of 100 in a minute');
r = await call(h, { body: rpc('getBalance'), ip: '4.4.4.4' });
check(r.status === 200, 'another IP is unaffected');

// the upstream dies: a kept answer stands in, and says how old it is
{
  const real = Date.now, read = () => call(h, { body: [rpc('getAccountInfo', 1), rpc('getSlot', 2)], ip: '4.4.4.5' });
  r = await read();
  check(r.status === 200 && r.headers['x-kept-sec'] === '0', 'a fresh read says it is fresh');
  main.srv.down = true; Date.now = () => real() + 120_000;
  r = await read();
  check(r.status === 200 && Number(r.headers['x-kept-sec']) >= 119, `a kept answer carries its age: ${r.headers['x-kept-sec']} s`);
  Date.now = () => real() + 400_000;
  check((await read()).status === 502, 'after five minutes nothing stands in');
  Date.now = real; main.srv.down = false;
}

// a keyed CALM_RPC_URL: its URL (with the key in the path) never comes back
h = await load(`${main.url}/${SECRET}`, 'b');
main.seen.length = 0;
r = await call(h, { body: rpc('getLatestBlockhash'), ip: '5.5.5.5' });
check(r.status === 200 && main.seen.some((u) => u.includes(SECRET)), 'the keyed CALM_RPC_URL is used');
check(!r.sent.includes(SECRET) && !r.sent.includes(main.url), 'the response carries no upstream URL');

// an upstream on the wrong network is refused
h = await load(wrong.url, 'c');
r = await call(h, { body: rpc('getBalance'), ip: '6.6.6.6' });
check(r.status === 502 && !r.sent.includes(wrong.url), 'refuses an upstream whose genesis is not mainnet, without naming it');

// an upstream that does not answer
h = await load(`http://127.0.0.1:1/${SECRET}`, 'd');
r = await call(h, { body: rpc('getBalance'), ip: '7.7.7.7' });
check(r.status === 502 && !r.sent.includes(SECRET), 'a dead upstream gives a plain 502, without its URL');

// the staking preview's relay (web/api/rpc-devnet.js): forced to devnet at build time, upstream CALM_DEVNET_RPC_URL
async function loadDevnet(devUpstream, tag) {
  process.env.CALM_RPC_URL = main.url; // the site's mainnet upstream: never used by this build
  process.env.CALM_DEVNET_RPC_URL = devUpstream;
  const out = join(dir, `rpc-dev-${tag}.mjs`);
  await build({ entryPoints: [join(ROOT, 'web-src', 'rpc.mjs')], outfile: out, bundle: true, format: 'esm', platform: 'node', logLevel: 'silent',
    define: { __CALM_DEFAULT_CLUSTER__: JSON.stringify('devnet'), __CALM_FORCE_CLUSTER__: JSON.stringify('devnet') } });
  return (await import(pathToFileURL(out).href)).default;
}
main.seen.length = 0; wrong.seen.length = 0;
h = await loadDevnet(wrong.url, 'e');
r = await call(h, { body: rpc('getAccountInfo'), ip: '8.8.8.8' });
check(r.status === 200 && r.json?.result?.echo === 'getAccountInfo' && wrong.seen.length > 0 && main.seen.length === 0, 'rpc-devnet: forwards to CALM_DEVNET_RPC_URL, never the mainnet CALM_RPC_URL, even with CALM_CLUSTER=mainnet');
r = await call(h, { body: rpc('getBalance'), origin: 'https://evil.example', ip: '8.8.8.9' });
check(r.status === 403, 'rpc-devnet: refuses another origin');
r = await call(h, { body: rpc('requestAirdrop'), ip: '8.8.8.10' });
check(r.status === 403, 'rpc-devnet: same method allowlist');
h = await loadDevnet(main.url, 'f');
r = await call(h, { body: rpc('getBalance'), ip: '9.9.9.9' });
check(r.status === 502 && !r.sent.includes(main.url), 'rpc-devnet: refuses an upstream whose genesis is mainnet');
delete process.env.CALM_DEVNET_RPC_URL;

main.srv.close(); wrong.srv.close();
rmSync(dir, { recursive: true, force: true });
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
